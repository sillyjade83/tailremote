import { codecChoices, detectVideo, preferCodec, liveVideo, negotiationQueue } from './video-codecs.js';
import { videoPolicy, inboundVideo } from './video-quality.js';
import { inputProtocol } from './input-protocol.js';
import { createJitterBufferController, probeHEVCLevel, setViewerOffer, supportsEfficientHEVC } from './codec.js';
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

export async function readInboundVideoDiag(pc, activeCodec) {
  try {
    const stats = await pc.getStats();
    recordRtcStats(stats, pc);
    const report = inboundVideo(stats, activeCodec);
    if (report) {
      return {
        framesDecoded: Number(report.framesDecoded || 0),
        framesReceived: Number(report.framesReceived || 0),
        packetsReceived: Number(report.packetsReceived || 0),
        packetsLost: Number(report.packetsLost || 0),
        codec: report.codecId ? stats.get?.(report.codecId)?.mimeType || '' : '',
      };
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
    clearTimeout(session.codecTimer);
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

  connect = async (switchDirection = false) => {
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
      const session = {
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
      session.negotiate = negotiationQueue(pc, () => current === session);
      const protocol = inputProtocol(channel, (features, error) => {
        if (current !== session) return;
        getInput().setCapabilities(features);
        if (error) getTransfer()?.showToast(error, 5000);
      }, touchDebug);
      session.protocol = protocol;
      getInput().setCapabilities(null);
      channel.onopen = () => protocol.open();
      channel.onclose = () => {
        protocol.close();
        if (current === session) getInput().setCapabilities(null);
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
            if (msg?.type === 'video-failed' && session.liveVideo) {
              clearTimeout(session.codecTimer);
              session.liveVideo.failed();
              return;
            }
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
      let firstFrameReady = false;
      const isStreamReady = () => video.srcObject === stream && video.videoWidth > 0 && video.readyState >= 2;
      const markFirstFrameReady = () => {
        if (firstFrameReady) return;
        firstFrameReady = true;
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
          const keyframeRequested = (!diagBefore || diagBefore.framesDecoded === 0) &&
            Boolean(session.sendRaw('request-keyframe'));
          if (!keyframeRequested && (!diagBefore || diagBefore.framesDecoded === 0) && channel.readyState !== 'open') {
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
            if (session.liveVideo && (!diagAfter?.framesDecoded || !isStreamReady())) {
              session.liveVideo.failed();
              return;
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
      const rows = await detectVideo(host, localCodecs, streamGeometry, prefs.fps, navigator.mediaCapabilities);
      if (generation !== version) return;
      session.videoCapabilities = rows;
      const modern = host.liveCodec === true;
      const legacyHEVC = !modern && !hevcAutoFallback && prefs.codec === 'auto' &&
        await supportsEfficientHEVC(host.codecs || [], localCodecs, streamGeometry, prefs.fps);
      const requested = modern || prefs.codec !== 'auto' ? prefs.codec : legacyHEVC ? 'H265' : 'H264';
      const effectiveCodec = codecChoices(rows, requested)[0];
      if (!effectiveCodec) throw new Error('No compatible video codec detected');
      async function probe() {
        const checks = [];
        const settings = getPrefs();
        const level = await probeHEVCLevel(getDisplay(), settings.fps, false, settings.videoQuality !== 'smooth', checks);
        return { level, checks };
      }
      async function offer(codec, verified) {
        const geometry = getDisplay();
        const { fps, videoQuality } = getPrefs();
        const result = modern && codec === 'H265' ? verified ?? await probe() : null;
        if (current !== session) throw new Error('Session closed');
        preferCodec(transceiver, localCodecs, codec);
        const meta = await setViewerOffer(pc, geometry, fps, codec, modern && videoQuality !== 'smooth', result);
        return { ...meta, checks: result?.checks };
      }
      if (prefs.audio) pc.addTransceiver('audio', { direction: 'recvonly' });
      const offerMeta = await offer(effectiveCodec);
      // The browser connects to the private UDP candidate in the host answer.
      if (generation !== version) return;
      const request = {
        sdp: pc.localDescription.sdp,
        displayID: display.id,
        fps: prefs.fps,
        audio: prefs.audio,
        showCursor: false,
      };
      const policy = videoPolicy(prefs, prefs.fps);
      if (host.platform === 'windows') {
        request.videoQuality = policy.videoQuality;
        if (debugVideo) request.videoDebug = true;
      }
      if (prefs.dataSaver) request.maxBitrateMbps = policy.maxBitrateMbps;
      if (modern || prefs.codec !== 'auto') request.codec = effectiveCodec;
      else request.preferredCodec = effectiveCodec;
      if (offerMeta?.hevcLevel) request.hevcLevel = offerMeta.hevcLevel;
      if (switchDirection) request.switchDirection = true;
      if (touchViewer) {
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
      let answer;
      try {
        answer = await api('/api/offer', 'POST', request);
      } catch (error) {
        if (!modern || !/unsupported host codec/i.test(error.message) ||
            effectiveCodec === 'H264' || !rows.some(r => r.codec === 'H264' && r.available)) throw error;
        request.codec = 'H264';
        answer = await api('/api/offer', 'POST', request);
      }
      session.id = answer.sessionID;
      if (generation !== version) {
        retire(session);
        return;
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      if (generation !== version) return;
      const notify = text => getTransfer()?.showToast(text, 6500);
      if (modern) {
        session.liveVideo = liveVideo(session, {
          active: () => current === session,
          notify,
          release() {
            getInput().releaseAll();
            clearFirstFrameWatchdog(session);
            clearTimeout(session.codecTimer);
          },
          offer, probe,
          detect: () => detectVideo(getHost(), localCodecs, getDisplay(), getPrefs().fps, navigator.mediaCapabilities),
          post: body => api('/api/sessions/' + encodeURIComponent(session.id) + '/codec', 'POST', body),
          async check(codec, active) {
            const before = await readInboundVideoDiag(pc, codec);
            if (!active()) return;
            const verify = async () => {
              if (!active()) return;
              if (document.visibilityState !== 'visible') {
                session.codecTimer = setTimeout(verify, 3000);
                return;
              }
              const after = await readInboundVideoDiag(pc, codec);
              if (!active() || !after) return;
              if ((after.codec && codecName(after.codec) !== codec) || !after.framesDecoded ||
                  (after.codec === before?.codec && after.framesDecoded === before.framesDecoded))
                session.liveVideo.failed();
            };
            session.codecTimer = setTimeout(verify, 5500);
          },
        });
        session.liveVideo.start(prefs.codec, effectiveCodec, answer, offerMeta);
      } else if (prefs.codec !== 'auto' && prefs.codec !== effectiveCodec) {
        notify(prefs.codec + ' unavailable → ' + effectiveCodec);
      }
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
