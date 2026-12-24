import { chromium } from 'playwright';
import { io } from 'socket.io-client';
const BASE = 'https://manhunt.hdbento.com';
const sfx = Math.random().toString(36).slice(2, 6);
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const results = {};
const badResponses = [];
async function mk(viewport, mobile, geo) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, permissions: ['geolocation', 'camera', 'microphone'], geolocation: { latitude: geo[0], longitude: geo[1], accuracy: 8 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 200)); });
  page.on('response', r => { if (r.status() >= 400) badResponses.push({ status: r.status(), url: r.url().slice(0, 120) }); });
  return { ctx, page, errors };
}
async function registerUI(p, username, display, email) {
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-testid="login-form"]', { timeout: 20000 });
  await p.getByRole('tab', { name: 'Créer un compte' }).click();
  await p.locator('#auth-username').fill(username);
  await p.locator('#auth-email').fill(email);
  await p.locator('#auth-display').fill(display);
  await p.locator('#auth-password').fill('manhunt123');
  await p.locator('button[type=submit]').click();
  await p.waitForSelector('[data-testid="open-create-game"]', { timeout: 20000 });
}
const gm = await mk({ width: 1440, height: 900 }, false, [48.8566, 2.3522]);
const hider = await mk({ width: 390, height: 844 }, true, [48.85675, 2.35225]);
const gmName = 'prodgm' + sfx, hName = 'prodh' + sfx;
await registerUI(gm.page, gmName, 'Prod GM', `${gmName}@example.com`);
results.register = 'ok';
// avatar upload PNG
await gm.page.locator('[data-testid="side-nav-profile"]').click();
await gm.page.locator('[data-testid="avatar-file-input"]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: (await import('node:fs')).readFileSync('public/icons/icon-192.png') });
await gm.page.waitForSelector('.profile-panel .avatar[data-avatar-source="uploaded"] img', { timeout: 15000 });
results.avatarUpload = 'ok';
// create game
await gm.page.locator('[data-testid="side-nav-play"]').click();
await gm.page.locator('[data-testid="open-create-game"]').click();
await gm.page.locator('[data-testid="create-game-name"]').fill('Prod Live');
await gm.page.locator('[data-testid="create-game-submit"]').click();
await gm.page.waitForSelector('[data-testid="lobby-code"]', { timeout: 15000 });
const code = (await gm.page.locator('[data-testid="lobby-code"]').innerText()).trim();
results.code = code;
// hider register + join
await registerUI(hider.page, hName, 'Prod Hider', '');
await hider.page.locator('[data-testid="open-join-game"]').click();
await hider.page.locator('[data-testid="join-code-input"]').fill(code);
await hider.page.locator('[data-testid="join-game-submit"]').click();
await hider.page.waitForSelector('[data-testid="lobby-panel"]', { timeout: 15000 });
// third player joins as seeker over a raw WebSocket (validates WSS through NPM + TLS)
const seekerReg = await (await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'prods' + sfx, password: 'manhunt123', displayName: 'Prod Seeker' }) })).json();
const seekerSock = io(BASE, { auth: { token: seekerReg.token }, transports: ['websocket'], reconnection: false });
await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('wss connect timeout')), 10000); seekerSock.once('connect', () => { clearTimeout(t); res(); }); seekerSock.once('connect_error', (e) => { clearTimeout(t); rej(e); }); });
const jAck = await seekerSock.timeout(8000).emitWithAck('game:join', { code, role: 'seeker' });
results.wssSeekerJoin = jAck.ok === true;
await gm.page.waitForSelector('[data-testid="start-game"]:not([disabled])', { timeout: 10000 });
// wait for Esri tiles
await gm.page.waitForTimeout(3500);
const tileInfo = await gm.page.evaluate(() => { const imgs = [...document.querySelectorAll('img.leaflet-tile')]; return { loaded: document.querySelectorAll('.leaflet-tile-loaded').length, sample: imgs[0]?.src || null, esri: imgs.filter(i => i.src.includes('arcgisonline.com')).length }; });
results.tiles = tileInfo;
await gm.page.screenshot({ path: 'docs/screenshots/production-domain-live.jpg', type: 'jpeg', quality: 80 });
// set hide duration to 0 so the game starts immediately (active)
const range = gm.page.locator('[data-testid="range-hide-duration"]');
await range.scrollIntoViewIfNeeded();
await range.fill('0');
await range.dispatchEvent('pointerup');
await gm.page.waitForTimeout(700);
// start
await gm.page.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
await gm.page.locator('[data-testid="start-game"]').click();
await gm.page.waitForSelector('[data-testid="action-panel"]', { timeout: 15000 });
await hider.page.waitForSelector('[data-testid="action-panel"]', { timeout: 15000 });
await gm.page.waitForTimeout(1500);
// hider manual ping
await hider.page.locator('[data-testid="ping-note-input"]').scrollIntoViewIfNeeded();
await hider.page.locator('[data-testid="ping-note-input"]').fill('Ping depuis manhunt.hdbento.com');
await hider.page.locator('[data-testid="send-manual-ping"]').click();
await gm.page.waitForSelector('.ping-circle, .lp-ping', { timeout: 10000 });
results.pingSeenByGM = true;
// hider taunt
await hider.page.locator('[data-testid="taunt-🔥"]').scrollIntoViewIfNeeded();
await hider.page.locator('[data-testid="taunt-🔥"]').click();
await gm.page.waitForSelector('.taunt-float', { timeout: 6000 });
results.tauntSeenByGM = true;
// hider danger pause + GM resume (tests realtime both ways + camera request flow)
await hider.page.locator('[data-testid="sos-btn"]').click();
await hider.page.locator('[data-testid="danger-confirm"]').click();
await gm.page.waitForSelector('[data-testid="danger-banner"]', { timeout: 10000 });
results.dangerPause = 'ok';
await gm.page.locator('[data-testid="resume-game"]').click();
await hider.page.waitForTimeout(1500);
results.errors = { gm: gm.errors, hider: hider.errors };
results.badResponses = badResponses.filter(b => !/favicon|gravatar/.test(b.url)).slice(0, 8);
await hider.page.screenshot({ path: 'docs/screenshots/production-domain-mobile.jpg', type: 'jpeg', quality: 80 });
seekerSock.disconnect();
console.log(JSON.stringify(results, null, 2));
await browser.close();
