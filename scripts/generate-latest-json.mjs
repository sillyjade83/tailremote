// Generate or independently recheck the two Windows packages. No network access.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const string = { type: 'string' };
const { values: args } = parseArgs({ options: {
  version: string, repo: string, 'artifacts-dir': string, 'notes-file': string,
  production: { type: 'boolean' }, verify: { type: 'boolean' },
} });
const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...params) => execFileSync('git', ['-C', root, ...params], { encoding: 'utf8' }).trim();
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
if (args.version !== version || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version) ||
    version.split('.').some(n => Number(n) > 65535)) throw Error('Invalid version or VERSION mismatch');
const dir = args['artifacts-dir'] || 'dist';
const repository = args.repo ?? process.env.GITHUB_REPOSITORY ?? 'sillyjade83/tailremote-touch';
if (!/^[\w-]+\/[\w-][\w.-]*$/.test(repository)) throw Error('Invalid repository');
const commit = git('rev-parse', 'HEAD');
const modified = git('status', '--porcelain', '--untracked-files=no') !== '';
const production = !!args.production;
if (production && (modified || repository !== 'sillyjade83/tailremote-touch' || !args['notes-file'])) {
  throw Error('Production metadata requires clean Touch sources and approved notes');
}
const notes = args['notes-file'] ? readFileSync(args['notes-file'], 'utf8').trim()
  : `TailRemote Touch ${version} test build. Manual installation only.`;
if (!notes || (production && !notes.startsWith(`## TailRemote Touch v${version}\n`))) {
  throw Error('Missing or mismatched notes');
}
const platforms = {};
const digest = data => createHash('sha256').update(data).digest('hex');
let sums = '';
for (const [key, suffix] of [['windows-x64-setup', 'windows-x64-setup.exe'], ['windows-x64', 'windows-x64.zip']]) {
  const filename = `TailRemoteTouch-${version}-${suffix}`;
  const bytes = readFileSync(join(dir, filename));
  if (!bytes.length) throw Error(`Empty Windows package: ${filename}`);
  const sha256 = digest(bytes);
  const urls = production ? [`https://github.com/${repository}/releases/download/v${version}/${filename}`] : [];
  platforms[key] = { version, filename, size: bytes.length, sha256, urls };
  sums += `${sha256}  ${filename}\n`;
}
const manifest = JSON.stringify({
  product: 'TailRemoteTouch', version, status: production ? 'production' : 'test',
  source: { repository, commit, modified }, notes, platforms,
}, null, 2) + '\n';
sums += `${digest(manifest)}  latest.json\n`;
for (const [file, data] of [['latest.json', manifest], ['SHA256SUMS.txt', sums]]) {
  const path = join(dir, file);
  if (args.verify) {
    if (!readFileSync(path).equals(Buffer.from(data))) throw Error(`Invalid ${file}`);
  } else writeFileSync(path, data);
}
console.log(`${args.verify ? 'Verified' : 'Generated'} Windows x64 metadata for ${version} @ ${commit}`);
