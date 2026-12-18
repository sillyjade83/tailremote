export const codecOptions = ['H264', 'H265', 'VP9', 'AV1'];
export const validCodec = value => codecOptions.includes(value) ? value : 'auto';
export const codecLabel = name => ({ H264: 'H.264', H265: 'H.265' })[name] || name;

function compatible(codec, { mimeType, sdpFmtpLine = '' }) {
  if (mimeType.toUpperCase() !== 'VIDEO/' + codec) return false;
  const params = new Map(sdpFmtpLine.toLowerCase().split(';').map(field => field.trim().split('=')));
  if (codec === 'H264') return (params.get('packetization-mode') ?? '1') === '1';
  if (codec === 'H265') return (params.get('profile-id') ?? '1') === '1' &&
    (params.get('tier-flag') ?? '0') === '0' && (params.get('tx-mode') ?? 'srst') === 'srst';
  return (params.get(codec === 'VP9' ? 'profile-id' : 'profile') ?? '0') === '0' &&
    (params.get('bit-depth') ?? '8') === '8';
}

export async function detectVideo(host, receiver, display, fps, media) {
  const rows = await Promise.all(codecOptions.map(async codec => {
    const encoders = (host.videoEncoders || []).filter(e => e.codec === codec);
    const modern = codec === 'VP9' || codec === 'AV1';
    const advertised = host.codecs?.length ? host.codecs.includes(codec) : codec === 'H264';
    const server = advertised && (!modern || (host.liveCodec && encoders.length > 0));
    const rtp = receiver?.length ? receiver.some(entry => compatible(codec, entry)) : codec === 'H264' ? null : false;
    const hardware = encoders.some(e => e.kind === 'hardware');
    const software = !hardware && encoders.some(e => e.kind === 'software');
    const scale = software ? Math.min(1, 1280 / Math.max(display.pixelWidth, display.pixelHeight),
      720 / Math.min(display.pixelWidth, display.pixelHeight)) : 1;
    const width = Math.max(2, Math.floor(display.pixelWidth * scale / 2) * 2);
    const height = Math.max(2, Math.floor(display.pixelHeight * scale / 2) * 2);
    const framerate = software ? Math.min(fps, 30) : fps;
    const fmtp = { VP9: ';profile-id=0', AV1: ';profile=0', H265: ';profile-id=1;tx-mode=SRST', H264: ';packetization-mode=1;profile-level-id=42e01f' };
    let info;
    try {
      info = await media?.decodingInfo({ type: 'webrtc', video: {
        contentType: 'video/' + codec + fmtp[codec], width, height, framerate,
        bitrate: Math.min(software ? 4000000 : 50000000, Math.round(width * height * framerate * 0.12)),
      } });
    } catch { /* Unsupported WebRTC queries remain unknown. */ }
    return { codec, rtp, server, encoders, hardware, software, width, height, framerate, supported: info?.supported,
      smooth: info?.smooth, powerEfficient: info?.powerEfficient,
      available: Boolean(server && rtp !== false && info?.supported !== false) };
  }));
  return rows;
}

export function codecChoices(rows, requested) {
  const prefer = ['AV1', 'H265', 'VP9', 'H264'];
  const score = row => (row.powerEfficient && row.smooth !== false ? 16 : 0) +
    (row.hardware ? 8 : 0) + (row.smooth ? 4 : 0) - prefer.indexOf(row.codec);
  const available = rows.filter(row => row.available).sort((a, b) => score(b) - score(a));
  if (requested !== 'auto') available.sort((a, b) => Number(b.codec === requested) - Number(a.codec === requested));
  return available.map(row => row.codec);
}

export function preferCodec(transceiver, capabilities, codec) {
  if (!capabilities?.length || !transceiver.setCodecPreferences) return;
  const priority = entry => !compatible(codec, entry) ? 2 :
    codec === 'H264' && entry.sdpFmtpLine?.includes('profile-level-id=6400') ? 0 : 1;
  transceiver.setCodecPreferences([...capabilities].sort((a, b) => priority(a) - priority(b)));
}

const flag = value => value == null ? '?' : value ? 'yes' : 'no';
export function capabilityText(rows = [], checks = []) {
  const levels = checks.map(c => 'HEVC level-id ' + c.level + ' · ' + c.width + '×' + c.height + ' @ ' + c.fps +
    ' fps · supported ' + flag(c.supported) + ' · smooth ' + flag(c.smooth));
  const codecs = rows.map(r => codecLabel(r.codec) + ' ' + r.width + '×' + r.height + ' @ ' + r.framerate + ' fps · RTP ' + flag(r.rtp) + ' · supported ' + flag(r.supported) +
    ' · smooth ' + flag(r.smooth) + ' · efficient ' + flag(r.powerEfficient) + ' · host ' +
    (!r.server ? 'unavailable' : [...new Set(r.encoders.map(e => e.name + ' ' + e.kind + (e.verified ? '' : ' (unverified)')))].join(', ') || '?')
  );
  return [...levels, ...codecs].join('\n');
}

export function answerCodec(sdp) {
  const video = sdp.split(/^m=video /m)[1]?.split(/^m=/m)[0];
  return video?.match(/^a=rtpmap:\d+ (H264|H265|VP9|AV1)\/90000/im)?.[1].toUpperCase();
}

// Audio and video share the same signaling state. Recover failed offers before
// letting a later change run, and never submit an offer on a retired session.
export function negotiationQueue(pc, active) {
  let pending = Promise.resolve();
  return task => {
    const result = pending.then(async () => {
      if (!active()) return;
      try {
        return await task();
      } catch (error) {
        if (active() && pc.signalingState === 'have-local-offer')
          await pc.setLocalDescription({ type: 'rollback' });
        throw error;
      }
    });
    pending = result.catch(() => {});
    return result;
  };
}

// A failed encoder is excluded for the rest of this selection. A deliberate
// user change starts a new attempt, including codecs that failed previously.
export function liveVideo(session, { active, release, offer, post, notify, check, detect, probe }) {
  const { pc } = session;
  let rows = session.videoCapabilities;
  let generation = 0;
  let switching = false;
  let remaining = [];
  const message = text => {
    session.codecNotice = text;
    notify(text);
  };
  const accepted = (codec, wanted, fallback, meta) => {
    session.hevcChecks = codec === 'H265' ? meta?.checks : undefined;
    session.hevcLevel = codec === 'H265' ? meta?.hevcLevel : null;
    session.activeCodec = codec;
    remaining = remaining.filter(c => c !== codec);
    const row = rows.find(r => r.codec === codec);
    const label = codecLabel(codec);
    const reason = fallback || (wanted !== 'auto' && wanted !== codec ? codecLabel(wanted) + ' unavailable' : '');
    session.codecNotice = '';
    if (reason || row?.software)
      message((reason ? reason + ' → ' : '') + label + (row?.software ? ' · software encoding, higher CPU use' : ''));
  };
  function change(wanted, reason = '', hevcProbe) {
    const attempt = ++generation;
    switching = true;
    if (!reason) remaining = codecChoices(rows, wanted);
    const current = () => active() && attempt === generation;
    return session.negotiate(async () => {
      if (!current()) return;
      release();
      while (remaining.length && current()) {
        const next = remaining.shift();
        try {
          const meta = await offer(next, next === 'H265' ? hevcProbe : undefined);
          if (!current()) {
            if (active()) await pc.setLocalDescription({ type: 'rollback' });
            return;
          }
          const answer = await post({ codec: next, sdp: pc.localDescription.sdp, audio: session.audio, hevcLevel: meta?.hevcLevel });
          if (!active()) return;
          await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
          if (!current()) return;
          const codec = answerCodec(answer.sdp) || next;
          accepted(codec, next, reason || (wanted !== 'auto' && wanted !== next ? codecLabel(wanted) + ' unavailable' : ''), meta);
          session.sendRaw('request-keyframe');
          check(codec, current);
          return;
        } catch {
          if (!active()) return;
          if (pc.signalingState === 'have-local-offer') await pc.setLocalDescription({ type: 'rollback' });
          reason = codecLabel(next) + ' negotiation failed';
        }
      }
      if (current()) message((reason || 'Codec unavailable') + ' · no further fallback available');
    }).catch(() => {
      if (current()) message('Codec switch failed · check connection');
    }).finally(() => {
      if (generation === attempt) switching = false;
    });
  }
  return {
    start(wanted, next, answer, meta) {
      remaining = codecChoices(rows, wanted).filter(c => c !== next);
      const actual = answerCodec(answer.sdp) || next;
      accepted(actual, wanted, actual !== next ? codecLabel(next) + ' unavailable' : '', meta);
    },
    change,
    // Refresh predictions for the current mode. An unchanged level requires
    // no new offer. A manual switch supersedes any outstanding probe.
    async refresh() {
      const attempt = generation;
      if (!active() || switching) return;
      const nextRows = await detect();
      if (!active() || generation !== attempt) return;
      rows = session.videoCapabilities = nextRows;
      if (session.activeCodec !== 'H265') return;
      const result = await probe();
      if (!active() || generation !== attempt || session.activeCodec !== 'H265') return;
      session.hevcChecks = result.checks;
      if (result.level !== session.hevcLevel && rows.some(r => r.codec === 'H265' && r.available))
        return change('H265', '', result);
    },
    failed() {
      const codec = session.activeCodec;
      if (!active() || !codec) return;
      session.activeCodec = null;
      return change('auto', codecLabel(codec) + ' failed to start');
    },
  };
}
