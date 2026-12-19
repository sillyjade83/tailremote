import test from 'node:test';
import assert from 'node:assert/strict';
import { av1Available, av1Codecs, videoOffer, setViewerOffer } from '../web/codec.js';
import { videoPolicy, videoReadout } from '../web/video-quality.js';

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

test('AV1-only SDP retains RTX and unrelated media on initial and audio offers', () => {
  const audio = 'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n';
  const data = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
  for (const suffix of [data, data + audio]) {
    assert.equal(videoOffer(sdp + suffix, 'AV1'), video + '96 97\r\n' + streams + suffix);
    assert.doesNotMatch(videoOffer(sdp + suffix, 'H264'), /AV1/);
  }
  assert.throws(() => videoOffer(sdp.replace('profile=0', 'profile=2'), 'AV1'), /unavailable/);
});

test('higher AV1 receive level needs a smooth decoder and accepted local description', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const display = { pixelWidth: 1920, pixelHeight: 1080 };
  try {
    for (const smooth of [false, true]) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
        mediaCapabilities: { decodingInfo: async () => ({ smooth, supported: true }) },
      } });
      const pc = { createOffer: async () => ({ type: 'offer', sdp }),
        setLocalDescription: async d => { pc.sdp = d.sdp; } };
      await setViewerOffer(pc, display, 30, 'AV1');
      assert.equal(pc.sdp, smooth ? sdp.replace('idx=5', 'idx=8') : sdp);
      pc.setLocalDescription = async d => {
        if (d.sdp !== sdp) throw Error('unsupported');
        pc.sdp = d.sdp;
      };
      await setViewerOffer(pc, display, 30, 'AV1');
      assert.equal(pc.sdp, sdp);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});

test('AV1 presets bound CPU and bandwidth and report actual decoded frames', () => {
  const policy = videoPolicy({ codec: 'AV1' }, 120);
  assert.equal(policy.fps, 30);
  assert.equal(policy.maxBitrateMbps, 12);
  assert.equal(videoPolicy({ codec: 'AV1', videoQuality: 'sharp' }).maxBitrateMbps, 16);
  assert.equal(videoPolicy({ codec: 'AV1', dataSaver: true }).maxBitrateMbps, 3);
  const report = new Map([['codec', { mimeType: 'video/AV1' }], ['video', { type: 'inbound-rtp', kind: 'video',
    frameWidth: 1920, frameHeight: 1080, framesDecoded: 45, codecId: 'codec' }]]);
  const stats = videoReadout(report, null, {}, policy, { videoDebug: '[video] AV1 q64=21' });
  assert.match(stats, /AV1 1920×1080/);
  assert.match(stats, /q64=21/);
});
