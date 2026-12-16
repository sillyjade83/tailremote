import test from 'node:test';
import assert from 'node:assert/strict';
import { inputProtocol, textChunks } from '../web/input-protocol.js';

function pair() {
  const sent = [], changes = [];
  const channel = { readyState: 'open', send: data => sent.push(JSON.parse(data)) };
  const p = inputProtocol(channel, features => changes.push(features));
  p.open();
  const offer = { type: 'InputCapabilities', v: 2, nativeTouch: true, maxContacts: 1, keys: true, text: true, maxBytes: 4 };
  return { p, sent, changes, offer };
}

test('only a matching handshake enables native contact frames', () => {
  const { p, sent, changes, offer } = pair();
  assert.deepEqual(sent, [{ type: 'InputHello', v: 2 }]);
  assert.equal(p.receive({ ...offer, v: 3 }), false);
  assert.equal(p.contact({ action: 'down' }), false);
  p.receive(offer);
  for (const action of ['down', 'update', 'cancel']) p.contact({ action, id: 7, x: 0.2, y: 1 });
  assert.deepEqual(sent.slice(1).map(e => [e.type, e.action, e.id]), [
    ['TouchInput', 'down', 7], ['TouchInput', 'update', 7], ['TouchInput', 'cancel', 7],
  ]);
  assert.equal(changes.at(-1).nativeTouch, true);
  p.close();
});

test('Send Text waits for matching acknowledgments and stops on rejection or disconnect', async () => {
  const { p, sent, offer } = pair();
  await assert.rejects(p.sendText('old host'));
  p.receive(offer);
  const value = 'A中😀𠀀\r\nB';
  assert.deepEqual([...textChunks(value, 4)], ['A中', '😀', '𠀀', '\nB']);
  const sending = p.sendText(value);
  for (let seq = 1; seq <= 4; seq++) {
    assert.equal(sent.length, seq + 1);
    assert.equal(sent.at(-1).seq, seq);
    p.receive({ type: 'TextResult', v: 2, seq: seq - 1, ok: true });
    await Promise.resolve();
    assert.equal(sent.length, seq + 1);
    p.receive({ type: 'TextResult', v: 2, seq, ok: true });
    await Promise.resolve();
  }
  await sending;
  assert.equal(sent.slice(1).map(m => m.text).join(''), 'A中😀𠀀\nB');
  const rejected = p.sendText('12345678');
  p.receive({ type: 'TextResult', v: 2, seq: 5, ok: false });
  await assert.rejects(rejected, /partial/);
  assert.equal(sent.at(-1).text, '1234');
  const lost = p.sendText('lost');
  p.close();
  await assert.rejects(lost, /uncertain/);
});
