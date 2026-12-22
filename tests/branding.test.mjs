import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const product = 'TailRemote Touch';

test('installed viewer keeps its origin identity, standalone launch and icon paths', () => {
  const manifest = JSON.parse(read('web/viewer.webmanifest'));
  for (const key of ['name', 'short_name']) assert.equal(manifest[key], product);
  for (const key of ['id', 'scope', 'start_url']) assert.equal(manifest[key], '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.launch_handler.client_mode, 'focus-existing');
  const html = read('web/index.html');
  for (const name of ['apple-mobile-web-app-title', 'application-name']) {
    assert.ok(html.includes('name="' + name + '" content="' + product + '"'));
  }
  assert.ok(html.includes('<title>' + product + '</title>'));
  assert.ok(html.includes('<span>' + product + '</span>'));
  assert.ok(html.includes('rel="manifest" href="/viewer.webmanifest"'));
  assert.deepEqual(manifest.icons.map(icon => icon.src), ['/icon.svg', '/icon-180.png']);
  for (const icon of manifest.icons) {
    assert.ok(html.includes('href="' + icon.src + '"'));
    assert.ok(read('web' + icon.src).length > 0);
  }
});

test('every supported locale brands connection, driver and troubleshooting text without fallback', () => {
  const source = read('web/i18n.js').split('const UPDATE_DICT')[0];
  const languages = [...source.matchAll(/^  '?([\w-]+)'?: \{\n([\s\S]*?)^  \},?$/gm)];
  assert.deepEqual(languages.map(m => m[1]), ['en','zh-Hans','zh-Hant','ja','ko','de','fr','es','pt']);
  for (const [,lang,table] of languages) {
    for (const key of ['conn.sameDevice','sas.requiresUnlock','brand.driverMissing','panel.relayFixPrompt']) {
      const line = table.split('\n').find(s => s.includes("'" + key + "':"));
      assert.ok(line?.includes(product), lang + ' ' + key);
      if (key === 'panel.relayFixPrompt') {
        for (const field of ['guide','host','path','detail']) assert.ok(line.includes('{' + field + '}'));
      }
    }
    assert.match(table, /'brand\.source': '[^']+'/);
  }
});

test('native localized title, tray, setup and license remain branded', () => {
  const locales = [...read('windows/host/I18n.cpp').matchAll(/constexpr Table (\w+) = \{([\s\S]*?)\n\};/g)];
  assert.equal(locales.length, 9);
  for (const [,name,table] of locales) {
    const rows = table.trim().split('\n');
    assert.equal(rows[0], '"TailRemote Touch",', name);
    assert.ok(rows[1].includes(product), name);
    assert.doesNotMatch(table, /TailRemote(?! Touch)|Touch Touch/);
    assert.ok(table.includes('AGPL-3.0'));
  }
  assert.match(read('windows/installer/Installer.cpp'), /blob\/custom-ui\/LICENSE/);
  assert.doesNotMatch(read('windows/installer/Installer.cpp'), /tailremote\.com\/privacy/);
});

test('bundled Mbed TLS terms match the pinned upstream license blob', () => {
  const license = readFileSync(new URL('../licenses/mbedtls-3.6.4.txt', import.meta.url));
  const hash = createHash('sha1').update('blob ' + license.length + '\0').update(license).digest('hex');
  assert.equal(hash, '776ac77eaf5a0da545f95ad7386b9954378fa8ae');
});
