import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';

export const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3100';
export const ROOT = new URL('../../', import.meta.url).pathname;
export const ARTIFACT_SHOTS = '/root/.gemini/antigravity-cli/brain/a53f6a9f-7abb-40ce-88fc-3db33f151250/screenshots';
export const OFFLINE_TILE_CACHE = 'manhunt-v2.1.0-tiles';
export const OFFLINE_TTS_CACHE = 'manhunt-v2.1.0-tts';

export const uid = (prefix = 'u') => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

export interface ApiUser {
  username: string;
  displayName: string;
  password: string;
  token: string;
  user: { id: string; username: string; displayName: string; emoji: string; color: string };
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`API ${path} -> ${res.status}: ${data?.error || 'unknown error'}`);
  return data as T;
}

export async function apiUser(prefix: string, displayName?: string): Promise<ApiUser> {
  const username = uid(prefix);
  const password = 'manhunt123';
  const data = await api<{ token: string; user: ApiUser['user'] }>('/api/auth/register', {
    body: { username, displayName: displayName || username, password },
  });
  return { username, displayName: displayName || username, password, token: data.token, user: data.user };
}

export interface OpenPageOptions {
  viewport: { width: number; height: number };
  mobile?: boolean;
  geolocation?: { latitude: number; longitude: number; accuracy?: number; altitude?: number | null };
  media?: boolean;
  userAgent?: string;
  deviceScaleFactor?: number;
  showSplash?: boolean;
  initialTheme?: 'dark' | 'light' | 'night';
}

export interface UserPage {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

export async function openUserPage(browser: Browser, user: ApiUser, opts: OpenPageOptions): Promise<UserPage> {
  const context = await browser.newContext({
    viewport: opts.viewport,
    isMobile: !!opts.mobile,
    hasTouch: !!opts.mobile,
    deviceScaleFactor: opts.deviceScaleFactor ?? (opts.mobile ? 2 : 1),
    userAgent: opts.userAgent,
    ...(opts.geolocation
      ? {
          geolocation: {
            latitude: opts.geolocation.latitude,
            longitude: opts.geolocation.longitude,
            accuracy: opts.geolocation.accuracy ?? 8,
            ...(opts.geolocation.altitude != null ? { altitude: opts.geolocation.altitude } : {}),
          },
          permissions: ['geolocation', ...(opts.media ? ['camera', 'microphone'] : [])],
        }
      : {}),
  });
  await context.addInitScript(
    ({ token, user: u, showSplash, initialTheme }) => {
      localStorage.setItem('mh_token', token);
      localStorage.setItem('mh-auth', JSON.stringify({ state: { token, user: u }, version: 0 }));
      if (!showSplash) localStorage.setItem('mh_skip_splash', '1');
      if (initialTheme) {
        try {
          const prev = JSON.parse(localStorage.getItem('mh-prefs') || '{}');
          const nextState = { ...(prev.state || {}), theme: initialTheme, nightMode: initialTheme === 'night' };
          localStorage.setItem('mh-prefs', JSON.stringify({ state: nextState, version: prev.version ?? 0 }));
        } catch { /* ignore */ }
      }
    },
    { token: user.token, user: user.user, showSplash: !!opts.showSplash, initialTheme: opts.initialTheme },
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|ERR_INTERNET_DISCONNECTED|WebSocket connection/.test(m.text())) {
      errors.push(`CONSOLE: ${m.text()}`);
    }
  });
  await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  return { context, page, errors };
}

export async function joinViaUi(page: Page, code: string, role: 'hider' | 'seeker' = 'hider') {
  await page.waitForSelector('[data-testid="open-join-game"]', { timeout: 12_000 });
  await page.locator('[data-testid="open-join-game"]').click();
  await page.locator('[data-testid="join-code-input"]').fill(code);
  if (role === 'seeker') await page.locator('#join-form').getByRole('tab', { name: 'Chasseur' }).click();
  await page.locator('[data-testid="join-game-submit"]').click();
  await page.waitForSelector('[data-testid="lobby-panel"]', { timeout: 12_000 });
}

export async function setRange(page: Page, testId: string, value: number) {
  const el = page.locator(`[data-testid="${testId}"]`);
  await el.scrollIntoViewIfNeeded();
  await el.fill(String(value));
  await el.dispatchEvent('pointerup');
  await page.waitForTimeout(450);
}

export async function createGameViaApi(
  gm: ApiUser,
  settings: Record<string, unknown> = {},
  name = 'Traque E2E',
): Promise<{ gameId: string; code: string }> {
  const center = { lat: 48.8566, lng: 2.3522 };
  const data = await api<{ gameId: string; code: string }>('/api/games', {
    token: gm.token,
    body: {
      name,
      role: 'gm',
      settings: {
        hideDurationSec: 0,
        pingIntervalSec: 60,
        playArea: { centerLat: center.lat, centerLng: center.lng, radiusMeters: 400 },
        hub: { lat: center.lat, lng: center.lng, label: 'Hub de départ' },
        meetingPoint: { lat: center.lat, lng: center.lng, label: 'Point de rassemblement' },
        ...settings,
      },
    },
  });
  return data;
}

export async function connectGameSocket(user: ApiUser, code: string, role: 'hider' | 'seeker' = 'hider'): Promise<Socket> {
  const socket = io(BASE_URL, { auth: { token: user.token }, transports: ['websocket'], forceNew: true, reconnection: false });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
    socket.once('connect', () => { clearTimeout(t); resolve(); });
    socket.once('connect_error', (err) => { clearTimeout(t); reject(err); });
  });
  const ack: any = await socket.timeout(8000).emitWithAck('game:join', { code, role });
  if (!ack?.ok) throw new Error(`socket join failed: ${ack?.error}`);
  return socket;
}

export async function expectNoHorizontalOverflow(page: Page, label = '') {
  const sizes = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    bw: document.body.scrollWidth,
  }));
  expect(sizes.sw, `horizontal overflow on ${label}: ${JSON.stringify(sizes)}`).toBeLessThanOrEqual(sizes.cw + 1);
}

export async function expectNoPageErrors(errors: string[], label = '') {
  expect(errors, `unexpected browser errors on ${label}: ${errors.join('\n')}`).toEqual([]);
}

export async function openGmTab(page: Page, mobile: boolean) {
  await page.locator(`[data-testid="${mobile ? 'gtab-gm' : 'rtab-gm'}"]`).click();
  await expect(page.locator('[data-testid="gm-panel"]')).toBeVisible();
}

export async function expandSettingsSection(page: Page, sectionId: string) {
  const head = page.locator(`[data-testid="settings-section-${sectionId}"] .settings-head`);
  await head.scrollIntoViewIfNeeded();
  const expanded = await head.getAttribute('aria-expanded');
  if (expanded !== 'true') {
    await head.click();
    await page.waitForTimeout(180);
  }
}

export async function countMapRepresentedPlayers(page: Page): Promise<number> {
  return page.evaluate(() => {
    const singles = document.querySelectorAll('.map-view .mp').length;
    let stacked = 0;
    document.querySelectorAll('.map-view .mp-stack .mp-stack-count').forEach((badge) => {
      const n = parseInt((badge.textContent || '').replace(/[^0-9]/g, ''), 10);
      stacked += Number.isFinite(n) ? 1 + n : 2;
    });
    return singles + stacked;
  });
}

/** Wait until the map container (MapLibre GL JS 3D or Leaflet fallback) is ready and painted. */
export async function waitForMapReady(page: Page, timeout = 12_000): Promise<'maplibre' | 'leaflet'> {
  const mapEl = page.locator('[data-testid="game-map"]');
  await expect(mapEl).toBeVisible({ timeout });
  await expect(mapEl).toHaveAttribute('data-map-ready', 'true', { timeout });
  const engine = (await mapEl.getAttribute('data-map-engine')) === 'leaflet' ? 'leaflet' : 'maplibre';
  if (engine === 'maplibre') {
    await expect(mapEl.locator('.maplibregl-canvas')).toBeVisible({ timeout });
  } else {
    await expect.poll(() => mapEl.locator('.leaflet-tile-loaded').count(), { timeout }).toBeGreaterThan(0);
  }
  return engine;
}

/** Assert there are no WebGL or MapLibre fatal errors in captured browser console messages. */
export function expectNoWebGLErrors(errors: string[], label = '') {
  const bad = errors.filter((e) => /webgl|shader|maplibre|GL_INVALID|CONTEXT_LOST/i.test(e));
  expect(bad, `unexpected WebGL/MapLibre errors on ${label}: ${bad.join('\n')}`).toEqual([]);
}
