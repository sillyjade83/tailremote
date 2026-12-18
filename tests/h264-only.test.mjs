import test from 'node:test';
import assert from 'node:assert/strict';
import { h264Offer, h264Preferences } from '../web/codec.js';

test('preferences require mode 1, prefer High and retain retransmission', () => {
  const base = { mimeType: 'video/H264', sdpFmtpLine: 'packetization-mode=1' };
  const high = { ...base, sdpFmtpLine: 'profile-level-id=64001f;packetization-mode=1' };
  const rtx = { mimeType: 'video/rtx' };
  const other = [{ mimeType: 'video/H265' }, { ...base, sdpFmtpLine: 'packetization-mode=0' }];
  assert.throws(() => h264Preferences(other), /H\.264/);
  assert.deepEqual(h264Preferences([...other, base, rtx, high]), [high, base, rtx]);
});

test('signal only H264 and its RTX while preserving audio, wildcard feedback and data', () => {
  const audio = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n';
  const data = 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
  const media = 'm=video 9 UDP/TLS/RTP/SAVPF ';
  const other = 'a=rtpmap:99 H265/90000\r\na=rtcp-fb:99 nack\r\na=rtpmap:100 rtx/90000\r\na=fmtp:100 apt=99\r\na=rtpmap:101 AV1/90000\r\na=rtpmap:102 VP9/90000\r\n';
  const h264 = 'a=rtpmap:97 H264/90000\r\na=fmtp:97 packetization-mode=1\r\na=rtpmap:98 rtx/90000\r\na=fmtp:98 apt=97\r\na=rtcp-fb:* nack\r\n';
  assert.equal(h264Offer(audio + media + '99 100 97 98 101 102\r\n' + other + h264 + data),
    audio + media + '97 98\r\n' + h264 + data);
  assert.throws(() => h264Offer(media + '99\r\n' + other), /H\.264/);
});
