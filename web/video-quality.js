import { capabilityText } from './video-codecs.js';

// The sender is a native encoder. These are policy names, not browser
// RTCRtpSender properties. The existing bandwidth estimator owns the target.
export function videoPolicy(prefs, availableFps = 60) {
  const quality = ['sharp', 'smooth'].includes(prefs?.videoQuality) ? prefs.videoQuality : 'auto';
  const fps = [30, 60, 90, 120].includes(availableFps) ? availableFps : 60;
  const saver = prefs?.dataSaver === true;
  return {
    videoQuality: quality,
    fps: saver || quality === 'sharp' ? 30 : fps,
    maxBitrateMbps: saver ? 3 : 50,
    degradationPreference: quality === 'sharp' ? 'maintain-resolution'
      : quality === 'smooth' ? 'maintain-framerate' : 'balanced',
    contentHint: quality === 'smooth' ? 'motion' : 'detail',
  };
}

const number = (n, digits = 0) => Number.isFinite(n) ? n.toFixed(digits) : '—';
const rate = bps => Number.isFinite(bps) ? number(bps / 1e6, 2) : '—';

// Some receivers keep reports for the previous payload after a live switch.
export function inboundVideo(report, activeCodec) {
  const streams = [...report.values()].filter(s => s.type === 'inbound-rtp' &&
    (s.kind || s.mediaType) === 'video' && !s.isRemote);
  const current = streams.filter(s => report.get(s.codecId)?.mimeType?.toUpperCase() === 'VIDEO/' + activeCodec);
  return (current.length ? current : streams).sort((a, b) =>
    (b.lastPacketReceivedTimestamp ?? 0) - (a.lastPacketReceivedTimestamp ?? 0))[0];
}

export function videoInterval(inbound, previous) {
  const same = previous && previous.id === inbound.id && previous.codecId === inbound.codecId &&
    previous.ssrc === inbound.ssrc && inbound.timestamp > previous.timestamp;
  const dt = same ? (inbound.timestamp - previous.timestamp) / 1000 : NaN;
  const delta = field => same && inbound[field] >= previous[field] ? inbound[field] - previous[field] : NaN;
  return { dt, delta, fps: inbound.framesPerSecond ?? delta('framesDecoded') / dt,
    mbps: delta('bytesReceived') * 8 / dt / 1e6, drops: delta('framesDropped') };
}

export function encoderLimits(host) {
  if (!host?.encoderFps) return '';
  return 'Requested ' + host.captureFps + ' fps · encoder cap ' + host.encoderFps + ' fps' +
    (host.hevcLevel ? ' · HEVC level-id ' + host.hevcLevel : '');
}

export function videoReadout(report, previous, layout, policy, host, inbound = inboundVideo(report)) {
  if (!inbound) return 'Waiting for inbound video…';
  const codec = report.get(inbound.codecId);
  const level = /(?:^|;)\s*(?:profile-level-id|level-id)=([0-9a-f]+)/i.exec(codec?.sdpFmtpLine || '')?.[1];
  const pair = [...report.values()].find(s => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded');
  const { delta, fps, mbps, drops } = videoInterval(inbound, previous);
  const decoded = inbound.framesDecoded;
  const qp = decoded > 0 ? inbound.qpSum / decoded : NaN;
  const lost = delta('packetsLost');
  const power = typeof inbound.powerEfficientDecoder === 'boolean' ? String(inbound.powerEfficientDecoder) : '—';
  return [
    (codec?.mimeType || '—') + ' ' + number(inbound.frameWidth) + '×' + number(inbound.frameHeight)
      + ' · ' + number(fps, 1) + ' fps · '
      + number(mbps, 2) + ' Mbps',
    'Video element ' + number(layout.videoWidth) + '×' + number(layout.videoHeight) +
      ' · drops since sample ' + number(drops) + ' · total ' + number(inbound.framesDropped),
    'Decoded ' + number(decoded) + ' · avg QP ' + number(qp, 1) + ' · freezes ' + number(inbound.freezeCount)
      + ' · keyframes ' + number(inbound.keyFramesDecoded),
    'Jitter ' + number(inbound.jitter * 1000, 1) + ' ms · RTT ' + number(pair?.currentRoundTripTime * 1000)
      + ' ms · lost ' + number(inbound.packetsLost) + ' (' + number(100 * lost / (lost + delta('packetsReceived')), 1) + '%)',
    'Decoder ' + (inbound.decoderImplementation || '—') + ' · power efficient ' + power + (level ? ' · level ' + level : ''),
    'CSS ' + number(layout.width, 1) + '×' + number(layout.height, 1) + ' · DPR ' + number(layout.dpr, 2)
      + ' · zoom ' + number(layout.scale, 3) + '× · ' + layout.fit,
    'Device px/source px ' + number(layout.width * layout.dpr / layout.videoWidth, 3),
    'Policy ' + policy.videoQuality + ' · ' + policy.degradationPreference + ' · ' + policy.contentHint,
    'Request ' + policy.fps + ' fps / ' + (policy.maxBitrateMbps ?? 'auto') + ' Mbps · host target/max '
      + rate(host?.targetBitrate) + '/' + rate(host?.maxBitrate) + ' Mbps',
    encoderLimits(host),
    host?.encoderKind && 'Encoder ' + host.encoderKind + ' · ' + (host.encoderImplementation || '—'),
    host?.frameWidth && 'Encoder input ' + host.frameWidth + '×' + host.frameHeight,
    host?.videoDebug || '',
  ].filter(Boolean).join('\n');
}

export function installVideoDebug(video, getZoom, getPolicy, getCurrent) {
  const box = document.createElement('aside');
  box.id = 'videoDebug';
  const text = document.createElement('pre');
  const save = document.createElement('button');
  const keyframe = document.createElement('button');
  const status = document.createElement('span');
  save.textContent = 'Save decoded frame';
  keyframe.textContent = 'Request keyframe';
  text.textContent = 'Waiting for video…';
  box.append(save, keyframe, status, text);
  document.getElementById('viewer').append(box);
  keyframe.onclick = () => {
    status.textContent = getCurrent()?.sendRaw?.('request-keyframe') ? 'Requested' : 'Disconnected';
  };
  save.onclick = () => {
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
      status.textContent = 'No frame available';
      return;
    }
    // Use the decoded bitmap, independent of the page's transforms and overlays.
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    try {
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => {
        if (!blob) {
          status.textContent = 'PNG unavailable';
          return;
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'tailremote-' + canvas.width + 'x' + canvas.height + '-' + Date.now() + '.png';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        status.textContent = canvas.width + '×' + canvas.height + ' PNG';
      }, 'image/png');
    } catch {
      status.textContent = 'Frame capture unavailable';
    }
  };
  let owner, previous, host;
  return {
    host(session, record) { host = { session, record }; },
    sample(session, report, inbound) {
      const rect = video.getBoundingClientRect();
      text.textContent = videoReadout(report, owner === session ? previous : null, {
        width: rect.width, height: rect.height, dpr: window.devicePixelRatio,
        scale: getZoom()?.scale ?? 1, fit: getComputedStyle(video).objectFit, videoWidth: video.videoWidth, videoHeight: video.videoHeight,
      }, getPolicy(), host?.session === session ? host.record : null, inbound);
      text.textContent += '\n' + [session.codecNotice, capabilityText(session.videoCapabilities, session.hevcChecks)].filter(Boolean).join('\n');
      previous = inbound;
      owner = session;
    },
  };
}
