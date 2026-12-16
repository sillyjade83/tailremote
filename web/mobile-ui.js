import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

function el(tag, text, css) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (css) n.className = css;
  return n;
}

export function keyboardRows(fn, platform) {
  const meta = platform === 'windows' ? 'Win' : platform === 'linux' ? 'Super' : '⌘';
  const mods = [
    ['ControlLeft', 'Ctrl', 1.5], ['MetaLeft', meta, 1.5], ['AltLeft', 'Alt', 1.5],
    ['Space', '␣', 5], ['AltRight', 'Alt', 1.5], ['MetaRight', meta, 1.5],
    ['ContextMenu', '☰'], ['ControlRight', 'Ctrl', 1.5],
  ];
  const letters = str => [...str].map(c => ['Key' + c, c]);
  const digits = (str, prefix) => [...str].map(c => [prefix + c, c]);
  if (!fn) return [
    [['Backquote', '`'], ...digits('1234567890', 'Digit'), ['Minus', '-'], ['Equal', '='], ['Backspace', '⌫', 1.5]],
    [['Tab', '↹', 1.5], ...letters('QWERTYUIOP'), ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\']],
    [['CapsLock', 'Caps', 1.8], ...letters('ASDFGHJKL'), ['Semicolon', ';'], ['Quote', "'"], ['Enter', '↵', 1.8]],
    [['ShiftLeft', '⇧', 2], ...letters('ZXCVBNM'), ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['ShiftRight', '⇧', 2]],
    [['Escape', 'Esc', 1.4], ...mods],
  ];
  const functions = first => Array.from({ length: 4 }, (_, i) => ['F' + (first + i), 'F' + (first + i)]);
  const pad = str => digits(str, 'Numpad');
  return [
    [['Escape', 'Esc'], ...functions(1), ['NumLock', 'Num'], ['NumpadDivide', '/'], ['NumpadMultiply', '×'],
      ['NumpadSubtract', '−'], ['Insert', 'Ins'], ['Home', 'Home', 1.6], ['PageUp', 'PgUp', 1.5], ['Backspace', '⌫']],
    [['Tab', '↹'], ...functions(5), ...pad('789'), ['NumpadAdd', '+'], ['Delete', 'Del'], ['End', 'End', 1.6],
      ['PageDown', 'PgDn', 1.5], ['Enter', '↵']],
    [...functions(9), ...pad('456'), ['NumpadEnter', 'Num ↵', 2], ['ArrowUp', '↑', 2], ['Pause', 'Pause', 2]],
    [['ShiftLeft', '⇧'], ['PrintScreen', 'PrtSc', 1.6], ['ScrollLock', 'ScrLk', 1.6], ...pad('1230'),
      ['NumpadDecimal', '.'], ['ArrowLeft', '←'], ['ArrowDown', '↓'], ['ArrowRight', '→'], ['ShiftRight', '⇧']],
    mods,
  ];
}

export function installMobileUI({
  touchViewer,
  zoom,
  input,
  getHost,
  getPrefs,
  save,
  closePanel,
}) {
  if (!touchViewer) return { refreshTouchMode() {} };
  const mouseButton = $('mouseButton');
  const keyboardButton = $('keyboardButton');
  const keyBar = $('keyBar');
  const softKeyboard = $('softKeyboard');

  let features;
  let loggedMouse = false;
  function refreshTouchMode() {
    const prefs = getPrefs();
    if (!prefs) return;
    const mouse = prefs.touch === 'mouse';
    const trackpad = !mouse && prefs.touch !== 'direct';
    const label = mouse ? 'Mouse emulation' : trackpad ? t('toolbar.trackpad')
      : features?.nativeTouch ? t('toolbar.touch') : 'Touch unavailable';
    mouseButton.setAttribute('aria-pressed', String(trackpad));
    mouseButton.setAttribute('aria-label', label);
    mouseButton.querySelector('.modeLabel').textContent = label;
    if (mouse && !loggedMouse) console.info('[input] Mouse emulation selected. Drag uses the left mouse button.');
    loggedMouse = mouse;
    if (trackpad) input.showCursor();
    else input.syncCursor();
  }

  mouseButton.onclick = () => {
    const prefs = getPrefs();
    if (!prefs) return;
    input.releaseAll();
    if (prefs.touch === 'trackpad') {
      if (!features?.nativeTouch && !window.confirm('Native touch unavailable. Use mouse emulation? Swiping will drag with the left mouse button.')) return;
      prefs.touch = features?.nativeTouch ? 'direct' : 'mouse';
    } else prefs.touch = 'trackpad';
    save();
    refreshTouchMode();
  };

  const layout = $('keyLayout');
  const draft = $('textDraft');
  const send = $('sendDraft');
  const fn = $('fnToggle');
  const textToggle = $('textToggle');
  const secure = $('secureKeys');
  const status = $('inputStatus');
  let composing = false;
  let sending = false;
  let fnActive = false;
  let delivery = '';

  function syncPosition() {
    if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
    const vv = window.visualViewport;
    const offset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    keyBar.style.setProperty('--kb-offset', offset + 'px');
    zoom.setKeyboardInset(keyBar.hidden ? 0 : offset + keyBar.offsetHeight, input.getAnchorClientY());
  }
  window.visualViewport?.addEventListener('resize', syncPosition);
  window.visualViewport?.addEventListener('scroll', syncPosition);
  new ResizeObserver(syncPosition).observe(keyBar);

  function refreshControls() {
    const keys = features?.keys !== false;
    secure.hidden = getHost()?.platform !== 'windows';
    fn.disabled = !keys;
    fn.hidden = !draft.hidden;
    layout.hidden = !draft.hidden || !keys;
    textToggle.textContent = draft.hidden ? 'Send Text' : 'Keys';
    textToggle.disabled = draft.hidden && !features?.text;
    textToggle.setAttribute('aria-pressed', String(!draft.hidden));
    send.disabled = composing || sending || !features?.text || !softKeyboard.value;
    $('draftBackspace').disabled = $('draftEnter').disabled = !keys || sending;
    const missing = [];
    if (!features?.nativeTouch) missing.push('Native touch');
    if (!keys) missing.push('Keys');
    if (!features?.text) missing.push('Send Text');
    status.textContent = delivery || (missing.length ? missing.join(' · ') + ' unavailable' : '');
    status.hidden = !status.textContent;
  }

  function bindKey(button, code) {
    button.dataset.code = code;
    button.setAttribute('aria-label', code);
    let pointer = null;
    button.addEventListener('pointerdown', e => {
      if (pointer !== null || e.button !== 0) return;
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      pointer = e.pointerId;
      input.pressKey(code);
    });
    function end(e) {
      if (pointer !== e.pointerId) return;
      pointer = null;
      input.releaseKey(code, e.type !== 'pointerup');
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, end);
    // Keyboard and accessibility activation have no pointer sequence.
    button.onclick = e => {
      if (e.detail === 0) {
        input.pressKey(code);
        input.releaseKey(code);
      }
    };
  }

  const modButtons = new Map();
  input.onModifiersChange = () => {
    for (const [code, button] of modButtons)
      button.setAttribute('aria-pressed', String(input.hasModifier(code)));
  };
  function buildKeys() {
    layout.replaceChildren();
    modButtons.clear();
    fn.setAttribute('aria-pressed', String(fnActive));
    for (const row of keyboardRows(fnActive, getHost()?.platform)) {
      const line = el('div', null, 'keyRow');
      for (const [code, label, width = 1] of row) {
        const button = el('button', label);
        button.type = 'button';
        button.style.flexGrow = width;
        bindKey(button, code);
        if (/^(Control|Alt|Meta|Shift)/.test(code)) {
          modButtons.set(code, button);
          button.setAttribute('aria-pressed', String(input.hasModifier(code)));
        }
        line.append(button);
      }
      layout.append(line);
    }
  }

  function showKeyboard(visible, text = false) {
    input.releaseAll();
    keyBar.hidden = !visible;
    draft.hidden = !text;
    keyboardButton.setAttribute('aria-pressed', String(visible));
    if (visible && !text) buildKeys();
    refreshControls();
    if (text) softKeyboard.focus({ preventScroll: true });
    else input.focusStage();
    syncPosition();
  }

  input.onCapabilitiesChange = next => {
    features = next;
    if (!next) {
      if (!keyBar.hidden) showKeyboard(false);
      softKeyboard.value = '';
      composing = false;
      delivery = '';
    }
    refreshTouchMode();
    refreshControls();
  };
  keyboardButton.onclick = () => {
    closePanel();
    showKeyboard(keyBar.hidden);
  };
  $('hideKeys').onclick = () => showKeyboard(false);
  secure.onclick = () => input.sendSas();
  fn.onclick = () => {
    input.releaseAll();
    fnActive = !fnActive;
    buildKeys();
  };
  textToggle.onclick = () => showKeyboard(true, draft.hidden);
  bindKey($('draftBackspace'), 'Backspace');
  bindKey($('draftEnter'), 'Enter');
  keyBar.addEventListener('contextmenu', e => {
    if (e.target !== softKeyboard) e.preventDefault();
  });
  for (const type of ['pointerdown', 'mousedown']) {
    keyBar.addEventListener(type, e => {
      if (e.target !== softKeyboard) e.preventDefault();
    });
    keyboardButton.addEventListener(type, e => e.preventDefault());
  }
  softKeyboard.addEventListener('compositionstart', () => {
    composing = true;
    refreshControls();
  });
  softKeyboard.addEventListener('compositionend', () => {
    composing = false;
    refreshControls();
  });
  softKeyboard.addEventListener('input', e => {
    if (e.isComposing) composing = true;
    delivery = '';
    refreshControls();
  });
  softKeyboard.addEventListener('blur', () => {
    if (composing) {
      softKeyboard.value = '';
      composing = false;
      refreshControls();
    }
  });
  send.onclick = async () => {
    if (send.disabled || composing || sending) return;
    const value = softKeyboard.value;
    input.releaseAll();
    sending = true;
    delivery = 'Sending…';
    refreshControls();
    try {
      await input.sendText(value);
      if (softKeyboard.value === value && !composing) softKeyboard.value = '';
      delivery = 'Sent';
    } catch (error) {
      delivery = error.message;
    } finally {
      sending = false;
      refreshControls();
    }
  };
  return { refreshTouchMode };
}
