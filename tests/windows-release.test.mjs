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
    '--repo', 'test/host', '--artifacts-dir', '.', ...args],
    { cwd, encoding: 'utf8' });
  return { cwd, run };
}

test('test manifests bind both packages to HEAD without download URLs', t => {
  const { cwd, run } = fixture(t);
  for (const suffix of suffixes) writeFileSync(join(cwd, `TailRemoteTouch-${version}-${suffix}`), suffix);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const raw = readFileSync(join(cwd, 'latest.json'));
  const manifest = JSON.parse(raw);
  assert.equal(manifest.product, 'TailRemoteTouch');
  assert.equal(manifest.version, version);
  assert.equal(manifest.status, 'test');
  assert.equal(manifest.source.repository, 'test/host');
  assert.equal(manifest.source.commit, spawnSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).stdout.trim());
  assert.deepEqual(Object.keys(manifest.platforms).sort(), ['windows-x64', 'windows-x64-setup']);
  const hash = data => createHash('sha256').update(data).digest('hex');
  const sums = suffixes.map(suffix => {
    const filename = `TailRemoteTouch-${version}-${suffix}`;
    const sha256 = hash(suffix);
    assert.deepEqual(manifest.platforms[suffix.split('.')[0]], {
      version, filename, size: suffix.length, sha256, urls: [],
    });
    return `${sha256}  ${filename}\n`;
  });
  assert.equal(readFileSync(join(cwd, 'SHA256SUMS.txt'), 'utf8'),
    sums.join('') + `${hash(raw)}  latest.json\n`);
  assert.equal(run('--verify').status, 0);
  assert.notEqual(run('--production').status, 0);
  assert.notEqual(run('--version', '0.0.0').status, 0);
  for (const path of ['latest.json', 'SHA256SUMS.txt', ...suffixes.map(s => `TailRemoteTouch-${version}-${s}`)]) {
    const file = join(cwd, path);
    const bytes = readFileSync(file);
    writeFileSync(file, 'tampered');
    assert.notEqual(run('--verify').status, 0);
    writeFileSync(file, bytes);
  }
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
    { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: repo } });
  assert.notEqual(run('').status, 0);
  assert.equal(run('example/tailremote-touch').status, 0);
  const manifest = JSON.parse(readFileSync(join(cwd, 'latest.json')));
  assert.equal(manifest.source.repository, 'example/tailremote-touch');
  assert.notEqual(run('invalid/repo/../path').status, 0);
});
