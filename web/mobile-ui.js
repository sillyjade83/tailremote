import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

function el(tag, text, css) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (css) n.className = css;
  return n;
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
  const mouseButton = $('mouseButton');
  const keyboardButton = $('keyboardButton');
  const keyBar = $('keyBar');
  const softKeyboard = $('softKeyboard');

  let features;
  let loggedMouse = false;
  function refreshTouchMode() {
    const prefs = getPrefs();
    if (!touchViewer || !prefs) return;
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

  input.onCapabilitiesChange = next => {
    features = next;
    refreshTouchMode();
  };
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

  function syncKeyBarPosition() {
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    const vv = window.visualViewport;
    const kbOffset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    keyBar.style.setProperty('--kb-offset', kbOffset + 'px');
    const inset = keyBar.hidden ? 0 : kbOffset + (keyBar.offsetHeight || 44);
    zoom?.setKeyboardInset?.(inset, input.getAnchorClientY?.());
  }
  window.visualViewport?.addEventListener('resize', syncKeyBarPosition);
  window.visualViewport?.addEventListener('scroll', syncKeyBarPosition);

  const modButtons = new Map();
  input.onModifiersChange = () => {
    for (const [code, b] of modButtons) {
      b.setAttribute('aria-pressed', String(input.hasModifier(code)));
    }
  };

  function buildKeyBar() {
    keyBar.replaceChildren();
    modButtons.clear();
    const platform = getHost()?.platform;
    const isWin = platform === 'windows';
    const command = isWin || platform === 'linux' ? 'ControlLeft' : 'MetaLeft';
    const strip = el('div', null, 'keyBarRow');

    function addButton(label, action, name) {
      const button = el('button', label);
      button.type = 'button';
      if (name) button.setAttribute('aria-label', name);
      button.onclick = action;
      strip.append(button);
      return button;
    }

    for (const [code, label] of [
      ['ControlLeft', 'Ctrl'],
      ['AltLeft', command === 'MetaLeft' ? '⌥' : 'Alt'],
      ['ShiftLeft', 'Shift'],
      ['MetaLeft', isWin ? 'Win' : platform === 'linux' ? 'Super' : '⌘'],
    ]) {
      const button = addButton(label, () => input.toggleModifier(code));
      button.setAttribute('aria-pressed', String(input.hasModifier(code)));
      modButtons.set(code, button);
    }
    for (const [code, label] of [
      ['Escape', 'Esc'], ['Tab', 'Tab'], ['Enter', 'Enter'],
      ['Backspace', '⌫'], ['Delete', 'Del'],
      ['ArrowLeft', '←'], ['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowRight', '→'],
    ]) {
      addButton(label, () => input.keyTap(code), code);
    }
    if (isWin) addButton('Ctrl+Alt+Del', () => input.sendSas(), t('panel.sendCad'));
    for (const key of ['C', 'V']) {
      const label = (command === 'MetaLeft' ? '⌘' : 'Ctrl+') + key;
      addButton(label, () => input.keyCombo(command, 'Key' + key));
    }

    const hideBtn = el('button', '⌄', 'keyBarHide');
    hideBtn.type = 'button';
    hideBtn.setAttribute('aria-label', t('keys.hide'));
    hideBtn.onclick = () => input.closeSoftKeyboard();
    keyBar.append(strip, hideBtn);
  }

  // Keep the textarea focused while tapping or scrolling through keys.
  for (const target of [keyBar, keyboardButton]) {
    target.addEventListener('pointerdown', (event) => event.preventDefault());
    target.addEventListener('mousedown', (event) => event.preventDefault());
  }
  softKeyboard.addEventListener('focus', () => {
    if (!touchViewer) return;
    buildKeyBar();
    keyBar.hidden = false;
    keyboardButton.setAttribute('aria-pressed', 'true');
    syncKeyBarPosition();
    setTimeout(syncKeyBarPosition, 120);
  });
  softKeyboard.addEventListener('blur', () => {
    input.clearLatched();
    keyBar.hidden = true;
    keyboardButton.setAttribute('aria-pressed', 'false');
    zoom?.setKeyboardInset?.(0);
  });

  keyboardButton.onclick = () => {
    closePanel();
    if (input.isSoftKeyboardOpen()) input.closeSoftKeyboard();
    else input.openSoftKeyboard();
  };

  return { refreshTouchMode };
}
