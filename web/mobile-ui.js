import { t } from './i18n.js';

const $ = (id) => document.getElementById(id);

export function installMobileUI({
  touchViewer,
  input,
  getPrefs,
  save,
}) {
  if (!touchViewer) return { refreshTouchMode() {} };
  const mouseButton = $('mouseButton');
  let features;
  let loggedMouse = false;
  function refreshTouchMode() {
    const prefs = getPrefs();
    if (!prefs) return;
    const mouse = prefs.touch === 'mouse' || input.effectiveMode() === 'secure';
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
      const direct = features?.nativeTouch || ['secure-desktop', 'desktop-unavailable', 'mouse-unavailable'].includes(features?.touchReason);
      if (!direct && !window.confirm('Native touch unavailable. Use mouse emulation? Swiping will drag with the left mouse button.')) return;
      prefs.touch = direct ? 'direct' : 'mouse';
    } else prefs.touch = 'trackpad';
    save();
    refreshTouchMode();
  };

  input.onCapabilitiesChange(next => {
    features = next;
    refreshTouchMode();
  });
  return { refreshTouchMode };
}
