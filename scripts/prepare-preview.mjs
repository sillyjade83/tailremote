// Stage only the verified Windows packages. No signing or network access.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [tag, input, output] = process.argv.slice(2);
const version = readFileSync('VERSION', 'utf8').trim();
const match = /^v(\d+\.\d+\.\d+)-preview\.[1-9]\d*$/.exec(tag);
if (!match || match[1] !== version) throw Error('Expected v<VERSION>-preview.<positive integer>');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (commit !== process.env.GITHUB_SHA) throw Error('Wrong source commit');
execFileSync('git', ['diff', '--quiet', 'HEAD', '--']);
execFileSync(process.execPath, ['scripts/generate-latest-json.mjs', '--version', version,
  '--artifacts-dir', input, '--verify'], { stdio: 'inherit' });

// Keep tested bytes and numeric Windows versions. Only distribution names change.
mkdirSync(output);
let sums = '';
for (const suffix of ['windows-x64-setup.exe', 'windows-x64.zip']) {
  const bytes = readFileSync(join(input, `TailRemoteTouch-${version}-${suffix}`));
  const file = `TailRemoteTouch-${tag.slice(1)}-${suffix}`;
  writeFileSync(join(output, file), bytes);
  sums += `${createHash('sha256').update(bytes).digest('hex')}  ${file}\n`;
}
writeFileSync(join(output, 'SHA256SUMS.txt'), sums);
