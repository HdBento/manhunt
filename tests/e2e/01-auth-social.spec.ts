import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { BASE_URL, ROOT, apiUser, expectNoPageErrors, openUserPage, uid } from './helpers';

test('auth UI, profil, mode nuit, amis, groupes et chat de groupe', async ({ browser }) => {
  test.setTimeout(150_000);
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });

  // ── Alice: register through the real UI ──
  const aliceCtx = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const alice = await aliceCtx.newPage();
  const aliceErrors: string[] = [];
  alice.on('pageerror', (e) => aliceErrors.push(`PAGEERROR: ${e.message}`));
  alice.on('console', (m) => { if (m.type() === 'error') aliceErrors.push(`CONSOLE: ${m.text()}`); });

  const suffix = Math.random().toString(36).slice(2, 7);
  const aliceUsername = `alice${suffix}`;
  await alice.goto(`${BASE_URL}/`);
  await expect(alice.getByRole('heading', { level: 1 })).toContainText('DISPARAIS');
  await alice.getByRole('tab', { name: 'Créer un compte' }).click();
  await alice.locator('#auth-username').fill(aliceUsername);
  await alice.locator('#auth-display').fill('Alice');
  await alice.locator('#auth-password').fill('manhunt123');
  await alice.locator('button[type=submit]').click();
  await expect(alice.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12_000 });
  await expect(alice.locator('.side-user strong')).toHaveText('Alice');

  // ── Profile edit + night mode ──
  await alice.locator('[data-testid="side-nav-profile"]').click();
  await expect(alice.getByRole('heading', { name: 'Profil & réglages' })).toBeVisible();
  await alice.locator('[data-testid="profile-display-input"]').fill('Alice la Nuit');
  await alice.locator('[data-testid="profile-save"]').click();
  await expect(alice.locator('.side-user strong')).toHaveText('Alice la Nuit');
  const nightToggle = alice.locator('.toggle-row', { hasText: 'Mode nuit' }).locator('.toggle');
  await nightToggle.click();
  await expect(alice.locator('html')).toHaveAttribute('data-theme', 'night');
  await alice.waitForTimeout(300);
  await alice.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-profile-night.jpg'), type: 'jpeg', quality: 80 });
  await nightToggle.click();
  await expect(alice.locator('html')).toHaveAttribute('data-theme', 'dark');

  // ── Logout / login ──
  await alice.locator('[data-testid="logout-btn"]').click();
  await expect(alice.locator('#auth-username')).toBeVisible({ timeout: 8000 });
  await alice.locator('#auth-username').fill(aliceUsername);
  await alice.locator('#auth-password').fill('manhunt123');
  await alice.locator('button[type=submit]').click();
  await expect(alice.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 12_000 });
  await expect(alice.locator('.side-user strong')).toHaveText('Alice la Nuit');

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
  await expect(alice.locator('.friend-card')).toContainText('Bob', { timeout: 8000 });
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
  await alice.locator('.group-chat-form button').click();
  await expect(alice.locator('.group-msg')).toHaveCount(1);

  await bob.page.locator('[data-testid="bottom-nav-groups"]').click();
  await expect(bob.page.locator('.group-card')).toContainText('Les Rôdeurs', { timeout: 8000 });
  await bob.page.locator('.group-card').click();
  await expect(bob.page.locator('.group-msg')).toContainText('Salut la team', { timeout: 8000 });
  await bob.page.locator('.group-chat-form input').fill('Carrément !');
  await bob.page.locator('.group-chat-form button').click();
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

  await expectNoPageErrors(aliceErrors, 'Alice');
  await expectNoPageErrors(bob.errors, 'Bob');
  await aliceCtx.close();
  await bob.context.close();
});
