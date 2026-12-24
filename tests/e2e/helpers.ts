import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';

export const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3100';
export const ROOT = new URL('../../', import.meta.url).pathname;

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
    ({ token, user: u }) => {
      localStorage.setItem('mh_token', token);
      localStorage.setItem('mh-auth', JSON.stringify({ state: { token, user: u }, version: 0 }));
    },
    { token: user.token, user: user.user },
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
