import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startTestServer } from './helpers.js';

test('field kit: /field-kit/ is served as a static sub-app while / stays the main SPA', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'manhunt-kit-dist-'));
  const kitDir = join(distDir, 'field-kit');
  mkdirSync(join(kitDir, 'fonts'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>MAIN_APP_SHELL</title>');
  writeFileSync(join(kitDir, 'index.html'), '<!doctype html><title>FIELD_KIT_SHELL</title>');
  writeFileSync(join(kitDir, 'app.js'), 'console.log("kit");');
  writeFileSync(join(kitDir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
  writeFileSync(join(kitDir, 'manifest.webmanifest'), '{"name":"Manhunt — Paris field kit"}');
  writeFileSync(join(kitDir, 'fonts', 'barlow-400.woff2'), Buffer.from('wOF2test'));

  const srv = await startTestServer({ serveWeb: true, distDir });
  try {
    const root = await fetch(`${srv.baseUrl}/`);
    assert.equal(root.status, 200);
    assert.match(await root.text(), /MAIN_APP_SHELL/);

    const spa = await fetch(`${srv.baseUrl}/some/client/route`);
    assert.equal(spa.status, 200);
    assert.match(await spa.text(), /MAIN_APP_SHELL/);

    const kit = await fetch(`${srv.baseUrl}/field-kit/`);
    assert.equal(kit.status, 200);
    assert.match(kit.headers.get('content-type') || '', /text\/html/);
    assert.equal(kit.headers.get('cache-control'), 'no-cache');
    assert.match(await kit.text(), /FIELD_KIT_SHELL/);

    const kitNoSlash = await fetch(`${srv.baseUrl}/field-kit`, { redirect: 'follow' });
    assert.equal(kitNoSlash.status, 200);
    assert.match(await kitNoSlash.text(), /FIELD_KIT_SHELL/);

    const kitIndex = await fetch(`${srv.baseUrl}/field-kit/index.html`);
    assert.equal(kitIndex.status, 200);
    assert.match(await kitIndex.text(), /FIELD_KIT_SHELL/);

    const js = await fetch(`${srv.baseUrl}/field-kit/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') || '', /javascript/);
    assert.match(await js.text(), /kit/);

    const sw = await fetch(`${srv.baseUrl}/field-kit/sw.js`);
    assert.equal(sw.status, 200);
    assert.match(sw.headers.get('content-type') || '', /javascript/);
    assert.equal(sw.headers.get('cache-control'), 'no-cache');

    const manifest = await fetch(`${srv.baseUrl}/field-kit/manifest.webmanifest`);
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers.get('content-type') || '', /manifest\+json/);
    assert.equal(manifest.headers.get('cache-control'), 'no-cache');

    const font = await fetch(`${srv.baseUrl}/field-kit/fonts/barlow-400.woff2`);
    assert.equal(font.status, 200);
    assert.match(font.headers.get('content-type') || '', /font\/woff2/);

    const api = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(api.status, 200);
    assert.equal((await api.json()).ok, true);
  } finally {
    await srv.close();
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('field kit: missing build degrades to SPA and root SW never handles /field-kit/', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'manhunt-kit-dist-'));
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>MAIN_ONLY</title>');
  const srv = await startTestServer({ serveWeb: true, distDir });
  try {
    const kit = await fetch(`${srv.baseUrl}/field-kit/`);
    assert.equal(kit.status, 200);
    assert.match(await kit.text(), /MAIN_ONLY/); // SPA fallback, no server crash
    const root = await fetch(`${srv.baseUrl}/`);
    assert.match(await root.text(), /MAIN_ONLY/);
  } finally {
    await srv.close();
    rmSync(distDir, { recursive: true, force: true });
  }

  const swSource = readFileSync(resolve(import.meta.dirname, '..', '..', 'public', 'sw.js'), 'utf8');
  assert.match(swSource, /url\.pathname === '\/field-kit' \|\| url\.pathname\.startsWith\('\/field-kit\/'\)\) return;/);
});
