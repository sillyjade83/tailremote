import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerCodec, capabilityText, codecChoices, codecOptions, detectVideo, liveVideo, negotiationQueue,
  preferCodec, validCodec,
} from '../web/video-codecs.js';

const host = {
  codecs: codecOptions, liveCodec: true,
  videoEncoders: codecOptions.map(codec => ({ codec, kind: codec === 'VP9' ? 'software' : 'hardware', name: codec })),
};
const receiver = codecOptions.map(codec => ({ mimeType: 'video/' + codec }));
const screen = { pixelWidth: 1920, pixelHeight: 1080 };
const answer = codec => ({ sdp: 'm=video 9 UDP/TLS/RTP/SAVPF 104\r\na=rtpmap:104 ' + codec + '/90000\r\n' });

test('Auto prioritizes efficient smooth decode and hardware, then compression', async () => {
  const calls = [];
  const rows = await detectVideo(host, receiver, screen, 60, {
    async decodingInfo({ type, video }) {
      assert.equal(type, 'webrtc');
      calls.push(video);
      return { supported: true, smooth: true, powerEfficient: !video.contentType.includes('AV1') };
    },
  });
  assert.equal(calls.length, 4);
  assert.equal(calls[2].width, 1280);
  assert.equal(calls[2].framerate, 30);
  assert.deepEqual(codecChoices(rows, 'auto'), ['H265', 'H264', 'VP9', 'AV1']);
  assert.equal(codecChoices(rows, 'AV1')[0], 'AV1');
  rows[3].powerEfficient = true;
  assert.equal(codecChoices(rows, 'auto')[0], 'AV1');
  assert.match(capabilityText(rows), /supported yes.*efficient yes/);
});

test('old host, unknown probes, profile mismatch and unsupported browser', async () => {
  const old = await detectVideo({ codecs: codecOptions }, receiver, screen, 60);
  assert.deepEqual(codecChoices(old, 'AV1'), ['H265', 'H264']);
  const rows = await detectVideo(host, [receiver[0],
    { ...receiver[2], sdpFmtpLine: 'profile-id=2' },
    { ...receiver[3], sdpFmtpLine: 'profile=1' }], screen, 60, { decodingInfo() { throw Error(); } });
  assert.deepEqual(codecChoices(rows, 'VP9'), ['H264']);
  assert.equal(rows[0].powerEfficient, undefined);
  const no = await detectVideo(host, receiver, screen, 60, {
    decodingInfo: async () => ({ supported: false }),
  });
  assert.deepEqual(codecChoices(no, 'auto'), []);
  const absent = await detectVideo(host, [], screen, 60);
  assert.equal(absent[3].available, false);
  assert.equal(validCodec('vp8'), 'auto');
  for (const name of ['auto', ...codecOptions]) assert.equal(validCodec(name), name);
});

test('prefer profile zero, retain fallback entries and detect answer codec', () => {
  const wrong = { ...receiver[2], sdpFmtpLine: 'profile-id=2' };
  const capabilities = [wrong, ...receiver];
  let sorted;
  preferCodec({ setCodecPreferences(list) { sorted = list; } }, capabilities, 'VP9');
  assert.equal(sorted[0], receiver[2]);
  assert.equal(sorted.length, capabilities.length);
  assert.equal(capabilities[0], wrong);
  assert.equal(answerCodec(answer('AV1').sdp), 'AV1');
});

test('serialized changes retain the peer, roll back rejected offers and show startup fallback', async () => {
  const events = [];
  let active = true;
  const pc = {
    localDescription: { sdp: 'offer' },
    async setLocalDescription({ type }) { events.push(type); this.signalingState = 'stable'; },
    async setRemoteDescription({ sdp }) { events.push(answerCodec(sdp)); this.signalingState = 'stable'; },
  };
  const session = {
    pc, audio: true, negotiate: negotiationQueue(pc, () => active),
    videoCapabilities: await detectVideo(host, receiver, screen, 60),
    sendRaw: () => events.push('keyframe'),
  };
  const control = liveVideo(session, {
    active: () => active, release: () => events.push('released'),
    offer: () => { pc.signalingState = 'have-local-offer'; },
    post: async body => {
      assert.equal(body.audio, true);
      if (body.codec === 'VP9') throw Error();
      return answer(body.codec);
    },
    notify: message => events.push(message), check() {},
  });
  await Promise.all([session.negotiate(async () => events.push('audio')), control.change('VP9')]);
  assert.deepEqual(events.slice(0, 4), ['audio', 'released', 'rollback', 'AV1']);
  assert.match(session.codecNotice, /VP9 negotiation failed.*AV1/);
  await control.failed();
  assert.equal(session.activeCodec, 'H265');
  assert.match(session.codecNotice, /AV1 failed to start/);
  assert.equal(session.pc, pc);
  const count = events.length;
  active = false;
  await control.change('AV1');
  assert.equal(events.length, count);
});

test('switching quality reprobes HEVC and upgrades once on the existing peer', async () => {
  const pc = { localDescription: { sdp: 'offer' }, async setRemoteDescription() {} };
  const session = {
    pc, audio: true, negotiate: negotiationQueue(pc, () => true),
    videoCapabilities: await detectVideo(host, receiver, screen, 60), sendRaw() {},
  };
  const sent = [];
  const checks = [{ level: 120, width: 1920, height: 1080, fps: 30, supported: true, smooth: true }];
  const controller = liveVideo(session, {
    active: () => true, release() {}, check() {}, notify() {},
    detect: () => detectVideo(host, receiver, screen, 30),
    probe: async () => ({ level: 120, checks }),
    offer: async (_, result) => ({ hevcLevel: result.level, checks: result.checks }),
    post: async body => { sent.push(body); return answer('H265'); },
  });
  controller.start('H265', 'H265', answer('H265'), { hevcLevel: 93 });
  await controller.refresh();
  await controller.refresh();
  assert.equal(session.pc, pc);
  assert.equal(session.hevcLevel, 120);
  assert.equal(session.videoCapabilities[1].framerate, 30);
  assert.match(capabilityText(session.videoCapabilities, session.hevcChecks), /level-id 120 · 1920×1080 @ 30 fps · supported yes · smooth yes/);
  assert.deepEqual(sent, [{ codec: 'H265', sdp: 'offer', audio: true, hevcLevel: 120 }]);
});

test('a stale HEVC check cannot switch back after choosing H264', async () => {
  const pc = { localDescription: { sdp: 'offer' }, async setRemoteDescription() {} };
  const rows = await detectVideo(host, receiver, screen, 30);
  const session = { pc, videoCapabilities: rows, negotiate: negotiationQueue(pc, () => true), sendRaw() {} };
  let resolveProbe;
  const sent = [];
  const controller = liveVideo(session, {
    active: () => true, release() {}, check() {}, notify() {},
    detect: async () => rows,
    probe: () => new Promise(resolve => { resolveProbe = resolve; }),
    offer: async () => ({}),
    post: async body => { sent.push(body.codec); return answer(body.codec); },
  });
  controller.start('H265', 'H265', answer('H265'), { hevcLevel: 93 });
  const pending = controller.refresh();
  await Promise.resolve();
  await controller.change('H264');
  resolveProbe({ level: 120, checks: [] });
  await pending;
  assert.deepEqual(sent, ['H264']);
  assert.equal(session.activeCodec, 'H264');
  assert.equal(session.hevcChecks, undefined);
});
