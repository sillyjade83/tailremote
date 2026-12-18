import test from 'node:test';
import assert from 'node:assert/strict';
import { probeHEVCLevel } from '../web/codec.js';
import { videoPolicy, videoReadout, installVideoDebug, inboundVideo, videoInterval } from '../web/video-quality.js';

test('quality presets validate saved values and preserve the saver ceiling', () => {
  const auto = videoPolicy({ videoQuality: 'auto' }, 60);
  assert.deepEqual(auto, {
    videoQuality: 'auto', fps: 60, maxBitrateMbps: 50,
    degradationPreference: 'balanced', contentHint: 'detail',
  });
  for (const bad of [null, undefined, 1, '4:4:4', {}, 'SHARP'])
    assert.deepEqual(videoPolicy({ videoQuality: bad }, 999), auto);
  assert.deepEqual(videoPolicy({ videoQuality: 'sharp' }, 120), {
    videoQuality: 'sharp', fps: 30, maxBitrateMbps: 50,
    degradationPreference: 'maintain-resolution', contentHint: 'detail',
  });
  assert.deepEqual(videoPolicy({ videoQuality: 'smooth' }, 90), {
    videoQuality: 'smooth', fps: 90, maxBitrateMbps: 50,
    degradationPreference: 'maintain-framerate', contentHint: 'motion',
  });
  for (const videoQuality of ['auto', 'sharp', 'smooth']) {
    const saver = videoPolicy({ videoQuality, dataSaver: true }, 120);
    assert.equal(saver.maxBitrateMbps, 3);
    assert.equal(saver.fps, 30);
  }
});

const layout = { width: 430, height: 241.875, videoWidth: 1920, dpr: 3, scale: 1, fit: 'contain' };
test('mock getStats reports show receiver deltas, cumulative QP, scaling and host settings', async () => {
  const previous = { id: 'v', codecId: 'c', timestamp: 2000, framesDecoded: 30, bytesReceived: 100, packetsLost: 1, packetsReceived: 100 };
  const inbound = {
    ...previous, type: 'inbound-rtp', mediaType: 'video', timestamp: 4000, codecId: 'c',
    frameWidth: 1920, frameHeight: 1080, framesDecoded: 90, keyFramesDecoded: 2, qpSum: 2250,
    freezeCount: 0, bytesReceived: 3000100, packetsReceived: 298, packetsLost: 3,
    jitter: 0.004, decoderImplementation: 'VideoToolbox', powerEfficientDecoder: false,
  };
  const pc = { async getStats() { return new Map([
    ['a', { type: 'inbound-rtp', kind: 'audio' }], ['v', inbound],
    ['c', { mimeType: 'video/H265', sdpFmtpLine: 'profile-id=1;level-id=120' }],
    ['p', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.025 }],
  ]); } };
  const text = videoReadout(await pc.getStats(), previous, layout, videoPolicy({ videoQuality: 'sharp' }),
    { targetBitrate: 18000000, maxBitrate: 50000000, videoDebug: '[video] input=1920x1080' });
  for (const expected of ['H265 1920×1080', '30.0 fps', '12.00 Mbps', 'Decoded 90', 'avg QP 25.0',
    'freezes 0', 'keyframes 2', 'Jitter 4.0 ms', 'RTT 25 ms', 'lost 3 (1.0%)', 'VideoToolbox',
    'power efficient false', 'level 120', 'CSS 430.0×241.9', 'DPR 3.00', 'zoom 1.000×', 'contain',
    'Device px/source px 0.672', 'sharp', '18.00/50.00 Mbps', '[video] input=1920x1080']) {
    assert.ok(text.includes(expected), expected);
  }
});

test('missing Safari fields, counter resets and changed streams never invent rates or QP', () => {
  const record = { id: 'v', type: 'inbound-rtp', kind: 'video', timestamp: 1000, framesDecoded: 0, bytesReceived: 0 };
  const report = new Map([['v', record]]);
  for (const previous of [null, { id: 'v', timestamp: 100, bytesReceived: 500 }, { id: 'old', timestamp: 30 }]) {
    const text = videoReadout(report, previous, layout, videoPolicy());
    assert.doesNotMatch(text, /NaN|Infinity|undefined/);
    assert.match(text, /avg QP —/);
    assert.match(text, /— Mbps/);
  }
});

test('PNG capture uses the decoded image size even when CSS scales the video', t => {
  let canvas, children, draw, mime, clicked;
  const video = { videoWidth: 1920, videoHeight: 1080, readyState: 4, width: 430 };
  const original = globalThis.document;
  t.after(() => { globalThis.document = original; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.document = {
    getElementById: () => ({ append() {} }), body: { append() {} },
    createElement(tag) {
      if (tag === 'canvas') return canvas = {
        getContext() { return { drawImage(...args) { draw = args; } }; },
        toBlob(callback, type) { mime = type; callback(new Blob()); },
      };
      return { append(...items) { children = items; }, click() { clicked = this.download; }, remove() {} };
    },
  };
  installVideoDebug(video, () => null, videoPolicy, () => null);
  children.find(item => item.textContent === 'Save decoded frame').onclick();
  assert.deepEqual([canvas.width, canvas.height, mime], [1920, 1080, 'image/png']);
  assert.deepEqual(draw, [video, 0, 0, 1920, 1080]);
  assert.match(clicked, /1920x1080.*\.png$/);
  t.mock.timers.tick(60000);
});

test('codec switches select the active report and isolate drops, bitrate and fps', () => {
  const old = { type: 'inbound-rtp', kind: 'video', id: 'v', codecId: 'av', timestamp: 1000,
    framesDropped: 168, framesDecoded: 5, bytesReceived: 2000 };
  const vp9 = { ...old, codecId: 'vp', timestamp: 2000, framesDropped: 170, framesDecoded: 9,
    frameWidth: 1920, frameHeight: 1080, bytesReceived: 64500 };
  const reports = new Map([['old', old], ['current', vp9],
    ['av', { mimeType: 'video/AV1' }], ['vp', { mimeType: 'video/VP9' }]]);
  assert.equal(inboundVideo(reports, 'VP9'), vp9);
  for (const field of ['fps', 'mbps', 'drops']) assert.ok(Number.isNaN(videoInterval(vp9, old)[field]));
  const previous = { ...old, codecId: 'vp' };
  const sample = videoInterval(vp9, previous);
  assert.equal(sample.drops, 2);
  assert.equal(sample.mbps, 0.5);
  assert.equal(sample.fps, 4);
  const text = videoReadout(reports, previous, { ...layout, videoWidth: 1280, videoHeight: 720 },
    videoPolicy(), { frameWidth: 1280, frameHeight: 720, captureFps: 60, encoderFps: 30 }, vp9);
  assert.match(text, /VP9 1920×1080/);
  assert.match(text, /Video element 1280×720 · drops since sample 2 · total 170/);
  assert.match(text, /Requested 60 fps · encoder cap 30 fps/);
  assert.match(text, /Encoder input 1280×720/);
});

test('Windows HEVC can verify native 1080p30 when 1080p60 is unsupported', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const queries = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaCapabilities: { async decodingInfo({ video }) {
      queries.push([video.width, video.height, video.framerate]);
      return { supported: video.framerate === 30, smooth: true };
    } },
  } });
  try {
    const display = { pixelWidth: 1920, pixelHeight: 1080 };
    assert.equal(await probeHEVCLevel(display, 60, false, true), 120);
    assert.deepEqual(queries, [[1920, 1080, 60], [1920, 1080, 30]]);
    queries.length = 0;
    assert.equal(await probeHEVCLevel(display, 60, false, false), null);
    assert.ok(queries.every(q => q[2] === 60));
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  }
});

test('HEVC level 120 requires a fresh smooth prediction at 1080p30', async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let nativeSmooth = false;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaCapabilities: { async decodingInfo({ video }) {
      return { supported: true, smooth: nativeSmooth || video.width < 1920, powerEfficient: true };
    } },
  } });
  try {
    const display = { pixelWidth: 1920, pixelHeight: 1080 };
    const checks = [];
    assert.equal(await probeHEVCLevel(display, 30, false, true, checks), 93);
    assert.deepEqual(checks.map(c => [c.level, c.smooth]), [[120, false], [93, true]]);
    nativeSmooth = true;
    assert.equal(await probeHEVCLevel(display, 30, false, true), 120);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  }
});
