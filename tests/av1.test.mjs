import test from 'node:test';
import assert from 'node:assert/strict';
import { av1Available, av1Codecs, preferAv1, hasAv1Main, videoOffer, setViewerOffer } from '../web/codec.js';
import { av1Rate, av1Rates, av1RateReport, customAv1Rate, measuredFps, videoPolicy, videoReadout } from '../web/video-quality.js';

const main = { mimeType: 'video/AV1', sdpFmtpLine: 'profile=0;level-idx=5;tier=0' };
const high = { ...main, sdpFmtpLine: 'profile=1' };
const video = 'm=video 9 UDP/TLS/RTP/SAVPF ';
const streams = 'a=rtpmap:96 AV1/90000\r\na=fmtp:96 profile=0;level-idx=5;tier=0\r\n' +
  'a=rtpmap:97 rtx/90000\r\na=fmtp:97 apt=96\r\n';
const sdp = video + '96 97 98 99\r\n' + streams +
  'a=rtpmap:98 AV1/90000\r\na=fmtp:98 profile=1\r\na=rtpmap:99 H264/90000\r\na=fmtp:99 packetization-mode=1\r\n';

test('AV1 requires a Windows host and WebRTC Main receiver', () => {
  const host = { platform: 'windows', codecs: ['H264', 'AV1'] };
  const receiver = { getCapabilities: kind => kind === 'video' ? { codecs: [main] } : null };
  assert.equal(av1Available(host, receiver), true);
  assert.equal(av1Available({ platform: 'windows' }, receiver), false);
  assert.equal(av1Available({ ...host, codecs: ['H264'] }, receiver), false);
  assert.equal(av1Available(host, {}), false);
  assert.equal(av1Available(host, { getCapabilities() { throw Error(); } }), false);
  assert.deepEqual(av1Codecs([main, high, { ...main, sdpFmtpLine: 'profile=0;bit-depth=10' }]), [main]);
});

test('AV1 preserves the complete native SDP on initial and audio offers', () => {
  const audio = 'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n';
  const data = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
  for (const suffix of [data, data + audio]) {
    assert.equal(videoOffer(sdp + suffix, 'AV1'), sdp + suffix);
    assert.doesNotMatch(videoOffer(sdp + suffix, 'H264'), /AV1/);
  }
  assert.throws(() => videoOffer(sdp.replace('profile=0', 'profile=2'), 'AV1'), /unavailable/);
});

test('AV1 prioritizes Main without excluding sender codecs, even on decode-only receivers', () => {
  const h264 = { mimeType: 'video/H264' }, rtx = { mimeType: 'video/rtx' };
  const codecs = [h264, high, main, rtx];
  let seen;
  preferAv1({ setCodecPreferences(list) { seen = list; } }, codecs);
  assert.deepEqual(seen, [main, h264, high, rtx]);
  assert.equal(seen[0], main);
  assert.equal(codecs[0], h264);
  preferAv1({}, codecs);
  preferAv1({ setCodecPreferences() { throw new DOMException('unsupported', 'InvalidModificationError'); } }, codecs);
});

test('AV1 keeps local SDP native and requests Level 5.0 with a Level 4.0 fallback', async () => {
  const offer = { type: 'offer', sdp };
  let local;
  const pc = { createOffer: async () => offer, setLocalDescription: async d => { local = d; } };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      mediaCapabilities: { decodingInfo: async () => ({ smooth: true, supported: true }) },
    } });
    const display = { pixelWidth: 1440, pixelHeight: 900 };
    const settings = await setViewerOffer(pc, display, 30, 'AV1');
    assert.equal(settings.av1LevelIdx, 12);
    assert.equal(videoOffer(local.sdp, 'AV1', settings.av1LevelIdx), sdp.replace('idx=5', 'idx=12'));
    const probes = [];
    navigator.mediaCapabilities.decodingInfo = async ({ video }) => {
      probes.push([video.contentType, video.width, video.height, video.framerate]);
      return { supported: video.contentType.includes('level-idx=8') };
    };
    const fallback = await setViewerOffer(pc, { pixelWidth: 7680, pixelHeight: 4320 }, 30, 'AV1');
    assert.equal(fallback.av1LevelIdx, 8);
    assert.deepEqual(probes, [
      ['video/AV1;profile=0;level-idx=12;tier=0', 3840, 2160, 30],
      ['video/AV1;profile=0;level-idx=8;tier=0', 1920, 1080, 30],
    ]);
    assert.equal(videoOffer(local.sdp, 'AV1', fallback.av1LevelIdx), sdp.replace('idx=5', 'idx=8'));
    navigator.mediaCapabilities.decodingInfo = async () => ({ supported: false });
    // Rejected advisory probes + the WebRTC default used to fit
    // 1440×900 to 1296×810. Manual selection must try native first.
    const trial = await setViewerOffer(pc, display, 30, 'AV1');
    assert.equal(trial.av1LevelIdx, 12);
    const audio = 'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n';
    for (const suffix of ['', audio]) {
      assert.equal(videoOffer(local.sdp + suffix, 'AV1', trial.av1LevelIdx), sdp.replace('idx=5', 'idx=12') + suffix);
      const bare = video + '35\r\na=rtpmap:35 AV1/90000\r\n';
      assert.equal(videoOffer(bare + suffix, 'AV1', trial.av1LevelIdx),
        bare + 'a=fmtp:35 profile=0;level-idx=12;tier=0\r\n' + suffix);
      const limited = local.sdp.replace('idx=5', 'idx=4') + suffix;
      assert.equal(videoOffer(limited, 'AV1', trial.av1LevelIdx), limited);
    }
    navigator.mediaCapabilities.decodingInfo = undefined;
    assert.equal((await setViewerOffer(pc, display, 30, 'AV1')).av1LevelIdx, 12);
    assert.equal(local, offer);
    assert.equal(local.sdp, sdp);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});

test('Level 5.0 handles missing WebKit parameters and preserves other profiles and audio', () => {
  const audio = 'm=audio 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 opus/48000/2\r\na=fmtp:96 stereo=1\r\n';
  const bare = video + '35\r\na=rtpmap:35 AV1/90000\r\n';
  const expected = bare + 'a=fmtp:35 profile=0;level-idx=12;tier=0\r\n';
  assert.equal(videoOffer(bare + audio, 'AV1', 12), expected + audio);
  assert.equal(videoOffer(expected + audio, 'AV1', 12), expected + audio);
  assert.equal(videoOffer(sdp.replace(';level-idx=5', ''), 'AV1', 12),
    sdp.replace('level-idx=5;tier=0', 'tier=0;level-idx=12'));
  for (const level of [0, 4, 8, 9, 12]) {
    const native = sdp.replace('idx=5', 'idx=' + level);
    assert.equal(videoOffer(native, 'AV1', 12), native);
  }
});

test('only active AV1 Main payloads count in the video section of an offer or answer', () => {
  assert.ok(hasAv1Main('v=0\r\n' + sdp));
  assert.ok(hasAv1Main(video + '35\n' + 'a=rtpmap:35 av1/90000\n'));
  assert.ok(!hasAv1Main(sdp.replace('profile=0', 'bit-depth=10')));
  assert.ok(!hasAv1Main(sdp.replace('video 9 ', 'video 0 ')));
  assert.ok(!hasAv1Main(sdp.replace('96 97 98 99', '99')));
  assert.ok(!hasAv1Main(sdp.replace('video', 'audio')));
  assert.ok(!hasAv1Main(videoOffer(sdp, 'H264')));
  assert.ok(!hasAv1Main(''));
});

test('AV1 presets bound CPU and bandwidth and report actual decoded frames', () => {
  const policy = videoPolicy({ codec: 'AV1' }, 120);
  assert.equal(policy.fps, 30);
  assert.equal(policy.maxBitrateMbps, 12);
  assert.equal(videoPolicy({ codec: 'AV1', videoQuality: 'sharp' }).maxBitrateMbps, 12);
  assert.equal(videoPolicy({ codec: 'AV1', dataSaver: true }).maxBitrateMbps, 3);
  const uhd = { pixelWidth: 3840, pixelHeight: 2160 };
  assert.equal(videoPolicy({ codec: 'AV1' }, 60, uhd).maxBitrateMbps, 30);
  assert.equal(videoPolicy({ codec: 'AV1', dataSaver: true }, 60, uhd).maxBitrateMbps, 3);
  const report = new Map([['codec', { mimeType: 'video/AV1', sdpFmtpLine: 'profile=0;level-idx=8;tier=0' }], ['video', { type: 'inbound-rtp', kind: 'video',
    frameWidth: 1920, frameHeight: 1080, framesDecoded: 45, codecId: 'codec' }]]);
  const stats = videoReadout(report, null, {}, policy, { videoDebug: '[video] AV1 q64=21' });
  assert.match(stats, /AV1 1920×1080/);
  assert.match(stats, /level 4\.0/);
  assert.match(stats, /q64=21/);
  assert.match(videoReadout(report, null, { av1AcceptedIdx: '12' }, policy, {}), /negotiated level 5\.0/);
  assert.match(videoReadout(report, null, {}, policy, { av1LevelIdx: 5 }), /negotiated level 3\.1/);
});

test('only AV1 Maxxing uses the per-display FPS limit, independent of the H264 tiers', () => {
  assert.deepEqual(av1Rates, [15, 30, 45, 60, 75, 100]);
  for (const value of [undefined, 0, -1, 45.5, '75', 90, 120]) assert.equal(av1Rate(value), 30);
  for (const av1Fps of av1Rates) {
    const prefs = { codec: 'AV1', videoQuality: 'auto', av1Fps };
    assert.ok(customAv1Rate(prefs));
    assert.equal(videoPolicy(prefs, 60).fps, av1Fps);
    assert.equal(videoPolicy(prefs, 120).maxBitrateMbps, 12);
    for (const fixed of [{ dataSaver: true }, { videoQuality: 'sharp' }, { videoQuality: 'smooth' }]) {
      assert.equal(customAv1Rate({ ...prefs, ...fixed }), false);
      assert.equal(videoPolicy({ ...prefs, ...fixed }).fps, 30);
    }
    for (const hz of [30, 60, 90, 120]) {
      const h264 = { ...prefs, codec: 'H264' };
      assert.equal(customAv1Rate(h264), false);
      assert.equal(videoPolicy(h264, hz).fps, hz);
    }
  }
});

test('AV1 tries each selected ceiling with native Main even when the probe rejects playback', async t => {
  const display = { pixelWidth: 1440, pixelHeight: 900 };
  const pc = { createOffer: async () => ({ type: 'offer', sdp }), setLocalDescription: async () => {} };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  const seen = [];
  let max = 100;
  const decodingInfo = async ({ video }) => {
    seen.push([video.width, video.height, video.framerate]);
    return { supported: video.framerate <= max };
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaCapabilities: { decodingInfo } } });
  for (const fps of av1Rates) {
    const result = await setViewerOffer(pc, display, fps, 'AV1');
    assert.equal(result.av1LevelIdx, 12);
    assert.equal(result.av1Fps, fps);
    assert.deepEqual(seen.at(-1), [1440, 900, fps]);
  }
  await setViewerOffer(pc, { pixelWidth: 3840, pixelHeight: 2160 }, 100, 'AV1');
  assert.deepEqual(seen.at(-1), [3840, 2160, 30]);
  for (max of [30, 0]) {
    for (const fps of [45, 60, 75, 100]) {
      const attempt = await setViewerOffer(pc, display, fps, 'AV1');
      assert.equal(attempt.av1Fps, fps);
      assert.deepEqual(attempt.probes[0], { levelIdx: 12, fps, status: 'unsupported' });
      assert.ok(attempt.probes.every(p => p.fps === fps));
      const limited = sdp.replace('idx=5', 'idx=8');
      assert.equal(videoOffer(limited, 'AV1', attempt.av1LevelIdx), limited);
      assert.throws(() => videoOffer(sdp.replace('profile=0', 'profile=1'), 'AV1', attempt.av1LevelIdx),
        /AV1 Main unavailable/);
    }
  }
  const count = seen.length;
  assert.deepEqual(await setViewerOffer(pc, display, 60, 'H264'), { hevcLevel: null });
  assert.equal(seen.length, count);
  assert.doesNotMatch(videoOffer(sdp, 'H264'), /AV1/);
  const stats = videoReadout(new Map([['in', { kind: 'video', type: 'inbound-rtp', framesPerSecond: 41 }]]),
    null, {}, { fps: 100 }, { captureFps: 48, av1LevelIdx: 8 });
  assert.match(stats, /41.0 fps/);
  assert.match(stats, /Request 100 fps/);
  assert.match(stats, /AV1 ceiling 48 fps/);
});

test('AV1 rate trace distinguishes probe decisions, retries, live updates and host clamps', () => {
  const probes = [{ fps: 60, levelIdx: 12, status: 'unsupported' }];
  const session = { codec: 'AV1', requestedFps: 60, av1Trace: { sent: 60, probes } };
  const host = { requestedFps: 60, captureFps: 60, av1DisplayHz: 60, av1PixelBudgetFps: 192, av1LevelIdx: 12 };
  const report = () => av1RateReport(session, host, 40.5, 39.2);
  assert.equal(report().path, '60 → 60 → 60 fps');
  assert.equal(report().reason, 'none');
  assert.equal(report().probe, 'L5.0 @60 unsupported (advisory)');
  assert.equal(report().measured, 'Encoded 40.5 · decoded 39.2 fps');
  Object.assign(host, { captureFps: 48, av1PixelBudgetFps: 48, av1LevelIdx: 8 });
  assert.equal(report().path, '60 → 60 → 48 fps');
  assert.equal(report().reason, 'negotiated pixel-rate budget');
  Object.assign(host, { requestedFps: 30, captureFps: 30, av1PixelBudgetFps: 192, av1LevelIdx: 12 });
  session.av1Trace = { sent: 30, probes: [], retry: { sent: 60, probes, reason: 'first-frame' } };
  assert.equal(report().path, '60 → 30 → 30 fps');
  assert.equal(report().reason, 'startup retry (60 fps, first-frame)');
  assert.match(report().probe, /unsupported/);
  session.av1Trace = { sent: 60, probes: [] };
  assert.match(report().reason, /live update/);
  host.requestedFps = 60;
  host.av1DisplayHz = 30;
  assert.equal(report().path, '60 → 60 → 30 fps');
  assert.equal(report().reason, 'display refresh');
  host.av1PixelBudgetFps = 30;
  assert.equal(report().reason, 'display refresh · negotiated pixel-rate budget');
  host.av1DisplayHz = 60;
  assert.equal(report().reason, 'negotiated pixel-rate budget');
  host.av1PixelBudgetFps = 192;
  assert.equal(report().reason, 'host limit unknown');
  host.captureFps = 60;
  assert.equal(report().reason, 'none');
  assert.equal(av1RateReport({ ...session, codec: 'H264' }, host), null);
});

test('measured rates use counter deltas and independent monotonic clocks', () => {
  const prev = { sampleMs: 1000, framesEncoded: 90, timestamp: 8000, framesDecoded: 12, id: 'a' };
  const next = { sampleMs: 3000, framesEncoded: 170, timestamp: 8500, framesDecoded: 30, id: 'a' };
  assert.equal(measuredFps(next, prev, 'framesEncoded', 'sampleMs'), 40);
  assert.equal(measuredFps(next, prev, 'framesDecoded', 'timestamp'), 36);
  for (const before of [null, next, { ...prev, id: 'b' }, { ...prev, framesDecoded: 50 }]) {
    assert.equal(measuredFps(next, before, 'framesDecoded', 'timestamp'), null);
  }
});
