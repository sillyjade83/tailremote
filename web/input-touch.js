const clamp = (n) => Math.max(0, Math.min(1, n));

export function trackpadGain(frameWidth, stepPx) {
  if (!Number.isFinite(frameWidth) || !Number.isFinite(stepPx)) return 1;
  const maxGain = 1 + 0.45 * clamp((frameWidth - 450) / 650);
  return 1 + (maxGain - 1) * clamp((stepPx - 3) / 9);
}

export function installTouchInput({
  stage,
  zoom,
  touchViewer,
  touchCursor,
  softKeyboard,
  mode,
  state,
  modifiers,
  pointAt,
  pointer,
  send,
  contact,
  transmit,
  emitKey,
  enqueue,
  paste,
  keyTap,
  clearLatched,
  consumeLatched,
  releaseLatchedCodes,
  onBeforePaste,
  onRemoteClipboardAction,
}) {
  const { latched } = state;
  const statsHud = document.getElementById('statsHud');
  let hudRect = null;
  const invalidateHudRect = () => { hudRect = null; };
  if (statsHud) {
    window.addEventListener('resize', invalidateHudRect, { passive: true });
    window.visualViewport?.addEventListener('resize', invalidateHudRect, { passive: true });
    new MutationObserver(invalidateHudRect).observe(statsHud, {
      attributes: true,
      attributeFilter: ['hidden'],
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  function updateHudAvoidance(cx, cy) {
    if (!statsHud || statsHud.hidden) return;
    if (!hudRect) hudRect = statsHud.getBoundingClientRect();
    const pad = 12;
    const near =
      cx >= hudRect.left - pad &&
      cx <= hudRect.right + pad &&
      cy >= hudRect.top - pad &&
      cy <= hudRect.bottom + pad;
    statsHud.classList.toggle('cursor-near', near);
  }

  let clickPulseTimer = null;
  let hardwarePointer = false;
  function onHardwarePointer(event) {
    if (event.pointerType === 'mouse' && !hardwarePointer) {
      hardwarePointer = true;
      renderCursor();
    }
  }
  if (touchViewer) {
    window.addEventListener('pointermove', onHardwarePointer, { passive: true });
    window.addEventListener('pointerdown', onHardwarePointer, { passive: true });
  }
  function renderCursor() {
    if (!touchCursor) return;
    const { frame, viewport } = zoom;
    const visible = Boolean(touchViewer && !hardwarePointer && mode() === 'trackpad' && frame && viewport);
    touchCursor.hidden = !visible;
    if (!visible) {
      if (touchViewer) statsHud?.classList.remove('cursor-near');
      return;
    }
    const x = frame.left - viewport.left + state.pos.x * frame.width;
    const y = frame.top - viewport.top + state.pos.y * frame.height;
    const z = zoom.scale || 1;
    const cursorScale = 0.42 + 0.58 * Math.min(1, Math.max(0, (z - 1) / 2));
    touchCursor.style.transform =
      'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + cursorScale.toFixed(3) + ')';
    updateHudAvoidance(viewport.left + x, viewport.top + y);
    if (state.buttons !== 0) {
      clearTimeout(clickPulseTimer);
      clickPulseTimer = null;
      touchCursor.classList.add('pressed');
    } else if (!clickPulseTimer) {
      touchCursor.classList.remove('pressed');
    }
  }

  function pulseCursorClick() {
    if (!touchCursor || touchCursor.hidden) return;
    clearTimeout(clickPulseTimer);
    touchCursor.classList.add('pressed');
    clickPulseTimer = setTimeout(() => {
      clickPulseTimer = null;
      if (state.buttons === 0) touchCursor.classList.remove('pressed');
    }, 95);
  }
  if (touchViewer && 'onChange' in zoom) zoom.onChange = renderCursor;

  let gesture;
  let holdTimer;
  let lastTap;
  let tapTimer;
  const ring = document.getElementById('touchRing');

  function forgetTap() {
    clearTimeout(tapTimer);
    lastTap = null;
  }

  function click(button) {
    pointer('down', button, modifiers());
    pointer('up', button, modifiers());
    pulseCursorClick();
  }

  function clampCursorToViewport() {
    const { frame, viewport } = zoom;
    if (!frame || !viewport) return;
    const left = Math.max(0, (viewport.left - frame.left) / frame.width);
    const right = Math.min(1, (viewport.right - frame.left) / frame.width);
    const top = Math.max(0, (viewport.top - frame.top) / frame.height);
    const bottom = Math.min(1, (viewport.bottom - (zoom.keyboardInset || 0) - frame.top) / frame.height);
    state.pos = {
      x: Math.max(left, Math.min(right, state.pos.x)),
      y: Math.max(top, Math.min(bottom, state.pos.y)),
    };
    renderCursor();
  }

  function moveTrackpad(dx, dy) {
    const { frame, viewport } = zoom;
    if (!frame || !viewport) return;
    if (!dx && !dy) {
      clampCursorToViewport();
      return;
    }
    const g = trackpadGain(frame.width, Math.hypot(dx, dy));
    state.pos = {
      x: clamp(state.pos.x + (dx * g) / frame.width),
      y: clamp(state.pos.y + (dy * g) / frame.height),
    };
    if (zoom.isZoomed || zoom.keyboardInset) {
      const sx = frame.left + frame.width * state.pos.x;
      const sy = frame.top + frame.height * state.pos.y;
      const margin = Math.min(32, viewport.width * 0.12, viewport.height * 0.12);
      let panX = 0,
        panY = 0;
      if (sx < viewport.left + margin) panX = viewport.left + margin - sx;
      else if (sx > viewport.right - margin) panX = viewport.right - margin - sx;
      if (sy < viewport.top + margin) panY = viewport.top + margin - sy;
      else {
        const bottom = viewport.bottom - (zoom.keyboardInset || 0);
        if (sy > bottom - margin) panY = bottom - margin - sy;
      }
      if (panX || panY) zoom.panBy(panX, panY);
    }
    renderCursor();
  }

  function center(touches) {
    let x = 0,
      y = 0;
    for (const t of touches) {
      x += t.clientX;
      y += t.clientY;
    }
    return { x: x / touches.length, y: y / touches.length };
  }

  function span(touches) {
    return Math.hypot(
      touches[1].clientX - touches[0].clientX,
      touches[1].clientY - touches[0].clientY,
    );
  }

  function startDrag() {
    if (!gesture || gesture.drag || !zoom.frame) return;
    gesture.drag = true;
    pointer('down', 0, modifiers());
  }

  let remote = null;
  let heartbeat;
  function endContact(action = 'cancel') {
    clearInterval(heartbeat);
    if (!remote) return;
    const point = remote;
    remote = null;
    contact({ ...point, action });
  }

  function endDrag() {
    if (gesture?.drag) pointer('up', 0, modifiers());
    clearTimeout(holdTimer);
  }

  stage.addEventListener(
    'touchstart',
    (event) => {
      if (!touchViewer || !zoom.frame) return;
      if (hardwarePointer) {
        hardwarePointer = false;
        renderCursor();
      }
      if (event.cancelable) event.preventDefault();
      const touches = event.targetTouches;
      const count = touches.length;
      if (!count) return;
      // Changing the finger count ends a drag, never turns it into a tap.
      const moved = Boolean(gesture?.moved || gesture?.drag || gesture?.held);
      endContact();
      endDrag();
      const p = center(touches);
      const native = mode() === 'direct';
      const direct = native || mode() === 'mouse';
      const secondTap = !direct && count === 1 && lastTap &&
        Math.hypot(p.x - lastTap.x, p.y - lastTap.y) <= 32;
      forgetTap();
      if (document.activeElement !== softKeyboard) stage.focus({ preventScroll: true });
      gesture = { count, last: p, start: p, direct, native, moved, drag: false };
      if (count >= 3) {
        gesture.kind = 'pan';
      } else if (count === 2) {
        gesture.kind = direct ? 'viewport' : 'pair';
        gesture.span = span(touches);
        gesture.startSpan = gesture.span;
      } else if (direct) {
        const target = pointAt(p.x, p.y);
        if (!target) {
          gesture = null;
          return;
        }
        state.pos = target;
        if (native) {
          const point = { id: touches[0].identifier, ...target };
          if (contact({ ...point, action: 'down' })) {
            remote = point;
            heartbeat = setInterval(() => {
              if (remote) contact({ ...remote, action: 'update' });
            }, 500);
          }
          return;
        }
        holdTimer = setTimeout(() => {
          if (!zoom.frame) return;
          gesture.held = true;
          click(2);
          if (ring) {
            ring.style.left = p.x + 'px';
            ring.style.top = p.y + 'px';
            ring.animate([{ opacity: 0.9, scale: 0.7 }, { opacity: 0, scale: 1.4 }], 380);
          }
        }, 480);
      } else {
        moveTrackpad(0, 0);
        pointer('move', 0, modifiers());
        if (secondTap && !state.buttons) {
          gesture.secondTap = true;
          holdTimer = setTimeout(startDrag, 150);
        }
      }
    },
    { passive: false },
  );

  stage.addEventListener(
    'touchmove',
    (event) => {
      if (!gesture || !zoom.frame) return;
      if (event.cancelable) event.preventDefault();
      const g = gesture;
      const touches = event.targetTouches;
      if (touches.length !== g.count || g.held) return;
      const p = center(touches);
      const dx = p.x - g.last.x,
        dy = p.y - g.last.y;
      if (g.native && g.count === 1) {
        if (remote && remote.id === touches[0].identifier) {
          state.pos = pointAt(p.x, p.y, true);
          remote = { id: remote.id, ...state.pos };
          contact({ ...remote, action: 'update' });
        }
        return;
      }
      const travel = Math.hypot(dx, dy);
      if (g.count === 2) {
        const distance = span(touches);
        if (g.kind === 'pair') {
          const totalSpread = Math.abs(distance - g.startSpan);
          const totalTravel = Math.hypot(p.x - g.start.x, p.y - g.start.y);
          if (Math.max(totalSpread, totalTravel) < 12) return;
          // Lock once using cumulative motion: spread zooms, parallel motion scrolls.
          g.kind = totalSpread >= totalTravel * 0.7 && totalSpread >= 10 ? 'pinch' : 'scroll';
        }
        if (g.kind === 'pinch' || g.kind === 'viewport') {
          if (g.span > 0) zoom.zoomAt((zoom.scale * distance) / g.span, g.last, p);
          if (!g.direct) {
            clampCursorToViewport();
          }
        } else {
          send({ type: 'wheel', ...state.pos, dx: -dx, dy: -dy, modifiers: modifiers() });
        }
        g.span = distance;
      } else {
        if (!g.moved && travel < (g.direct ? 8 : 3)) return;
        clearTimeout(holdTimer);
        if (g.kind === 'pan') {
          zoom.panBy(dx, dy);
        } else {
          if (g.direct || g.secondTap) startDrag();
          if (g.direct) {
            state.pos = pointAt(p.x, p.y, true);
          } else {
            moveTrackpad(dx, dy);
          }
          pointer('move', 0, modifiers());
        }
      }
      g.moved = true;
      g.last = p;
    },
    { passive: false },
  );

  stage.addEventListener(
    'touchend',
    (event) => {
      if (!gesture) return;
      if (event.cancelable) event.preventDefault();
      clearTimeout(holdTimer);
      if (event.targetTouches.length) return;
      const g = gesture;
      if (g.native && g.count === 1) {
        const last = event.changedTouches?.[0];
        if (remote && zoom.frame && last?.identifier === remote.id) {
          state.pos = pointAt(last.clientX, last.clientY, true);
          remote = { id: remote.id, ...state.pos };
        }
        endContact(zoom.frame ? 'up' : 'cancel');
      } else if (g.drag) endDrag();
      else if (!g.moved && !g.held && zoom.frame) {
        if (g.count === 1) {
          click(0);
          if (!g.direct) {
            lastTap = g.start;
            tapTimer = setTimeout(forgetTap, 320);
          }
        } else if (!g.direct && g.count <= 3) {
          click(g.count === 2 ? 2 : 1);
        }
      } else if (!g.direct && (g.kind === 'pinch' || g.kind === 'pan')) {
        clampCursorToViewport();
        pointer('move', 0, modifiers());
      }
      gesture = null;
    },
    { passive: false },
  );

  stage.addEventListener('touchcancel', () => {
    endContact();
    endDrag();
    forgetTap();
    gesture = null;
  });

  // Zero-width space sentinel for soft-keyboard backspace detection.
  const spacer = '\u200b';
  let composing = false;
  let compositionTimer = 0;
  let compositionCancelled = false;
  function resetField() {
    softKeyboard.value = spacer;
    if (typeof softKeyboard.setSelectionRange === 'function') {
      softKeyboard.setSelectionRange(1, 1);
    }
  }
  function cancelSoftKeyboard() {
    composing = false;
    compositionCancelled = true;
    if (compositionTimer) {
      clearTimeout(compositionTimer);
      compositionTimer = 0;
    }
    if (softKeyboard) resetField();
  }
  function flushText() {
    const value = softKeyboard.value.replace(/^\u200b/, '');
    if (value) {
      if (latched.size && /^[a-z\d]$/i.test(value)) {
        const code = /[a-z]/i.test(value) ? 'Key' + value.toUpperCase() : 'Digit' + value;
        const mods = modifiers();
        if (onBeforePaste && code === 'KeyV' && (((mods & 8) && !(mods & 1)) || (mods & 2)) && !(mods & 4)) {
          const consumed = consumeLatched ? consumeLatched() : [];
          const emit = emitKey || ((action, kcode, flags) => transmit({ type: 'key', action, code: kcode, modifiers: flags, repeat: false }));
          paste(
            () => {
              emit('down', code, mods);
              emit('up', code, mods);
              if (consumed.length) releaseLatchedCodes?.(consumed, emit);
            },
            undefined,
            () => {
              if (consumed.length) releaseLatchedCodes?.(consumed, emit);
            },
          );
        } else {
          if (onRemoteClipboardAction && (code === 'KeyC' || code === 'KeyX') && (((mods & 8) && !(mods & 1)) || (mods & 2)) && !(mods & 4)) {
            enqueue(() => onRemoteClipboardAction());
          }
          keyTap(code);
        }
      } else {
        let chunk = '';
        for (const character of value) {
          if (chunk.length + character.length > 1024) {
            send({ type: 'text', text: chunk });
            chunk = '';
          }
          chunk += character;
        }
        if (chunk) send({ type: 'text', text: chunk });
        if (latched.size) clearLatched?.();
      }
    }
    resetField();
  }
  const specialKeys = {
    deleteContentBackward: 'Backspace',
    deleteContentForward: 'Delete',
    insertLineBreak: 'Enter',
    insertParagraph: 'Enter',
  };
  softKeyboard.addEventListener('beforeinput', (event) => {
    if (event.isComposing || composing) return;
    const special = specialKeys[event.inputType];
    if (special && event.cancelable) {
      event.preventDefault();
      keyTap(special);
    }
  });
  softKeyboard.addEventListener('focus', () => {
    compositionCancelled = false;
  });
  softKeyboard.addEventListener('compositionstart', () => {
    clearTimeout(compositionTimer);
    composing = true;
    compositionCancelled = false;
  });
  softKeyboard.addEventListener('input', (event) => {
    if (event.isComposing || composing) return;
    if (compositionCancelled) {
      if (event.inputType === 'insertFromComposition' || event.inputType === 'insertCompositionText') {
        resetField();
        return;
      }
      compositionCancelled = false;
    }
    // Some mobile keyboards send non-cancelable beforeinput events.
    const special = specialKeys[event.inputType];
    if (special) {
      keyTap(special);
      resetField();
    } else flushText();
  });
  softKeyboard.addEventListener('compositionend', () => {
    composing = false;
    if (compositionCancelled) {
      resetField();
      return;
    }
    if (compositionTimer) clearTimeout(compositionTimer);
    compositionTimer = setTimeout(() => {
      compositionTimer = 0;
      if (compositionCancelled) resetField();
      else flushText();
    }, 0);
  });
  softKeyboard.addEventListener('blur', cancelSoftKeyboard);

  return {
    renderCursor,
    updateHudAvoidance,
    clearHudAvoidance: () => statsHud?.classList.remove('cursor-near'),
    moveTrackpad,
    cancelGesture() {
      endContact();
      forgetTap();
      clearTimeout(holdTimer);
      gesture = null;
    },
    cancelSoftKeyboard,
    isTouchGestureActive: () => Boolean(gesture),
    openSoftKeyboard() {
      compositionCancelled = false;
      resetField();
      softKeyboard.focus({ preventScroll: true });
    },
    closeSoftKeyboard() {
      if (document.activeElement === softKeyboard) stage.focus({ preventScroll: true });
    },
    isSoftKeyboardOpen: () => document.activeElement === softKeyboard,
  };
}
