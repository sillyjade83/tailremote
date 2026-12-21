export const av1Rates = [15, 30, 45, 60, 75, 100];
export const av1Rate = value => av1Rates.includes(value) ? value : 30;
export const customAv1Rate = prefs => prefs?.codec === 'AV1' && !prefs.dataSaver &&
  prefs.videoQuality === 'auto';

// The sender is a native encoder. These are policy names, not browser
// RTCRtpSender properties. The existing bandwidth estimator owns the target.
export function videoPolicy(prefs, availableFps = 60, display) {
  const quality = ['sharp', 'smooth'].includes(prefs?.videoQuality) ? prefs.videoQuality : 'auto';
  const fps = [30, 60, 90, 120].includes(availableFps) ? availableFps : 60;
  const saver = prefs?.dataSaver === true;
  const av1 = prefs?.codec === 'AV1';
  const av1Cap = display?.pixelWidth * display?.pixelHeight > 1920 * 1080 ? 30 : 12;
  return {
    videoQuality: quality,
    fps: av1 ? (!saver && quality === 'auto' ? av1Rate(prefs.av1Fps) : 30)
      : saver || quality === 'sharp' ? 30 : fps,
    maxBitrateMbps: saver ? 3 : av1 ? av1Cap : 50,
    degradationPreference: quality === 'sharp' ? 'maintain-resolution'
      : quality === 'smooth' ? 'maintain-framerate' : 'balanced',
    contentHint: quality === 'smooth' ? 'motion' : 'detail',
  };
}

const number = (n, digits = 0) => Number.isFinite(n) ? n.toFixed(digits) : '—';
const rate = bps => Number.isFinite(bps) ? number(bps / 1e6, 2) : '—';

export function av1LevelLabel(index) {
  return Math.floor(Number(index) / 4) + 2 + '.' + (Number(index) % 4);
}

// Use elapsed time on each endpoint, never the sum of encoder/decoder busy time.
export function measuredFps(now, previous, count, clock) {
  if (!now || !previous || (now.id && now.id !== previous.id)) return null;
  const frames = now[count] - previous[count];
  const ms = now[clock] - previous[clock];
  return frames >= 0 && ms > 0 ? 1000 * frames / ms : null;
}

export function av1RateReport(session, host, encoded, decoded) {
  const trace = session.av1Trace;
  if (session.codec !== 'AV1' || !trace) return null;
  const selected = session.requestedFps;
  // requestedFps on the host is the last accepted offer, display or stream request.
  const sent = host?.requestedFps ?? trace.sent;
  const ceiling = host?.captureFps ?? session.appliedFps;
  const hz = host?.av1DisplayHz;
  const budget = host?.av1PixelBudgetFps;
  const reasons = [];
  const probes = [...(trace.retry?.probes ?? []), ...trace.probes];
  const rejected = probes.some(p => p.fps === selected && p.status === 'unsupported');
  if (trace.test60 || trace.retry?.test60) reasons.push('manual 60 fps trial');
  if (trace.retry) {
    const first = trace.retry.sent ? trace.retry.sent + ' fps' : 'before offer';
    reasons.push('startup retry (' + first + ', ' + trace.retry.reason + ')');
  } else if (trace.sent !== selected && rejected) {
    reasons.push('capability probe');
  }
  if (sent !== trace.sent) reasons.push('live update (offer ' + number(trace.sent) + ')');
  if (ceiling < sent) {
    const refresh = hz > 1 ? hz : hz != null ? 60 : null;
    if (ceiling === refresh) reasons.push(hz > 1 ? 'display refresh' : 'default refresh');
    if (ceiling === budget) reasons.push('negotiated pixel-rate budget');
    if (ceiling !== refresh && ceiling !== budget) reasons.push('host limit unknown');
  }
  const probe = probes.map(p => 'L' + av1LevelLabel(p.levelIdx) + ' @' + p.fps + ' ' + p.status);
  return {
    path: [selected, sent, ceiling].map(n => number(n)).join(' → ') + ' fps',
    reason: reasons.join(' · ') || 'none',
    probe: probe.join(' · ') || '—',
    limits: (hz > 1 ? hz + ' Hz' : hz != null ? 'default 60 Hz' : '— Hz') +
      ' · pixel budget ' + (budget > 0 ? budget : '—') + ' fps',
    measured: 'Encoded ' + number(encoded, 1) + ' · decoded ' + number(decoded, 1) + ' fps',
    canTest60: selected === 60 && sent === 30 && ceiling === 30 && rejected &&
      !trace.retry && !trace.test60 && host?.av1LevelIdx === 12 && hz >= 60 && budget >= 60,
  };
}

export function videoReadout(report, previous, layout, policy, host) {
  const inbound = [...report.values()].find(s => s.type === 'inbound-rtp' &&
    (s.kind || s.mediaType) === 'video' && !s.isRemote);
  if (!inbound) return 'Waiting for inbound video…';
  const codec = report.get(inbound.codecId);
  const level = /(?:^|;)\s*(?:profile-level-id|level-idx|level-id)=([0-9a-f]+)/i.exec(codec?.sdpFmtpLine || '')?.[1];
  const negotiated = host?.av1LevelIdx ?? layout.av1AcceptedIdx;
  const av1Index = negotiated ?? (/^video\/AV1$/i.test(codec?.mimeType) ? level : null);
  const levelLabel = av1Index != null ? av1LevelLabel(av1Index) : level;
  const levelPrefix = negotiated != null ? ' · negotiated level ' : ' · level ';
  const pair = [...report.values()].find(s => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded');
  const dt = previous?.id === inbound.id ? (inbound.timestamp - previous?.timestamp) / 1000 : 0;
  function delta(key) {
    if (!(dt > 0)) return NaN;
    const diff = inbound[key] - previous[key];
    return diff >= 0 ? diff : NaN;
  }
  const decoded = inbound.framesDecoded;
  const qp = decoded > 0 ? inbound.qpSum / decoded : NaN;
  const lost = delta('packetsLost');
  const power = typeof inbound.powerEfficientDecoder === 'boolean' ? String(inbound.powerEfficientDecoder) : '—';
  return [
    (codec?.mimeType || '—') + ' ' + number(inbound.frameWidth) + '×' + number(inbound.frameHeight)
      + ' · ' + number(inbound.framesPerSecond ?? delta('framesDecoded') / dt, 1) + ' fps · '
      + rate(8 * delta('bytesReceived') / dt) + ' Mbps',
    'Decoded ' + number(decoded) + ' · avg QP ' + number(qp, 1) + ' · freezes ' + number(inbound.freezeCount)
      + ' · keyframes ' + number(inbound.keyFramesDecoded),
    'Jitter ' + number(inbound.jitter * 1000, 1) + ' ms · RTT ' + number(pair?.currentRoundTripTime * 1000)
      + ' ms · lost ' + number(inbound.packetsLost) + ' (' + number(100 * lost / (lost + delta('packetsReceived')), 1) + '%)',
    'Decoder ' + (inbound.decoderImplementation || '—') + ' · power efficient ' + power + (levelLabel ? levelPrefix + levelLabel : ''),
    'CSS ' + number(layout.width, 1) + '×' + number(layout.height, 1) + ' · DPR ' + number(layout.dpr, 2)
      + ' · zoom ' + number(layout.scale, 3) + '× · ' + layout.fit,
    'Device px/source px ' + number(layout.width * layout.dpr / layout.videoWidth, 3),
    'Policy ' + policy.videoQuality + ' · ' + policy.degradationPreference + ' · ' + policy.contentHint,
    'Request ' + policy.fps + ' fps / ' + (policy.maxBitrateMbps ?? 'auto') + ' Mbps · host target/max '
      + rate(host?.targetBitrate) + '/' + rate(host?.maxBitrate) + ' Mbps',
    negotiated != null && Number.isFinite(host?.captureFps) && 'AV1 ceiling ' + host.captureFps + ' fps',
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
  box.append(text, save, keyframe, status);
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
      const failure = session.lastAv1Failure ? 'AV1 → H.264 · ' + session.lastAv1Failure + '\n' : '';
      const retry = session.av1Retry ? 'AV1 before compat · ' + session.av1Retry + '\n' : '';
      text.textContent = failure + retry + videoReadout(report, owner === session ? previous : null, {
        av1AcceptedIdx: session.av1AcceptedIdx,
        width: rect.width, height: rect.height, dpr: window.devicePixelRatio,
        scale: getZoom()?.scale ?? 1, fit: getComputedStyle(video).objectFit, videoWidth: video.videoWidth,
      }, getPolicy(), host?.session === session ? host.record : null);
      previous = inbound;
      owner = session;
    },
  };
}
