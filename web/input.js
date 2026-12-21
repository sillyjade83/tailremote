import { setReliableChannelCloseHandler } from './input-sender.js';
import { installTouchInput } from './input-touch.js';

export { inputSender } from './input-sender.js';

const modifierBits = {
  ShiftLeft: 1,
  ShiftRight: 1,
  ControlLeft: 2,
  ControlRight: 2,
  AltLeft: 4,
  AltRight: 4,
  MetaLeft: 8,
  MetaRight: 8,
};
export const isTapModifier = code => /^(Control|Alt|Shift)(Left|Right)$/.test(code);
const buttonBits = [1, 4, 2, 8, 16];
const clamp = (n) => Math.max(0, Math.min(1, n));

export function installInput({ stage, zoom, touchViewer, touchCursor, touchDebug, send, cancelPending, mode, getPrefs, getHost, getProtocol, onBeforePaste, onRemoteClipboardAction }) {
  let features = null;
  const capabilityListeners = new Set();
  const rawTransmit = send;
  let wireButtons = 0, secureButtons = 0;
  function effectiveMode() {
    const selected = mode();
    if (selected !== 'direct' || features?.nativeTouch || features?.touchReason !== 'secure-desktop')
      return selected;
    return getPrefs?.()?.secureMouse === false ? 'blocked' : 'secure';
  }
  function transmit(event) {
    const ok = event.secureEpoch == null ? rawTransmit(event) : getProtocol?.()?.securePointer(event) ?? false;
    if (event?.type === 'pointer') {
      if (ok === false) {
        if (event.action === 'down' || event.action === 'up') wireButtons = 0;
      } else if (event.action === 'down') {
        wireButtons |= buttonBits[event.button] || 0;
      } else if (event.action === 'up') {
        wireButtons &= ~(buttonBits[event.button] || 0);
      }
    }
    return ok;
  }
  let pendingInput = null;
  let inputGeneration = 0;
  let queuedMove = null;
  function enqueue(command) {
    if (!pendingInput) {
      const result = command();
      if (!result?.then) return result;
      pendingInput = result;
    } else {
      const generation = inputGeneration;
      pendingInput = pendingInput.then(() => {
        if (generation === inputGeneration) return command();
      });
    }
    const tail = pendingInput;
    tail.finally(() => { if (pendingInput === tail) pendingInput = null; });
  }
  send = (event) => {
    if (pendingInput && event.type === 'pointer' && event.action === 'move') {
      if (
        queuedMove &&
        queuedMove.event.buttons === event.buttons &&
        queuedMove.event.modifiers === event.modifiers
      ) {
        queuedMove.event = event;
      } else {
        const slot = { event };
        queuedMove = slot;
        enqueue(() => {
          if (queuedMove === slot) queuedMove = null;
          transmit(slot.event);
        });
      }
      return;
    }
    queuedMove = null;
    enqueue(() => transmit(event));
  };
  function paste(command, payloadPromise, onCancel) {
    const generation = inputGeneration;
    const prev = pendingInput;
    const ready = (async () => {
      if (prev) await prev;
      const payload = payloadPromise ? await payloadPromise : undefined;
      if (generation !== inputGeneration) return { cancelled: true };
      return payload;
    })();
    let syncPromise;
    try {
      syncPromise = Promise.resolve(onBeforePaste(ready)).catch(() => false);
    } catch {
      syncPromise = Promise.resolve(false);
    }
    enqueue(async () => {
      await ready;
      let proceed;
      try { proceed = await syncPromise; } catch { proceed = false; }
      if (generation === inputGeneration && proceed !== false) command();
      else if (generation === inputGeneration) onCancel?.();
    });
  }
  function mimeToExt(type) {
    const sub = String(type || '').toLowerCase().split('/')[1]?.split(';')[0]?.split('+')[0] || '';
    if (sub === 'jpeg') return 'jpg';
    if (/^[a-z0-9]+$/.test(sub)) return sub;
    return 'png';
  }
  const hasHtmlMedia = (html) => /<(?:img|svg|picture|canvas|video|object)\b|data:image\//i.test(html);
  function extractClipboardData(dt) {
    if (!dt) return { kind: 'empty' };
    const rawFiles = Array.from(dt.files || []);
    if (!rawFiles.length && dt.items) {
      for (const item of dt.items) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) rawFiles.push(f);
        }
      }
    }
    if (rawFiles.length) {
      const ts = Date.now();
      const files = rawFiles.map((file, i) => {
        if (file.name && file.name.trim()) return file;
        const ext = mimeToExt(file.type);
        const suffix = rawFiles.length > 1 ? `-${i + 1}` : '';
        return new File([file], `clipboard-${ts}${suffix}.${ext}`, {
          type: file.type,
          lastModified: file.lastModified,
        });
      });
      return { kind: 'files', files };
    }
    const html = dt.getData('text/html');
    const text = dt.getData('text/plain');
    if (html && (hasHtmlMedia(html) || !text)) return { kind: 'html', html, text };
    if (text) return { kind: 'text', text };
    return { kind: 'empty' };
  }
  let pendingPaste = null;
  function clearPendingPaste() {
    if (!pendingPaste) return;
    const entry = pendingPaste;
    pendingPaste = null;
    clearTimeout(entry.timer);
    entry.resolve(undefined);
  }
  const state = {
    pos: { x: 0.5, y: 0.5 },
    buttons: 0,
  };
  let lastClick = { button: -1, count: 0 };
  const held = new Set();
  const wireHeld = new Set();
  const activeModifiers = new Map();
  let onModifiersChange, onKeysReleased;
  function wireModMask() {
    let mask = 0;
    for (const code of wireHeld) mask |= modifierBits[code] || 0;
    return mask;
  }
  function emitKey(action, code, flags = 0, repeat = false) {
    if (!code || code === 'Unidentified' || (features?.keys === false && action === 'down')) return false;
    const bit = modifierBits[code] || 0;
    const caps = flags & 16;
    if (action === 'up') {
      if (!wireHeld.has(code)) return false;
      wireHeld.delete(code);
      const outMods = wireModMask() | caps;
      const ok = transmit({ type: 'key', action: 'up', code, modifiers: outMods, repeat: false });
      if (ok === false) {
        wireHeld.clear();
        return false;
      }
      return true;
    }
    const outMods = (bit ? (wireModMask() | bit) : (wireModMask() | (flags & 0x0f))) | caps;
    const ok = transmit({ type: 'key', action: 'down', code, modifiers: outMods, repeat: Boolean(repeat) });
    if (ok === false) {
      wireHeld.clear();
      return false;
    }
    wireHeld.add(code);
    return true;
  }
  function modifiers(event) {
    let flags =
      (event?.shiftKey ? 1 : 0) |
      (event?.ctrlKey ? 2 : 0) |
      (event?.altKey ? 4 : 0) |
      (event?.metaKey ? 8 : 0) |
      (event?.getModifierState?.('CapsLock') ? 16 : 0);
    for (const code of activeModifiers.keys()) flags |= modifierBits[code];
    return flags;
  }
  function eventModifiers(event) {
    return (
      (event?.shiftKey ? 1 : 0) |
      (event?.ctrlKey ? 2 : 0) |
      (event?.altKey ? 4 : 0) |
      (event?.metaKey ? 8 : 0) |
      (event?.getModifierState?.('CapsLock') ? 16 : 0)
    );
  }
  function key(action, code, flags = 0, repeat = false) {
    queuedMove = null;
    enqueue(() => emitKey(action, code, flags, repeat));
  }
  const presses = new Map();
  function setModifier(code, state) {
    const active = activeModifiers.has(code);
    if (state) activeModifiers.set(code, state);
    else activeModifiers.delete(code);
    if (active !== Boolean(state) && !held.has(code)) key(state ? 'down' : 'up', code);
    onModifiersChange?.();
  }
  function tapModifier(code, time) {
    const state = activeModifiers.get(code);
    if (!state) setModifier(code, { mode: 'one-shot', time });
    else if (state.mode === 'one-shot' && time >= state.time && time - state.time <= 300)
      setModifier(code, { mode: 'latched' });
    else setModifier(code, null);
  }
  // Match a one-shot to the first action that starts after it arms. Overlapping
  // keys, repeats and a later modifier tap must not consume the wrong chord.
  function beginChord(target) {
    for (const state of activeModifiers.values()) {
      if (state.mode === 'one-shot') state.target ??= target;
    }
  }
  function endChord(target, consume = true) {
    for (const [code, state] of activeModifiers) {
      if (state.target !== target) continue;
      if (consume) setModifier(code, null);
      else delete state.target;
    }
  }
  // Win keeps its existing momentary and one-key behavior.
  function useWin() {
    for (const [code, press] of presses) if (modifierBits[code] === 8) press.used = true;
  }
  function clearWin() {
    for (const code of activeModifiers.keys())
      if (modifierBits[code] === 8 && !presses.has(code)) setModifier(code, null);
  }
  function pressKey(code, time = performance.now(), repeatNavigation = false) {
    if (presses.has(code) || features?.keys === false) return;
    if (code === 'Delete' && getHost?.()?.platform === 'windows' && (wireModMask() & 14) === 6) {
      sendSas();
      return;
    }
    const press = {};
    presses.set(code, press);
    if (isTapModifier(code)) return;
    if (modifierBits[code] === 8) {
      press.start = time;
      press.used = activeModifiers.has(code);
      if (!press.used) setModifier(code, { mode: 'win' });
      return;
    }
    useWin();
    beginChord(code);
    key('down', code);
    if ((repeatNavigation && (code === 'PageUp' || code === 'PageDown')) ||
        /^(Backspace|Arrow.+|Key[A-Z]|Digit\d|Numpad(?:\d|Add|Subtract|Multiply|Divide|Decimal)|IntlBackslash|Space|Comma|Period|Slash|Backslash|Semicolon|Quote|Minus|Equal|BracketLeft|BracketRight|Backquote)$/.test(code)) {
      const repeat = () => {
        if (presses.get(code) !== press) return;
        key('down', code, 0, true);
        press.timer = setTimeout(repeat, 55);
      };
      press.timer = setTimeout(repeat, 450);
    }
  }
  function releaseKey(code, cancelled = false, time = performance.now()) {
    const press = presses.get(code);
    if (!press) return;
    presses.delete(code);
    clearTimeout(press.timer);
    if (isTapModifier(code)) {
      if (!cancelled) tapModifier(code, time);
    } else if (modifierBits[code] === 8) {
      if (cancelled || press.used || time - press.start >= 350) setModifier(code, null);
    } else {
      if (!held.has(code)) {
        key('up', code);
        endChord(code);
      }
      clearWin();
    }
  }
  function releaseLayerKeys() {
    // Discard unfinished taps before replacing the DOM. Armed keys survive Fn.
    for (const code of presses.keys()) releaseKey(code, true);
    clearWin();
    onKeysReleased?.();
  }
  function cancelKeys() {
    for (const press of presses.values()) clearTimeout(press.timer);
    presses.clear();
    onKeysReleased?.();
  }
  function pointAt(clientX, clientY, crop = false) {
    const frame = zoom.frame;
    if (!frame) return null;
    const { viewport } = zoom;
    if (!crop && (clientX < viewport.left || clientX >= viewport.left + viewport.width ||
                  clientY < viewport.top || clientY >= viewport.top + viewport.height)) return null;
    const x = (clientX - frame.left) / frame.width,
      y = (clientY - frame.top) / frame.height;
    if (!crop && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    return { x: clamp(x), y: clamp(y) };
  }
  function pointer(action, button, flags = 0, detail = 0, secure = false) {
    const bit = buttonBits[button];
    if (action === 'down' && secure) secureButtons |= bit;
    if (action === 'up') {
      secure = Boolean(secureButtons & bit);
      secureButtons &= ~bit;
    }
    if (action === 'down') {
      beginChord(button);
      const now = performance.now();
      const frame = zoom.frame;
      const adjacent =
        frame &&
        Math.abs(lastClick.x - state.pos.x) * frame.width < 5 &&
        Math.abs(lastClick.y - state.pos.y) * frame.height < 5;
      const count =
        detail ||
        (lastClick.button === button && now - lastClick.at < 480 && adjacent
          ? Math.min(3, lastClick.count + 1)
          : 1);
      lastClick = { ...state.pos, button, count, at: now };
      state.buttons |= buttonBits[button];
    } else if (action === 'up') {
      state.buttons &= ~buttonBits[button];
    }
    const event = {
      type: 'pointer',
      ...(secure ? { secureEpoch: features.epoch } : {}),
      action,
      ...state.pos,
      button,
      buttons: state.buttons,
      clickCount: detail || lastClick.count || 1,
      modifiers: flags,
    };
    send(event);
    if (action === 'up') endChord(button);
    renderCursor();
  }

  // Mouse events supply the OS multi-click count. Keep a drag active across the video edges.
  stage.addEventListener('mousedown', (event) => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
    const p = pointAt(event.clientX, event.clientY);
    if (!p || !buttonBits[event.button]) return;
    event.preventDefault();
    stage.focus({ preventScroll: true });
    state.pos = p;
    pointer('down', event.button, modifiers(event), event.detail);
  });
  window.addEventListener('mousemove', (event) => {
    updateHudAvoidance(event.clientX, event.clientY);
    if (!state.buttons && !stage.contains(event.target)) return;
    const p = pointAt(event.clientX, event.clientY, Boolean(state.buttons));
    if (!p) return;
    state.pos = p;
    pointer('move', 0, modifiers(event));
  });
  document.addEventListener('mouseleave', () => clearHudAvoidance());
  window.addEventListener('mouseup', (event) => {
    const bit = buttonBits[event.button];
    if (!bit || !(state.buttons & bit)) {
      if ((event.button === 3 || event.button === 4) && (event.target === stage || stage.contains(event.target))) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    state.pos = pointAt(event.clientX, event.clientY, true) || state.pos;
    pointer('up', event.button, modifiers(event), event.detail);
  });
  stage.addEventListener('auxclick', (event) => {
    if (event.button === 3 || event.button === 4) event.preventDefault();
  });
  stage.addEventListener('contextmenu', (event) => event.preventDefault());
  let pinch, pinchTimer;
  function changePinch(point, amount) {
    if (!pinch) send({ type: 'magnify', phase: 'begin', ...point, amount: 0 });
    pinch = point;
    if (amount && Number.isFinite(amount)) send({ type: 'magnify', phase: 'change', ...point, amount });
  }
  function endPinch() {
    if (pinch) send({ type: 'magnify', phase: 'end', ...pinch, amount: 0 });
    pinch = null;
    clearTimeout(pinchTimer);
  }

  // Convert cumulative gesture scale to incremental delta.
  let scale = 1;
  stage.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    if (isTouchGestureActive()) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    scale = 1;
    changePinch(point, 0);
  });
  stage.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    if (isTouchGestureActive() || !pinch) return;
    changePinch(pointAt(event.clientX, event.clientY, true) || pinch, event.scale / scale - 1);
    scale = event.scale;
  });
  stage.addEventListener('gestureend', (event) => {
    event.preventDefault();
    if (!pinch) return;
    endPinch();
  });

  stage.addEventListener(
    'wheel',
    (event) => {
      if (event.defaultPrevented) return;
      if (event.ctrlKey) event.preventDefault();
      const p = pointAt(event.clientX, event.clientY);
      if (!p) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
      if (event.ctrlKey) {
        const rawExp = (-event.deltaY * unit) / 100;
        const exp = Number.isFinite(rawExp) ? Math.max(-4, Math.min(4, rawExp)) : 0;
        changePinch(p, Math.expm1(exp));
        clearTimeout(pinchTimer);
        pinchTimer = setTimeout(endPinch, 120);
        return;
      }
      send({
        type: 'wheel',
        ...p,
        dx: event.deltaX * unit,
        dy: event.deltaY * unit,
        modifiers: modifiers(event),
      });
    },
    { passive: false },
  );

  function hardwareKey(event) {
    if (!event.code || event.code === 'Unidentified') return;
    const down = event.type === 'keydown';
    if (down && !event.repeat && !modifierBits[event.code]) {
      useWin();
      beginChord(event.code);
    }
    if (down && getHost?.()?.platform === 'windows' &&
        event.ctrlKey && event.altKey && !event.metaKey &&
        (event.code === 'End' || event.code === 'Delete')) {
      event.preventDefault();
      if (!event.repeat) sendSas();
      return;
    }
    if (down && !event.repeat && onBeforePaste && event.code === 'KeyV' &&
        ((event.metaKey && !event.shiftKey) || event.ctrlKey) && !event.altKey) {
      const mods = eventModifiers(event);
      held.add(event.code);
      clearPendingPaste();
      let resolvePaste;
      const payloadPromise = new Promise((resolve) => { resolvePaste = resolve; });
      const entry = {
        resolve(payload) {
          if (pendingPaste === entry) pendingPaste = null;
          clearTimeout(entry.timer);
          resolvePaste(payload);
        },
        timer: setTimeout(() => entry.resolve(undefined), 80),
      };
      pendingPaste = entry;
      paste(
        () => emitKey('down', 'KeyV', mods, false),
        payloadPromise,
        () => { held.delete('KeyV'); },
      );
      return;
    }
    if (down && !event.repeat && onRemoteClipboardAction &&
        (event.code === 'KeyC' || event.code === 'KeyX') &&
        ((event.metaKey && !event.shiftKey) || event.ctrlKey) && !event.altKey) {
      enqueue(() => onRemoteClipboardAction());
    }
    event.preventDefault();
    if (down) {
      held.add(event.code);
    } else {
      held.delete(event.code);
      if (presses.has(event.code)) return;
      if (isTapModifier(event.code) && activeModifiers.has(event.code)) return;
      if (activeModifiers.delete(event.code)) onModifiersChange?.();
    }
    key(down ? 'down' : 'up', event.code, eventModifiers(event), event.repeat);
    if (!down && !modifierBits[event.code]) {
      endChord(event.code);
      clearWin();
    }
  }
  stage.addEventListener('keydown', hardwareKey);
  stage.addEventListener('keyup', hardwareKey);
  window.addEventListener('paste', (event) => {
    if (!onBeforePaste || !pendingPaste) return;
    if (document.activeElement !== stage && !stage.contains(document.activeElement)) return;
    event.preventDefault();
    pendingPaste.resolve(extractClipboardData(event.clipboardData));
  });

  const {
    renderCursor,
    updateHudAvoidance,
    clearHudAvoidance,
    moveTrackpad,
    cancelGesture,
    isTouchGestureActive,
  } = installTouchInput({
    stage,
    zoom,
    touchViewer,
    touchCursor,
    mode: effectiveMode,
    getPrefs,
    getHost,
    touchDebug,
    state,
    modifiers,
    pointAt,
    pointer: (action, button, flags) => pointer(action, button, flags, 0, effectiveMode() === 'secure'),
    send,
    contact(event, tap) {
      const sent = getProtocol?.()?.contact(event);
      if (event.action === 'down' && sent) beginChord('touch');
      if (event.action === 'up' || event.action === 'cancel') endChord('touch', Boolean(sent && tap));
      return sent;
    },
  });

  function releaseAll() {
    cancelPending?.();
    rawTransmit.cancelPending?.();
    cancelKeys();
    inputGeneration++;
    clearPendingPaste();
    pendingInput = null;
    queuedMove = null;
    endPinch();
    const hadModifiers = activeModifiers.size > 0;
    for (const code of wireHeld) if (!modifierBits[code]) emitKey('up', code);
    for (const code of wireHeld) emitKey('up', code);
    held.clear();
    wireHeld.clear();
    activeModifiers.clear();
    if (hadModifiers) onModifiersChange?.();
    const buttonsToRelease = wireButtons | state.buttons;
    for (let button = 0; button < buttonBits.length; button++)
      if (buttonsToRelease & buttonBits[button]) pointer('up', button);
    state.buttons = 0;
    wireButtons = secureButtons = 0;
    cancelGesture();
  }
  function sendSas() {
    releaseAll();
    return transmit({ type: 'sas' });
  }
  function resetOnChannelClose() {
    cancelPending?.();
    rawTransmit.cancelPending?.();
    cancelKeys();
    inputGeneration++;
    clearPendingPaste();
    pendingInput = null;
    queuedMove = null;
    endPinch();
    const hadModifiers = activeModifiers.size > 0;
    held.clear();
    wireHeld.clear();
    activeModifiers.clear();
    if (hadModifiers) onModifiersChange?.();
    state.buttons = 0;
    wireButtons = 0;
    cancelGesture();
  }
  setReliableChannelCloseHandler(resetOnChannelClose);
  // Release device state on deactivation.
  window.addEventListener('pagehide', releaseAll);
  window.addEventListener('blur', () => releaseAll({ cancelPaste: true }));
  stage.addEventListener('blur', () => releaseAll({ cancelPaste: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll({ cancelPaste: true });
  });
  return {
    releaseAll,
    effectiveMode,
    setCapabilities(next) {
      if (!next || !next.keys || next.epoch !== features?.epoch || next.touchReason !== features?.touchReason ||
          (features?.nativeTouch && !next.nativeTouch)) releaseAll();
      features = next;
      for (const listener of capabilityListeners) listener(features);
    },
    onCapabilitiesChange(fn) { capabilityListeners.add(fn); },
    sendText(value) {
      const protocol = getProtocol?.();
      if (!protocol) return Promise.reject(new Error('Disconnected'));
      return protocol.sendText(value);
    },
    sendSas,
    getAnchor: () => state.pos,
    focusStage: () => stage.focus({ preventScroll: true }),
    isEditingText: () => document.activeElement?.tagName === 'TEXTAREA',
    pressKey,
    releaseKey,
    releaseLayerKeys,
    modifierState: code => activeModifiers.get(code)?.mode ?? 'off',
    hasModifier: (code) => activeModifiers.has(code),
    set onKeysReleased(fn) { onKeysReleased = fn; },
    set onModifiersChange(fn) {
      onModifiersChange = fn;
    },
    showCursor() {
      if (zoom.frame) {
        moveTrackpad(0, 0);
        pointer('move', 0, modifiers());
      } else {
        renderCursor();
      }
    },
    syncCursor() {
      renderCursor();
    },
  };
}
