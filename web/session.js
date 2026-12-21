import { audioOptions } from './audio.js';
import { videoPolicy } from './video-quality.js';
import { inputProtocol } from './input-protocol.js';
import { createJitterBufferController, setViewerOffer, h264Preferences, av1Available, preferAv1, hasAv1Main, videoOffer } from './codec.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { inputSender } from './input.js';
import {
  $,
  clearSlowConnect,
  resetRemoteCursor,
  setTouchCursorShape,
  showAuth,
  showConnection,
  startSlowConnectDiag,
} from './overlay.js';

const AUTO_RECONNECT_DELAYS = [250, 500, 1000, 2000, 3500, 5000];
const AUTO_RECONNECT_STEADY_DELAY_MS = 5000;
const AUTO_RECONNECT_MAX_MS = 120000;

export function codecName(name) {
  return String(name)
    .replace(/^video\//i, '')
    .replaceAll('.', '')
    .toUpperCase();
}

export function summarizeRtcStats(stats) {
  if (!stats) return null;
  let rxBytes = 0;
  let decFrames = 0;
  let selectedPairId = null;
  let bestPair = null;
  let bestRank = -1;
  const local = new Set();
  const remote = new Set();
  const pairRank = (p) => {
    if (p.selected) return 6;
    if (p.nominated && p.state === 'succeeded') return 5;
    if (p.state === 'succeeded') return 4;
    if (p.nominated) return 3;
    if (p.state === 'in-progress') return 2;
    if (p.state === 'failed') return 1;
    return 0;
  };
  for (const r of stats.values()) {
    if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
      rxBytes = Number(r.bytesReceived || 0);
      decFrames = Number(r.framesDecoded || 0);
    } else if (r.type === 'transport' && r.selectedCandidatePairId) {
      selectedPairId = r.selectedCandidatePairId;
    } else if (r.type === 'candidate-pair') {
      const rank = pairRank(r);
      if (rank > bestRank) {
        bestRank = rank;
        bestPair = r;
      }
    } else if (r.type === 'local-candidate') {
      local.add(`${r.candidateType || '?'}/${r.protocol || '?'}`);
    } else if (r.type === 'remote-candidate') {
      remote.add(`${r.candidateType || '?'}/${r.protocol || '?'}`);
    }
  }
  const pair = (selectedPairId && stats.get?.(selectedPairId)) || bestPair;
  let pairStr = 'none';
  if (pair) {
    const lc = pair.localCandidateId ? stats.get?.(pair.localCandidateId) : null;
    const rc = pair.remoteCandidateId ? stats.get?.(pair.remoteCandidateId) : null;
    const proto = lc?.protocol || rc?.protocol || '?';
    pairStr = `${pair.state || 'unknown'}(${lc?.candidateType || '?'}->${rc?.candidateType || '?'},${proto})`;
  }
  return [
    `rxBytes=${rxBytes}`,
    `decFrames=${decFrames}`,
    `pair=${pairStr}`,
    `local=${local.size ? [...local].join('+') : 'none'}`,
    `remote=${remote.size ? [...remote].join('+') : 'none'}`,
  ].join(', ');
}

export function recordRtcStats(stats, pc = current?.pc) {
  const summary = summarizeRtcStats(stats);
  if (summary && (!current || current.pc === pc)) lastRtcStats = summary;
  return summary;
}

export async function snapshotRtcStats(pc = current?.pc, timeoutMs = 250) {
  if (!pc || pc.connectionState === 'closed') return lastRtcStats;
  let timer;
  try {
    const stats = await Promise.race([
      pc.getStats(),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    return (stats ? recordRtcStats(stats, pc) : null) || lastRtcStats;
  } catch {
    return lastRtcStats;
  } finally {
    clearTimeout(timer);
  }
}

export function isHevcDecodeFailure({
  diagBefore,
  diagAfter,
  keyframeRequested,
  codecPref,
  hostSupportsH264,
  alreadyFellBack,
  streamReady,
} = {}) {
  if (!diagBefore || !diagAfter) return false;
  return (
    codecPref === 'auto' &&
    !alreadyFellBack &&
    hostSupportsH264 === true &&
    keyframeRequested === true &&
    /h265|hevc/i.test(diagAfter.codec || '') &&
    !streamReady &&
    diagAfter.framesDecoded === 0 &&
    Math.max(diagBefore.packetsLost || 0, diagAfter.packetsLost || 0) === 0 &&
    (diagAfter.framesReceived || 0) >= 2 &&
    (diagAfter.packetsReceived || 0) >= 30 &&
    (diagAfter.framesReceived || 0) - (diagBefore.framesReceived || 0) >= 2 &&
    (diagAfter.packetsReceived || 0) - (diagBefore.packetsReceived || 0) >= 15
  );
}

export function createHevcFallbackTracker() {
  let zeroDecodeSessions = 0;
  return {
    reset() {
      zeroDecodeSessions = 0;
    },
    get count() {
      return zeroDecodeSessions;
    },
    record(args) {
      zeroDecodeSessions = isHevcDecodeFailure(args) ? zeroDecodeSessions + 1 : 0;
      return zeroDecodeSessions >= 2;
    },
  };
}

export function tryAv1Compatibility(session, diag) {
  if (session.codec !== 'AV1' || session.av1Retry || !(diag?.packetsReceived > 0) ||
      (diag.framesDecoded != null && diag.framesDecoded !== 0)) return false;
  if (!session.sendRaw('av1-compatibility')) return false;
  session.av1Retry = av1StartupStats(diag);
  return true;
}

export function av1StartupStats(diag) {
  if (!diag) return 'no RTP stats';
  const count = n => Number.isFinite(n) ? n : '?';
  return 'packets ' + count(diag.packetsReceived) + ' lost ' + count(diag.packetsLost)
    + ' frames ' + count(diag.framesReceived) + ' decoded ' + count(diag.framesDecoded)
    + ' keys ' + count(diag.keyFramesDecoded) + ' PLI ' + count(diag.pliCount)
    + ' NACK ' + count(diag.nackCount);
}

export async function readInboundVideoDiag(pc) {
  try {
    const stats = await pc.getStats();
    recordRtcStats(stats, pc);
    for (const report of stats.values()) {
      if (report.type === 'inbound-rtp' && (report.kind === 'video' || report.mediaType === 'video')) {
        const codec = report.codecId ? stats.get?.(report.codecId)?.mimeType || '' : '';
        return {
          framesDecoded: report.framesDecoded,
          framesReceived: report.framesReceived,
          packetsReceived: report.packetsReceived,
          packetsLost: report.packetsLost,
          keyFramesDecoded: report.keyFramesDecoded,
          pliCount: report.pliCount,
          nackCount: report.nackCount,
          codec,
        };
      }
    }
  } catch {}
  return null;
}

export let current;
export let lastIceState = 'none';
export let lastConnState = 'none';
export let lastRtcStats = null;
export let clearConnectOverlay;
export let setSuppressAutoReconnect;
export let resetStartupRecovery;
export let resetHevcAutoFallback;
export let claimTab;
export let stopSession;
export let connect;
export let retireOnPageHide;

export function initSession({
  onAv1Fallback,
  debugVideo,
  touchViewer,
  touchDebug,
  getHost,
  getDisplay,
  getPrefs,
  refreshSound,
  scheduleHide,
  onFirstFrame,
  onDisplayChange,
  getInput,
  getTransfer,
}) {
  const video = $('screen');
  const stage = $('stage');
  const panel = $('panel');
  let version = 0;
  let lastAv1Failure = '';
  let connectOverlayTimer;
  let autoReconnectTimer = null;
  let disconnectTimer = null;
  let autoReconnectAttempts = 0;
  let autoReconnectStartedAt = 0;
  let pendingReconnect = false;
  let suppressAutoReconnect = false;
  let startupRecoveryAttempts = 0;
  let hevcAutoFallback = false;
  const hevcTracker = createHevcFallbackTracker();
  let foregroundWatchdog = null;

  clearConnectOverlay = () => clearTimeout(connectOverlayTimer);
  setSuppressAutoReconnect = (value) => { suppressAutoReconnect = value; };
  resetStartupRecovery = () => {
    startupRecoveryAttempts = 0;
    hevcTracker.reset();
  };
  resetHevcAutoFallback = () => {
    hevcAutoFallback = false;
    hevcTracker.reset();
  };

  function clearAutoReconnect(resetAttempts = false) {
    clearTimeout(autoReconnectTimer);
    autoReconnectTimer = null;
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
    pendingReconnect = false;
    if (resetAttempts) {
      autoReconnectAttempts = 0;
      autoReconnectStartedAt = 0;
    }
  }

  function scheduleAutoReconnect(fallbackMessage) {
    if (suppressAutoReconnect || !getDisplay()) return false;
    clearTimeout(autoReconnectTimer);
    autoReconnectTimer = null;
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
    if (document.visibilityState !== 'visible') {
      pendingReconnect = true;
      return true;
    }
    const now = Date.now();
    if (!autoReconnectStartedAt) autoReconnectStartedAt = now;
    const delay = autoReconnectAttempts < AUTO_RECONNECT_DELAYS.length
      ? AUTO_RECONNECT_DELAYS[autoReconnectAttempts]
      : AUTO_RECONNECT_STEADY_DELAY_MS;
    if (autoReconnectAttempts > 0 && (now - autoReconnectStartedAt) + delay > AUTO_RECONNECT_MAX_MS) {
      clearAutoReconnect(true);
      showConnection(t('conn.lost'), true, {
        context: 'Web Viewer reconnect',
        error: fallbackMessage || 'Auto-reconnect exhausted',
      });
      return false;
    }
    autoReconnectAttempts++;
    const host = getHost();
    showConnection(host?.name ? t('conn.connectingTo', { name: host.name }) : t('conn.connecting'), false);
    autoReconnectTimer = setTimeout(() => {
      autoReconnectTimer = null;
      if (!suppressAutoReconnect && getDisplay()) connect();
    }, delay);
    return true;
  }

  function clearFirstFrameWatchdog(session, resetAttempts = false) {
    if (session?.firstFrameTimer) {
      clearTimeout(session.firstFrameTimer);
      session.firstFrameTimer = null;
    }
    if (resetAttempts) {
      startupRecoveryAttempts = 0;
      hevcTracker.reset();
    }
  }

  function retire(session, pageExit = false) {
    if (!session) return;
    session.stopJb?.();
    clearFirstFrameWatchdog(session, false);
    session.sendInput?.cancelPending?.();
    if (session === current) {
      getInput().releaseAll();
      getInput().setCapabilities(null);
    }
    session.protocol.close();
    session.pc.close();
    if (session.id) {
      const path = '/api/sessions/' + encodeURIComponent(session.id);
      fetch(path, { method: 'DELETE', keepalive: pageExit }).catch(() => {});
    }
  }

  stopSession = () => {
    clearSlowConnect();
    clearAutoReconnect(true);
    clearFirstFrameWatchdog(current, true);
    ++version;
    clearTimeout(connectOverlayTimer);
    retire(current);
    current = null;
    resetRemoteCursor();
    video.srcObject = null;
    $('sound').disabled = true;
  };

  retireOnPageHide = () => {
    ++version;
    retire(current, true);
    current = null;
    resetRemoteCursor();
  };

  const tabId = Math.random().toString(36).slice(2);
  const tabChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('tailremote.sessions') : null;
  claimTab = (displayId) => tabChannel?.postMessage({ type: 'claim', tabId, displayId });
  if (tabChannel) {
    tabChannel.onmessage = ({ data }) => {
      if (!data || data.type !== 'claim' || data.tabId === tabId) return;
      const display = getDisplay();
      if (!display || data.displayId !== display.id || !current) return;
      suppressAutoReconnect = true;
      clearAutoReconnect(true);
      ++version;
      retire(current);
      current = null;
      resetRemoteCursor();
      video.srcObject = null;
      $('sound').disabled = true;
      showConnection(t('conn.activeOtherTab'), true);
    };
  }

  connect = async (switchDirection = false, { retry, test60 = false } = {}) => {
    suppressAutoReconnect = false;
    clearAutoReconnect(false);
    const generation = ++version;
    const hadPicture = Boolean(video.srcObject && video.videoWidth > 0 && $('connection').hidden);
    clearTimeout(connectOverlayTimer);
    retire(current);
    current = null;
    lastRtcStats = null;
    resetRemoteCursor();
    if (!hadPicture) video.srcObject = null;
    $('sound').disabled = true;
    const host = getHost();
    const display = getDisplay();
    const prefs = getPrefs();
    if (!display || !prefs) return;
    if (prefs.codec === 'AV1') {
      lastAv1Failure = '';
      if (!av1Available(host)) {
        lastAv1Failure = 'capabilities';
        onAv1Fallback(lastAv1Failure);
      }
    }
    let av1Stage = '';
    const codec = prefs.codec === 'AV1' ? 'AV1' : 'H264';
    const requestedFps = prefs.fps;
    const av1Trace = codec === 'AV1' ? { retry, test60, probes: [] } : null;
    let attemptFps = retry ? 30 : requestedFps;
    let firstFrameReady = false;
    const retryRate = reason => {
      if (generation !== version || suppressAutoReconnect || codec !== 'AV1' || attemptFps === 30) return false;
      resetStartupRecovery();
      // Preserve the first attempt across just this one guarded reconnect.
      connect(switchDirection, { retry: { ...av1Trace, reason } });
      return true;
    };
    const fallback = reason => {
      if (generation !== version || suppressAutoReconnect || codec !== 'AV1') return;
      if (retryRate(reason)) return;
      lastAv1Failure = reason;
      onAv1Fallback(reason);
      resetStartupRecovery();
      connect(switchDirection);
    };
    claimTab(display.id);
    if (hadPicture) {
      connectOverlayTimer = setTimeout(() => {
        if (generation === version) showConnection(t('conn.connectingTo', { name: host.name }));
      }, 1500);
    } else {
      showConnection(t('conn.connectingTo', { name: host.name }));
    }
    try {
      if (!window.RTCPeerConnection) throw new Error(t('conn.noWebRTC'));
      const pc = new RTCPeerConnection({ iceServers: [] });
      const channel = pc.createDataChannel('input');
      const mouseChannel = pc.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
      const audioSettings = audioOptions(host);
      const session = {
        codec,
        lastAv1Failure,
        requestedFps,
        av1Trace,
        ...audioSettings,
        pc,
        sendInput: inputSender(channel, mouseChannel),
        sendRaw: (text) => {
          if (channel.readyState !== 'open') return false;
          channel.send(text);
          return true;
        },
        audio: prefs.audio,
        id: null,
      };
      current = session;
      const protocol = inputProtocol(channel, (features, error) => {
        if (current !== session) return;
        getInput().setCapabilities(features);
        if (error) getTransfer()?.showToast(error, 5000);
      }, touchDebug);
      session.protocol = protocol;
      getInput().setCapabilities(null);
      channel.onopen = () => protocol.open();
      mouseChannel.addEventListener('close', () => {
        // The ordered input channel may still be usable for the final UP.
        if (current === session && getPrefs()?.touch === 'trackpad') getInput().releaseAll();
      });
      channel.onclose = () => {
        protocol.close();
        if (current !== session) return;
        if (!firstFrameReady && codec === 'AV1' && requestedFps !== 30) {
          fallback('startup-channel');
          return;
        }
        // An already closed input channel cannot deliver UP. Retire the
        // session so the host releases its keys even if video still works.
        ++version;
        retire(session);
        current = null;
        scheduleAutoReconnect(t('conn.lost'));
      };
      startSlowConnectDiag(session);
      const onDisplayConfigChanged = onDisplayChange(session);
      const directionSwitched = () => {
        if (current !== session) return;
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        clearFirstFrameWatchdog(session, true);
        ++version;
        getInput().releaseAll();
        getInput().setCapabilities(null);
        protocol.close();
        current = null;
        session.pc.close();
        video.srcObject = null;
        resetRemoteCursor();
        showConnection(t('conn.directionSwitched'), true);
      };
      channel.onmessage = async ({ data }) => {
        if (session !== current) return;
        if (typeof data === 'string' && data.startsWith('{')) {
          try {
            const msg = JSON.parse(data);
            if (protocol.receive(msg)) return;
            if (msg?.type === 'host-update-state') return;
            if (msg?.type === 'direction-switched') {
              directionSwitched();
              return;
            }
            if (msg?.type === 'sas-result' && current === session) {
              if (msg.ok === false) getTransfer?.()?.showToast(t('sas.requiresUnlock'), 5000);
              return;
            }
            if (msg?.type === 'cursor-embedded' && current === session) {
              stage.classList.toggle('cursor-embedded', !!msg.embedded);
              return;
            }
            if (msg?.type === 'cursor-shape' && current === session && typeof msg.cursor === 'string') {
              const allowed = new Set([
                'default', 'text', 'pointer', 'ew-resize', 'ns-resize', 'nwse-resize',
                'nesw-resize', 'move', 'wait', 'progress', 'crosshair', 'not-allowed', 'grab', 'grabbing',
              ]);
              const nextCursor = allowed.has(msg.cursor) ? msg.cursor : 'default';
              stage.style.cursor = allowed.has(msg.cursor) ? msg.cursor : '';
              setTouchCursorShape(nextCursor);
              return;
            }
            await getTransfer().handleRemoteMessage(msg);
          } catch {
            // Ignore malformed control payload.
          }
          return;
        }
        if (data === 'display-configuration-changed') {
          await onDisplayConfigChanged();
          return;
        }
        if (data === 'direction-switched') directionSwitched();
      };
      const stream = new MediaStream();
      const isStreamReady = () => video.srcObject === stream && video.videoWidth > 0 && video.readyState >= 2;
      const markFirstFrameReady = () => {
        if (firstFrameReady) return;
        firstFrameReady = true;
        if (codec === 'AV1' && session.appliedFps && session.appliedFps !== requestedFps) {
          getTransfer()?.showToast(t('panel.av1Applied', { requested: requestedFps, applied: session.appliedFps }), 8000);
        }
        clearFirstFrameWatchdog(session, true);
        const acknowledge = () => session.sendRaw('video-ready');
        if (channel.readyState === 'open') acknowledge();
        else channel.addEventListener('open', acknowledge, { once: true });
      };
      session.onFirstFrame = () => {
        if (video.srcObject === stream && video.videoWidth > 0) markFirstFrameReady();
      };
      const scheduleFirstFrameWatchdog = () => {
        if (firstFrameReady || session.firstFrameTimer || current !== session ||
            document.visibilityState !== 'visible' || suppressAutoReconnect) return;
        session.firstFrameTimer = setTimeout(async () => {
          session.firstFrameTimer = null;
          if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || suppressAutoReconnect) return;
          if (isStreamReady()) {
            markFirstFrameReady();
            ensureVideoPlaying();
            return;
          }
          const diagBefore = await readInboundVideoDiag(pc);
          if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || suppressAutoReconnect) return;
          const keyframeRequested = (!diagBefore?.framesDecoded) &&
            Boolean(session.sendRaw('request-keyframe'));
          if (!keyframeRequested && (!diagBefore?.framesDecoded) && channel.readyState !== 'open') {
            channel.addEventListener('open', () => {
              if (current === session && !firstFrameReady) session.sendRaw('request-keyframe');
            }, { once: true });
          }
          ensureVideoPlaying();
          const retryWaitMs = 2500 + startupRecoveryAttempts * 2000;
          session.firstFrameTimer = setTimeout(async () => {
            session.firstFrameTimer = null;
            if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || suppressAutoReconnect) return;
            if (isStreamReady()) {
              markFirstFrameReady();
              ensureVideoPlaying();
              return;
            }
            const diagAfter = await readInboundVideoDiag(pc);
            if (current !== session || firstFrameReady || document.visibilityState !== 'visible' || suppressAutoReconnect) return;
            const hostCodecs = Array.isArray(getHost()?.codecs) ? getHost().codecs : [];
            const hostSupportsH264 = hostCodecs.length === 0 || hostCodecs.includes('H264');
            if (codec === 'AV1' && !isStreamReady()) {
              if (retryRate('first-frame · ' + av1StartupStats(diagAfter))) return;
              // One in-place restart after the normal keyframe request. Reuse
              // this session's guarded watchdog so retirement cancels it.
              if (tryAv1Compatibility(session, diagAfter)) {
                getTransfer()?.showToast('AV1 · compat · ≤720p', 3500);
                scheduleFirstFrameWatchdog();
                return;
              }
              if (hostSupportsH264) {
                const reason = session.av1Retry ? 'first-frame (compat)' : 'first-frame';
                fallback(reason + ' · ' + av1StartupStats(diagAfter));
                return;
              }
            }
            if (hevcTracker.record({
              diagBefore,
              diagAfter,
              keyframeRequested,
              codecPref: getPrefs()?.codec,
              hostSupportsH264,
              alreadyFellBack: hevcAutoFallback,
              streamReady: isStreamReady(),
            })) {
              hevcAutoFallback = true;
              hevcTracker.reset();
              startupRecoveryAttempts = 0;
              clearAutoReconnect(false);
              const transfer = getTransfer?.();
              if (transfer && !transfer.hasActionToast?.()) {
                transfer.showToast(t('net.switchedH264'), 6000);
              }
              connect();
              return;
            }
            if (!diagAfter || diagAfter.framesDecoded === 0 || !isStreamReady()) {
              if (startupRecoveryAttempts < 2) {
                startupRecoveryAttempts++;
                clearAutoReconnect(false);
                connect();
              } else {
                stopSession();
                showConnection(t('conn.lost'), true, {
                  context: 'WebRTC video stream',
                  error: 'No video frames decoded after recovery retries',
                });
                const prefsNow = getPrefs();
                if (prefsNow && hostSupportsH264 && (prefsNow.codec !== 'H264' || !prefsNow.dataSaver)) {
                  $('fallbackH264Button').hidden = false;
                }
              }
            } else {
              ensureVideoPlaying();
            }
          }, retryWaitMs);
        }, 1500);
      };
      session.armFirstFrameWatchdog = scheduleFirstFrameWatchdog;
      video.onloadeddata = () => {
        if (current !== session || video.srcObject !== stream || !video.videoWidth) return;
        clearTimeout(connectOverlayTimer);
        video.onloadeddata = null;
        markFirstFrameReady();
      };
      let autoplayBlocked = false;
      const ensureVideoPlaying = () => {
        if (current !== session || video.srcObject !== stream) return;
        video.muted = autoplayBlocked || !getPrefs()?.audio;
        refreshSound();
        video.play().catch(() => {
          if (current === session && !video.muted) {
            autoplayBlocked = true;
            video.muted = true;
            refreshSound();
            video.play().catch(() => {});
          }
        });
      };
      session.applyAudio = () => {
        autoplayBlocked = false;
        ensureVideoPlaying();
        refreshSound();
      };
      session.tryAutoUnmute = () => {
        if (!autoplayBlocked || current !== session || !getPrefs()?.audio || !video.muted || !video.srcObject) return;
        autoplayBlocked = false;
        video.muted = false;
        refreshSound();
        video.play().catch(() => {
          if (current === session) {
            autoplayBlocked = true;
            video.muted = true;
            refreshSound();
          }
        });
      };
      const jb = createJitterBufferController(pc, () => current === session);
      session.stopJb = jb.stop;
      pc.ontrack = ({ track, receiver }) => {
        if (current !== session) return;
        stream.addTrack(track);
        if (track.kind === 'video') {
          jb.setReceiver(receiver);
          video.srcObject = stream;
          ensureVideoPlaying();
          track.onunmute = () => {
            if (current === session && video.paused) ensureVideoPlaying();
          };
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (current !== session) return;
        lastIceState = pc.iceConnectionState || 'none';
        if (lastIceState === 'failed' || lastIceState === 'disconnected') {
          getInput().releaseAll();
          snapshotRtcStats(pc);
        }
      };
      pc.onconnectionstatechange = () => {
        if (current !== session) return;
        lastConnState = pc.connectionState || 'none';
        lastIceState = pc.iceConnectionState || lastIceState;
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) getInput().releaseAll();
        if (pc.connectionState === 'connected') {
          clearAutoReconnect(true);
          if (!video.srcObject && stream.getVideoTracks().length > 0) video.srcObject = stream;
          ensureVideoPlaying();
          scheduleFirstFrameWatchdog();
          scheduleHide();
          jb.start();
        } else if (pc.connectionState === 'disconnected') {
          jb.stop();
          snapshotRtcStats(pc);
          clearTimeout(disconnectTimer);
          disconnectTimer = setTimeout(() => {
            if (current !== session || pc.connectionState !== 'disconnected') return;
            scheduleAutoReconnect(t('conn.lost'));
          }, 1500);
        } else if (pc.connectionState === 'failed') {
          if (!firstFrameReady && codec === 'AV1' && requestedFps !== 30) {
            fallback('startup-connection');
            return;
          }
          jb.stop();
          snapshotRtcStats(pc);
          if (!scheduleAutoReconnect(t('conn.lost'))) {
            video.pause();
            video.srcObject = null;
            showConnection(t('conn.lost'), true, {
              context: 'WebRTC session',
              error: `PeerConnection failed (ice=${pc.iceConnectionState || 'unknown'})`,
            });
          }
        }
      };
      const transceiver = pc.addTransceiver('video', { direction: 'recvonly' });
      const localCodecs = RTCRtpReceiver.getCapabilities?.('video')?.codecs || [];
      const streamGeometry = {
        pixelWidth: Math.max(2, Math.floor(Math.round(display.pixelWidth) / 2) * 2),
        pixelHeight: Math.max(2, Math.floor(Math.round(display.pixelHeight) / 2) * 2),
      };
      if (codec === 'AV1') preferAv1(transceiver, localCodecs);
      else if (localCodecs.length && transceiver.setCodecPreferences) {
        transceiver.setCodecPreferences(h264Preferences(localCodecs));
      }
      if (prefs.audio) pc.addTransceiver('audio', { direction: 'recvonly' });
      av1Stage = 'local-offer';
      const offerInfo = await setViewerOffer(pc, streamGeometry, codec === 'AV1' ? attemptFps : prefs.fps, codec);
      session.av1LevelIdx = offerInfo?.av1LevelIdx;
      if (av1Trace) {
        av1Trace.probes = offerInfo.probes;
        av1Trace.info = offerInfo.info;
        // An explicit one-session diagnostic trial still uses the negotiated
        // level, host limits, first-frame watchdog and 30 fps recovery.
        attemptFps = test60 && debugVideo && requestedFps === 60 && offerInfo.av1LevelIdx === 12
          ? 60 : offerInfo.av1Fps;
      }
      // The browser connects to the private UDP candidate in the host answer.
      if (generation !== version) return;
      av1Stage = 'no-AV1-Main';
      const sdp = videoOffer(pc.localDescription.sdp, codec, session.av1LevelIdx);
      av1Stage = '';
      const request = {
        sdp,
        codec,
        displayID: display.id,
        fps: codec === 'AV1' ? attemptFps : prefs.fps,
        audio: prefs.audio,
        ...audioSettings,
        showCursor: false,
      };
      const policy = videoPolicy(prefs, prefs.fps, streamGeometry);
      if (host.platform === 'windows') {
        request.videoQuality = policy.videoQuality;
        if (debugVideo) request.videoDebug = true;
      }
      if (prefs.dataSaver || codec === 'AV1') request.maxBitrateMbps = policy.maxBitrateMbps;
      if (switchDirection) request.switchDirection = true;
      if (codec === 'AV1') {
        // Follow the selected host display, including rotation and changes
        // during the session. The encoder applies the negotiated pixel budget.
        request.maxWidth = request.maxHeight = 3840;
      } else if (touchViewer) {
        request.maxWidth = 3840;
        request.maxHeight = 2160;
      } else {
        const dpr = window.devicePixelRatio || 1;
        const maxW = Math.floor(Math.round((screen?.width || 0) * dpr) / 2) * 2;
        const maxH = Math.floor(Math.round((screen?.height || 0) * dpr) / 2) * 2;
        if (Number.isFinite(maxW) && Number.isFinite(maxH) && maxW >= 320 && maxH >= 320) {
          request.maxWidth = maxW;
          request.maxHeight = maxH;
        }
      }
      if (av1Trace) av1Trace.sent = request.fps;
      av1Stage = 'host-offer';
      const answer = await api('/api/offer', 'POST', request);
      session.id = answer.sessionID;
      if (generation !== version) {
        retire(session);
        return;
      }
      if (codec === 'AV1' && !hasAv1Main(answer.sdp)) {
        fallback('host-no-AV1');
        return;
      }
      if (codec === 'AV1') {
        session.appliedFps = answer.captureFps ?? attemptFps;
        session.av1AcceptedIdx = /\blevel-idx=(12|8)\b/i.exec(answer.sdp)?.[1];
      }
      av1Stage = 'remote-answer';
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      av1Stage = '';
      if (generation !== version) return;
      $('sound').disabled = false;
      ensureVideoPlaying();
    } catch (error) {
      if (generation !== version) return;
      retire(current);
      current = null;
      resetRemoteCursor();
      if (error.status === 401 || error.authRequired) {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        showAuth();
      } else if (error.code === 'reverse-control') {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        showConnection(t('conn.reverseControl', { name: host.name }), true);
        $('reconnect').hidden = $('addVirtualButton').hidden = true;
        $('switchDirection').hidden = $('keepDirection').hidden = false;
      } else if (codec === 'AV1' && av1Stage && (av1Stage !== 'host-offer' || error.status === 400)) {
        // Never display raw SDP, server errors or arbitrary exception text.
        const detail = error.status === 400 ? 'HTTP 400'
          : ['InvalidAccessError', 'InvalidStateError', 'OperationError', 'NotSupportedError',
            'InvalidModificationError', 'TypeError', 'RTCError'].includes(error.name) ? error.name : '';
        fallback(detail ? av1Stage + ' · ' + detail : av1Stage);
      } else if (error.status && error.status >= 400 && error.status < 500) {
        suppressAutoReconnect = true;
        clearAutoReconnect(true);
        showConnection(t('conn.failed'), true, {
          context: 'WebRTC signaling',
          error: error.message || `HTTP ${error.status}`,
        });
      } else if (!scheduleAutoReconnect(error.message)) {
        showConnection(t('conn.failed'), true, {
          context: 'WebRTC signaling',
          error: error.message || String(error),
        });
      }
    }
  };

  const unlockAutoplayAudio = () => current?.tryAutoUnmute?.();
  stage.addEventListener('pointerdown', unlockAutoplayAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAutoplayAudio, { capture: true, passive: true });

  video.onplaying = () => {
    current?.onFirstFrame?.();
    clearAutoReconnect(true);
    clearTimeout(connectOverlayTimer);
    clearSlowConnect();
    $('connection').hidden = true;
    refreshSound();
    if (!panel.open && !getInput().isEditingText()) stage.focus({ preventScroll: true });
    onFirstFrame();
  };

  const recoverConnection = (event) => {
    if (document.visibilityState !== 'visible' || suppressAutoReconnect || !getDisplay()) return;
    const state = current?.pc?.connectionState;
    if (pendingReconnect || !current || state === 'disconnected' || state === 'failed' || state === 'closed') {
      clearAutoReconnect(true);
      connect();
      return;
    }
    if (state === 'connected') {
      current.armFirstFrameWatchdog?.();
    }
    if (state === 'connected' && video.srcObject) {
      const session = current;
      const playVideo = () => {
        if (current !== session) return;
        video.play().catch(() => {
          if (current === session && !video.muted) {
            video.muted = true;
            refreshSound();
            video.play().catch(() => {});
          }
        });
      };
      if (event?.type === 'visibilitychange') {
        session.sendRaw('request-keyframe');
        if (touchViewer) {
          const activeStream = video.srcObject;
          video.srcObject = null;
          requestAnimationFrame(() => {
            if (current !== session || document.visibilityState !== 'visible') return;
            if (!video.srcObject) video.srcObject = activeStream;
            playVideo();
          });
        } else if (video.paused) {
          playVideo();
        }
        clearTimeout(foregroundWatchdog);
        readDecodedFrames(session.pc).then((before) => {
          if (before === null || current !== session) return;
          foregroundWatchdog = setTimeout(async () => {
            if (current !== session || document.visibilityState !== 'visible' || suppressAutoReconnect) return;
            const after = await readDecodedFrames(session.pc);
            if (current !== session || document.visibilityState !== 'visible') return;
            if (after !== null && after <= before) {
              clearAutoReconnect(true);
              connect();
            }
          }, 1200);
        });
      } else if (video.paused) {
        playVideo();
      }
    }
  };
  document.addEventListener('visibilitychange', recoverConnection);
  window.addEventListener('online', recoverConnection);
}
