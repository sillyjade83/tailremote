// H.264 level limits, in macroblocks per frame and macroblocks per second.
const levels = [
  [0x1f, 3600, 108000], [0x20, 5120, 216000], [0x28, 8192, 245760],
  [0x2a, 8704, 522240], [0x32, 22080, 589824], [0x33, 36864, 983040],
  [0x34, 36864, 2073600],
];

// HEVC Main levels through 6.2 (8K@120), in luma samples.
const hevcLevels = [
  [30, 36864, 552960], [60, 122880, 3686400], [63, 245760, 7372800],
  [90, 552960, 16588800], [93, 983040, 33177600], [120, 2228224, 66846720],
  [123, 2228224, 133693440], [150, 8912896, 267386880], [153, 8912896, 534773760],
  [156, 8912896, 1069547520], [180, 35651584, 1069547520], [183, 35651584, 2139095040],
  [186, 35651584, 4278190080],
];

function fittedSize(width, height, fps, blockSize, frame, second, maxSide = Infinity) {
  const srcW = Math.max(2, Math.floor(width / 2) * 2);
  const srcH = Math.max(2, Math.floor(height / 2) * 2);
  const budget = Math.min(frame, Math.floor(second / fps));
  const fits = (w, h) =>
    Math.ceil(w / blockSize) * Math.ceil(h / blockSize) <= budget && Math.max(w, h) <= maxSide;
  if (fits(srcW, srcH)) return [srcW, srcH];
  let low = 0, high = 1;
  for (let i = 0; i < 40; i++) {
    const scale = (low + high) / 2;
    const w = Math.max(2, Math.floor((srcW * scale) / 2) * 2);
    const h = Math.max(2, Math.floor((srcH * scale) / 2) * 2);
    if (fits(w, h)) low = scale; else high = scale;
  }
  return [
    Math.max(2, Math.floor((srcW * low) / 2) * 2),
    Math.max(2, Math.floor((srcH * low) / 2) * 2),
  ];
}

const MC_CACHE_KEY = 'tr.mc.v1';

function readMediaCapCache() {
  try {
    const raw = localStorage.getItem(MC_CACHE_KEY);
    if (!raw) return { ua: navigator.userAgent, map: {} };
    const parsed = JSON.parse(raw);
    if (parsed && parsed.ua === navigator.userAgent && parsed.map && typeof parsed.map === 'object') {
      return parsed;
    }
  } catch {}
  return { ua: navigator.userAgent, map: {} };
}

async function cachedDecodingCheck(key, video, predicate) {
  const cache = readMediaCapCache();
  if (typeof cache.map[key] === 'boolean') return cache.map[key];
  const info = await navigator.mediaCapabilities.decodingInfo({ type: 'webrtc', video }).catch(() => null);
  if (!info) return false;
  const ok = Boolean(predicate(info));
  try {
    const fresh = readMediaCapCache();
    fresh.map[key] = ok;
    localStorage.setItem(MC_CACHE_KEY, JSON.stringify(fresh));
  } catch {}
  return ok;
}

function hasCompatibleHEVC(receiverCodecs) {
  for (const { mimeType, sdpFmtpLine = '' } of receiverCodecs) {
    if (mimeType.toLowerCase() !== 'video/h265') continue;
    const fmtp = new Map(sdpFmtpLine.toLowerCase().split(';').map((field) => field.trim().split('=')));
    // RFC 7798 defaults: Main profile, Main tier, single RTP stream.
    if ((fmtp.get('profile-id') ?? '1') === '1' &&
        (fmtp.get('tier-flag') ?? '0') === '0' &&
        (fmtp.get('tx-mode') ?? 'srst') === 'srst') {
      return true;
    }
  }
  return false;
}

export async function probeHEVCLevel(display, fps, requirePowerEfficient = true) {
  if (!navigator.mediaCapabilities?.decodingInfo) return null;
  const { pixelWidth: width, pixelHeight: height } = display;
  const pixels = width * height;
  const targetIdx = hevcLevels.findIndex(([, frame, second]) =>
    pixels <= frame && pixels * fps <= second && Math.max(width, height) <= Math.sqrt(frame * 8));
  const maxIdx = targetIdx === -1 ? hevcLevels.length - 1 : targetIdx;

  // Probe the actual decoder from the level needed for this display down to the highest
  // supported level, without capping to Chrome's conservative SDP level-id=93 default.
  const prefix = requirePowerEfficient ? 'hevc' : 'hevc-s';
  for (let i = maxIdx; i >= 0; i--) {
    const [level, frame, second] = hevcLevels[i];
    const [w, h] = fittedSize(width, height, fps, 1, frame, second, Math.sqrt(frame * 8));
    const video = {
      contentType: 'video/H265;profile-id=1;tx-mode=SRST;level-id=' + level,
      width: w,
      height: h,
      framerate: fps,
      bitrate: Math.min(50000000, Math.round(w * h * fps * 0.12)),
    };
    const ok = await cachedDecodingCheck(
      `${prefix}:${level}:${w}x${h}@${fps}`,
      video,
      (info) => info.supported && info.smooth && (!requirePowerEfficient || info.powerEfficient)
    );
    if (ok) return level;
  }
  return null;
}

export async function supportsEfficientHEVC(hostCodecs, receiverCodecs, display, fps) {
  if (!hostCodecs.includes('H265') || !navigator.mediaCapabilities?.decodingInfo) return false;
  if (!hasCompatibleHEVC(receiverCodecs)) return false;

  const level = await probeHEVCLevel(display, fps, true);
  if (!level) return false;
  const entry = hevcLevels.find(([lvl]) => lvl === level);
  if (!entry) return false;
  const [, frame, second] = entry;
  const [w, h] = fittedSize(display.pixelWidth, display.pixelHeight, fps, 1, frame, second, Math.sqrt(frame * 8));
  // Avoid auto-selecting HEVC when the verified level would crush a >= 720p display below 720p.
  const minAcceptablePixels = Math.min(display.pixelWidth * display.pixelHeight, 1280 * 720);
  return w * h >= minAcceptablePixels;
}

function applyH264LevelUpgrades(sdp, replacements) {
  if (!replacements.size) return sdp;
  return sdp.split('\r\n').map((line) =>
    line.startsWith('a=fmtp:') && line.includes('packetization-mode=1') ?
      line.replace(/profile-level-id=([0-9a-f]{6})\b/i,
        (original, id) => replacements.has(id) ? 'profile-level-id=' + replacements.get(id) : original) : line
  ).join('\r\n');
}

function applyHEVCLevelUpgrade(sdp, h265PTs, verifiedLevel) {
  if (!verifiedLevel || !h265PTs.size) return sdp;
  return sdp.split('\r\n').map((line) => {
    const match = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
    if (!match || !h265PTs.has(match[1])) return line;
    const fmtp = new Map(match[2].toLowerCase().split(';').map((field) => field.trim().split('=')));
    if ((fmtp.get('profile-id') ?? '1') !== '1' ||
        (fmtp.get('tier-flag') ?? '0') !== '0' ||
        (fmtp.get('tx-mode') ?? 'srst') !== 'srst') {
      return line;
    }
    const currentLevel = Number(fmtp.get('level-id') ?? 93);
    if (verifiedLevel <= currentLevel) return line;
    if (/\blevel-id=\d+\b/i.test(line)) {
      return line.replace(/\blevel-id=\d+\b/i, 'level-id=' + verifiedLevel);
    }
    return `${line};level-id=${verifiedLevel}`;
  }).join('\r\n');
}

// A decoder can advertise several profiles. The host emits Main, 8-bit
// I420 only. Absent AV1 fmtp parameters take the WebRTC defaults.
function compatibleAv1(params = '') {
  return params.split(';').every(part => {
    const [key, value] = part.trim().toLowerCase().split('=').map(s => s.trim());
    if (key === 'profile' || key === 'profile-id') return value === '0';
    return key !== 'bit-depth' || value === '8';
  });
}

export function av1Codecs(codecs) {
  return codecs.filter(c => /^video\/av1$/i.test(c.mimeType) && compatibleAv1(c.sdpFmtpLine));
}

// A receive-only codec can be absent from the sender capabilities. Some
// engines reject an AV1-only preference list. Keep all native entries and
// let the host select AV1 even if the preference API itself is unavailable.
export function preferAv1(transceiver, codecs) {
  const main = new Set(av1Codecs(codecs));
  if (!main.size || !transceiver.setCodecPreferences) return;
  try {
    transceiver.setCodecPreferences([...main, ...codecs.filter(c => !main.has(c))]);
  } catch {
    // The actual offer below is authoritative.
  }
}

function av1MainPayloads(sdp) {
  const section = sdp?.split(/(?=^m=)/m).find(s => s.startsWith('m=video '));
  const main = new Map();
  if (!section || /^m=video\s+0\b|^a=inactive\b/m.test(section)) return main;
  const pts = section.split(/\r?\n/, 1)[0].split(/\s+/).slice(3);
  const params = new Map();
  for (const [, pt, fmtp] of section.matchAll(/^a=fmtp:(\d+)[ \t]+(.+)$/gim)) params.set(pt, fmtp);
  for (const [, pt] of section.matchAll(/^a=rtpmap:(\d+)[ \t]+AV1\/90000\b/gim)) {
    if (pts.includes(pt) && compatibleAv1(params.get(pt))) main.set(pt, params.get(pt));
  }
  return main;
}

export function hasAv1Main(sdp) {
  return av1MainPayloads(sdp).size > 0;
}

// Only change the AV1 Main receive ceiling in the signaled video section.
// WebKit can omit fmtp entirely. Other browsers often use the default 3.1
// (index 5). Keep lower explicit limits, higher levels and unrelated PTs.
function offerAv1Level(sdp, main, levelIdx) {
  const level = 'level-idx=' + levelIdx;
  const sections = sdp.split(/(?=^m=)/m);
  const index = sections.findIndex(section => section.startsWith('m=video '));
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  sections[index] = sections[index].split(eol).map(line => {
    const match = /^a=(fmtp|rtpmap):(\d+)[ \t]+/i.exec(line);
    if (!match || !main.has(match[2])) return line;
    if (match[1].toLowerCase() === 'rtpmap') {
      return main.get(match[2]) === undefined
        ? line + eol + 'a=fmtp:' + match[2] + ' profile=0;' + level + ';tier=0' : line;
    }
    if (!/\blevel-idx\s*=/i.test(line)) return line.replace(/;?$/, ';' + level);
    return line.replace(/\blevel-idx\s*=\s*5(?=\s*(?:;|$))/i, level);
  }).join(eol);
  return sections.join('');
}

export function av1Available(host, receiver = globalThis.RTCRtpReceiver) {
  if (host?.platform !== 'windows' || !host.codecs?.includes('AV1')) return false;
  try {
    return av1Codecs(receiver?.getCapabilities?.('video')?.codecs || []).length > 0;
  } catch {
    return false;
  }
}

async function probeAv1(display, levelIdx, requested, probes) {
  const side = levelIdx === 12 ? 3840 : 1920;
  const pixels = side * side * 9 / 16;
  const [width, height] = fittedSize(display.pixelWidth, display.pixelHeight, 30, 1, pixels, pixels * 30, side);
  const framerate = Math.min(requested, Math.floor(pixels * 30 / (width * height)));
  const sample = { levelIdx, fps: framerate, status: 'unavailable' };
  probes?.push(sample);
  if (!globalThis.navigator?.mediaCapabilities?.decodingInfo) return null;
  try {
    const video = { contentType: 'video/AV1;profile=0;level-idx=' + levelIdx + ';tier=0', width, height,
      framerate, bitrate: width * height > 1920 * 1080 ? 30000000 : 12000000 };
    const info = await navigator.mediaCapabilities.decodingInfo({ type: 'webrtc', video });
    if (typeof info?.supported === 'boolean') sample.status = info.supported ? 'supported' : 'unsupported';
    return info;
  } catch {
    sample.status = 'error';
    // Some browsers expose WebRTC AV1 without MediaCapabilities.
    return null;
  }
}

export async function av1DecodeInfo(display, requested = 30, probes) {
  // Index 12 is Level 5.0, index 8 is Level 4.0. If probing is
  // unavailable, the existing in-place startup recovery guards the trial.
  for (const fps of requested === 30 ? [30] : [requested, 30]) {
    for (const levelIdx of [12, 8]) {
      // A lower level can cap the request. Prefer 5.0 at 30 over
      // downscaling an unsupported high rate to a smaller profile.
      if (fps > 30 && levelIdx === 8 && display.pixelWidth * display.pixelHeight * fps > 62208000) continue;
      const info = await probeAv1(display, levelIdx, fps, probes);
      if (info?.supported !== false) {
        return { levelIdx, fps, smooth: info?.smooth, powerEfficient: info?.powerEfficient };
      }
    }
  }
  return null;
}

export async function setViewerOffer(pc, display, fps, codec) {
  const offer = await pc.createOffer();
  const normalizedCodec = String(codec || 'auto').toUpperCase();
  if (normalizedCodec === 'AV1') {
    // Keep native local SDP for receive-only WebKit.
    await pc.setLocalDescription(offer);
    const probes = [];
    const info = await av1DecodeInfo(display, fps, probes);
    // MediaCapabilities may reject both parameterized queries even when
    // WebRTC offers Main and actually decodes it. On explicit selection,
    // try the host-sized stream under the existing first-frame guard.
    // videoOffer still requires Main and respects explicit lower levels.
    return { av1LevelIdx: info?.levelIdx ?? 12, av1Fps: info?.fps ?? 30, probes, info };
  }
  const wantH264 = normalizedCodec === 'AUTO' || normalizedCodec === 'H264';
  const wantH265 = normalizedCodec === 'AUTO' || normalizedCodec === 'H265' || normalizedCodec === 'HEVC';
  if ((!wantH264 && !wantH265) || !navigator.mediaCapabilities?.decodingInfo) {
    await pc.setLocalDescription(offer);
    return { hevcLevel: null };
  }

  const { pixelWidth: width, pixelHeight: height } = display;
  const replacements = new Map();
  let h264Work = Promise.resolve();
  if (wantH264) {
    const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
    const targetIdx = levels.findIndex(([, frame, second]) => blocks <= frame && blocks * fps <= second);
    const maxIdx = targetIdx === -1 ? levels.length - 1 : targetIdx;
    const targetLevel = levels[maxIdx][0];

    // Chrome's default H.264 offer advertises 720p30 even on 4K60 hardware.
    // Check the actual decoder for each H.264 profile shared with VideoToolbox.
    const profileIDs = new Set([...offer.sdp.matchAll(/profile-level-id=((?:42e0|640c|6400)[0-9a-f]{2})\b/gi)]
      .map((m) => m[1]));
    h264Work = Promise.all([...profileIDs].map(async (id) => {
      const currentLevel = parseInt(id.slice(-2), 16);
      if (currentLevel >= targetLevel) return;
      for (let i = maxIdx; i >= 0; i--) {
        const [lvl, frame, second] = levels[i];
        if (lvl <= currentLevel) break;
        const higher = id.slice(0, 4) + lvl.toString(16).padStart(2, '0');
        const [w, h] = fittedSize(width, height, fps, 16, frame, second);
        const video = { contentType: 'video/H264;packetization-mode=1;profile-level-id=' + higher,
          width: w, height: h, framerate: fps, bitrate: Math.min(50000000, Math.round(w * h * fps * 0.12)) };
        const ok = await cachedDecodingCheck(`h264:${higher}:${w}x${h}@${fps}`, video,
          (info) => info.supported && info.smooth);
        if (ok) {
          replacements.set(id, higher);
          break;
        }
      }
    }));
  }

  const h265PTs = new Set(
    wantH265
      ? [...offer.sdp.matchAll(/^a=rtpmap:(\d+)\s+(?:H265|HEVC)\/90000\b/gim)].map((m) => m[1])
      : []
  );
  const hevcWork = h265PTs.size
    ? probeHEVCLevel(display, fps, normalizedCodec === 'AUTO')
    : Promise.resolve(null);

  const [, verifiedHEVCLevel] = await Promise.all([h264Work, hevcWork]);

  const sdpWithH264 = applyH264LevelUpgrades(offer.sdp, replacements);
  const sdpWithBoth = applyHEVCLevelUpgrade(sdpWithH264, h265PTs, verifiedHEVCLevel);

  if (sdpWithBoth === offer.sdp) {
    await pc.setLocalDescription(offer);
    return { hevcLevel: verifiedHEVCLevel };
  }

  try {
    await pc.setLocalDescription({ type: offer.type, sdp: sdpWithBoth });
  } catch (error) {
    // Browsers that forbid configuring fmtp through the SDP use their own offer.
    if (error.name !== 'InvalidModificationError') throw error;
    if (sdpWithBoth !== sdpWithH264 && sdpWithH264 !== offer.sdp) {
      try {
        await pc.setLocalDescription({ type: offer.type, sdp: sdpWithH264 });
        return { hevcLevel: verifiedHEVCLevel };
      } catch (h264Error) {
        if (h264Error.name !== 'InvalidModificationError') throw h264Error;
      }
    }
    await pc.setLocalDescription(offer);
  }
  return { hevcLevel: verifiedHEVCLevel };
}

export function createJitterBufferController(pc, isActive) {
  let videoReceiver = null;
  let targetMs = null;
  let timer = null;
  const apply = (ms) => {
    if (!videoReceiver || targetMs === ms) return;
    targetMs = ms;
    if ('playoutDelayHint' in videoReceiver) videoReceiver.playoutDelayHint = ms === null ? null : ms / 1000;
    if ('jitterBufferTarget' in videoReceiver) videoReceiver.jitterBufferTarget = ms;
  };
  const stop = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const probe = async () => {
    if (!isActive() || !videoReceiver || pc.connectionState !== 'connected') return;
    try {
      const report = await pc.getStats();
      if (!isActive()) return;
      let pair = null;
      for (const r of report.values()) {
        if (r.type === 'candidate-pair' && (r.selected || (r.nominated && r.state === 'succeeded'))) {
          pair = r;
          break;
        }
      }
      const rttMs = Number.isFinite(pair?.currentRoundTripTime) ? pair.currentRoundTripTime * 1000 : null;
      if (rttMs !== null) {
        if (rttMs >= 80) apply(50);
        else if (rttMs >= 20) apply(30);
        else if (rttMs < 3) apply(0);
        else if (rttMs < 15) apply(null);
      }
    } catch {}
  };
  const schedule = (delayMs, step = 0) => {
    stop();
    if (!isActive() || pc.connectionState !== 'connected') return;
    timer = setTimeout(async () => {
      timer = null;
      await probe();
      schedule(step === 0 ? 400 : (step === 1 ? 900 : 5000), step + 1);
    }, delayMs);
  };
  return {
    setReceiver(receiver) { videoReceiver = receiver || null; },
    start() { schedule(200, 0); },
    stop,
  };
}

// Only mode 1 can be packetized by TailRTC. Keep RTX for loss recovery.
const modeOne = /(?:^|;)\s*packetization-mode=1(?:;|$)/i;

export function h264Preferences(codecs) {
  const video = codecs.filter(c => /^video\/h264$/i.test(c.mimeType) && modeOne.test(c.sdpFmtpLine));
  if (!video.length) throw new Error('H.264 packetization mode 1 required');
  const high = c => /profile-level-id=6400/i.test(c.sdpFmtpLine);
  video.sort((a, b) => high(b) - high(a));
  return video.concat(codecs.filter(c => /^video\/rtx$/i.test(c.mimeType)));
}

// Some browsers lack setCodecPreferences. Enforce the same constraint on
// every signaled offer, including when audio is added to an existing session.
export function h264Offer(sdp) {
  return videoOffer(sdp, 'H264');
}

export function videoOffer(sdp, codec, av1LevelIdx) {
  if (codec === 'AV1') {
    const main = av1MainPayloads(sdp);
    if (!main.size) throw new Error('AV1 Main unavailable');
    return av1LevelIdx === 12 || av1LevelIdx === 8
      ? offerAv1Level(sdp, main, av1LevelIdx) : sdp;
  }
  return sdp.split(/(?=^m=)/m).map(section => {
    if (!section.startsWith('m=video ')) return section;
    const lines = section.split(/\r?\n/);
    const [media, port, transport, ...pts] = lines[0].split(/\s+/);
    const codecs = new Map(), params = new Map();
    for (const line of lines) {
      const map = /^a=rtpmap:(\d+)\s+([^/]+)/i.exec(line);
      const fmtp = /^a=fmtp:(\d+)\s+(.+)/i.exec(line);
      if (map) codecs.set(map[1], map[2].toLowerCase());
      if (fmtp) params.set(fmtp[1], fmtp[2]);
    }
    const primary = pts.filter(pt => codecs.get(pt) === 'h264' && modeOne.test(params.get(pt)));
    if (!primary.length) throw new Error('H.264 packetization mode 1 required');
    const keep = pts.filter(pt => primary.includes(pt) || (codecs.get(pt) === 'rtx' &&
      primary.includes(/\bapt=(\d+)\b/i.exec(params.get(pt))?.[1])));
    lines[0] = [media, port, transport, ...keep].join(' ');
    return lines.filter(line => {
      const attr = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)\b/i.exec(line);
      return !attr || keep.includes(attr[1]);
    }).join('\r\n');
  }).join('');
}
