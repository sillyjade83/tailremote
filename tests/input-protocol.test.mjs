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

test('old hosts retain keys and lose no pointer semantics when negotiation times out', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, sent, changes } = pair();
  t.mock.timers.tick(1500);
  assert.deepEqual(changes.at(-1), { keys: true, nativeTouch: false, text: false });
  assert.equal(p.contact({ action: 'down', id: 0, x: 0, y: 0 }), false);
  assert.equal(sent.length, 1);
  p.close();
});

test('a lost text acknowledgment stops further chunks and disables resending', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, sent, changes, offer } = pair();
  p.receive(offer);
  const result = p.sendText('first chunk only');
  t.mock.timers.tick(5000);
  await assert.rejects(result, /acknowledgment/);
  assert.equal(sent.length, 2);
  assert.equal(changes.at(-1).text, false);
  await assert.rejects(p.sendText('retry'), /unavailable/);
  p.close();
});

test('the negotiated UTF-8 limit preserves supplementary characters and normalized line endings', async () => {
  const { p, sent, offer } = pair();
  p.receive({ ...offer, keys: false, maxBytes: 4096 });
  const prefix = '中'.repeat(255);
  const sending = p.sendText(prefix + '😀\r\n\t𠀀');
  assert.equal(sent.at(-1).text, prefix);
  p.receive({ type: 'TextResult', v: 2, seq: 1, ok: true });
  await Promise.resolve();
  assert.equal(sent.at(-1).text, '😀\n\t𠀀');
  p.receive({ type: 'TextResult', v: 2, seq: 2, ok: true });
  await sending;
  p.close();
});

test('invalid UTF-16 is rejected before transmitting even a valid prefix', async () => {
  const { p, sent, offer } = pair();
  p.receive(offer);
  for (const invalid of ['valid prefix\ud800', '\udc00']) {
    await assert.rejects(p.sendText(invalid), /Invalid Unicode/);
  }
  assert.equal(sent.length, 1);
  p.close();
});

test('debug acknowledgments do not gate motion, and a stale epoch cannot replace a newer one', () => {
  const events = [], sent = [];
  const debug = {
    reset() {}, close() {},
    sent: e => events.push(e.action),
    receive: msg => events.push(msg.type),
  };
  const channel = { readyState: 'open', send: data => sent.push(JSON.parse(data)) };
  const p = inputProtocol(channel, () => {}, debug);
  p.open();
  assert.equal(sent[0].touchDebug, true);
  p.receive({ type: 'InputCapabilities', v: 2, keys: true, nativeTouch: true, maxContacts: 1, epoch: 4 });
  for (const action of ['down', 'update', 'update', 'up']) p.contact({ id: 0, action, x: 0, y: 0 });
  assert.deepEqual(sent.slice(1).map(m => [m.seq, m.epoch]), [[1,4], [2,4], [3,4], [4,4]]);
  for (let seq = 1; seq <= 4; seq++) p.receive({ v: 2, type: 'TouchResult', seq });
  assert.equal(events.filter(e => e === 'TouchResult').length, 4);
  for (const epoch of [5, 4]) p.receive({ type: 'TouchGeometry', v: 2, epoch });
  p.contact({ id: 0, action: 'down', x: 0, y: 0 });
  assert.equal(sent.at(-1).epoch, 5);
  p.close();
});

test('300 ms simulated RTT preserves touch order without waiting for the previous receipt', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delivered = [], receipts = [];
  const channel = {
    readyState: 'open',
    send(data) {
      const frame = JSON.parse(data);
      if (frame.type !== 'TouchInput') return;
      setTimeout(() => {
        delivered.push(frame);
        setTimeout(() => p.receive({ type: 'TouchResult', v: 2, seq: frame.seq }), 150);
      }, 150);
    },
  };
  const p = inputProtocol(channel, () => {}, {
    reset() {}, close() {}, sent() {},
    receive: msg => { if (msg.type === 'TouchResult') receipts.push(msg.seq); },
  });
  p.open();
  p.receive({ type: 'InputCapabilities', v: 2, nativeTouch: true, maxContacts: 1, epoch: 3 });
  const actions = ['down', ...Array(24).fill('update'), 'up', 'down', 'cancel'];
  for (const [i, action] of actions.entries()) {
    p.contact({ id: 0, action, x: 0.5, y: 1 - i / actions.length });
    t.mock.timers.tick(16);
  }
  assert.ok(delivered.length > receipts.length && receipts.length < actions.length);
  t.mock.timers.tick(150);
  t.mock.timers.tick(150);
  assert.deepEqual(delivered.map(m => m.action), actions);
  assert.deepEqual(receipts, actions.map((_, i) => i + 1));
  p.close();
});

test('touch reset backs off, requires a fresh epoch, and stops after three failures', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [], errors = [];
  const p = inputProtocol({ readyState: 'open', send: s => sent.push(JSON.parse(s)) },
    (_, error) => { if (error) errors.push(error); });
  const hello = { type: 'InputCapabilities', v: 2, nativeTouch: true, maxContacts: 1, keys: true, epoch: 1 };
  p.open();
  p.receive(hello);
  p.receive({ type: 'TouchError', v: 2, epoch: 1, error: 'up', win32: 87 });
  t.mock.timers.tick(1);
  p.receive(hello);
  assert.equal(p.contact({ action: 'down' }), false);
  t.mock.timers.tick(250);
  p.receive({ ...hello, epoch: 2, nativeTouch: false, touchError: 5 });
  assert.deepEqual(errors, []);
  t.mock.timers.tick(500);
  p.receive({ ...hello, epoch: 3, nativeTouch: false, touchError: 5 });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Native touch rejected .*up Win32 87.*reset Win32 5/);
  t.mock.timers.tick(6000);
  assert.equal(sent.filter(m => m.recoverTouch).length, 3);
  assert.equal(p.contact({ action: 'down' }), false);
  t.mock.timers.tick(1);
  assert.equal(sent.filter(m => m.recoverTouch).length, 4);
  p.receive({ ...hello, epoch: 4 });
  assert.equal(p.contact({ action: 'down' }), true);
  p.receive({ type: 'TouchError', v: 2, epoch: 4, error: 'down', win32: 5 });
  p.close();
  t.mock.timers.tick(10000);
  assert.equal(sent.filter(m => m.recoverTouch).length, 4);
});

test('desktop capabilities stop pending resets and never mistake an unknown desktop for Winlogon', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { p, sent, changes, offer } = pair();
  p.receive({ ...offer, epoch: 1 });
  p.receive({ type: 'TouchError', v: 2, epoch: 1, error: 'access-denied', win32: 5 });
  const blocked = { ...offer, nativeTouch: false, desktopChanged: true, touchError: 5 };
  p.receive({ ...blocked, epoch: 2, touchReason: 'desktop-unavailable' });
  assert.equal(p.contact({ action: 'down' }), false);
  assert.equal(changes.at(-1).touchReason, 'desktop-unavailable');
  p.receive({ type: 'TouchGeometry', v: 2, epoch: 4 });
  p.receive({ ...blocked, epoch: 3, touchReason: 'secure-desktop' });
  assert.equal(changes.at(-1).touchReason, 'secure-desktop');
  assert.equal(changes.at(-1).epoch, 4);
  p.receive({ ...offer, desktopChanged: true, epoch: 5 });
  p.receive({ ...blocked, epoch: 3, touchReason: 'secure-desktop' });
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 1);
  assert.equal(changes.at(-1).nativeTouch, true);
  assert.equal(p.contact({ action: 'down' }), true);
  assert.equal(sent.at(-1).epoch, 5);
  p.close();
});
