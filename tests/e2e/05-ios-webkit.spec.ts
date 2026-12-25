import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  BASE_URL, ROOT, apiUser, connectGameSocket, createGameViaApi, expectNoHorizontalOverflow, expectNoPageErrors, openGmTab, openUserPage, waitForMapReady,
} from './helpers';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const APPLE_DEVICES = [
  { name: 'iphone-se-375x667', width: 375, height: 667 },
  { name: 'iphone-14-pro-393x852', width: 393, height: 852 },
  { name: 'iphone-15-pro-max-430x932', width: 430, height: 932 },
];

const shot = async (page: any, name: string) => {
  await page.screenshot({ path: path.join(ROOT, `docs/screenshots/webkit-${name}.jpg`), type: 'jpeg', quality: 75 });
};

test.beforeAll(() => {
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });
});

// Runs in the `webkit-ios` Playwright project (WebKit engine, Safari-like iPhone rendering).
for (const dev of APPLE_DEVICES) {
  test(`WebKit Safari ${dev.name} — auth, accueil, salon, partie active, fin de partie`, async ({ browser }) => {
    test.setTimeout(150_000);
    const viewport = { width: dev.width, height: dev.height };

    // 1) Auth page in WebKit.
    const anon = await browser.newContext({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: IPHONE_UA });
    await anon.addInitScript(() => localStorage.setItem('mh_skip_splash', '1'));
    const auth = await anon.newPage();
    await auth.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await expect(auth.locator('#auth-username')).toBeVisible({ timeout: 12000 });
    await auth.waitForTimeout(700);
    await expectNoHorizontalOverflow(auth, `webkit ${dev.name} auth`);
    await shot(auth, `${dev.name}-auth`);
    await anon.close();

    // 2) Signed-in flow (GM) with socket-driven hider/seeker.
    const gmUser = await apiUser('wk', 'Safari');
    const hiderUser = await apiUser('wh', 'Cacheur');
    const seekerUser = await apiUser('ws', 'Chasseur');
    const { code } = await createGameViaApi(gmUser, {}, `iOS ${dev.name}`);
    const gm = await openUserPage(browser, gmUser, { viewport, mobile: true, userAgent: IPHONE_UA, deviceScaleFactor: 2, geolocation: { latitude: 48.8566, longitude: 2.3522, accuracy: 8 } });
    const { page } = gm;
    await expect(page.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12000 });
    await page.waitForTimeout(700);
    await expectNoHorizontalOverflow(page, `webkit ${dev.name} home`);
    await expect(page.locator('.bottom-nav')).toBeVisible();
    await shot(page, `${dev.name}-home`);

    await page.locator('[data-testid="open-join-game"]').click();
    await page.locator('[data-testid="join-code-input"]').fill(code);
    await page.locator('[data-testid="join-game-submit"]').click();
    await expect(page.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12000 });

    const hs = await connectGameSocket(hiderUser, code, 'hider');
    const ss = await connectGameSocket(seekerUser, code, 'seeker');
    await hs.timeout(5000).emitWithAck('location:update', { lat: 48.85675, lng: 2.35226, accuracy: 9, altitude: 48 });
    await ss.timeout(5000).emitWithAck('location:update', { lat: 48.8565, lng: 2.35205, accuracy: 9, altitude: 48 });
    await expect(page.locator('.lobby-player')).toHaveCount(3, { timeout: 8000 });
    await page.waitForTimeout(900);
    await expectNoHorizontalOverflow(page, `webkit ${dev.name} lobby`);
    await shot(page, `${dev.name}-lobby`);

    await page.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="start-game"]').click();
    await expect(page.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12000 });
    await waitForMapReady(page, 14_000);
    await page.waitForTimeout(1800);
    await expectNoHorizontalOverflow(page, `webkit ${dev.name} active`);
    const box = await page.evaluate(() => {
      const screen = document.querySelector('[data-testid="game-screen"]')!.getBoundingClientRect();
      const map = document.querySelector('.mobile-map-stage')!.getBoundingClientRect();
      const panel = document.querySelector('.sheet-body')!.getBoundingClientRect();
      return { screenH: screen.height, innerH: window.innerHeight, mapH: map.height, panelH: panel.height };
    });
    expect(box.screenH).toBeLessThanOrEqual(box.innerH + 2);
    expect(box.mapH).toBeGreaterThanOrEqual(240);
    expect(box.panelH).toBeGreaterThan(55);
    await shot(page, `${dev.name}-active`);

    // 3) End + summary + History on WebKit.
    await openGmTab(page, true);
    await page.locator('[data-testid="gm-end-open"]').scrollIntoViewIfNeeded();
    await page.locator('[data-testid="gm-end-open"]').click();
    await page.locator('[data-testid="gm-end-confirm"]').click();
    await expect(page.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 12000 });
    await page.waitForTimeout(1000);
    await expectNoHorizontalOverflow(page, `webkit ${dev.name} ended`);
    await shot(page, `${dev.name}-ended`);
    await expect(page.locator('.result-banner')).toBeVisible();

    // 4) History detail modal with trail map.
    await page.locator('[data-testid="exit-game-btn"]').click();
    await page.locator('[data-testid="exit-confirm"]').click();
    await expect(page.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12000 });
    await page.locator('[data-testid="bottom-nav-history"]').click();
    const card = page.locator('[data-testid="history-card"]').filter({ hasText: `iOS ${dev.name}` }).first();
    await expect(card).toBeVisible({ timeout: 10000 });
    await card.locator('[data-testid="history-open"]').click();
    await expect(page.locator('[data-testid="history-map"]')).toBeVisible({ timeout: 12000 });
    await page.waitForTimeout(800);
    await expectNoHorizontalOverflow(page, `webkit ${dev.name} history modal`);
    await shot(page, `${dev.name}-history`);
    await page.locator('.modal-close').click();

    await expectNoPageErrors(gm.errors, `webkit ${dev.name}`);
    hs.disconnect();
    ss.disconnect();
    await gm.context.close();
  });
}
