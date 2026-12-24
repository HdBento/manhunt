import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { BASE_URL, ROOT, apiUser, expectNoPageErrors, openUserPage } from './helpers';

test('PWA hors-ligne : service worker, shell en cache, dernier état de partie, reconnexion et tuiles de carte en cache', async ({ browser }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });
  const user = await apiUser('pwa', 'PWA');
  const { context, page, errors } = await openUserPage(browser, user, {
    viewport: { width: 390, height: 844 },
    mobile: true,
    geolocation: { latitude: 48.8566, longitude: 2.3522, accuracy: 8 },
  });
  await expect(page.locator('[data-testid="open-create-game"]')).toBeVisible();

  // Manifest & icons are served and installable.
  const manifest = await page.evaluate(async () => {
    const res = await fetch('/manifest.webmanifest');
    const json = await res.json();
    return { name: json.name, display: json.display, icons: json.icons as { src: string; sizes: string }[] };
  });
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of manifest.icons) {
    const ok = await page.evaluate(async (src) => (await fetch(src)).ok, icon.src);
    expect(ok, `icon ${icon.src} should be reachable`).toBe(true);
  }
  const icon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  expect(icon).toBe('/icons/apple-touch-icon.png');

  // Service worker active and controlling the page.
  await expect.poll(async () => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return !!reg.active && !!navigator.serviceWorker.controller;
  }), { timeout: 10000 }).toBe(true);

  // Create a lobby through the UI so the game is cached.
  await page.locator('[data-testid="open-create-game"]').click();
  await page.locator('[data-testid="create-game-name"]').fill('Hors ligne');
  await page.locator('[data-testid="create-game-submit"]').click();
  await expect(page.locator('[data-testid="lobby-code"]')).toBeVisible({ timeout: 12000 });
  const code = (await page.locator('[data-testid="lobby-code"]').innerText()).trim();
  await page.waitForTimeout(3200); // let tiles load + cache + state snapshot persist

  // Shell and map tiles are in Cache Storage.
  const cacheInfo = await page.evaluate(async () => {
    const keys = await caches.keys();
    const counts: Record<string, number> = {};
    for (const k of keys) counts[k] = (await (await caches.open(k)).keys()).length;
    return { keys, counts };
  });
  expect(cacheInfo.keys.some((k) => k.endsWith('-shell'))).toBe(true);
  expect(cacheInfo.keys.some((k) => k.endsWith('-tiles'))).toBe(true);
  expect(cacheInfo.counts[`${cacheInfo.keys.find((k) => k.endsWith('-tiles'))}`]).toBeGreaterThan(0);

  // Online controlled reload, then cut the network completely.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="lobby-code"]')).toHaveText(code, { timeout: 10000 });
  await page.waitForTimeout(800);
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.offline-banner')).toContainText('Hors-ligne', { timeout: 10000 });
  await expect(page.locator('[data-testid="lobby-code"]')).toHaveText(code);
  await expect(page.locator('.offline-inline')).toContainText('actions désactivées');
  await expect(page.locator('.map-view')).toBeVisible();
  // Cached map tiles still paint while offline.
  const tilesOffline = await page.locator('.leaflet-tile-loaded').count();
  expect(tilesOffline).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-offline.jpg'), type: 'jpeg', quality: 80 });

  // Going back online reconnects the socket and removes the offline banners.
  await context.setOffline(false);
  await expect(page.locator('.offline-banner')).toHaveCount(0, { timeout: 15000 });
  await expect(page.locator('.offline-inline')).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator('[data-testid="lobby-panel"]')).toBeVisible();

  // A message sent after reconnection is persisted server-side (session repaired).
  await page.locator('[data-testid="gtab-chat"]').click();
  await page.locator('[data-testid="chat-input"]').fill('De retour en ligne');
  await page.locator('[data-testid="chat-send"]').click();
  await expect(page.locator('[data-testid="chat-message"]').filter({ hasText: 'De retour en ligne' })).toBeVisible({ timeout: 8000 });

  await expectNoPageErrors(errors, 'PWA offline');
  await context.close();
});
