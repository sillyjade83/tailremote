import test from 'node:test';
import assert from 'node:assert/strict';
import { audioOptions, setFollowHostMute } from '../web/audio.js';

const host = { supportsFollowHostMute: true };
const setting = 'tailremote.followHostMute';

test('legacy hosts omit the setting and only explicit support enables it', async () => {
  for (const supportsFollowHostMute of [undefined, false, 'true', 1]) {
    const session = { id: 'old', ...audioOptions({ supportsFollowHostMute }) };
    assert.deepEqual(session, { id: 'old' });
    await assert.rejects(setFollowHostMute(session, true, () => session));
  }
  globalThis.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.deepEqual(audioOptions(host), { followHostMute: true });
  globalThis.localStorage = { getItem: () => 'invalid' };
  assert.deepEqual(audioOptions(host), { followHostMute: true });
});

test('session setting is boolean, live, serialized and saved only after a successful response', async t => {
  const storage = new Map();
  globalThis.localStorage = { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) };
  const session = { id: 's/1', ...audioOptions(host) };
  const current = () => session;
  let respond;
  const post = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { respond = resolve; }));
  for (const value of [1, 'false', null, undefined]) {
    await assert.rejects(setFollowHostMute(session, value, current));
  }
  assert.equal(post.mock.callCount(), 0);
  const pending = setFollowHostMute(session, false, current);
  await assert.rejects(setFollowHostMute(session, true, current));
  assert.equal(post.mock.callCount(), 1);
  const [url, opts] = post.mock.calls[0].arguments;
  assert.equal(url, '/api/sessions/s%2F1/audio-mute');
  assert.equal(opts.method, 'POST');
  assert.deepEqual(JSON.parse(opts.body), { followHostMute: false });
  assert.equal(storage.size, 0);
  respond(new Response(null, { status: 204 }));
  await pending;
  assert.equal(session.followHostMute, false);
  assert.equal(storage.get(setting), '0');
  assert.deepEqual(audioOptions(host), { followHostMute: false });
  const failed = setFollowHostMute(session, true, current);
  respond(new Response('{}', { status: 400 }));
  await assert.rejects(failed);
  assert.equal(session.followHostMute, false);
  assert.equal(session.mutePending, null);
  const stale = setFollowHostMute(session, true, () => null);
  respond(new Response(null, { status: 204 }));
  await stale;
  assert.equal(storage.get(setting), '0');
});
