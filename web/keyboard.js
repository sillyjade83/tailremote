import { onLanguageChange, t } from './i18n.js';

// Coordinates in key widths. Half-width offsets preserve the stagger and
// the gaps between the three Fn blocks. Only physical keys get a wire code.
export function keyboardLayout(fn) {
  const keys = [];
  function row(y, x, ...items) {
    for (const item of items) {
      const [name, width = 1, height = 1] = Array.isArray(item) ? item : [item];
      keys.push({ name, x, y, width, height });
      x += width;
    }
  }
  const chars = (str, prefix) => [...str].map(c => prefix + c);
  const left = ['Fn', 'ControlLeft', 'MetaLeft', 'AltLeft'];
  if (!fn) {
    row(0, 0, 'Backquote', ...chars('1234567890', 'Digit'), 'Minus', 'Equal', 'Backspace');
    row(1, 0, 'Tab', ...chars('QWERTYUIOP', 'Key'), 'BracketLeft', 'BracketRight', 'Backslash');
    row(2, 1.5, ...chars('ASDFGHJKL', 'Key'), 'Semicolon', 'Quote', ['Enter', 1.5]);
    row(3, 0, 'ShiftLeft', 'IntlBackslash', ...chars('ZXCVBNM', 'Key'), 'Comma', 'Period', 'Slash', ['ShiftRight', 2]);
    row(4, 0, ...left, ['Space', 5], 'AltRight', 'MetaRight', 'ContextMenu', 'ControlRight', 'Compose');
  } else {
    row(0, 0, 'Escape', 'F1', 'F2', 'F3', 'F4');
    row(1, 0, 'Tab', 'F5', 'F6', 'F7', 'F8');
    row(2, 1, 'F9', 'F10', 'F11', 'F12');
    row(3, 0, 'ShiftLeft');
    row(3, 1.5, 'PrintScreen', 'ScrollLock');
    row(4, 0, ...left, 'Space');

    row(0, 6.5, 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract');
    row(1, 5.5, ...chars('789', 'Numpad'), ['NumpadAdd', 1, 2]);
    row(2, 5.5, ...chars('456', 'Numpad'));
    row(3, 5.5, ...chars('123', 'Numpad'), ['NumpadEnter', 1, 2]);
    row(4, 5.5, ['Numpad0', 2], 'NumpadDecimal');

    row(0, 10, 'Insert', 'Home', 'PageUp', 'Backspace');
    row(1, 10, 'Delete', 'End', 'PageDown');
    row(2, 11, 'ArrowUp');
    row(3, 10, 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ShiftRight');
    row(4, 10, 'AltRight', 'MetaRight', 'ControlRight', 'Compose');
  }
  return keys;
}

const legends = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', IntlBackslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Escape: 'Esc', PrintScreen: 'Prt\nSc', ScrollLock: 'Scr\nLk',
  NumpadDivide: '/', NumpadMultiply: '*', NumpadSubtract: '-', NumpadAdd: '+', NumpadDecimal: '.',
  Insert: 'Ins', Delete: 'Del', PageUp: 'Pg↑', PageDown: 'Pg↓',
  ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt',
};
const icons = {
  Tab: 'M2 3v7m20 4v7M6 7h16M10 3 6 7l4 4M18 17H2m12-4 4 4-4 4',
  Backspace: 'M2 12 8 5h14v14H8ZM11 9l6 6m0-6-6 6',
  Enter: 'M20 4v11H4m5-5-5 5 5 5',
  Shift: 'M9 20v-9H5l7-7 7 7h-4v9Z',
  Space: 'M3 15v2h18v-2',
  ContextMenu: 'M4 3h16v18H4ZM8 8h8m-8 4h8m-8 4h8',
  Meta: 'M3 5l8-1v7H3Zm10-1.3 8-1.2V11h-8ZM3 13h8v7l-8-1Zm10 0h8v8.5l-8-1.2Z',
  Compose: 'M4 16 16 4l4 4L8 20H4Zm13-13 1-1q1-1 2 0l2 2q1 1 0 2l-1 1Z',
  ArrowUp: 'M12 21V3m-7 7 7-7 7 7',
  ArrowLeft: 'M21 12H3m7-7-7 7 7 7',
  ArrowRight: 'M3 12h18m-7-7 7 7-7 7',
  ArrowDown: 'M12 3v18m-7-7 7 7 7-7',
};

function drawKey(button, name, platform) {
  const base = name.replace(/^(Shift|Meta)(Left|Right)$/, '$1').replace('NumpadEnter', 'Enter');
  const meta = platform === 'windows' ? 'Windows' : platform === 'linux' ? 'Super' : 'Command';
  const label = name === 'Compose' ? t('keyboard.compose') : name === 'Fn' ? t('keyboard.fn')
    : name.replace(/^Key([A-Z])$/, '$1').replace(/^Digit/, '').replace(/^Meta/, meta)
      .replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace('Intl Backslash', 'International Backslash');
  button.title = label;
  button.setAttribute('aria-label', label);
  if (base === 'Meta' && platform !== 'windows') {
    button.textContent = platform === 'linux' ? 'Super' : '⌘';
  } else if (icons[base]) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', icons[base]);
    if (base === 'Meta' || base === 'Compose') path.setAttribute('fill', 'currentColor');
    else path.setAttribute('stroke', 'currentColor');
    svg.append(path);
    button.append(svg);
  } else {
    button.textContent = legends[name] ?? name.replace(/^(Digit|Numpad)(\d)$/, '$2').replace(/^Key([A-Z])$/, (_, c) => c.toLowerCase());
  }
  if (button.textContent.length > 2) button.classList.add('compactLegend');
}

function bindKeys(deck, input) {
  const pointers = new Map();
  function reset() {
    for (const key of pointers.values()) key.classList.remove('pressed');
    pointers.clear();
  }
  input.onKeysReleased = reset;
  deck.addEventListener('pointerdown', event => {
    const key = event.target.closest('button');
    if (!key || event.button !== 0) return;
    // Even a second tap while awaiting an ACK must leave the draft focused.
    event.preventDefault();
    if (key.disabled || !key.dataset.code || key.classList.contains('pressed')) return;
    key.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, key);
    key.classList.add('pressed');
    input.pressKey(key.dataset.code);
  });
  deck.addEventListener('pointerup', event => {
    const key = pointers.get(event.pointerId);
    if (!key) return;
    pointers.delete(event.pointerId);
    key.classList.remove('pressed');
    input.releaseKey(key.dataset.code);
  });
  deck.addEventListener('lostpointercapture', event => {
    if (pointers.has(event.pointerId)) input.releaseAll();
  });
  deck.addEventListener('pointercancel', () => input.releaseAll());
  deck.addEventListener('click', event => {
    const key = event.target.closest('button[data-code]');
    // Keyboard and assistive activation produce a click without pointer events.
    if (event.detail === 0 && key && !key.disabled) {
      input.pressKey(key.dataset.code);
      input.releaseKey(key.dataset.code);
    }
  });
  deck.addEventListener('contextmenu', event => {
    if (event.target.tagName !== 'TEXTAREA') event.preventDefault();
  });
}

// Store fractions of the reachable area so rotation and the device keyboard
// never strand the handle off screen. A drag must not also toggle the deck.
function floatingSwitch(button, toggle) {
  const bounds = button.parentElement;
  const storageKey = 'tailremote.keyboard.position';
  let x = 1, y = 0.93, drag;
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if ([saved?.x, saved?.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) ({ x, y } = saved);
  } catch {}
  const width = () => Math.max(0, bounds.clientWidth - button.offsetWidth);
  const height = () => Math.max(0, bounds.clientHeight - button.offsetHeight);
  function position() {
    // Percentage offsets follow a resized deck in the same layout pass.
    button.style.left = (100 * x) + '%';
    button.style.top = (100 * y) + '%';
    button.style.transform = 'translate(' + (-100 * x) + '%,' + (-100 * y) + '%)';
  }
  position();
  button.onpointerdown = e => {
    if (drag || e.button !== 0) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x, y };
  };
  button.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 7) return;
    drag.moved = true;
    const clamp = v => Math.max(0, Math.min(1, v));
    x = clamp(drag.x + dx / (width() || 1));
    y = clamp(drag.y + dy / (height() || 1));
    position();
  };
  button.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const moved = drag.moved;
    drag = null;
    if (!moved) toggle();
    else try { sessionStorage.setItem(storageKey, JSON.stringify({ x, y })); } catch {}
  };
  button.onlostpointercapture = button.onpointercancel = () => { drag = null; };
  button.onclick = event => { if (event.detail === 0) toggle(); };
  button.oncontextmenu = event => event.preventDefault();
}

// A fixed root uses layout viewport coordinates. pageTop already includes
// document scrolling, so only offsetTop belongs in the root's CSS top.
export function viewerLayout(win, unfocusedHeight = 0) {
  const vv = win.visualViewport;
  const height = vv?.height || win.innerHeight;
  const width = vv?.width || win.innerWidth;
  return {
    height, width,
    top: vv?.offsetTop ?? 0,
    left: vv?.offsetLeft ?? 0,
    // Android's resizes-content can shrink both heights together. This
    // heuristic only controls safe-area padding, never the viewport size.
    imeOpen: Math.max(win.innerHeight, unfocusedHeight) - height > 80,
  };
}

function bindViewport(viewer, deck, composer, draft, zoom, input) {
  const vv = window.visualViewport;
  const debug = new URLSearchParams(location.search).get('debug') === '1'
    ? document.createElement('pre') : null;
  if (debug) {
    debug.id = 'viewportDebug';
    debug.setAttribute('aria-hidden', 'true');
    viewer.append(debug);
  }
  let baseline, frame, settle;
  function position() {
    const focused = document.activeElement === draft;
    if (!focused) baseline = { width: window.innerWidth, height: window.innerHeight };
    const normal = baseline?.width === window.innerWidth ? baseline.height : 0;
    const layout = viewerLayout(window, normal);
    const px = (name, value) => viewer.style.setProperty(name, value + 'px');
    px('--visual-top', layout.top);
    px('--visual-left', layout.left);
    px('--visual-width', layout.width);
    px('--visual-height', layout.height);
    viewer.classList.toggle('ime-open', layout.imeOpen);
    const bar = deck.hidden ? 0 : deck.getBoundingClientRect().height;
    px('--deck-inset', bar);
    zoom.layoutKeyboard(!deck.hidden, !composer.hidden, input.getAnchor, focused);
    if (debug) {
      const rect = viewer.getBoundingClientRect();
      const barRect = deck.getBoundingClientRect();
      const stageRect = document.getElementById('stage').getBoundingClientRect();
      const n = value => Number.isFinite(value) ? value.toFixed(1) : 'n/a';
      debug.textContent = [
        'vv.height ' + n(vv?.height) + ' offsetTop ' + n(vv?.offsetTop),
        'pageTop ' + n(vv?.pageTop) + ' scrollY ' + n(window.scrollY),
        'innerHeight ' + n(window.innerHeight) + ' bar ' + n(bar),
        'root.height ' + n(rect.height) + ' root.top ' + n(rect.top),
        'root.bottom ' + n(rect.bottom) + ' bar.bottom ' + n(barRect.bottom),
        'stage.bottom ' + n(stageRect.bottom) + ' bar.top ' + n(barRect.top),
      ].join('\n');
    }
  }
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      position();
    });
  }
  // WebKit may finish its focus scroll after the last resize notification.
  function resync() {
    schedule();
    clearTimeout(settle);
    settle = setTimeout(schedule, 400);
  }
  new ResizeObserver(position).observe(deck);
  for (const target of [window, vv]) {
    target?.addEventListener('resize', resync);
    target?.addEventListener('scroll', schedule, { passive: true });
    target?.addEventListener('scrollend', schedule);
  }
  window.addEventListener('orientationchange', resync);
  window.addEventListener('pageshow', resync);
  draft.addEventListener('focus', resync);
  draft.addEventListener('blur', resync);
  // Touch input prevents the browser's default focusing behavior on stage.
  viewer.addEventListener('pointerdown', event => {
    if (document.activeElement === draft && !deck.contains(event.target)) draft.blur();
  }, true);
  return position;
}

// Own the draft independently of physical key presses. A late receipt after
// reconnect must never clear edits in a new session.
export function draftAction(draft, input, refresh) {
  let composing = false, sending = false, committed = draft.value;
  let delivery = '', session = 0, revision = 0, lastSubmit = -Infinity;
  function edit(event) {
    if (event.type === 'compositionend') composing = false;
    else if (event.type.startsWith('composition') || event.isComposing) composing = true;
    if (!composing) committed = draft.value;
    revision++;
    if (!sending) delivery = '';
    refresh();
  }
  function cancelComposition() {
    if (!composing) return;
    // Some keyboards abandon a candidate without firing compositionend.
    draft.value = committed;
    composing = false;
    delivery = '';
    refresh();
  }
  function state(features) {
    const hasText = !!draft.value;
    const supported = hasText || composing ? features?.text : features?.keys;
    return {
      hasText, composing, delivery,
      disabled: sending || !supported,
    };
  }
  async function activate(features, startedComposing = false) {
    if (state(features).disabled) return;
    if (composing || startedComposing) {
      delivery = t('keyboard.finishComposition');
      refresh();
      return;
    }
    const value = draft.value;
    if (!value) {
      // A fast ack can turn the second half of a double tap into remote Enter.
      if (performance.now() - lastSubmit < 300) return;
      input.pressKey('Enter');
      input.releaseKey('Enter');
      return;
    }
    const owner = session, editAtSend = revision;
    lastSubmit = performance.now();
    sending = true;
    input.releaseAll();
    delivery = t('keyboard.sending');
    refresh();
    try {
      await input.sendText(value);
      if (owner !== session) return;
      if (!composing && revision === editAtSend && draft.value === value) committed = draft.value = '';
      delivery = t('keyboard.sent');
    } catch (error) {
      if (owner === session) delivery = error.message;
    } finally {
      if (owner === session) {
        sending = false;
        refresh();
      }
    }
  }
  function disconnect() {
    session++;
    if (sending) delivery = 'Disconnected. Check for partial text.';
    if (composing) draft.value = committed;
    composing = sending = false;
  }
  return { state, activate, edit, cancelComposition, disconnect };
}

export function installKeyboard({ input, zoom, getHost, closePanel }) {
  const viewer = document.getElementById('viewer');
  const deck = document.getElementById('keyboardDeck');
  const grid = document.getElementById('physicalKeys');
  const toggle = document.getElementById('keyboardSwitch');
  const status = document.getElementById('keyboardStatus');
  const composer = document.getElementById('composer');
  const draft = document.getElementById('localDraft');
  const enter = document.getElementById('draftEnter');
  const back = document.getElementById('returnToKeys');
  const visibleKey = 'tailremote.keyboard.visible';
  let features, fn = false;
  const action = draftAction(draft, input, refresh);
  const position = bindViewport(viewer, deck, composer, draft, zoom, input);

  function modifiers() {
    for (const key of grid.querySelectorAll('[data-code][aria-pressed]')) {
      key.setAttribute('aria-pressed', String(input.hasModifier(key.dataset.code)));
    }
  }
  input.onModifiersChange = modifiers;
  bindKeys(deck, input);

  function render() {
    grid.replaceChildren();
    for (const { name, x, y, width, height } of keyboardLayout(fn)) {
      const key = document.createElement('button');
      key.type = 'button';
      key.style.gridColumn = (2 * x + 1) + ' / span ' + (2 * width);
      key.style.gridRow = (y + 1) + ' / span ' + height;
      drawKey(key, name, getHost()?.platform);
      if (name === 'Fn') {
        key.dataset.action = 'fn';
        key.setAttribute('aria-pressed', String(fn));
        key.onclick = () => {
          input.releaseAll();
          fn = !fn;
          render();
        };
      } else if (name === 'Compose') {
        key.dataset.action = 'compose';
        key.disabled = !features?.text;
        key.onclick = () => switchMode(true);
      } else {
        key.dataset.code = name;
        if (/^(Shift|Control|Meta|Alt)/.test(name)) key.setAttribute('aria-pressed', 'false');
        key.disabled = !features?.keys;
      }
      grid.append(key);
    }
    modifiers();
    refresh();
    position();
  }

  function refresh() {
    const missing = [];
    if (!features?.keys) missing.push(t('keyboard.noKeys'));
    if (!features?.text) missing.push(t('keyboard.noText'));
    const { delivery, hasText, disabled, composing } = action.state(features);
    status.textContent = [composer.hidden ? '' : delivery, ...missing].filter(Boolean).join(' · ');
    status.hidden = !status.textContent;
    draft.disabled = !features?.text;
    enter.disabled = disabled;
    enter.classList.toggle('has-draft', hasText);
    enter.title = composing ? t('keyboard.finishComposition')
      : hasText ? t('keyboard.compose') : t('keyboard.remote') + ' Enter';
    enter.setAttribute('aria-label', enter.title);
    for (const key of composer.querySelectorAll('[data-code]')) key.disabled = !features?.keys;
    // ResizeObserver picks up status height changes without forcing layout on every edit.
  }

  function switchMode(text) {
    input.releaseAll();
    if (!text) draft.blur();
    composer.hidden = !text;
    grid.hidden = text;
    if (text) {
      refresh();
      position();
      // iOS requires focus in the original user activation.
      draft.focus({ preventScroll: true });
    } else {
      input.focusStage();
      render();
    }
  }

  back.append(toggle.querySelector('svg').cloneNode(true));
  back.onclick = () => switchMode(false);
  for (const key of composer.querySelectorAll('[data-code]')) {
    drawKey(key, key.dataset.code);
    key.title = t('keyboard.remote') + ' ' + key.title;
    key.setAttribute('aria-label', key.title);
  }
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input'])
    draft.addEventListener(type, action.edit);
  draft.addEventListener('blur', action.cancelComposition);
  let startedComposing = false;
  enter.onpointerdown = () => { startedComposing = action.state(features).composing; };
  enter.onpointercancel = () => { startedComposing = false; };
  enter.onclick = () => {
    // WebKit can finalize the candidate between pointerdown and click.
    const duringComposition = startedComposing;
    startedComposing = false;
    action.activate(features, duringComposition);
  };

  function show(visible) {
    input.releaseAll();
    deck.hidden = !visible;
    toggle.setAttribute('aria-pressed', String(visible));
    if (visible) render();
    else {
      draft.blur();
      composer.hidden = true;
      grid.hidden = false;
      position();
    }
  }
  input.onCapabilitiesChange(next => {
    features = next;
    if (!next) action.disconnect();
    if (!deck.hidden) {
      input.releaseAll();
      render();
    }
  });
  onLanguageChange(() => {
    if (!deck.hidden) {
      input.releaseAll();
      render();
    }
  });
  floatingSwitch(toggle, () => {
    closePanel();
    show(deck.hidden);
    input.focusStage();
    try { localStorage.setItem(visibleKey, deck.hidden ? '0' : '1'); } catch {}
  });
  let visible = false;
  try { visible = localStorage.getItem(visibleKey) === '1'; } catch {}
  show(visible);
}
