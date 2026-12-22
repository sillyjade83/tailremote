#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[name] = next;
      i++;
    } else {
      args[name] = true;
    }
  }
  return args;
}

const args = parseArgs(process.argv);
const version = String(args.version || '').replace(/^v/, '');
const tag = args.tag || `v${version}`;
const repo = args.repo || process.env.GITHUB_REPOSITORY;
if (typeof repo !== 'string' || !/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
  console.error('Provide --repo owner/repository or set GITHUB_REPOSITORY.');
  process.exit(1);
}
const artifactsDir = args['artifacts-dir'] || 'release-artifacts';
const r2Base = (args['r2-base'] || process.env.R2_RELEASE_BASE || '').replace(/\/+$/, '');
const outputPath = args.output || 'latest.json';
const notes = (typeof args.notes === 'string' && args.notes.trim()) ||
  (typeof args['notes-file'] === 'string' && existsSync(args['notes-file'])
    ? readFileSync(args['notes-file'], 'utf8').trim() : '') ||
  `TailRemote Touch ${version}`;

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: generate-latest-json.mjs --version <x.y.z> --artifacts-dir <dir> [--repo <owner/repo>] [--output <path>] [--aliases-dir <dir>]');
  process.exit(1);
}

const packages = {
  'windows-x64-setup': 'windows-x64-setup.exe',
  'windows-x64': 'windows-x64.zip',
};
const platforms = {};
const checksums = [];
for (const [key, suffix] of Object.entries(packages)) {
  const filename = `TailRemoteTouch-${version}-${suffix}`;
  const bytes = readFileSync(join(artifactsDir, filename));
  if (!bytes.length) throw new Error(`Empty Windows package: ${filename}`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const urls = [`https://github.com/${repo}/releases/download/${tag}/${filename}`];
  if (r2Base) urls.push(`${r2Base}/${tag}/${filename}`);
  platforms[key] = { version, urls, sha256 };
  checksums.push(`${sha256}  ${filename}\n`);
}

// Prepare release assets only after validating both packages.
const aliases = args['aliases-dir'];
if (aliases) {
  mkdirSync(aliases, { recursive: true });
  for (const [key, suffix] of Object.entries(packages)) {
    const alias = `TailRemoteTouch-${suffix}`;
    copyFileSync(join(artifactsDir, `TailRemoteTouch-${version}-${suffix}`), join(aliases, alias));
    writeFileSync(join(aliases, alias + '.sha256'), `${platforms[key].sha256}  ${alias}\n`);
  }
  writeFileSync(join(artifactsDir, 'SHA256SUMS.txt'), checksums.join(''));
}

let notesI18n = undefined;
if (args['notes-i18n-file'] && existsSync(args['notes-i18n-file'])) {
  notesI18n = JSON.parse(readFileSync(args['notes-i18n-file'], 'utf8'));
}

const manifest = {
  product: 'TailRemoteTouch',
  version,
  pubDate: new Date().toISOString().slice(0, 10),
  notes,
  ...(notesI18n ? { notesI18n } : {}),
  platforms,
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Generated ${outputPath} for v${version} with platforms: ${Object.keys(platforms).join(', ') || '(none)'}`);
