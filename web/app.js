import { videoOffer, hasAv1Main } from './codec.js';
import { av1Rate, videoPolicy } from './video-quality.js';
import { running } from './build.js';
import { verifyViewer, watchViewer } from './version.js';
import { api } from './api.js';
import { viewerMatchTarget } from './display-mode.js';
import { initLanguage, onLanguageChange, t } from './i18n.js';
import { createZoom, createDesktopView } from './zoom.js';
import { touchDeadZone } from './input-touch.js';
import { installTouchDebug } from './touch-debug.js';
import { installInput } from './input.js';
import { installTransfer } from './transfer.js';
import { installKeyboard } from './keyboard.js';
import { installMobileUI } from './mobile-ui.js';
import { installPanels } from './panels.js';
import {
  $,
  initOverlay,
  refreshHud,
  resetWeakNetworkDetector,
  showAuth,
  showConnection,
} from './overlay.js';
import {
  claimTab,
  clearConnectOverlay,
  connect,
  current,
  initSession,
  lastConnState,
  lastIceState,
  lastRtcStats,
  recordRtcStats,
  resetHevcAutoFallback,
  resetStartupRecovery,
  retireOnPageHide,
  setSuppressAutoReconnect,
  snapshotRtcStats,
  stopSession,
} from './session.js';

function measureViewerHz() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (hz) => {
      if (done) return;
      done = true;
      resolve(hz);
    };
    const fallback = setTimeout(() => finish(60), 400);
    const deltas = [];
    let last = 0;
    const step = (now) => {
      if (done) return;
      if (last) deltas.push(now - last);
      last = now;
      if (deltas.length < 14) {
        requestAnimationFrame(step);
        return;
      }
      clearTimeout(fallback);
      deltas.sort((a, b) => a - b);
      const median = deltas[Math.floor(deltas.length / 2)];
      const hz = median > 0 ? 1000 / median : 60;
      finish(hz >= 110 ? 120 : hz >= 82 ? 90 : 60);
    };
    requestAnimationFrame(step);
  });
}

const DEFAULTS = {
  codec: 'H264',
  dataSaver: false,
  videoQuality: 'auto',
  audio: true,
  touch: 'trackpad',
  dragHoldMs: 350,
  tapDrag: true,
  secureMouse: true,
  view: 'fit',
  verticalAlignment: 'center',
  hud: false,
};

startViewer();

function startViewer() {
  initLanguage();
  if (!verifyViewer(running)) return;
  document.body.classList.add('view-mode');
  $('viewer').hidden = false;
  const video = $('screen');
  // Touch screens can have a fine primary pointer, including a paired mouse.
  const touchCapable = navigator.maxTouchPoints > 0;
  const touchViewer =
    matchMedia('(pointer: coarse)').matches ||
    (touchCapable && matchMedia('(max-width: 1024px)').matches && !matchMedia('(pointer: fine)').matches);
  const phoneViewer = touchViewer && Math.min(screen.width, screen.height) < 600;
  document.body.classList.toggle('touch-mode', touchViewer);
  const stage = $('stage');
  const toolbar = $('toolbar');
  const panel = $('panel');
  let host, display, prefs, input, panels, transfer;
  let hideTimer;
  let viewerHz = 60;
  let selectionGeneration = 0;

  const getHost = () => host;
  const getDisplay = () => display;
  const syncCursorBaked = () => {
    stage.classList.toggle('cursor-baked', !touchViewer && Boolean(display?.cursorBaked));
  };
  const setDisplay = (next) => {
    display = next;
    syncCursorBaked();
  };
  const getPrefs = () => prefs;
  const getCurrent = () => current;
  const beginSelection = () => ++selectionGeneration;
  const getSelectionGeneration = () => selectionGeneration;
  const isSelectionCurrent = (generation) => generation === selectionGeneration;

  function availableFps() {
    const rawHost = Number(display?.refreshRate) || 60;
    const hostHz = rawHost >= 110 ? 120 : rawHost >= 82 ? 90 : 60;
    const cap = Math.min(hostHz, viewerHz);
    return [30, 60, 90, 120].filter((f) => f <= cap);
  }
  function streamMode(p = prefs) {
    const policy = videoPolicy(p, availableFps().at(-1), display);
    if (host?.platform !== 'windows' && !p?.dataSaver) policy.maxBitrateMbps = null;
    return policy;
  }

  const viewerHzReady = measureViewerHz().then((hz) => {
    viewerHz = hz;
    if (display && prefs && !prefs.dataSaver) {
      const nextFps = streamMode(prefs).fps;
      if (nextFps > prefs.fps) {
        prefs.fps = nextFps;
        refreshBadges();
        if (current?.id && current.pc?.connectionState === 'connected') {
          api('/api/sessions/' + encodeURIComponent(current.id) + '/stream', 'POST', {
            fps: nextFps,
            updateBitrate: true,
            maxBitrateMbps: streamMode(prefs).maxBitrateMbps,
          }).catch(() => {});
        }
      }
    }
    return hz;
  });

  const prefKey = () => 'tailremote.display.' + display.id;
  function save() {
    if (!display || !prefs) return;
    try {
      localStorage.setItem(prefKey(), JSON.stringify(prefs));
    } catch {}
  }
  const setLabel = (id, text) => {
    const el = $(id);
    const label = el.querySelector('.btnLabel');
    if (label) label.textContent = text;
    else el.textContent = text;
  };

  function refreshBadges() {
    if (!display || !prefs) return;
    const isWin = host?.platform === 'windows';
    const target = viewerMatchTarget(host?.platform);
    const curW = isWin ? (display.pixelWidth || display.width) : display.width;
    const curH = isWin ? (display.pixelHeight || display.height) : display.height;
    const mismatch = !phoneViewer && (curW !== target.width || curH !== target.height);
    $('displayMismatchDot').hidden = !mismatch;
    setLabel('qualityButton', prefs.dataSaver ? t('panel.dataSaver') : prefs.fps + ' fps');
    $('qualityButton').title = t('toolbar.streamTitle');
  }

  function refreshSound() {
    if (!prefs) return;
    const active = prefs.audio && !video.muted;
    setLabel('sound', t('toolbar.sound'));
    $('sound').setAttribute('aria-pressed', String(active));
    $('sound').title = active ? t('toolbar.mute') : t('toolbar.unmute');
  }

  $('sound').onclick = async () => {
    const session = current;
    if (!prefs || !session?.id) return;
    const enable = !(prefs.audio && !video.muted);
    prefs.audio = enable;
    save();
    video.muted = !enable;
    refreshSound();
    if (!enable) return;
    const sound = $('sound');
    sound.title = t('toolbar.sound');
    const playing = video.play().then(() => null, (error) => error);
    try {
      if (!session.audio) {
        sound.disabled = true;
        session.pc.addTransceiver('audio', { direction: 'recvonly' });
        await session.pc.setLocalDescription(await session.pc.createOffer());
        const answer = await api('/api/sessions/' + encodeURIComponent(session.id) + '/audio', 'POST', {
          sdp: videoOffer(session.pc.localDescription.sdp, session.codec, session.av1LevelIdx),
        });
        if (current !== session) return;
        if (session.codec === 'AV1' && !hasAv1Main(answer.sdp)) throw new Error('AV1 unavailable');
        await session.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        session.audio = true;
      }
      const playbackError = await playing;
      if (playbackError) throw playbackError;
    } catch (error) {
      if (current !== session) return;
      video.muted = true;
      prefs.audio = false;
      save();
      refreshSound();
      sound.title = error.message;
    } finally {
      if (current === session) sound.disabled = false;
    }
  };

  // Hide the toolbar fullscreen toggle in macOS standalone --app= windows; keep it on Windows.
  const isMacClient = /Mac/i.test(navigator.platform || navigator.userAgent) && !/iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isMacStandalone = () =>
    isMacClient &&
    window.matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)').matches;
  const isOsFullscreen = () =>
    !document.fullscreenElement &&
    (window.matchMedia('(display-mode: fullscreen)').matches ||
      (window.innerWidth >= screen.width - 2 && window.innerHeight >= screen.availHeight - 2));
  const syncFullscreenButton = () => {
    const active = Boolean(document.fullscreenElement);
    const hideFull = !document.fullscreenEnabled || isMacStandalone() || (!active && isOsFullscreen());
    setLabel('full', active ? t('toolbar.exitFullscreen') : t('toolbar.fullscreen'));
    $('full').dataset.fullscreen = String(active);
    $('full').hidden = hideFull;
    const prev = $('full').previousElementSibling;
    if (prev?.classList.contains('divider')) prev.hidden = hideFull;
  };
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    syncFullscreenButton();
    refreshBadges();
    if (active) navigator.keyboard?.lock?.(['Escape']).catch(() => {});
    else navigator.keyboard?.unlock?.();
  });
  window.addEventListener('resize', () => {
    syncFullscreenButton();
    refreshBadges();
  });
  syncFullscreenButton();
  $('full').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (!isMacStandalone() && !isOsFullscreen()) await $('viewer').requestFullscreen();
    stage.focus({ preventScroll: true });
  };

  let hasPlayedFirstFrame = false;
  let initialHideUntil = 0;
  let toolbarPinned = localStorage.getItem('tailremote.pinBar') === '1';
  function refreshPin() {
    const btn = $('pinBarButton');
    btn.setAttribute('aria-pressed', String(toolbarPinned));
    btn.title = toolbarPinned ? t('toolbar.unpinTitle') : t('toolbar.pinTitle');
    if (toolbarPinned) {
      clearTimeout(hideTimer);
      toolbar.classList.remove('collapsed');
      $('revealBar').classList.remove('visible');
    } else {
      scheduleHide();
    }
  }
  $('pinBarButton').onclick = () => {
    toolbarPinned = !toolbarPinned;
    localStorage.setItem('tailremote.pinBar', toolbarPinned ? '1' : '0');
    refreshPin();
  };
  function reveal(delay = 2400) {
    toolbar.classList.remove('collapsed');
    $('revealBar').classList.remove('visible');
    scheduleHide(delay);
  }
  function collapse() {
    clearTimeout(hideTimer);
    if (!hasPlayedFirstFrame || toolbarPinned || panel.open || !$('connection').hidden) return;
    toolbar.classList.add('collapsed');
    $('revealBar').classList.add('visible');
  }
  function scheduleHide(delay = 2400) {
    clearTimeout(hideTimer);
    if (!hasPlayedFirstFrame || toolbarPinned || panel.open || !$('connection').hidden) return;
    const baseMs = typeof delay === 'number' ? delay : 2400;
    const waitMs = Math.max(baseMs, initialHideUntil - performance.now());
    hideTimer = setTimeout(() => {
      if (toolbarPinned || (!touchViewer && toolbar.matches(':focus-within')) || panel.open) return;
      collapse();
    }, waitMs);
  }
  refreshPin();

  async function load() {
    const generation = beginSelection();
    panels?.closePanel();
    stopSession();
    display = null;
    syncCursorBaked();
    prefs = null;
    setSuppressAutoReconnect(true);
    try {
      const status = await api('/api/status');
      if (!isSelectionCurrent(generation)) return;
      host = status;
      reportHost(host.update);
      if (host.sameDevice) {
        showConnection(t('conn.sameDevice'), true);
        $('reconnect').hidden = true;
        return;
      }
      const routeID =
        location.pathname.split('/')[1] === 'display'
          ? decodeURIComponent(location.pathname.split('/')[2] || '')
          : null;
      const id = routeID ?? localStorage.getItem('tailremote.lastDisplay');
      let next = host.displays.find((d) => d.id === id);
      const fellBackFromRoute = Boolean(routeID && !next);
      next ??= host.displays.find((d) => d.primary) || host.displays[0];
      if (!host.screenRecording && host.platform === 'macos')
        throw new Error(t('conn.needScreenPerm'));
      if (!next) {
        showConnection(t('conn.noDisplay'), true);
        $('addVirtualButton').hidden = host.virtualDisplays === false;
        return;
      }
      if (fellBackFromRoute) {
        history.replaceState(null, '', '/display/' + encodeURIComponent(next.id));
      }
      await selectDisplay(next, false, generation);
    } catch (error) {
      if (!isSelectionCurrent(generation)) return;
      if (error.status === 401 || error.authRequired) {
        showAuth();
        return;
      }
      const isPrereq = error.message === t('conn.needScreenPerm') || error.message === t('conn.displayGone');
      if (isPrereq) showConnection(error.message, true);
      else showConnection(t('conn.failed'), true, { context: 'Web Viewer status', error: error.message || String(error) });
    }
  }

  async function selectDisplay(next, push, generation = beginSelection(), matchViewer = true) {
    if (!isSelectionCurrent(generation)) return;
    await viewerHzReady;
    if (!isSelectionCurrent(generation)) return;
    if (next.isVirtual && matchViewer && !phoneViewer) {
      const isWin = host.platform === 'windows';
      const target = viewerMatchTarget(host.platform);
      const curW = isWin ? (next.pixelWidth || next.width) : next.width;
      const curH = isWin ? (next.pixelHeight || next.height) : next.height;
      const curHiDPI = !isWin && (next.pixelWidth || next.width) > next.width;
      if (curW !== target.width || curH !== target.height || curHiDPI !== target.hiDPI) {
        try {
          next = await api('/api/displays/' + encodeURIComponent(next.id) + '/mode', 'POST', target);
        } catch {
          // Keep current virtual mode if the host cannot apply this geometry.
        }
      }
    }
    if (!isSelectionCurrent(generation)) return;
    const prevSession = current;
    const prevCodec = prefs?.codec;
    input.releaseAll();
    display = next;
    syncCursorBaked();
    let saved = {};
    try {
      const parsed = JSON.parse(localStorage.getItem(prefKey()) || '{}');
      if (parsed && typeof parsed === 'object') saved = parsed;
    } catch {}
    prefs = Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, saved[key] ?? value]));
    prefs.secureMouse = saved.secureMouse !== false;
    prefs.touchDeadZone = touchDeadZone(saved.touchDeadZone);
    if (saved.dataSaver === undefined) {
      const oldBitrate = String(saved.maxBitrate ?? '');
      prefs.dataSaver = oldBitrate === '1' || oldBitrate === '6' || (typeof saved.fps === 'number' && saved.fps <= 30);
    } else {
      prefs.dataSaver = Boolean(prefs.dataSaver);
    }
    prefs.codec = host.platform === 'windows' && saved.codec === 'AV1' ? 'AV1' : 'H264';
    prefs.av1Fps = av1Rate(saved.av1Fps);
    prefs.videoQuality = streamMode(prefs).videoQuality;
    prefs.fps = streamMode(prefs).fps;

    localStorage.setItem('tailremote.lastDisplay', display.id);
    const path = '/display/' + encodeURIComponent(display.id);
    if (push) history.pushState(null, '', path);
    else if (location.pathname !== path) history.replaceState(null, '', path);
    document.title =
      host.displays.length > 1
        ? host.name + ' · ' + display.name + ' · TailRemote Touch'
        : host.name + ' · TailRemote Touch';
    if (!touchViewer) zoom.setViewMode(prefs.view);
    if (touchCapable) zoom.setVerticalAlignment(prefs.verticalAlignment);
    setLabel('displayButton', display.name);
    $('displayButton').title = t('toolbar.displayTitle');
    refreshBadges();
    refreshTouchMode();
    refreshSound();
    resetWeakNetworkDetector();
    refreshHud();
    if (
      prevSession?.id &&
      current === prevSession &&
      prevSession.pc?.connectionState === 'connected' &&
      prevCodec === prefs.codec &&
      // Re-probe the decoder at the new size/rate with the first-frame watchdog.
      !(prefs.codec === 'AV1' && (prefs.fps !== 30 || prevSession.requestedFps !== 30)) &&
      !(prefs.audio && !prevSession.audio)
    ) {
      try {
        while (prevSession.switching) {
          await prevSession.switching;
          if (!isSelectionCurrent(generation) || current !== prevSession) return;
        }
        const mode = streamMode(prefs);
        const switchReq = api('/api/sessions/' + encodeURIComponent(prevSession.id) + '/display', 'POST', {
          displayId: display.id,
          fps: mode.fps,
          ...(host.platform === 'windows' && { videoQuality: mode.videoQuality }),
          maxBitrateMbps: mode.maxBitrateMbps,
          updateBitrate: true,
          showCursor: false,
        });
        prevSession.switching = switchReq.catch(() => {});
        try {
          await switchReq;
        } finally {
          if (prevSession.switching) prevSession.switching = null;
        }
        if (!isSelectionCurrent(generation) || current !== prevSession) return;
        claimTab(display.id);
        prevSession.applyAudio?.();
        prevSession.sendRaw?.('request-keyframe');
        return;
      } catch {
        if (!isSelectionCurrent(generation)) return;
      }
    }
    stopSession();
    await connect();
  }

  function createDisplayConfigHandler(session) {
    return async () => {
      if (current !== session) return;
      const gen = selectionGeneration;
      try {
        const status = await api('/api/status');
        if (current !== session || !isSelectionCurrent(gen)) return;
        host = status;
        const next = display ? status.displays.find((d) => d.id === display.id) : null;
        if (next) {
          await selectDisplay(next, false, beginSelection(), false);
        } else {
          const fallback = status.displays.find((d) => d.primary) || status.displays[0];
          if (fallback) {
            history.replaceState(null, '', '/display/' + encodeURIComponent(fallback.id));
            await selectDisplay(fallback, false, beginSelection(), false);
          } else {
            panels?.closePanel();
            stopSession();
            display = null;
            syncCursorBaked();
            prefs = null;
            setSuppressAutoReconnect(true);
            showConnection(t('conn.noDisplay'), true);
            $('addVirtualButton').hidden = status.virtualDisplays === false;
          }
        }
      } catch (err) {
        if (current === session && isSelectionCurrent(gen)) {
          showConnection(t('conn.failed'), true, { context: 'Display refresh', error: err.message || String(err) });
        }
      }
    };
  }

  // Display selection may replace the URL before the offer is sent.
  const debugVideo = new URLSearchParams(location.search).get('debug') === '1';
  initOverlay({
    debugVideo,
    getZoom: () => zoom,
    streamMode,
    getHost,
    getPrefs,
    getPanels: () => panels,
    getTransfer: () => transfer,
    getCurrent,
    getConnStates: () => ({ ice: lastIceState, conn: lastConnState }),
    getRtcStats: () => lastRtcStats,
    refreshRtcStats: () => snapshotRtcStats(),
    recordRtcStats,
    clearConnectOverlay: () => clearConnectOverlay(),
    reveal,
    load,
  });
  const touchDebug = installTouchDebug(stage, running);
  initSession({
    onAv1Fallback(reason) {
      prefs.codec = 'H264';
      prefs.fps = streamMode(prefs).fps;
      save();
      refreshBadges();
      transfer?.showToast('AV1 → H.264 · ' + reason, 10000);
    },
    debugVideo,
    touchViewer,
    touchDebug,
    getHost,
    getDisplay,
    getPrefs,
    refreshSound,
    scheduleHide,
    onFirstFrame: () => {
      if (!hasPlayedFirstFrame) {
        hasPlayedFirstFrame = true;
        initialHideUntil = performance.now() + 2800;
        reveal(2800);
      } else {
        scheduleHide();
      }
    },
    onDisplayChange: createDisplayConfigHandler,
    getInput: () => input,
    getTransfer: () => transfer,
  });

  $('revealBar').onclick = () => reveal();
  $('switchDirection').onclick = () => connect(true);
  $('keepDirection').onclick = () => showConnection(t('conn.kept'), true);
  $('reconnect').onclick = load;
  $('fallbackH264Button').onclick = () => {
    if (!display || !prefs) return;
    resetStartupRecovery();
    resetHevcAutoFallback();
    prefs.codec = 'H264';
    prefs.dataSaver = true;
    prefs.fps = streamMode(prefs).fps;
    save();
    refreshBadges();
    connect();
  };
  $('addVirtualButton').onclick = async () => {
    const button = $('addVirtualButton');
    button.disabled = true;
    const generation = beginSelection();
    try {
      const created = await api('/api/displays', 'POST', viewerMatchTarget(host?.platform));
      await selectDisplay(created, true, generation);
    } catch (error) {
      if (!isSelectionCurrent(generation)) return;
      if (error.code === 'vdd-not-installed') showConnection(error.message, true);
      else showConnection(t('conn.failed'), true, { context: 'Add virtual display', error: error.message || String(error) });
      button.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  toolbar.onpointerenter = () => clearTimeout(hideTimer);
  toolbar.onpointerleave = () => scheduleHide();
  toolbar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.open) {
      e.preventDefault();
      stage.focus({ preventScroll: true });
      collapse();
    }
  });
  stage.addEventListener('pointerdown', () => {
    if (!toolbar.classList.contains('collapsed') && !panel.open) collapse();
  });

  const zoom = touchViewer ? createZoom(stage, video, touchCapable) : createDesktopView(stage, video, $('desktopExtent'), () => (
    display && display.width > 0 ? display.pixelWidth / display.width : devicePixelRatio
  ), touchCapable);
  transfer = installTransfer({
    stage,
    zoom,
    getCurrent,
    getDisplay,
    getHostName: () => host?.name || 'host',
  });
  input = installInput({
    zoom,
    touchViewer,
    stage,
    touchCursor: $('touchCursor'),
    touchDebug,
    getPrefs,
    mode: () => prefs?.touch || 'trackpad',
    getProtocol: () => current?.protocol,
    getHost,
    send: (data) => current?.sendInput(data) ?? false,
    cancelPending: () => current?.sendInput.cancelPending?.(),
    onBeforePaste: transfer.syncClipboardBeforePaste,
    onRemoteClipboardAction: transfer.noteRemoteClipboardAction,
  });
  panels = installPanels({
    refreshTouchMode: () => refreshTouchMode(),
    panel,
    toolbar,
    stage,
    zoom,
    touchViewer,
    phoneViewer,
    touchCapable,
    input,
    getHost,
    setHost: (next) => { host = next; },
    getDisplay,
    setDisplay,
    getPrefs,
    getCurrent,
    save,
    streamMode,
    selectDisplay,
    beginSelection,
    getSelectionGeneration,
    isSelectionCurrent,
    connect,
    load,
    refreshBadges,
    refreshHud,
    scheduleHide,
    clearHideTimer: () => clearTimeout(hideTimer),
    showToast: (msg, ms) => transfer.showToast(msg, ms),
  });
  const reportHost = watchViewer(running, message => transfer.showToast(message, 8000), () => {
    input.releaseAll();
    panels.closePanel();
  });
  installKeyboard({ input, zoom, getHost, closePanel: panels.closePanel });
  const { refreshTouchMode } = installMobileUI({ touchViewer, input, getPrefs, save });

  window.addEventListener('popstate', load);
  window.addEventListener('pagehide', () => {
    beginSelection();
    retireOnPageHide();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) load();
  });
  onLanguageChange(() => {
    if (display) {
      setLabel('displayButton', display.name);
      $('displayButton').title = t('toolbar.displayTitle');
    }
    refreshBadges();
    if (prefs) refreshSound();
    refreshPin();
    refreshTouchMode();
    const activeFS = Boolean(document.fullscreenElement);
    setLabel('full', activeFS ? t('toolbar.exitFullscreen') : t('toolbar.fullscreen'));
    if (panel.open) panels.closePanel();
  });
  load();
}
