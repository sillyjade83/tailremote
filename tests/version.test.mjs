import test from 'node:test';
import assert from 'node:assert/strict';
import { newer } from '../web/version.js';

test('viewer ordering follows numeric SemVer and prerelease precedence', () => {
  const versions = ['1.9.9', '1.10.0', '2.0.0-alpha', '2.0.0-alpha.1', '2.0.0-alpha.beta',
    '2.0.0-beta', '2.0.0-rc.2', '2.0.0-rc.10', '2.0.0', '2.0.1', '2.1.0', '10.0.0'];
  versions.forEach((a, i) => versions.forEach((b, j) => assert.equal(newer(a, b), i > j, a + ' vs ' + b)));
  assert.ok(newer('9007199254740993.0.0', '9007199254740992.0.0'));
});

test('invalid versions and build metadata cannot authorize a refresh', () => {
  for (const invalid of ['3', '3.1', 'v3.0.0', '3.0.0.1', '3.0.0x', '03.0.0', '3.00.0', '3.0.0-01',
    '3.0.0-rc..1', '3.0.0-rc.', '3.0.0-rc.01', '3.0.0-rc_1', '3.0.0+', '3.0.0+.', null, 3]) {
    assert.equal(newer(invalid, '2.1.0'), false, String(invalid));
    assert.equal(newer('4.0.0', invalid), false, String(invalid));
  }
  assert.equal(newer('2.1.0+ffff', '2.1.0+aaaa'), false);
  assert.equal(newer('2.1.0+ffff', '2.1.0'), false);
});
