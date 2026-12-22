import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const generator = fileURLToPath(new URL('../scripts/generate-latest-json.mjs', import.meta.url));
const version = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
const suffixes = ['windows-x64-setup.exe', 'windows-x64.zip'];

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'tailremote-packages-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [generator, '--version', version,
    '--repo', 'test/host', '--artifacts-dir', '.', '--aliases-dir', 'latest', ...args],
    { cwd, encoding: 'utf8', env: { ...process.env, R2_RELEASE_BASE: '' } });
  return { cwd, run };
}

test('release metadata hashes only the two versioned Windows artifacts and their aliases', t => {
  const { cwd, run } = fixture(t);
  for (const suffix of suffixes) writeFileSync(join(cwd, `TailRemoteTouch-${version}-${suffix}`), suffix);
  writeFileSync(join(cwd, 'TailRemoteTouch-other.zip'), 'ignore');
  const result = run('--notes', 'Test notes');
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(readFileSync(join(cwd, 'latest.json')));
  assert.equal(manifest.product, 'TailRemoteTouch');
  assert.equal(manifest.version, version);
  assert.equal(manifest.notes, 'Test notes');
  assert.deepEqual(Object.keys(manifest.platforms).sort(), ['windows-x64', 'windows-x64-setup']);
  const sums = suffixes.map(suffix => {
    const alias = `TailRemoteTouch-${suffix}`;
    const filename = `TailRemoteTouch-${version}-${suffix}`;
    const sha256 = createHash('sha256').update(suffix).digest('hex');
    const key = suffix.replace(/\.(exe|zip)$/, '');
    assert.deepEqual(manifest.platforms[key], {
      version, sha256, urls: [`https://github.com/test/host/releases/download/v${version}/${filename}`],
    });
    assert.equal(readFileSync(join(cwd, 'latest', alias), 'utf8'), suffix);
    assert.equal(readFileSync(join(cwd, 'latest', alias + '.sha256'), 'utf8'), `${sha256}  ${alias}\n`);
    return `${sha256}  ${filename}\n`;
  });
  assert.equal(readFileSync(join(cwd, 'SHA256SUMS.txt'), 'utf8'), sums.join(''));
  assert.equal(run('--r2-base', 'https://example.org/downloads/').status, 0);
  const mirrored = JSON.parse(readFileSync(join(cwd, 'latest.json')));
  assert.equal(mirrored.platforms['windows-x64'].urls[1],
    `https://example.org/downloads/v${version}/TailRemoteTouch-${version}-windows-x64.zip`);
});

for (const suffix of suffixes) {
  test(`missing, wrong-version or empty ${suffix} stops metadata generation`, t => {
    const { cwd, run } = fixture(t);
    const other = suffixes.find(s => s !== suffix);
    writeFileSync(join(cwd, `TailRemoteTouch-${version}-${other}`), other);
    writeFileSync(join(cwd, `TailRemoteTouch-0.0.0-${suffix}`), suffix);
    assert.notEqual(run().status, 0);
    writeFileSync(join(cwd, `TailRemoteTouch-${version}-${suffix}`), '');
    assert.notEqual(run().status, 0);
    for (const path of ['latest.json', 'latest', 'SHA256SUMS.txt']) {
      assert.equal(existsSync(join(cwd, path)), false);
    }
  });
}

test('original TailRemote packages cannot satisfy Touch manifest inputs', t => {
  const { cwd, run } = fixture(t);
  for (const suffix of suffixes) writeFileSync(join(cwd, `TailRemote-${version}-${suffix}`), suffix);
  assert.notEqual(run().status, 0);
  assert.equal(existsSync(join(cwd, 'latest.json')), false);
});

test('CI metadata follows a renamed repository and fails closed without a target', t => {
  const { cwd } = fixture(t);
  for (const suffix of suffixes) writeFileSync(join(cwd, `TailRemoteTouch-${version}-${suffix}`), suffix);
  const run = repo => spawnSync(process.execPath, [generator, '--version', version, '--artifacts-dir', '.'],
    { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: repo, R2_RELEASE_BASE: '' } });
  assert.notEqual(run('').status, 0);
  assert.equal(run('example/tailremote-touch').status, 0);
  const manifest = JSON.parse(readFileSync(join(cwd, 'latest.json')));
  for (const platform of Object.values(manifest.platforms)) {
    assert.ok(platform.urls[0].startsWith('https://github.com/example/tailremote-touch/releases/'));
  }
});
