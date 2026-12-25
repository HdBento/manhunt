import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  BASE_URL, ROOT, apiUser, connectGameSocket, createGameViaApi, expectNoHorizontalOverflow, expectNoPageErrors, openGmTab, openUserPage, waitForMapReady,
} from './helpers';

interface MatrixViewport {
  name: string;
  width: number;
  height: number;
  device: string;
}

const VIEWPORTS: MatrixViewport[] = [
  { name: 'desktop-1440x900', width: 1440, height: 900, device: 'Desktop 1440×900' },
  { name: 'laptop-1280x720', width: 1280, height: 720, device: 'Laptop 1280×720' },
  { name: 'ipad-820x1180', width: 820, height: 1180, device: 'iPad 10.9" portrait' },
  { name: 'ipad-landscape-1180x820', width: 1180, height: 820, device: 'iPad 10.9" landscape' },
  { name: 'iphone-se-375x667', width: 375, height: 667, device: 'iPhone SE' },
  { name: 'iphone-13-mini-375x812', width: 375, height: 812, device: 'iPhone 13 mini' },
  { name: 'iphone-14-pro-393x852', width: 393, height: 852, device: 'iPhone 14 Pro' },
  { name: 'iphone-15-pro-max-430x932', width: 430, height: 932, device: 'iPhone 15 Pro Max' },
  { name: 'android-small-360x740', width: 360, height: 740, device: 'Android compact 360×740' },
  { name: 'pixel-7-412x915', width: 412, height: 915, device: 'Pixel 7' },
  { name: 'galaxy-fold-280x653', width: 280, height: 653, device: 'Galaxy Fold cover 280×653' },
  { name: 'small-phone-320x568', width: 320, height: 568, device: 'Petit téléphone 320×568' },
  { name: 'iphone-landscape-844x390', width: 844, height: 390, device: 'iPhone 14 landscape' },
  { name: 'android-landscape-915x412', width: 915, height: 412, device: 'Pixel 7 landscape' },
];

const shot = async (page: any, name: string) => {
  await page.screenshot({ path: path.join(ROOT, `docs/screenshots/matrix-${name}.jpg`), type: 'jpeg', quality: 72 });
};

test.beforeAll(() => {
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });
});

for (const vp of VIEWPORTS) {
  const mobileLayout = vp.width <= 1024;

  test(`${vp.device} — auth, accueil, salon, partie active, fin de partie`, async ({ browser }) => {
    test.setTimeout(120_000);
    const geoHub = { latitude: 48.8566, longitude: 2.3522, accuracy: 8 };

    // 1) Auth page (unauthenticated).
    const authCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: mobileLayout, hasTouch: mobileLayout, deviceScaleFactor: 1 });
    await authCtx.addInitScript(() => localStorage.setItem('mh_skip_splash', '1'));
    const authPage = await authCtx.newPage();
    await authPage.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await expect(authPage.locator('#auth-username')).toBeVisible({ timeout: 10000 });
    await authPage.waitForTimeout(500);
    await expectNoHorizontalOverflow(authPage, `${vp.name} auth`);
    await shot(authPage, `${vp.name}-auth`);
    await authCtx.close();

    // 2) Signed-in home + lobby + active game.
    const gmUser = await apiUser('g', 'GM');
    const hiderUser = await apiUser('h', 'Cacheur');
    const seekerUser = await apiUser('s', 'Chasseur');
    const { code } = await createGameViaApi(gmUser, {}, `Matrix ${vp.device}`);

    const gm = await openUserPage(browser, gmUser, { viewport: { width: vp.width, height: vp.height }, mobile: mobileLayout, geolocation: geoHub });
    const hider = await openUserPage(browser, hiderUser, { viewport: { width: vp.width, height: vp.height }, mobile: mobileLayout, geolocation: { latitude: 48.85675, longitude: 2.35225, accuracy: 8 } });
    const { page: gp } = gm; const { page: hp } = hider;

    await expect(gp.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 10000 });
    await gp.waitForTimeout(600);
    await expectNoHorizontalOverflow(gp, `${vp.name} home`);
    if (mobileLayout) {
      await expect(gp.locator('.mobile-top')).toBeVisible();
      await expect(gp.locator('.bottom-nav')).toBeVisible();
      await expect(gp.locator('.sidebar')).toBeHidden();
    } else {
      await expect(gp.locator('.sidebar')).toBeVisible();
      await expect(gp.locator('.bottom-nav')).toBeHidden();
    }
    await shot(gp, `${vp.name}-home`);

    // Both join through the UI (GM is an existing member, hider joins as cacheur).
    for (const [page, user] of [[gp, gmUser], [hp, hiderUser]] as const) {
      await expect(page.locator('[data-testid="open-join-game"]')).toBeVisible({ timeout: 10000 });
      await page.locator('[data-testid="open-join-game"]').click();
      await page.locator('[data-testid="join-code-input"]').fill(code);
      await page.locator('[data-testid="join-game-submit"]').click();
      await expect(page.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12000 });
    }
    const seekerSocket = await connectGameSocket(seekerUser, code, 'seeker');
    await expect(gp.locator('.lobby-player')).toHaveCount(3, { timeout: 8000 });
    await expect(hp.locator('[data-testid="lobby-code"]')).toHaveText(code);
    await hp.waitForTimeout(1300);
    await expectNoHorizontalOverflow(hp, `${vp.name} lobby`);
    await shot(hp, `${vp.name}-lobby`);

    // Start the game from the GM UI.
    await gp.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
    await gp.locator('[data-testid="start-game"]').click();
    await expect(gp.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12000 });
    await expect(hp.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 10000 });
    await expect(hp.locator('.mobile-map-stage, .game-map-wrap').first()).toBeVisible();
    await hp.waitForTimeout(2200); // map tiles + live markers

    // Layout assertions for the active game screen.
    const metrics = await hp.evaluate(() => {
      const screen = document.querySelector('[data-testid="game-screen"]') as HTMLElement;
      const map = document.querySelector('.mobile-map-stage, .game-map-wrap') as HTMLElement;
      const panel = document.querySelector('.sheet-body, .game-left') as HTMLElement;
      const topbar = document.querySelector('.game-topbar') as HTMLElement;
      return {
        sw: document.documentElement.scrollWidth, iw: window.innerWidth,
        screenH: screen?.getBoundingClientRect().height, innerH: window.innerHeight,
        mapW: map?.getBoundingClientRect().width, mapH: map?.getBoundingClientRect().height,
        panelH: panel?.getBoundingClientRect().height,
        topbarRight: topbar?.getBoundingClientRect().right,
        mapEngine: document.querySelector('[data-testid="game-map"]')?.getAttribute('data-map-engine') || '',
        mapReady: document.querySelector('[data-testid="game-map"]')?.getAttribute('data-map-ready') || '',
        hasCanvas: !!document.querySelector('.maplibregl-canvas'),
        tiles: document.querySelectorAll('.leaflet-tile-loaded').length,
        pins: document.querySelectorAll('.map-view .mp, .map-view .mp-stack').length,
      };
    });
    expect(metrics.sw, `${vp.name} active overflow ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(metrics.iw + 1);
    expect(metrics.screenH ?? 0).toBeLessThanOrEqual(metrics.innerH + 2);
    expect(metrics.mapH ?? 0).toBeGreaterThanOrEqual(mobileLayout ? 240 : 300);
    expect(metrics.mapW ?? 0).toBeGreaterThan(150);
    if (mobileLayout) {
      expect(metrics.panelH ?? 0).toBeGreaterThan(55);
      await expect(hp.locator('.sheet-tabs')).toBeVisible();
    } else {
      const boxes = await hp.evaluate(() => {
        const l = document.querySelector('.game-left')!.getBoundingClientRect();
        const m = document.querySelector('.game-map-wrap')!.getBoundingClientRect();
        const r = document.querySelector('.game-right')!.getBoundingClientRect();
        return { lx: l.x, lw: l.width, mw: m.width, rw: r.width, rr: r.right, iw: window.innerWidth };
      });
      expect(boxes.lw).toBeGreaterThanOrEqual(280);
      expect(boxes.mw).toBeGreaterThanOrEqual(250);
      expect(boxes.rw).toBeGreaterThanOrEqual(280);
      expect(boxes.rr).toBeLessThanOrEqual(boxes.iw + 1);
    }
    await waitForMapReady(hp, 12_000);
    await shot(hp, `${vp.name}-active-hider`);
    await shot(gp, `${vp.name}-active-gm`);

    // 3) End game from GM UI → ended summary + trails, at the same viewport.
    await openGmTab(gp, mobileLayout);
    await expectNoHorizontalOverflow(gp, `${vp.name} gm panel`);
    await gp.locator('[data-testid="gm-end-open"]').scrollIntoViewIfNeeded();
    await gp.locator('[data-testid="gm-end-open"]').click();
    await gp.locator('[data-testid="gm-end-confirm"]').click();
    await expect(hp.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 12000 });
    await expect(gp.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 12000 });
    await hp.waitForTimeout(1300);
    await expectNoHorizontalOverflow(hp, `${vp.name} ended`);
    const endedMetrics = await hp.evaluate(() => {
      const summary = document.querySelector('[data-testid="ended-summary"]')!.getBoundingClientRect();
      const scroller = document.querySelector('.sheet-body, .game-left') as HTMLElement | null;
      return { top: summary.top, sw: document.documentElement.scrollWidth, iw: window.innerWidth, scrollTop: scroller?.scrollTop ?? 0 };
    });
    expect(endedMetrics.sw, `${vp.name} ended overflow`).toBeLessThanOrEqual(endedMetrics.iw + 1);
    expect(endedMetrics.scrollTop, `${vp.name} ended scroller should reset to top`).toBe(0);
    expect(endedMetrics.top, `${vp.name} ended summary should be visible inside viewport (${JSON.stringify(endedMetrics)})`).toBeLessThan(vp.height * 0.85);
    await shot(hp, `${vp.name}-ended`);
    const endedGmVisible = await gp.locator('[data-testid="ended-summary"]').isVisible();
    expect(endedGmVisible).toBe(true);

    await expectNoPageErrors(gm.errors, `${vp.name} GM`);
    await expectNoPageErrors(hider.errors, `${vp.name} hider`);
    seekerSocket.disconnect();
    await gm.context.close();
    await hider.context.close();
  });
}
