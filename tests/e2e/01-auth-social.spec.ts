import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { BASE_URL, ROOT, apiUser, expectNoPageErrors, openUserPage, uid } from './helpers';

test('auth UI, profil, mode nuit, amis, groupes et chat de groupe', async ({ browser }) => {
  test.setTimeout(150_000);
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });

  // ── Alice: register through the real UI ──
  const aliceCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  await aliceCtx.addInitScript(() => localStorage.setItem('mh_skip_splash', '1'));
  const alice = await aliceCtx.newPage();
  const aliceErrors: string[] = [];
  alice.on('pageerror', (e) => aliceErrors.push(`PAGEERROR: ${e.message}`));
  alice.on('console', (m) => { if (m.type() === 'error') aliceErrors.push(`CONSOLE: ${m.text()}`); });

  const suffix = Math.random().toString(36).slice(2, 7);
  const aliceUsername = `alice${suffix}`;
  const aliceEmail = `${aliceUsername}@example.com`;
  const gravatarPng = fs.readFileSync(path.join(ROOT, 'public/icons/icon-192.png'));
  // Simulate a Gravatar existing for Alice's email so the <img> Gravatar path is exercised.
  await alice.route('https://www.gravatar.com/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: gravatarPng }));

  await alice.goto(`${BASE_URL}/`);
  await expect(alice.getByRole('heading', { level: 1 })).toContainText('DISPARAIS');

  // ── Password-manager friendly markup: dedicated login/register forms with name, autocomplete, method & action ──
  const loginForm = alice.locator('[data-testid="login-form"]');
  await expect(loginForm).toHaveAttribute('method', 'post');
  await expect(loginForm).toHaveAttribute('action', '/api/auth/login');
  await expect(alice.locator('#auth-username')).toHaveAttribute('name', 'username');
  await expect(alice.locator('#auth-username')).toHaveAttribute('autocomplete', 'username');
  await expect(alice.locator('#auth-password')).toHaveAttribute('name', 'password');
  await expect(alice.locator('#auth-password')).toHaveAttribute('autocomplete', 'current-password');
  await expect(alice.locator('[data-testid="register-form"]')).toHaveCount(0);

  await alice.getByRole('tab', { name: 'Créer un compte' }).click();
  const registerForm = alice.locator('[data-testid="register-form"]');
  await expect(registerForm).toHaveAttribute('method', 'post');
  await expect(registerForm).toHaveAttribute('action', '/api/auth/register');
  await expect(alice.locator('#auth-email')).toHaveAttribute('name', 'email');
  await expect(alice.locator('#auth-email')).toHaveAttribute('autocomplete', 'email');
  await expect(alice.locator('#auth-password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(alice.locator('[data-testid="login-form"]')).toHaveCount(0);

  await alice.locator('#auth-username').fill(aliceUsername);
  await alice.locator('#auth-email').fill(aliceEmail);
  await alice.locator('#auth-display').fill('Alice');
  await alice.locator('#auth-password').fill('manhunt123');
  await alice.locator('button[type=submit]').click();
  await expect(alice.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12_000 });
  await expect(alice.locator('.side-user strong')).toHaveText('Alice');
  // Gravatar is used as fallback when no picture has been uploaded.
  await expect(alice.locator('.side-user .avatar')).toHaveAttribute('data-avatar-source', 'gravatar');
  await expect(alice.locator('.side-user .avatar img')).toHaveAttribute('src', /gravatar\.com\/avatar\/[0-9a-f]{64}/);

  // ── Profile edit, avatar (GIF + PNG upload, delete → Gravatar → basic), email, night mode ──
  await alice.locator('[data-testid="side-nav-profile"]').click();
  await expect(alice.getByRole('heading', { name: 'Profil & réglages' })).toBeVisible();
  await expect(alice.locator('[data-testid="profile-email-input"]')).toHaveValue(aliceEmail);
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="gravatar"] img')).toBeVisible();
  await expect(alice.locator('.profile-panel')).toContainText('Gravatar');

  // Animated GIF upload (magic-byte validated server-side, stored as-is).
  const gifBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  await alice.locator('[data-testid="avatar-file-input"]').setInputFiles({ name: 'anim.gif', mimeType: 'image/gif', buffer: gifBytes });
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="uploaded"] img')).toBeVisible({ timeout: 10_000 });
  await expect(alice.locator('.side-user .avatar')).toHaveAttribute('data-avatar-source', 'uploaded');
  await expect.poll(async () => alice.locator('.profile-panel .avatar[data-avatar-source="uploaded"] img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  // PNG upload replaces the GIF with a crisp 192px icon.
  await alice.locator('[data-testid="avatar-file-input"]').setInputFiles(path.join(ROOT, 'public/icons/icon-192.png'));
  await expect.poll(async () => alice.locator('.profile-panel .avatar[data-avatar-source="uploaded"] img').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 10_000 }).toBe(192);
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="uploaded"] img')).toHaveAttribute('src', /\/api\/avatars\//);

  await alice.locator('[data-testid="profile-display-input"]').fill('Alice la Nuit');
  await alice.locator('[data-testid="profile-save"]').click();
  await expect(alice.locator('.side-user strong')).toHaveText('Alice la Nuit');
  const themeSel = alice.locator('[data-testid="theme-selector"]');
  await themeSel.getByRole('tab', { name: 'Clair' }).click();
  await expect(alice.locator('html')).toHaveAttribute('data-theme', 'light');
  await alice.waitForTimeout(250);
  await alice.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-profile-light.jpg'), type: 'jpeg', quality: 80 });
  await themeSel.getByRole('tab', { name: 'Nuit furtive' }).click();
  await expect(alice.locator('html')).toHaveAttribute('data-theme', 'night');
  await alice.waitForTimeout(250);
  await alice.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-profile-night.jpg'), type: 'jpeg', quality: 80 });
  await themeSel.getByRole('tab', { name: 'Sombre' }).click();
  await expect(alice.locator('html')).toHaveAttribute('data-theme', 'dark');

  // ── Logout / login ──
  await alice.locator('[data-testid="logout-btn"]').click();
  await expect(alice.locator('#auth-username')).toBeVisible({ timeout: 8000 });
  await alice.locator('#auth-username').fill(aliceUsername);
  await alice.locator('#auth-password').fill('manhunt123');
  await alice.locator('button[type=submit]').click();
  await expect(alice.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12_000 });
  await expect(alice.locator('.side-user strong')).toHaveText('Alice la Nuit');
  await expect(alice.locator('.side-user .avatar')).toHaveAttribute('data-avatar-source', 'uploaded');
  await expect(alice.locator('#login-form')).toHaveCount(0);

  // ── Bob on a mobile-sized viewport ──
  const bobUser = await apiUser('bob', 'Bob');
  const bob = await openUserPage(browser, bobUser, { viewport: { width: 390, height: 844 }, mobile: true });
  await expect(bob.page.locator('[data-testid="open-create-game"]')).toBeVisible();

  // ── Friend request (Alice desktop → Bob mobile) ──
  await alice.locator('[data-testid="side-nav-friends"]').click();
  await alice.locator('[data-testid="friend-search-input"]').fill(bobUser.username);
  await expect(alice.locator('.search-row').first()).toBeVisible({ timeout: 8000 });
  await alice.locator('.search-row button').first().click();
  await expect(alice.locator('.toast.success').filter({ hasText: 'Demande envoyée' })).toBeVisible({ timeout: 8000 });

  await bob.page.locator('[data-testid="bottom-nav-friends"]').click();
  await expect(bob.page.locator('.request-row').first()).toBeVisible({ timeout: 8000 });
  await bob.page.locator('.request-row button').first().click();
  await expect(bob.page.locator('.friend-card')).toContainText('Alice la Nuit', { timeout: 8000 });
  await expect(bob.page.locator('.friend-card .avatar[data-avatar-source="uploaded"] img')).toBeVisible({ timeout: 8000 });
  await expect(alice.locator('.friend-card')).toContainText('Bob', { timeout: 8000 });
  // Bob has no email/avatar: basic PFP shown on Alice's friend card.
  await expect(alice.locator('.friend-card .avatar[data-avatar-source="basic"]')).toHaveCount(1);
  await alice.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-friends.jpg'), type: 'jpeg', quality: 80 });
  await bob.page.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-friends.jpg'), type: 'jpeg', quality: 80 });

  // ── Group creation with friend, group chat, invite code leave/rejoin ──
  await alice.locator('[data-testid="side-nav-groups"]').click();
  await alice.locator('[data-testid="open-create-group"]').click();
  await alice.locator('[data-testid="group-name-input"]').fill('Les Rôdeurs');
  await alice.locator('.friend-pick').filter({ hasText: 'Bob' }).click();
  await alice.locator('button[form="create-group-form"]').click();
  await expect(alice.locator('.group-chat-layout')).toBeVisible({ timeout: 10_000 });
  const inviteCode = (await alice.locator('[data-testid="group-invite-code"]').innerText()).trim();
  expect(inviteCode).toMatch(/^[A-Z0-9]{6}$/);
  await alice.locator('.group-chat-form input').fill('Salut la team, prêts pour ce soir ?');
  await alice.locator('.group-chat-form button[type="submit"]').click();
  await expect(alice.locator('.group-msg')).toHaveCount(1);

  await bob.page.locator('[data-testid="bottom-nav-groups"]').click();
  await expect(bob.page.locator('.group-card')).toContainText('Les Rôdeurs', { timeout: 8000 });
  await bob.page.locator('.group-card').click();
  await expect(bob.page.locator('.group-msg')).toContainText('Salut la team', { timeout: 8000 });
  await bob.page.locator('.group-chat-form input').fill('Carrément !');
  await bob.page.locator('.group-chat-form button[type="submit"]').click();
  await expect(alice.locator('.group-msg')).toHaveCount(2, { timeout: 8000 });
  await expect(alice.locator('.group-msg').nth(1)).toContainText('Carrément !');
  await alice.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-group-chat.jpg'), type: 'jpeg', quality: 80 });
  await bob.page.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-group-chat.jpg'), type: 'jpeg', quality: 80 });

  // Bob leaves then rejoins with the invite code.
  await bob.page.getByRole('button', { name: 'Quitter le groupe' }).click();
  await expect(bob.page.locator('.group-card')).toHaveCount(0, { timeout: 8000 });
  await bob.page.getByRole('button', { name: 'Rejoindre par code' }).click();
  await bob.page.locator('[data-testid="group-join-code"]').fill(inviteCode);
  await bob.page.locator('button[form="join-group-form"]').click();
  await expect(bob.page.locator('.group-chat-layout')).toBeVisible({ timeout: 8000 });
  await expect(bob.page.locator('.group-msg')).toHaveCount(2);
  await bob.page.locator('.modal-close').click();
  await alice.locator('.modal-close').click();

  // ── History tab renders (empty state acceptable for a fresh user) ──
  await bob.page.locator('[data-testid="bottom-nav-profile"]').click();
  await expect(bob.page.getByRole('heading', { name: 'Profil & réglages' })).toBeVisible();
  await expect(bob.page.locator('.install-row')).toContainText('Installer Manhunt');

  // ── Avatar deletion → Gravatar fallback → broken Gravatar → basic PFP ──
  await alice.locator('[data-testid="side-nav-profile"]').click();
  await alice.locator('[data-testid="avatar-remove-btn"]').click();
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="gravatar"] img')).toBeVisible({ timeout: 8000 });
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="gravatar"] img')).toHaveAttribute('src', /gravatar\.com\/avatar\/[0-9a-f]{64}/);
  // Simulate a Gravatar 404 (invalid image bytes) and remount the profile: fallback to the basic emoji/color PFP.
  await alice.unroute('https://www.gravatar.com/avatar/**');
  await alice.route('https://www.gravatar.com/avatar/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('not-an-image') }));
  await alice.locator('[data-testid="side-nav-play"]').click();
  await expect(alice.locator('[data-testid="open-create-game"]')).toBeVisible();
  await alice.locator('[data-testid="side-nav-profile"]').click();
  await expect(alice.locator('.profile-panel .avatar[data-avatar-source="basic"]')).toBeVisible({ timeout: 10_000 });
  await expect(alice.locator('.profile-panel .avatar img')).toHaveCount(0);

  await expectNoPageErrors(aliceErrors, 'Alice');
  await expectNoPageErrors(bob.errors, 'Bob');
  await aliceCtx.close();
  await bob.context.close();
});
