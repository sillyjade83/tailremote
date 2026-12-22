import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('public preview staging binds the tag and bytes to verified Windows CI inputs', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'touch-preview-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const version = '3.1.0';
  const tag = `v${version}-preview.1`;
  mkdirSync(join(cwd, 'scripts'));
  for (const name of ['generate-latest-json.mjs', 'prepare-preview.mjs']) {
    copyFileSync(new URL('../scripts/' + name, import.meta.url), join(cwd, 'scripts', name));
  }
  writeFileSync(join(cwd, 'VERSION'), version);
  git('init', '-q');
  git('add', 'VERSION', 'scripts');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  const env = { ...process.env, GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_REPOSITORY: 'test/repo' };
  const run = (name, overrides) => spawnSync(process.execPath,
    ['scripts/prepare-preview.mjs', name, 'input', 'output'], { cwd, env: { ...env, ...overrides } });
  const input = join(cwd, 'input');
  mkdirSync(input);
  const stem = `TailRemoteTouch-${version}`;
  const suffixes = ['-windows-x64-setup.exe', '-windows-x64.zip'];
  for (const suffix of suffixes) writeFileSync(join(input, stem + suffix), suffix);
  execFileSync(process.execPath, ['scripts/generate-latest-json.mjs', '--version', version,
    '--artifacts-dir', input], { cwd, env });
  for (const bad of ['v3.1.0', 'v3.1.1-preview.1', 'v3.1.0-preview.0', tag + '/extra']) {
    assert.notEqual(run(bad).status, 0);
  }
  assert.notEqual(run(tag, { GITHUB_SHA: '0'.repeat(40) }).status, 0);
  assert.notEqual(run(tag, { GITHUB_REPOSITORY: 'other/project' }).status, 0);
  const setup = join(input, stem + suffixes[0]);
  writeFileSync(setup, 'changed');
  assert.notEqual(run(tag).status, 0);
  writeFileSync(setup, suffixes[0]);
  const result = run(tag);
  assert.equal(result.status, 0, result.stderr.toString());
  const dir = join(cwd, 'output');
  const files = suffixes.map(s => stem + '-preview.1' + s);
  assert.deepEqual(readdirSync(dir).sort(), ['SHA256SUMS.txt', ...files].sort());
  files.forEach((file, i) => assert.equal(readFileSync(join(dir, file), 'utf8'), suffixes[i]));
  assert.equal(readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8'),
    files.map((file, i) => createHash('sha256').update(suffixes[i]).digest('hex') + '  ' + file + '\n').join(''));
  assert.notEqual(run(tag).status, 0);
});
