import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  ARTIFACT_SHOTS,
  BASE_URL,
  OFFLINE_TILE_CACHE,
  ROOT,
  api,
  apiUser,
  connectGameSocket,
  countMapRepresentedPlayers,
  createGameViaApi,
  expandSettingsSection,
  expectNoHorizontalOverflow,
  expectNoPageErrors,
  expectNoWebGLErrors,
  joinViaUi,
  openGmTab,
  openUserPage,
  setRange,
  waitForMapReady,
} from './helpers';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const CENTER = { lat: 48.8566, lng: 2.3522 };

/** Offset latitude in degrees north of center by `meters`. */
function offsetLat(meters: number): number {
  return CENTER.lat + meters / 111_320;
}

/** Save screenshot to both artifact brain dir and docs/screenshots. */
async function saveShot(page: Page, engineTag: string, name: string) {
  fs.mkdirSync(ARTIFACT_SHOTS, { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });
  const filename = `v2-${engineTag}-${name}.jpg`;
  const artPath = path.join(ARTIFACT_SHOTS, filename);
  await page.screenshot({ path: artPath, type: 'jpeg', quality: 82 });
  fs.copyFileSync(artPath, path.join(ROOT, 'docs/screenshots', filename));
}

/** Real pointer drag helper that works reliably on both Chromium and WebKit. */
async function pointerDragVertical(page: Page, selector: string, deltaY: number, steps = 10) {
  const loc = page.locator(selector);
  await expect(loc).toBeVisible({ timeout: 8000 });
  const box = await loc.boundingBox();
  if (!box) throw new Error(`Missing bounding box for ${selector}`);
  const x = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const endY = Math.max(24, Math.min((page.viewportSize()?.height || 850) - 10, startY + deltaY));
  await page.mouse.move(x, startY);
  await page.mouse.down();
  await page.waitForTimeout(30);
  for (let i = 1; i <= steps; i++) {
    const y = startY + ((endY - startY) * i) / steps;
    await page.mouse.move(x, y);
    await page.waitForTimeout(18);
  }
  await page.mouse.up();
  await page.waitForTimeout(420);
}

/** Assert light-theme computed background is genuinely bright (no dark hardcoded page bg). */
async function expectLightThemeSurface(page: Page, label: string) {
  const info = await page.evaluate(() => {
    const theme = document.documentElement.getAttribute('data-theme');
    const bg = getComputedStyle(document.body).backgroundColor;
    const fg = getComputedStyle(document.body).color;
    const parseRgb = (s: string) => {
      const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const [br, bgc, bb] = parseRgb(bg);
    const [fr, fgc, fb] = parseRgb(fg);
    const bgLum = 0.299 * br + 0.587 * bgc + 0.114 * bb;
    const fgLum = 0.299 * fr + 0.587 * fgc + 0.114 * fb;
    return { theme, bg, fg, bgLum, fgLum };
  });
  expect(info.theme, `${label} data-theme`).toBe('light');
  expect(info.bgLum, `${label} light background should be bright: ${JSON.stringify(info)}`).toBeGreaterThan(190);
  expect(info.fgLum, `${label} light text should be dark: ${JSON.stringify(info)}`).toBeLessThan(90);
}

/** Verify a TacticalRadar canvas has a 1:1 circular box and non-blank painted pixels. */
async function expectValidRadarCanvas(page: Page, testId: string) {
  const canvas = page.locator(`[data-testid="${testId}"] canvas`).first();
  await expect(canvas).toBeVisible({ timeout: 8000 });
  const box = await canvas.boundingBox();
  expect(box, `${testId} bounding box`).not.toBeNull();
  expect(box!.width, `${testId} width`).toBeGreaterThan(80);
  expect(Math.abs(box!.width - box!.height), `${testId} 1:1 circular aspect (${box!.width}x${box!.height})`).toBeLessThanOrEqual(3);
  const nonZeroPixels = await canvas.evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d');
    if (!ctx) return 0;
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] > 20) count++;
    }
    return count;
  });
  expect(nonZeroPixels, `${testId} canvas should have painted pixels`).toBeGreaterThan(40);
}

export function registerV2Suite(opts: { engineTag: 'chromium' | 'webkit'; isWebKit: boolean }) {
  const { engineTag, isWebKit } = opts;
  const mobileUA = isWebKit ? IPHONE_UA : undefined;
  const primaryViewport = isWebKit ? { width: 393, height: 852 } : { width: 1440, height: 900 };
  const primaryMobile = isWebKit;

  test.describe(`Manhunt v2 Suite (${engineTag})`, () => {
    test('1. Splash (?boot=1), BrandMark, TacticalRadar, Thèmes Clair/Sombre/Nuit, Vibrations & Speechify Audio', async ({ browser }) => {
      test.setTimeout(120_000);

      // ── 1) Startup Splash via /?boot=1 + Unified BrandMark + Auth TacticalRadar ──
      const bootCtx = await browser.newContext({
        viewport: isWebKit ? { width: 393, height: 852 } : { width: 1280, height: 820 },
        isMobile: isWebKit,
        hasTouch: isWebKit,
        userAgent: mobileUA,
      });
      const bootPage = await bootCtx.newPage();
      const bootErrors: string[] = [];
      bootPage.on('pageerror', (e) => bootErrors.push(`PAGEERROR: ${e.message}`));
      bootPage.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource|net::ERR|WebSocket/.test(m.text())) {
          bootErrors.push(`CONSOLE: ${m.text()}`);
        }
      });

      await bootPage.goto(`${BASE_URL}/?boot=1`, { waitUntil: 'domcontentloaded' });
      const splash = bootPage.locator('[data-testid="startup-splash"]');
      await expect(splash).toBeVisible({ timeout: 5000 });
      await expect(splash.locator('svg.brand-mark')).toBeVisible();
      await bootPage.waitForTimeout(380);
      await saveShot(bootPage, engineTag, '01-splash');
      // Verify splash dismisses cleanly on its own (<= 2.6s)
      await expect(splash).toHaveCount(0, { timeout: 4500 });

      // Auth screen: BrandMark + TacticalRadar ambient + quick theme toggle
      await expect(bootPage.locator('.auth-screen svg.brand-mark').first()).toBeVisible();
      await bootPage.waitForTimeout(450);
      await expectValidRadarCanvas(bootPage, 'tactical-radar-ambient');
      await expectNoHorizontalOverflow(bootPage, `${engineTag} auth dark`);
      await saveShot(bootPage, engineTag, '02-auth-radar-dark');

      await bootPage.locator('[data-testid="auth-theme-toggle"]').click();
      await bootPage.waitForTimeout(250);
      await expectLightThemeSurface(bootPage, `${engineTag} auth light`);
      await expectNoHorizontalOverflow(bootPage, `${engineTag} auth light`);
      await saveShot(bootPage, engineTag, '03-auth-light');
      await expectNoPageErrors(bootErrors, `${engineTag} boot/auth`);
      await bootCtx.close();

      // ── 2) Signed-in Home PlayPanel Radar + Profile Themes + Vibration + Speechify TTS ──
      const u = await apiUser('v2p', 'AgentV2');
      const sess = await openUserPage(browser, u, {
        viewport: primaryViewport,
        mobile: primaryMobile,
        userAgent: mobileUA,
      });
      const { page } = sess;

      await expect(page.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12_000 });
      await page.waitForTimeout(450);
      await expectValidRadarCanvas(page, 'tactical-radar-hero');
      await saveShot(page, engineTag, '04-home-radar-dark');

      // Quick theme toggle on Home
      const quickToggle = page.locator(primaryMobile ? '[data-testid="mobile-theme-toggle"]' : '[data-testid="sidebar-theme-toggle"]');
      await quickToggle.click();
      await page.waitForTimeout(250);
      await expectLightThemeSurface(page, `${engineTag} home light`);
      await expectNoHorizontalOverflow(page, `${engineTag} home light`);
      await saveShot(page, engineTag, '05-home-light');

      // Profile panel: 3 themes + Speechify TTS + Custom Vibration studio
      await page.locator(primaryMobile ? '[data-testid="bottom-nav-profile"]' : '[data-testid="side-nav-profile"]').click();
      await expect(page.locator('[data-testid="theme-selector"]')).toBeVisible({ timeout: 8000 });
      await expectLightThemeSurface(page, `${engineTag} profile light`);
      await saveShot(page, engineTag, '06-profile-light');

      await page.locator('[data-testid="theme-selector"]').getByRole('tab', { name: 'Nuit furtive' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
      await page.waitForTimeout(220);
      await saveShot(page, engineTag, '07-profile-night');

      await page.locator('[data-testid="theme-selector"]').getByRole('tab', { name: 'Sombre' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      // Speechify Audio settings (FR / EN / 中文 × Male / Female) + static pack verification
      const ttsSection = page.locator('[data-testid="test-tts-btn"]');
      await ttsSection.scrollIntoViewIfNeeded();
      const langSel = page.locator('[data-testid="tts-lang-selector"]');
      const genderSel = page.locator('[data-testid="tts-gender-selector"]');
      await expect(langSel).toBeVisible();
      await expect(genderSel).toBeVisible();
      await langSel.getByRole('tab', { name: 'English' }).click();
      await langSel.getByRole('tab', { name: '中文' }).click();
      await genderSel.getByRole('tab', { name: /Wyatt/ }).click();
      await page.waitForTimeout(150);
      await saveShot(page, engineTag, '07b-profile-tts-zh-male');
      await langSel.getByRole('tab', { name: 'Français' }).click();
      await genderSel.getByRole('tab', { name: /Geffen/ }).click();
      await ttsSection.click();
      await page.waitForTimeout(450);

      // Verify ProfilePanel offline map section is visible
      await page.locator('[data-testid="profile-offline-map"]').scrollIntoViewIfNeeded();
      await expect(page.locator('[data-testid="profile-offline-download"]')).toBeVisible();
      await saveShot(page, engineTag, '07c-profile-tts-offline');

      // Protocol Compatibility Headers check on /api/config
      const protoCheck = await page.evaluate(async () => {
        const res = await fetch('/api/config');
        const json = await res.json();
        return {
          status: res.status,
          headerProto: res.headers.get('x-manhunt-server-protocol'),
          headerMinProto: res.headers.get('x-manhunt-min-protocol'),
          protocolVersion: json.protocolVersion,
          minClientVersion: json.minClientVersion,
          capabilities: json.capabilities,
        };
      });
      expect(protoCheck.status).toBe(200);
      expect(protoCheck.headerProto).toBe('2');
      expect(protoCheck.protocolVersion).toBe(2);
      expect(protoCheck.minClientVersion).toBe('2.0.0');

      // Verify authenticated Speechify trilingual × male/female MP3 pack endpoints + /api/tts/cues
      const ttsCheck = await page.evaluate(async (token) => {
        const cuesRes = await fetch('/api/tts/cues', { headers: { Authorization: `Bearer ${token}` } });
        const cues = await cuesRes.json();
        const combos = [
          'lang=zh&gender=male',
          'lang=fr&gender=female',
          'lang=en&gender=male',
        ];
        const packResults = [];
        for (const q of combos) {
          const r = await fetch(`/api/tts/cue/hunt_start?${q}`, { headers: { Authorization: `Bearer ${token}` } });
          const buf = await r.arrayBuffer();
          packResults.push({
            q,
            status: r.status,
            contentType: r.headers.get('content-type') || '',
            bytes: buf.byteLength,
          });
        }
        const speakRes = await fetch('/api/tts/speak', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'Test annonceur Manhunt', lang: 'fr', gender: 'female' }),
        });
        const speak = await speakRes.json();
        return { cuesStatus: cuesRes.status, cueCount: Object.keys(cues.cues || cues || {}).length, packResults, speakStatus: speakRes.status, speak };
      }, u.token);
      expect(ttsCheck.cuesStatus).toBe(200);
      expect(ttsCheck.cueCount).toBeGreaterThanOrEqual(20);
      for (const pr of ttsCheck.packResults) {
        expect(pr.status, `TTS cue ${pr.q}`).toBe(200);
        expect(pr.contentType, `TTS content-type ${pr.q}`).toContain('audio/mpeg');
        expect(pr.bytes, `TTS byte length ${pr.q}`).toBeGreaterThan(5000);
      }
      expect([200, 503]).toContain(ttsCheck.speakStatus);
      if (ttsCheck.speakStatus === 503) {
        expect(ttsCheck.speak.fallback).toBe('browser_tts');
      }

      // Custom Vibration settings
      const hap = page.locator('[data-testid="haptics-settings"]');
      await hap.scrollIntoViewIfNeeded();
      await hap.getByRole('tab', { name: 'Discret' }).click();
      await hap.getByRole('tab', { name: 'Fort' }).click();
      if (isWebKit) {
        await expect(hap).toContainText('Safari / iOS Web');
      }
      const expandHapticsBtn = hap.getByRole('button', { name: /Personnaliser par événement/ });
      if ((await expandHapticsBtn.getAttribute('aria-expanded')) !== 'true') {
        await expandHapticsBtn.click();
      }
      const hbEv = page.locator('[data-testid="vib-event-heartbeat"]');
      await expect(hbEv).toBeVisible();
      await hbEv.getByRole('button', { name: 'Triple' }).click();
      await hbEv.getByRole('button', { name: 'Perso' }).click();
      const tapPad = hbEv.locator('[data-testid="vib-tap-pad"]');
      await expect(tapPad).toBeVisible();
      await tapPad.click();
      await page.waitForTimeout(140);
      await tapPad.click();
      await page.waitForTimeout(160);
      await tapPad.click();
      await hbEv.getByRole('button', { name: 'Tester' }).click();
      await expectNoHorizontalOverflow(page, `${engineTag} profile haptics`);

      await expectNoPageErrors(sess.errors, `${engineTag} profile/settings`);
      await sess.context.close();
    });

    test('2. Bottom Sheet swipe (393x852, 360x740, 280x653, 915x412), Google Maps Clair/Nuit/Satellite & Zoom LOD', async ({ browser }) => {
      test.setTimeout(150_000);
      const gmUser = await apiUser('bsg', 'GM');
      const hiderUser = await apiUser('bsh', 'Runner');
      const { code } = await createGameViaApi(gmUser, {
        countdownSec: 0,
        hideDurationSec: 0,
        economyEnabled: true,
        shopEnabled: true,
      }, 'Swipe & Maps v2');

      const gmSock = await connectGameSocket(gmUser, code, 'hider'); // GM already in game
      const hSock = await connectGameSocket(hiderUser, code, 'hider');
      await hSock.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat, lng: CENTER.lng, accuracy: 8 });
      const sUser = await apiUser('bss', 'Chasseur');
      const sSock = await connectGameSocket(sUser, code, 'seeker');
      await sSock.timeout(5000).emitWithAck('location:update', { lat: offsetLat(45), lng: CENTER.lng, accuracy: 8 });
      await gmSock.timeout(5000).emitWithAck('game:start', {});

      // ── Portrait 393×852: Full swipe down -> collapsed (>=75% map!), swipe up -> peek -> expanded + Map Styles + Zoom LOD ──
      const p393 = await openUserPage(browser, hiderUser, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      await joinViaUi(p393.page, code, 'hider').catch(() => {}); // may already auto-open active game via resume or join
      // If on home screen, join game code directly
      if (await p393.page.locator('[data-testid="open-join-game"]').isVisible().catch(() => false)) {
        await p393.page.locator('[data-testid="open-join-game"]').click();
        await p393.page.locator('[data-testid="join-code-input"]').fill(code);
        await p393.page.locator('[data-testid="join-game-submit"]').click();
      }
      await expect(p393.page.locator('[data-testid="game-bottom-sheet"]')).toBeVisible({ timeout: 12_000 });
      const activeEngine = await waitForMapReady(p393.page, 14_000);
      await p393.page.waitForTimeout(1000);
      await expect(p393.page.locator('[data-testid="game-bottom-sheet"]')).toHaveAttribute('data-snap', 'peek');

      // Real pointer drag DOWN: peek -> collapsed, verify visible map >= 75% viewport
      await pointerDragVertical(p393.page, '[data-testid="sheet-drag-handle"]', 260, 10);
      await expect(p393.page.locator('[data-testid="game-bottom-sheet"]')).toHaveAttribute('data-snap', 'collapsed');
      const collapsedMetrics = await p393.page.evaluate(() => {
        const sheet = document.querySelector('[data-testid="game-bottom-sheet"]')!.getBoundingClientRect();
        const topbar = document.querySelector('.game-topbar')!.getBoundingClientRect();
        const visibleMapH = sheet.top - topbar.bottom;
        const mapRatio = visibleMapH / window.innerHeight;
        return { sheetTop: sheet.top, topbarBottom: topbar.bottom, visibleMapH, innerH: window.innerHeight, mapRatio };
      });
      expect(collapsedMetrics.mapRatio, `Collapsed map ratio should be >= 0.75: ${JSON.stringify(collapsedMetrics)}`).toBeGreaterThanOrEqual(0.75);

      // ── 3D Map & 2D↔3D Toggle assertions ──
      const mapEl = p393.page.locator('[data-testid="game-map"]');
      expect(activeEngine, `${engineTag} should run MapLibre GL JS 3D engine`).toBe('maplibre');
      await expect(mapEl).toHaveAttribute('data-map-engine', 'maplibre');
      await expect(mapEl).toHaveAttribute('data-map-3d', 'true');
      await expect.poll(async () => Number(await mapEl.getAttribute('data-map-pitch') || '0'), { timeout: 6000 }).toBeGreaterThanOrEqual(35);
      await saveShot(p393.page, engineTag, '08-sheet-collapsed-map-3d-night');

      // Toggle 3D -> 2D (pitch === 0) and back to 3D (pitch >= 35)
      const toggle3d = p393.page.locator('[data-testid="map-3d-toggle"]');
      await expect(toggle3d).toBeVisible();
      await toggle3d.click();
      await expect(mapEl).toHaveAttribute('data-map-3d', 'false');
      await expect.poll(async () => Number(await mapEl.getAttribute('data-map-pitch') || '99'), { timeout: 6000 }).toBe(0);
      await toggle3d.click();
      await expect(mapEl).toHaveAttribute('data-map-3d', 'true');
      await expect.poll(async () => Number(await mapEl.getAttribute('data-map-pitch') || '0'), { timeout: 6000 }).toBeGreaterThanOrEqual(35);

      // Cycle MapLibre styles: Night -> Satellite -> Light -> Night (0 WebGL errors!)
      const initialStyle = await mapEl.getAttribute('data-map-style');
      const seenStyles = new Set<string>([initialStyle || '']);
      for (let i = 0; i < 3; i++) {
        await p393.page.locator('[data-testid="map-style-cycle"]').click();
        await p393.page.waitForTimeout(1400);
        const cur = (await mapEl.getAttribute('data-map-style')) || '';
        seenStyles.add(cur);
        await waitForMapReady(p393.page, 10_000);
        if (cur === 'light') await saveShot(p393.page, engineTag, '09-map-3d-light');
        if (cur === 'satellite') await saveShot(p393.page, engineTag, '10-map-3d-satellite');
      }
      expect(seenStyles.has('light'), `seen map styles: ${[...seenStyles]}`).toBe(true);
      expect(seenStyles.has('night'), `seen map styles: ${[...seenStyles]}`).toBe(true);
      expect(seenStyles.has('satellite'), `seen map styles: ${[...seenStyles]}`).toBe(true);

      // High-Quality Offline Map Pre-Caching via map-offline-btn modal
      await p393.page.locator('[data-testid="map-offline-btn"]').click();
      await expect(p393.page.locator('[data-testid="offline-map-modal"]')).toBeVisible({ timeout: 6000 });
      await p393.page.locator('[data-testid="offline-download-btn"]').click();
      await expect.poll(async () => p393.page.evaluate(async (name) => {
        if (!('caches' in window)) return 0;
        const keys = await caches.keys();
        if (!keys.includes(name)) return 0;
        return (await (await caches.open(name)).keys()).length;
      }, OFFLINE_TILE_CACHE), { timeout: 30_000 }).toBeGreaterThan(0);
      await p393.page.locator('.modal-close').click();

      // Smooth Zoom LOD: zoom out from close -> mid -> far via '-' keyboard shortcut (+ wheel on Chromium)
      const mapBox = await mapEl.boundingBox();
      expect(mapBox).not.toBeNull();
      const lodSeen = new Set<string>([(await mapEl.getAttribute('data-zoom-lod')) || 'close']);
      await mapEl.focus();
      for (let step = 0; step < 14; step++) {
        await p393.page.keyboard.press('-');
        if (!isWebKit) {
          await p393.page.mouse.move(mapBox!.x + mapBox!.width / 2, mapBox!.y + mapBox!.height / 2);
          await p393.page.mouse.wheel(0, 320);
        }
        await p393.page.waitForTimeout(260);
        const lod = await mapEl.getAttribute('data-zoom-lod');
        if (lod) lodSeen.add(lod);
        if (lod === 'far') break;
      }
      expect(lodSeen.has('mid') || lodSeen.has('far'), `zoom LOD transitions seen: ${[...lodSeen]}`).toBe(true);
      expect(lodSeen.has('far'), `should reach far zoom LOD: ${[...lodSeen]}`).toBe(true);

      // Real pointer drag UP: collapsed -> peek -> expanded
      await pointerDragVertical(p393.page, '[data-testid="sheet-drag-handle"]', -280, 10);
      const afterUp1 = await p393.page.locator('[data-testid="game-bottom-sheet"]').getAttribute('data-snap');
      expect(['peek', 'expanded']).toContain(afterUp1);
      if (afterUp1 === 'peek') {
        await pointerDragVertical(p393.page, '[data-testid="sheet-drag-handle"]', -320, 10);
      }
      await expect(p393.page.locator('[data-testid="game-bottom-sheet"]')).toHaveAttribute('data-snap', 'expanded');
      await saveShot(p393.page, engineTag, '11-sheet-expanded');
      await expectNoHorizontalOverflow(p393.page, `${engineTag} 393x852 game`);
      await expectNoWebGLErrors(p393.errors, `${engineTag} 3D map`);
      await expectNoPageErrors(p393.errors, `${engineTag} 393x852`);
      await p393.context.close();

      // ── Additional mobile viewports: 360×740, Galaxy Fold 280×653, Landscape 915×412 (Light Mode too!) ──
      for (const vp of [
        { name: '360x740', width: 360, height: 740, landscape: false, theme: 'light' as const },
        { name: '280x653-fold', width: 280, height: 653, landscape: false, theme: 'dark' as const },
        { name: '915x412-land', width: 915, height: 412, landscape: true, theme: 'dark' as const },
      ]) {
        const sess = await openUserPage(browser, hiderUser, {
          viewport: { width: vp.width, height: vp.height },
          mobile: true,
          userAgent: mobileUA,
          initialTheme: vp.theme,
          geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
        });
        if (await sess.page.locator('[data-testid="open-join-game"]').isVisible().catch(() => false)) {
          await sess.page.locator('[data-testid="open-join-game"]').click();
          await sess.page.locator('[data-testid="join-code-input"]').fill(code);
          await sess.page.locator('[data-testid="join-game-submit"]').click();
        }
        await expect(sess.page.locator('[data-testid="game-bottom-sheet"]')).toBeVisible({ timeout: 12_000 });
        await sess.page.waitForTimeout(700);
        await expectNoHorizontalOverflow(sess.page, `${engineTag} ${vp.name}`);
        if (vp.theme === 'light') {
          await expectLightThemeSurface(sess.page, `${engineTag} active game light`);
          await saveShot(sess.page, engineTag, '12-active-game-light-360');
        }
        if (vp.landscape) {
          const tabBtn = sess.page.locator('.sheet-landscape-tab');
          await expect(tabBtn).toBeVisible();
          await tabBtn.click();
          await sess.page.waitForTimeout(300);
          await expect(sess.page.locator('[data-testid="game-bottom-sheet"]')).toHaveAttribute('data-snap', 'collapsed');
          await saveShot(sess.page, engineTag, '13-landscape-915x412');
        } else {
          await pointerDragVertical(sess.page, '[data-testid="sheet-drag-handle"]', 240, 8);
          await expect(sess.page.locator('[data-testid="game-bottom-sheet"]')).toHaveAttribute('data-snap', 'collapsed');
          if (vp.name === '280x653-fold') await saveShot(sess.page, engineTag, '14-galaxy-fold-280x653');
        }
        await expectNoPageErrors(sess.errors, `${engineTag} ${vp.name}`);
        await sess.context.close();
      }

      gmSock.disconnect();
      hSock.disconnect();
      sSock.disconnect();
    });

    test('3. Map Decluttering : Stack Pin (+N), MapEntityPopover, Label Modes (Auto/Toutes/Icônes) & Boussole sans chevauchement', async ({ browser }) => {
      test.setTimeout(120_000);
      const gmUser = await apiUser('dmg', 'GM');
      const p1 = await apiUser('dm1', 'Nora');
      const p2 = await apiUser('dm2', 'Léo');
      const p3 = await apiUser('dm3', 'Inès');
      const { code } = await createGameViaApi(gmUser, { countdownSec: 0, hideDurationSec: 0 }, 'Declutter Test');

      const gm = await openUserPage(browser, gmUser, {
        viewport: primaryViewport,
        mobile: primaryMobile,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 6 },
      });
      await gm.page.locator('[data-testid="open-join-game"]').click();
      await gm.page.locator('[data-testid="join-code-input"]').fill(code);
      await gm.page.locator('[data-testid="join-game-submit"]').click();
      await expect(gm.page.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12_000 });

      const s1 = await connectGameSocket(p1, code, 'hider');
      const s2 = await connectGameSocket(p2, code, 'hider');
      const s3 = await connectGameSocket(p3, code, 'seeker');
      // Place all 3 + GM at overlapping Hub coordinates (within 3m)
      await s1.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat + 0.00001, lng: CENTER.lng, accuracy: 6 });
      await s2.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat - 0.00001, lng: CENTER.lng + 0.00001, accuracy: 6 });
      await s3.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat, lng: CENTER.lng - 0.00001, accuracy: 6 });
      await expect(gm.page.locator('.lobby-player')).toHaveCount(4, { timeout: 8000 });
      await gm.page.waitForTimeout(1200);

      // Verify Stack Pin renders with +3 badge and badge is on top of arcs (z-index > arcs)
      const stackPin = gm.page.locator('.map-view .mp-stack').first();
      await expect(stackPin).toBeVisible({ timeout: 8000 });
      const countText = (await stackPin.locator('.mp-stack-count').innerText()).trim();
      expect(countText).toBe('+3');
      const stackZ = await stackPin.evaluate((el) => {
        const arcs = el.querySelector('.mp-stack-arcs') as HTMLElement | null;
        const badge = el.querySelector('.mp-stack-count') as HTMLElement | null;
        return {
          arcsZ: arcs ? Number(getComputedStyle(arcs).zIndex) || 0 : 0,
          badgeZ: badge ? Number(getComputedStyle(badge).zIndex) || 0 : 0,
        };
      });
      expect(stackZ.badgeZ, `Badge z-index should exceed arcs z-index: ${JSON.stringify(stackZ)}`).toBeGreaterThan(stackZ.arcsZ);

      // Click Stack Pin -> MapEntityPopover shows ALL 4 overlapping player names clearly!
      await stackPin.click({ force: true });
      const popover = gm.page.locator('[data-testid="map-entity-popover"]');
      await expect(popover).toBeVisible({ timeout: 8000 });
      await expect(popover.locator(`[data-testid="popover-player-${p1.username}"]`)).toContainText('Nora');
      await expect(popover.locator(`[data-testid="popover-player-${p2.username}"]`)).toContainText('Léo');
      await expect(popover.locator(`[data-testid="popover-player-${p3.username}"]`)).toContainText('Inès');
      await saveShot(gm.page, engineTag, '15-map-stack-popover');
      await popover.locator('button[aria-label="Fermer"]').click();
      await expect(popover).toHaveCount(0);

      // Cycle Label Modes: smart (Auto) -> all (Toutes) -> compact (Icônes) -> smart
      const mapEl = gm.page.locator('[data-testid="game-map"]');
      const labelBtn = gm.page.locator('[data-testid="map-label-cycle"]');
      await expect(mapEl).toHaveAttribute('data-label-mode', 'smart');
      await labelBtn.click();
      await expect(mapEl).toHaveAttribute('data-label-mode', 'all');
      await expect(gm.page.locator('.mp-all-labels-stack .mp-label')).toHaveCount(4, { timeout: 5000 });
      await labelBtn.click();
      await expect(mapEl).toHaveAttribute('data-label-mode', 'compact');
      await labelBtn.click();
      await expect(mapEl).toHaveAttribute('data-label-mode', 'smart');

      // Compass zero-overlap verification: when needs-perm is shown, rose opacity <= 0.2 so no '-O Activer E-' overlap
      const compassCheck = await gm.page.evaluate(() => {
        const dial = document.querySelector('.compass-dial');
        if (!dial) return { present: false };
        const needsPerm = dial.classList.contains('needs-perm');
        const rose = dial.querySelector('.compass-rose') as HTMLElement | null;
        const roseOpacity = rose ? parseFloat(getComputedStyle(rose).opacity) : 1;
        return { present: true, needsPerm, roseOpacity };
      });
      if (compassCheck.present && compassCheck.needsPerm) {
        expect(compassCheck.roseOpacity).toBeLessThanOrEqual(0.2);
      }

      await expectNoPageErrors(gm.errors, `${engineTag} declutter`);
      s1.disconnect(); s2.disconnect(); s3.disconnect();
      await gm.context.close();
    });

    test('4. Escouades (3 joueurs), Assignation 1-clic, Non-Séparation, Salons privés Cacheurs/Chasseurs/Escouade (Chat + Vocal) & Emojis SVG', async ({ browser }) => {
      test.setTimeout(150_000);
      const gmUser = await apiUser('sqg', 'GM');
      const h1User = await apiUser('sq1', 'Alice');
      const h2User = await apiUser('sq2', 'Bob');
      const s1User = await apiUser('sq3', 'Chloé');
      const { code } = await createGameViaApi(gmUser, {
        countdownSec: 0,
        hideDurationSec: 0,
        hunterGroupNoSplit: false,
        hiderGroupNoSplit: false,
      }, 'Squads & Privacy');

      const gm = await openUserPage(browser, gmUser, {
        viewport: primaryViewport,
        mobile: primaryMobile,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      const h1 = await openUserPage(browser, h1User, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
        media: !isWebKit,
      });
      const s1 = await openUserPage(browser, s1User, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: offsetLat(20), longitude: CENTER.lng, accuracy: 8 },
        media: !isWebKit,
      });
      const h2Sock = await connectGameSocket(h2User, code, 'hider');
      await h2Sock.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat, lng: CENTER.lng, accuracy: 8 });

      for (const [pg, role] of [[gm.page, 'hider'], [h1.page, 'hider'], [s1.page, 'hider']] as const) {
        await pg.locator('[data-testid="open-join-game"]').click();
        await pg.locator('[data-testid="join-code-input"]').fill(code);
        await pg.locator('[data-testid="join-game-submit"]').click();
        await expect(pg.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12_000 });
      }
      await expect(gm.page.locator('.lobby-player')).toHaveCount(4, { timeout: 8000 });

      // ── Create 3-player Squad "Alpha" (Alice + Chloé via UI, Bob via socket) ──
      await h1.page.locator('[data-testid="squad-create-toggle"]').scrollIntoViewIfNeeded();
      await h1.page.locator('[data-testid="squad-create-toggle"]').click();
      await h1.page.locator('[data-testid="squad-name-input"]').fill('Alpha');
      await h1.page.locator('[data-testid="squad-create-submit"]').click();
      const sqCard = gm.page.locator('[data-testid^="squad-card-"]').first();
      await expect(sqCard).toBeVisible({ timeout: 8000 });
      const squadId = (await sqCard.getAttribute('data-testid'))!.replace('squad-card-', '');

      // Chloé joins via UI, Bob joins via socket -> 3 members in squad Alpha!
      await s1.page.locator(`[data-testid="squad-join-${squadId}"]`).scrollIntoViewIfNeeded();
      await s1.page.locator(`[data-testid="squad-join-${squadId}"]`).click();
      await h2Sock.timeout(5000).emitWithAck('squad:join', { squadId });
      await expect(sqCard).toContainText('3', { timeout: 8000 });
      await saveShot(gm.page, engineTag, '16-lobby-squad-3players');

      // 1-tap Whole-Squad Category Assign: ALL 3 -> Chasseurs, then ALL 3 -> Cacheurs!
      await gm.page.locator(`[data-testid="squad-assign-seeker-${squadId}"]`).scrollIntoViewIfNeeded();
      await gm.page.locator(`[data-testid="squad-assign-seeker-${squadId}"]`).click();
      await expect(gm.page.locator(`[data-testid="lobby-player-${h1User.username}"] select`)).toHaveValue('seeker', { timeout: 8000 });
      await expect(gm.page.locator(`[data-testid="lobby-player-${h2User.username}"] select`)).toHaveValue('seeker');
      await expect(gm.page.locator(`[data-testid="lobby-player-${s1User.username}"] select`)).toHaveValue('seeker');

      await gm.page.locator(`[data-testid="squad-assign-hider-${squadId}"]`).click();
      await expect(gm.page.locator(`[data-testid="lobby-player-${h1User.username}"] select`)).toHaveValue('hider', { timeout: 8000 });
      await expect(gm.page.locator(`[data-testid="lobby-player-${h2User.username}"] select`)).toHaveValue('hider');
      await expect(gm.page.locator(`[data-testid="lobby-player-${s1User.username}"] select`)).toHaveValue('hider');

      // Move Chloé out of Alpha & into Seeker so Alice+Bob are Hider squadmates and Chloé is Seeker
      await s1.page.locator(`[data-testid="squad-card-${squadId}"]`).getByRole('button', { name: 'Quitter' }).click();
      await gm.page.locator(`[data-testid="lobby-player-${s1User.username}"] select`).selectOption('seeker');

      // Enable No-Split rules in SettingsForm (hunterGroupNoSplit & hiderGroupNoSplit)
      await expandSettingsSection(gm.page, 'squads');
      const hiderNoSplit = gm.page.locator('.toggle-row', { hasText: 'Empêcher la séparation des cacheurs' }).locator('.toggle');
      const hunterNoSplit = gm.page.locator('.toggle-row', { hasText: 'Empêcher la séparation des chasseurs' }).locator('.toggle');
      await hiderNoSplit.scrollIntoViewIfNeeded();
      await hiderNoSplit.click();
      await hunterNoSplit.click();
      await setRange(gm.page, 'range-max-sep', 25);

      await gm.page.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
      await gm.page.locator('[data-testid="start-game"]').click();
      await expect(h1.page.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12_000 });
      await expect(s1.page.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12_000 });

      // ── Private Chat: Hiders 🔒 + Squad 🔒 + Custom SVG Emojis, invisible to Seeker! ──
      await h1.page.locator('[data-testid="gtab-chat"]').click();
      await expect(h1.page.locator('[data-testid="chat-tab-hiders"]')).toBeVisible();
      await expect(h1.page.locator('[data-testid="chat-tab-squad"]')).toBeVisible();
      await h1.page.locator('[data-testid="chat-tab-hiders"]').click();
      await h1.page.locator('[data-testid="chat-emoji-btn"]').click();
      await expect(h1.page.locator('[data-testid="emoji-picker"]')).toBeVisible();
      await h1.page.locator('[data-testid="emoji-pick-ghost"]').click();
      await h1.page.locator('[data-testid="emoji-pick-hunter"]').click();
      await h1.page.locator('[data-testid="chat-input"]').fill('Plan secret :ghost: :hunter:');
      await h1.page.locator('[data-testid="chat-send"]').click();
      const hiderMsg = h1.page.locator('[data-testid="chat-message"]').filter({ hasText: 'Plan secret' });
      await expect(hiderMsg).toBeVisible({ timeout: 8000 });
      await expect(hiderMsg.locator('svg.custom-emoji')).toHaveCount(2);
      await saveShot(h1.page, engineTag, '17-private-hider-chat-emojis');

      // Squad private chat: Bob receives Alice's squad message
      const bobSquadPromise = new Promise<any>((resolve) => {
        h2Sock.once('chat:new', (m: any) => resolve(m));
      });
      await h1.page.locator('[data-testid="chat-tab-squad"]').click();
      await h1.page.locator('[data-testid="chat-input"]').fill('Reste avec moi Alpha :squad:');
      await h1.page.locator('[data-testid="chat-send"]').click();
      const bobReceived = await Promise.race([bobSquadPromise, new Promise((r) => setTimeout(() => r(null), 5000))]);
      expect(bobReceived?.channel).toBe('squad');
      expect(bobReceived?.text).toContain('Alpha');

      // Seeker MUST NOT see Hiders or Squad chat channels or messages
      await s1.page.locator('[data-testid="gtab-chat"]').click();
      await expect(s1.page.locator('[data-testid="chat-tab-seekers"]')).toBeVisible();
      await expect(s1.page.locator('[data-testid="chat-tab-hiders"]')).toHaveCount(0);
      await expect(s1.page.locator('[data-testid="chat-tab-squad"]')).toHaveCount(0);
      await expect(s1.page.locator('[data-testid="chat-panel"]')).not.toContainText('Plan secret');

      // ── Private Voice Rooms: Hiders 🔒 & Squad 🔒 isolated from Seeker ──
      await h1.page.locator('[data-testid="voice-btn"]').click();
      await expect(h1.page.locator('[data-testid="voice-channel-hiders"]')).toBeVisible();
      await expect(h1.page.locator('[data-testid="voice-channel-squad"]')).toBeVisible();
      await expect(h1.page.locator('[data-testid="voice-channel-seekers"]')).toHaveCount(0);
      if (!isWebKit) {
        await h1.page.locator('[data-testid="voice-channel-hiders"]').click();
        await expect(h1.page.locator('[data-testid="voice-leave"]')).toBeVisible({ timeout: 10_000 });
        await saveShot(h1.page, engineTag, '18-private-voice-hiders');
      }
      await h1.page.locator('.modal-close').click();

      await s1.page.locator('[data-testid="voice-btn"]').click();
      await expect(s1.page.locator('[data-testid="voice-channel-seekers"]')).toBeVisible();
      await expect(s1.page.locator('[data-testid="voice-channel-hiders"]')).toHaveCount(0);
      await expect(s1.page.locator('[data-testid="voice-channel-squad"]')).toHaveCount(0);
      await s1.page.locator('.modal-close').click();

      // ── No-Split Rule Live Enforcement: move Bob 120m from Alice -> separation warning HUD! ──
      await h1.page.locator('[data-testid="gtab-partie"]').click();
      await h2Sock.timeout(5000).emitWithAck('location:update', { lat: offsetLat(120), lng: CENTER.lng, accuracy: 8 });
      await expect(h1.page.locator('[data-testid="separation-hud-banner"]')).toBeVisible({ timeout: 10_000 });
      await expect(h1.page.locator('[data-testid="squad-separation-card"]')).toBeVisible({ timeout: 8000 });

      await expectNoPageErrors(gm.errors, `${engineTag} squads GM`);
      await expectNoPageErrors(h1.errors, `${engineTag} squads H1`);
      await expectNoPageErrors(s1.errors, `${engineTag} squads S1`);
      h2Sock.disconnect();
      await gm.context.close();
      await h1.context.close();
      await s1.context.close();
    });

    test('5. Préréglages (Zone Rétrécissante / Boutique Tactique), Compte à rebours, Avance cacheurs & Zone qui rétrécit', async ({ browser }) => {
      test.setTimeout(120_000);
      const gmUser = await apiUser('zng', 'GM');
      const hUser = await apiUser('znh', 'Cacheur');
      const sUser = await apiUser('zns', 'Chasseur');
      const { code } = await createGameViaApi(gmUser, {}, 'Zone & Countdown');

      const gm = await openUserPage(browser, gmUser, {
        viewport: primaryViewport,
        mobile: primaryMobile,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      const hider = await openUserPage(browser, hUser, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      const sSock = await connectGameSocket(sUser, code, 'seeker');
      await sSock.timeout(5000).emitWithAck('location:update', { lat: CENTER.lat, lng: CENTER.lng, accuracy: 8 });

      for (const pg of [gm.page, hider.page]) {
        await pg.locator('[data-testid="open-join-game"]').click();
        await pg.locator('[data-testid="join-code-input"]').fill(code);
        await pg.locator('[data-testid="join-game-submit"]').click();
        await expect(pg.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12_000 });
      }
      await expect(gm.page.locator('.lobby-player')).toHaveCount(3, { timeout: 8000 });

      // Apply presets in Lobby SettingsForm: Boutique Tactique -> Zone Rétrécissante
      await gm.page.locator('[data-testid="preset-tactical_shop"]').scrollIntoViewIfNeeded();
      await gm.page.locator('[data-testid="preset-tactical_shop"]').click();
      await expect(gm.page.locator('[data-testid="preset-tactical_shop"]')).toHaveClass(/active/, { timeout: 6000 });

      await gm.page.locator('[data-testid="preset-battle_royale"]').click();
      await expect(gm.page.locator('[data-testid="preset-battle_royale"]')).toHaveClass(/active/, { timeout: 6000 });
      await setRange(gm.page, 'range-countdown', 5);
      await setRange(gm.page, 'range-hide-duration', 30);
      await setRange(gm.page, 'range-play-area', 250);

      // Start game -> Countdown Overlay renders over live map!
      await gm.page.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
      await gm.page.locator('[data-testid="start-game"]').click();
      await expect(hider.page.locator('[data-testid="countdown-overlay"]')).toBeVisible({ timeout: 8000 });
      await expect(gm.page.locator('[data-testid="countdown-overlay"]')).toBeVisible({ timeout: 8000 });
      await saveShot(hider.page, engineTag, '19-countdown-overlay');

      // GM skips countdown -> transitions smoothly to Hiding (headstart) phase!
      await gm.page.locator('[data-testid="countdown-skip-btn"]').click();
      await expect(hider.page.locator('[data-testid="headstart-strip"]')).toBeVisible({ timeout: 10_000 });

      // GM skips hiding phase -> transitions to Active with Shrinking Zone HUD!
      await openGmTab(gm.page, primaryMobile);
      await gm.page.locator('[data-testid="gm-skip-phase"]').click();
      await expect(hider.page.locator('[data-testid="zone-hud-pill"]')).toBeVisible({ timeout: 10_000 });
      await saveShot(hider.page, engineTag, '20-shrinking-zone-hud');

      // Move Hider outside the 250m zone (450m north) -> Out-of-Zone banner appears!
      await hider.context.setGeolocation({ latitude: offsetLat(450), longitude: CENTER.lng, accuracy: 8 });
      await expect(hider.page.locator('[data-testid="zone-outside-banner"]')).toBeVisible({ timeout: 12_000 });
      await expect(hider.page.locator('[data-testid="zone-outside-banner"]')).toContainText('HORS ZONE');
      await saveShot(hider.page, engineTag, '21-out-of-zone-banner');

      await expectNoPageErrors(gm.errors, `${engineTag} zone GM`);
      await expectNoPageErrors(hider.errors, `${engineTag} zone Hider`);
      sSock.disconnect();
      await gm.context.close();
      await hider.context.close();
    });

    test('6. Économie, Coffres, Boutique (Ghost/Shield/Decoy/Tracker/Sonar), Cœur L1–4 + Fantôme, Console GM & Speechify Annonce', async ({ browser }) => {
      test.setTimeout(180_000);
      const gmUser = await apiUser('ecg', 'GM');
      const hUser = await apiUser('ech', 'FantômeH');
      const h2User = await apiUser('ec2', 'SecondH');
      const sUser = await apiUser('ecs', 'TraqueurS');
      const { code } = await createGameViaApi(gmUser, {
        countdownSec: 0,
        hideDurationSec: 0,
        economyEnabled: true,
        shopEnabled: true,
        startingCoins: 350,
        chestsEnabled: true,
        shrinkingZoneEnabled: true,
        zoneFinalRadiusMeters: 80,
        zoneShrinkStages: 3,
        heartbeatEnabled: true,
        heartbeatMeters: 80,
        heartbeatThresholds: [80, 50, 25, 12],
      }, 'Economy & GM v2');

      const gm = await openUserPage(browser, gmUser, {
        viewport: primaryViewport,
        mobile: primaryMobile,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      const hider = await openUserPage(browser, hUser, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: CENTER.lat, longitude: CENTER.lng, accuracy: 8 },
      });
      const seeker = await openUserPage(browser, sUser, {
        viewport: { width: 393, height: 852 },
        mobile: true,
        userAgent: mobileUA,
        geolocation: { latitude: offsetLat(150), longitude: CENTER.lng, accuracy: 8 },
      });

      const h2Sock = await connectGameSocket(h2User, code, 'hider');
      await h2Sock.timeout(5000).emitWithAck('location:update', { lat: offsetLat(-120), lng: CENTER.lng, accuracy: 8 });

      for (const [pg, role] of [[gm.page, 'hider'], [hider.page, 'hider'], [seeker.page, 'seeker']] as const) {
        await pg.locator('[data-testid="open-join-game"]').click();
        await pg.locator('[data-testid="join-code-input"]').fill(code);
        if (role === 'seeker') await pg.locator('#join-form').getByRole('tab', { name: 'Chasseur' }).click();
        await pg.locator('[data-testid="join-game-submit"]').click();
        await expect(pg.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12_000 });
      }
      await expect(gm.page.locator('.lobby-player')).toHaveCount(4, { timeout: 8000 });
      await gm.page.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
      await gm.page.locator('[data-testid="start-game"]').click();
      await expect(hider.page.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12_000 });
      await expect(seeker.page.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12_000 });

      // ── 1) Wallet & Boost Shop (Hider: Shield + Decoy; Seeker: Sonar + Tracker) ──
      await expect(hider.page.locator('[data-testid="topbar-wallet"]')).toContainText('350');
      await hider.page.locator('[data-testid="gtab-boutique"]').click();
      await expect(hider.page.locator('[data-testid="shop-coins"]')).toHaveText('350');
      await saveShot(hider.page, engineTag, '22-shop-hider');

      await hider.page.locator('[data-testid="shop-buy-now-shield"]').click();
      await expect(hider.page.locator('[data-testid="active-effects-ribbon"]')).toContainText('Bouclier', { timeout: 8000 });
      await hider.page.locator('[data-testid="shop-buy-now-decoy"]').click();
      await expect(hider.page.locator('[data-testid="shop-coins"]')).toHaveText('200', { timeout: 8000 });

      await seeker.page.locator('[data-testid="gtab-boutique"]').click();
      await seeker.page.locator('[data-testid="shop-buy-now-sonar_pulse"]').click();
      await expect(seeker.page.locator('[data-testid="shop-coins"]')).toHaveText('285', { timeout: 8000 });
      await seeker.page.locator('[data-testid="shop-buy-now-tracker"]').click();
      await expect(seeker.page.locator('[data-testid="shop-coins"]')).toHaveText('195', { timeout: 8000 });
      await seeker.page.locator('[data-testid="gtab-partie"]').click();
      await expect(seeker.page.locator('[data-testid="tracker-lock-card"]')).toBeVisible({ timeout: 8000 });

      // ── 2) Multi-level Heartbeat HUD (Levels 1 -> 4) & Ghost Suppression ──
      await hider.page.locator('[data-testid="gtab-partie"]').click();
      const hbMeter = hider.page.locator('[data-testid="heartbeat-meter"]').first();

      // Approach progressively: 65m (L1) -> 35m (L2) -> 18m (L3) -> 7m (L4)
      for (const [dist, expectedLevel] of [[65, '1'], [35, '2'], [18, '3'], [7, '4']] as const) {
        await seeker.context.setGeolocation({ latitude: offsetLat(dist), longitude: CENTER.lng, accuracy: 6 });
        await expect(hbMeter).toHaveAttribute('data-level', expectedLevel, { timeout: 10_000 });
      }
      await expect(hider.page.locator('[data-testid="heartbeat-vignette"]')).toHaveAttribute('data-level', '4');
      await saveShot(hider.page, engineTag, '23-heartbeat-level4');

      // Hider activates Ghost -> Heartbeat immediately suppressed (Fantôme, vignette gone)!
      await hider.page.locator('[data-testid="gtab-boutique"]').click();
      await hider.page.locator('[data-testid="shop-buy-now-ghost"]').click();
      await expect(hbMeter).toHaveAttribute('data-ghost', 'true', { timeout: 8000 });
      await expect(hider.page.locator('[data-testid="heartbeat-vignette"]')).toHaveCount(0);
      await expect(hider.page.locator('[data-testid="active-effects-ribbon"]')).toContainText('Fantôme');

      // ── 3) Priority GM Controls + Loot Chest Collect + Speechify TTS Announcement ──
      await openGmTab(gm.page, primaryMobile);

      // Pause & Resume
      await gm.page.locator('[data-testid="gm-pause-btn"]').click();
      await expect(gm.page.locator('[data-testid="gm-resume-btn"]')).toBeVisible({ timeout: 8000 });
      await gm.page.locator('[data-testid="gm-resume-btn"]').click();
      await expect(gm.page.locator('[data-testid="gm-pause-btn"]')).toBeVisible({ timeout: 8000 });

      // Timer +1m
      await gm.page.locator('[data-testid="gm-timer-60"]').click();

      // Zone Control drawer (pause shrink + trigger stage)
      await gm.page.locator('[data-testid="gm-drawer-zone"]').click();
      await expect(gm.page.locator('[data-testid="gm-zone-controls"]')).toBeVisible();
      await gm.page.locator('[data-testid="gm-zone-controls"]').getByRole('button', { name: /Pause réduction/ }).click();
      await expect(gm.page.locator('[data-testid="gm-zone-controls"]').getByRole('button', { name: /Reprendre réduction/ })).toBeVisible({ timeout: 6000 });
      await gm.page.locator('[data-testid="gm-zone-controls"]').getByRole('button', { name: /Reprendre réduction/ }).click();
      await gm.page.locator('[data-testid="gm-zone-controls"]').getByRole('button', { name: /Déclencher palier/ }).click();

      // Chests drawer + spawn chest at Hider's exact coords via GM socket so Hider collects it!
      await gm.page.locator('[data-testid="gm-drawer-chests"]').click();
      await gm.page.locator('[data-testid="gm-spawn-chest"]').click();
      const gmHelperSock = await connectGameSocket(gmUser, code, 'hider');
      await gmHelperSock.timeout(5000).emitWithAck('gm:spawnChest', { lat: CENTER.lat, lng: CENTER.lng, tier: 'epic' });
      const coinsBeforeChest = parseInt(await hider.page.locator('[data-testid="shop-coins"]').innerText(), 10);
      await hider.page.locator('[data-testid="gtab-partie"]').click();
      const collectBtn = hider.page.locator('[data-testid="collect-chest-btn"], [data-testid="chest-collect-btn"]').first();
      await expect(collectBtn).toBeVisible({ timeout: 10_000 });
      await collectBtn.click();
      await expect.poll(async () => {
        const txt = await hider.page.locator('[data-testid="topbar-wallet"]').innerText();
        return parseInt(txt.replace(/[^0-9]/g, ''), 10);
      }, { timeout: 8000 }).toBeGreaterThan(coinsBeforeChest);

      // Speechify TTS Announcement via GM Console
      await gm.page.locator('[data-testid="gm-drawer-announce"]').click();
      await gm.page.locator('[data-testid="gm-announce-input"]').fill('Alerte tactique v2 — zone active !');
      await gm.page.locator('[data-testid="gm-announce-send"]').click();
      await expect(hider.page.locator('[data-testid="gm-announcement-banner"]')).toContainText('Alerte tactique v2', { timeout: 8000 });
      await saveShot(gm.page, engineTag, '24-gm-console-v2');

      // Player row priority controls: Coins +100, Grant Boost, Capture, Revive, Role Switch
      const hRowBtn = gm.page.locator(`[data-testid="gm-player-row-${hUser.username}"]`);
      await hRowBtn.scrollIntoViewIfNeeded();
      await hRowBtn.click();
      const hRowCard = hRowBtn.locator('..');
      await hRowCard.getByRole('button', { name: '+100 🪙' }).click();
      await hRowCard.getByRole('button', { name: 'Offrir' }).click();
      // Role switch to spectator then revive back to hider
      await hRowCard.locator(`select[aria-label*="Changer le rôle"]`).selectOption('spectator');
      await expect(hRowCard.getByRole('button', { name: /Réanimer/ })).toBeVisible({ timeout: 8000 });
      await hRowCard.getByRole('button', { name: /Réanimer/ }).click();
      await expect(hRowCard.getByRole('button', { name: /Capturer/ })).toBeVisible({ timeout: 8000 });

      // ── 4) v2.1 Ultimate GM Live Console: Boutique Live, Règles en Direct, Primes & Balises Carte ──
      // (a) Boutique Live: toggle Fantôme OFF -> verify Hider hides Fantôme; close shop -> closed banner; reopen + 0.5x Flash Sale -> halved prices!
      await gm.page.locator('[data-testid="gm-tab-shop"]').click();
      await expect(gm.page.locator('[data-testid="gm-live-shop"]')).toBeVisible({ timeout: 8000 });
      await hider.page.locator('[data-testid="gtab-boutique"]').click();
      await expect(hider.page.locator('[data-testid="shop-card-jammer"]')).toBeVisible({ timeout: 8000 });
      const jammerPriceBefore = parseInt((await gm.page.locator('[data-testid="gm-shop-item-jammer"]').innerText()).match(/(\d+)\s*🪙/)?.[1] || '85', 10);

      // Toggle Fantôme OFF (disabled boosts are hidden from players' Shop!)
      const ghostRow = gm.page.locator('[data-testid="gm-shop-item-ghost"]');
      await ghostRow.scrollIntoViewIfNeeded();
      await ghostRow.locator('button[aria-label*="Activer Fantôme"], .toggle').first().click();
      await expect(hider.page.locator('[data-testid="shop-card-ghost"]')).toHaveCount(0, { timeout: 8000 });
      await gm.page.waitForTimeout(350);
      await saveShot(gm.page, engineTag, '25-gm-live-shop');

      // Toggle Boutique fermée
      await gm.page.locator('[data-testid="gm-live-shop"] .toggle').first().scrollIntoViewIfNeeded();
      await gm.page.locator('[data-testid="gm-live-shop"] .toggle').first().click();
      await expect(hider.page.locator('[data-testid="shop-closed-banner"]')).toBeVisible({ timeout: 8000 });

      // Re-open shop, re-enable Fantôme, and apply 0.5× Flash Sale -> verify halved price on GM AND Hider Shop!
      await gm.page.locator('[data-testid="gm-live-shop"] .toggle').first().click();
      await expect(hider.page.locator('[data-testid="shop-closed-banner"]')).toHaveCount(0, { timeout: 8000 });
      await ghostRow.locator('button[aria-label*="Activer Fantôme"], .toggle').first().click();
      await expect(hider.page.locator('[data-testid="shop-card-ghost"]')).toBeVisible({ timeout: 8000 });
      await gm.page.locator('[data-testid="gm-shop-mult-0.5"]').click();
      await expect.poll(async () => {
        const txt = await gm.page.locator('[data-testid="gm-shop-item-jammer"]').innerText();
        return parseInt(txt.match(/(\d+)\s*🪙/)?.[1] || '9999', 10);
      }, { timeout: 8000 }).toBeLessThan(jammerPriceBefore);
      await expect.poll(async () => {
        const txt = await hider.page.locator('[data-testid="shop-card-jammer"]').innerText();
        return parseInt(txt.match(/(\d+)\s*🪙/)?.[1] || '9999', 10);
      }, { timeout: 8000 }).toBeLessThan(jammerPriceBefore);

      // (b) Règles en Direct: update ping interval live
      await gm.page.locator('[data-testid="gm-tab-rules"]').click();
      await expect(gm.page.locator('[data-testid="gm-live-rules"]')).toBeVisible({ timeout: 8000 });
      await gm.page.locator('[data-testid="gm-rule-ping-interval"]').fill('45');
      await gm.page.locator('[data-testid="gm-rules-apply"]').click();
      await gm.page.waitForTimeout(500);

      // (c) Primes (Bounty) + GM Custom Tactical Map Marker
      await gm.page.locator('[data-testid="gm-tab-bounties"]').click();
      await expect(gm.page.locator('[data-testid="gm-live-bounties-markers"]')).toBeVisible({ timeout: 8000 });
      await gm.page.locator('[data-testid="gm-bounty-submit"]').click();
      // Verify golden bounty indicator appears on Map (.mp-flag.bounty)
      await expect(gm.page.locator('.map-view .mp-flag.bounty').first()).toBeVisible({ timeout: 10_000 });

      // Place GM Custom Map Marker via pickMode='marker'
      await gm.page.locator('[data-testid="gm-marker-label-input"]').fill('Point Extraction');
      await gm.page.locator('[data-testid="gm-marker-kind-objective"]').click();
      await gm.page.locator('[data-testid="gm-marker-pick-btn"]').click();
      const gmMapBox = await gm.page.locator('[data-testid="game-map"]').boundingBox();
      expect(gmMapBox).not.toBeNull();
      await gm.page.mouse.click(gmMapBox!.x + gmMapBox!.width * 0.55, gmMapBox!.y + gmMapBox!.height * 0.45);
      await expect(gm.page.locator('.map-view .gm-marker-pin').first()).toBeVisible({ timeout: 10_000 });
      await saveShot(gm.page, engineTag, '26-gm-bounties-markers');

      await expectNoPageErrors(gm.errors, `${engineTag} econ GM`);
      await expectNoPageErrors(hider.errors, `${engineTag} econ Hider`);
      await expectNoPageErrors(seeker.errors, `${engineTag} econ Seeker`);
      gmHelperSock.disconnect();
      h2Sock.disconnect();
      await gm.context.close();
      await hider.context.close();
      await seeker.context.close();
    });
  });
}
