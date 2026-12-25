import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, apiUser, countMapRepresentedPlayers, expandSettingsSection, expectNoHorizontalOverflow, expectNoPageErrors, openUserPage, setRange } from './helpers';

const DESKTOP = { width: 1440, height: 900 };
const HIDER_VIEW = { width: 390, height: 844 };
const SEEKER_VIEW = { width: 412, height: 915 };
const GM_GEO = { latitude: 48.8566, longitude: 2.3522, accuracy: 8 };
const HIDER_GEO = { latitude: 48.8567, longitude: 2.35225, accuracy: 8 };
const SEEKER_GEO = { latitude: 48.85665, longitude: 2.35222, accuracy: 8 };

test('partie complète : salon, réglages, duo GPS, vocal, ping photo, chat, taunt, vidéo chiffrée, danger+caméra GM, boosts, tag contesté, fin, historique', async ({ browser }) => {
  test.setTimeout(240_000);
  fs.mkdirSync(path.join(ROOT, 'docs/screenshots'), { recursive: true });

  const gmUser = await apiUser('alex', 'Alex');
  const hiderUser = await apiUser('maya', 'Maya');
  const seekerUser = await apiUser('sam', 'Sam');

  const gm = await openUserPage(browser, gmUser, { viewport: DESKTOP, geolocation: GM_GEO, media: true });
  const hider = await openUserPage(browser, hiderUser, { viewport: HIDER_VIEW, mobile: true, geolocation: HIDER_GEO, media: true });
  const seeker = await openUserPage(browser, seekerUser, { viewport: SEEKER_VIEW, mobile: true, geolocation: SEEKER_GEO, media: true });
  const { page: gp } = gm; const { page: hp } = hider; const { page: sp } = seeker;

  // ── Lobby creation through the UI ──
  await expect(gp.locator('[data-testid="open-create-game"]')).toBeVisible();
  await gp.locator('[data-testid="open-create-game"]').click();
  await gp.locator('[data-testid="create-game-name"]').fill('Traque du soir');
  await expect(gp.locator('.geo-status.ok')).toBeVisible({ timeout: 8000 });
  await gp.locator('[data-testid="create-game-submit"]').click();
  await expect(gp.locator('[data-testid="lobby-code"]')).toBeVisible({ timeout: 12_000 });
  const code = (await gp.locator('[data-testid="lobby-code"]').innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  await gp.waitForTimeout(800);
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-lobby.jpg'), type: 'jpeg', quality: 80 });

  // ── Hider & seeker join from their phones ──
  for (const [page, role, user] of [[hp, 'hider', hiderUser], [sp, 'seeker', seekerUser]] as const) {
    await page.locator('[data-testid="open-join-game"]').click();
    await page.locator('[data-testid="join-code-input"]').fill(code);
    if (role === 'seeker') await page.locator('#join-form').getByRole('tab', { name: 'Chasseur' }).click();
    await page.locator('[data-testid="join-game-submit"]').click();
    await expect(page.locator('[data-testid="lobby-panel"]')).toBeVisible({ timeout: 12_000 });
  }
  await expect(hp.locator('[data-testid="lobby-code"]')).toHaveText(code);
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-lobby.jpg'), type: 'jpeg', quality: 80 });
  await expect(gp.locator('.lobby-player')).toHaveCount(3, { timeout: 8000 });

  // ── GM tunes the game rules with real range sliders ──
  await setRange(gp, 'range-countdown', 0);
  await setRange(gp, 'range-hide-duration', 0);
  await setRange(gp, 'range-play-area', 400);
  await expandSettingsSection(gp, 'radar');
  await setRange(gp, 'range-ping-interval', 10);
  await setRange(gp, 'range-tag-radius', 30);
  const legacyBoostToggle = gp.locator('.toggle-row', { hasText: 'Boosts classiques au sol' }).locator('.toggle');
  await legacyBoostToggle.scrollIntoViewIfNeeded();
  if ((await legacyBoostToggle.getAttribute('aria-checked')) !== 'true') {
    await legacyBoostToggle.click();
    await gp.waitForTimeout(350);
  }
  await gp.locator('[data-testid="start-game"]').scrollIntoViewIfNeeded();
  await gp.locator('[data-testid="start-game"]').click();
  await expect(gp.locator('[data-testid="action-panel"]')).toBeVisible({ timeout: 12_000 });
  await expect(hp.locator('[data-testid="ping-composer"]')).toBeVisible({ timeout: 10_000 });
  await expect(sp.locator('[data-testid="action-panel"]')).toBeVisible();
  await gp.waitForTimeout(1500);
  await expect.poll(() => countMapRepresentedPlayers(gp), { timeout: 8000 }).toBe(3);
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-active-hider.jpg'), type: 'jpeg', quality: 80 });
  await sp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-active-seeker.jpg'), type: 'jpeg', quality: 80 });

  // ── Duo GPS: pair hider + seeker phones (located in Players tab in v2), accuracy fusion ──
  await hp.locator('[data-testid="gtab-joueurs"]').click();
  await hp.locator('[data-testid="duo-card"] > button').scrollIntoViewIfNeeded();
  await hp.locator('[data-testid="duo-card"] > button').click();
  await hp.locator('[data-testid="duo-create"]').click();
  await expect(hp.locator('[data-testid="duo-code"]')).toBeVisible({ timeout: 8000 });
  const duoCode = (await hp.locator('[data-testid="duo-code"]').innerText()).replace(/[^A-Z0-9]/g, '').slice(0, 4);
  expect(duoCode).toMatch(/^[A-Z0-9]{4}$/);
  await sp.locator('[data-testid="gtab-joueurs"]').click();
  await sp.locator('[data-testid="duo-card"] > button').scrollIntoViewIfNeeded();
  await sp.locator('[data-testid="duo-card"] > button').click();
  await sp.locator('[data-testid="duo-code-input"]').fill(duoCode);
  await sp.locator('[data-testid="duo-join"]').click();
  await expect(hp.locator('[data-testid="duo-card"]')).toContainText('Fusion active', { timeout: 8000 });
  await expect(sp.locator('[data-testid="duo-card"]')).toContainText('Fusion active', { timeout: 8000 });
  await hp.locator('[data-testid="gtab-partie"]').click();
  await sp.locator('[data-testid="gtab-partie"]').click();

  // ── Voice chat (WebRTC mesh on global channel; private channels tested thoroughly in 06-v2-features) ──
  await hp.locator('[data-testid="voice-btn"]').click();
  await hp.locator('[data-testid="voice-channel-global"]').click();
  await expect(hp.locator('[data-testid="voice-leave"]')).toBeVisible({ timeout: 10_000 });
  await sp.locator('[data-testid="voice-btn"]').click();
  await sp.locator('[data-testid="voice-channel-global"]').click();
  await expect(sp.locator('[data-testid="voice-leave"]')).toBeVisible({ timeout: 10_000 });
  await expect(sp.locator('[data-testid="voice-member"]').filter({ hasText: 'Maya' })).toContainText('audio en direct', { timeout: 10_000 });
  await expect(hp.locator('[data-testid="voice-member"]').filter({ hasText: 'Sam' })).toContainText('audio en direct', { timeout: 10_000 });
  await sp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-voice-chat.jpg'), type: 'jpeg', quality: 80 });
  await sp.locator('[data-testid="voice-mute"]').click();
  await expect(sp.locator('[data-testid="voice-mute"]')).toContainText('Micro coupé');
  await sp.locator('.modal-close').click();
  await hp.locator('.modal-close').click();
  await expect(sp.locator('[data-testid="voice-btn"]')).toHaveClass(/on/);
  // Leave voice for both.
  for (const page of [hp, sp]) {
    await page.locator('[data-testid="voice-btn"]').click();
    await page.locator('[data-testid="voice-leave"]').click();
    await expect(page.locator('[data-testid="voice-join"]')).toBeVisible({ timeout: 8000 });
    await page.locator('.modal-close').click();
  }

  // ── Photo ping attached with note ──
  await hp.locator('[data-testid="ping-note-input"]').scrollIntoViewIfNeeded();
  await hp.locator('[data-testid="ping-note-input"]').fill('Je passe devant la boulangerie');
  await hp.locator('[data-testid="ping-photo-input"]').setInputFiles(path.join(ROOT, 'public/icons/icon-192.png'));
  await expect(hp.locator('[data-testid="ping-photo-preview"]')).toBeVisible();
  await hp.locator('[data-testid="send-manual-ping"]').click();
  await expect(hp.locator('.toast.success').filter({ hasText: 'Ping photo envoyé' })).toBeVisible({ timeout: 10_000 });
  await expect(sp.locator('.ping-circle, .lp-ping').first()).toBeAttached({ timeout: 8000 });

  // Seeker opens the ping → photo is decrypted & displayed.
  await sp.locator('.ping-circle, .lp-ping').first().dispatchEvent('click');
  await expect(sp.locator('[data-testid="ping-detail-photo"]')).toBeVisible({ timeout: 8000 });
  await expect(sp.locator('.modal')).toContainText('Je passe devant la boulangerie');
  await expect.poll(async () => sp.locator('[data-testid="ping-detail-photo"]').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 8000 }).toBeGreaterThan(0);
  await sp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-ping-photo.jpg'), type: 'jpeg', quality: 80 });
  await sp.locator('.modal-close').click();

  // ── Chat channels: global, role-private, GM-private ──
  await gp.locator('[data-testid="rtab-chat"]').click();
  await gp.locator('[data-testid="chat-input"]').fill('Bonne chasse à tous !');
  await gp.locator('[data-testid="chat-send"]').click();
  await expect(gp.locator('[data-testid="chat-message"]').filter({ hasText: 'Bonne chasse à tous !' })).toBeVisible();

  await hp.locator('[data-testid="gtab-chat"]').click();
  await expect(hp.locator('[data-testid="chat-message"]').filter({ hasText: 'Bonne chasse à tous !' })).toBeVisible({ timeout: 8000 });
  await expect(gp.locator('[data-testid="chat-tab-hiders"]')).toHaveCount(0);
  await hp.locator('[data-testid="chat-tab-hiders"]').click();
  await hp.locator('[data-testid="chat-input"]').fill('Rendez-vous au parc, côté est');
  await hp.locator('[data-testid="chat-send"]').click();
  await expect(hp.locator('[data-testid="chat-message"]').filter({ hasText: 'Rendez-vous au parc' })).toBeVisible();
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-chat-hiders.jpg'), type: 'jpeg', quality: 80 });

  await sp.locator('[data-testid="gtab-chat"]').click();
  await expect(sp.locator('[data-testid="chat-tab-global"]')).toBeVisible();
  await expect(sp.locator('[data-testid="chat-tab-hiders"]')).toHaveCount(0);
  await expect(sp.locator('[data-testid="chat-panel"]')).not.toContainText('Rendez-vous au parc');

  await gp.locator('[data-testid="chat-tab-gm"]').click();
  await gp.locator('[data-testid="chat-input"]').fill('Note privée du GM');
  await gp.locator('[data-testid="chat-send"]').click();
  await expect(gp.locator('[data-testid="chat-message"]').filter({ hasText: 'Note privée du GM' })).toBeVisible();
  await expect(hp.locator('[data-testid="chat-tab-gm"]')).toHaveCount(0);
  await expect(sp.locator('[data-testid="chat-tab-gm"]')).toHaveCount(0);

  await gp.locator('[data-testid="rtab-gm"]').click();
  await hp.locator('[data-testid="gtab-partie"]').click();
  await sp.locator('[data-testid="gtab-partie"]').click();

  // ── Taunt broadcast (custom SVG emoji) ──
  const firstTaunt = hp.locator('.taunt-row .taunt-btn').first();
  await firstTaunt.scrollIntoViewIfNeeded();
  await firstTaunt.click();
  await expect(sp.locator('.taunt-float')).toBeVisible({ timeout: 5000 });

  // ── Encrypted video recording upload (camera + MediaRecorder) ──
  await hp.locator('[data-testid="open-recorder"]').scrollIntoViewIfNeeded();
  await hp.locator('[data-testid="open-recorder"]').click();
  await expect(hp.locator('[data-testid="recorder-start-camera"]')).toBeVisible();
  // Disable live relay for this recording to keep GM feeds clean.
  await hp.locator('.modal .toggle').first().click();
  await hp.locator('[data-testid="recorder-start-camera"]').click();
  await expect(hp.locator('[data-testid="recorder-start-record"]')).toBeVisible({ timeout: 10_000 });
  await hp.locator('[data-testid="recorder-start-record"]').click();
  await hp.waitForTimeout(2600);
  await hp.locator('[data-testid="recorder-stop-record"]').click();
  await expect(hp.locator('[data-testid="recorder-close"]')).toBeVisible({ timeout: 15000 });
  await expect(hp.locator('.rec-success')).toContainText('Vidéo enregistrée et chiffrée');
  await expect(hp.locator('.rec-success')).toContainText('AES-256-GCM');
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-recorder-done.jpg'), type: 'jpeg', quality: 80 });
  await hp.locator('[data-testid="recorder-close"]').click();

  // ── Danger button: pause, reveal everyone, rendezvous, emergency camera to GM ──
  await hp.locator('[data-testid="sos-btn"]').click();
  await hp.getByRole('button', { name: 'Tiers suspect' }).click();
  await hp.locator('[data-testid="danger-confirm"]').click();
  await expect(hp.locator('[data-testid="danger-banner"]')).toBeVisible({ timeout: 8000 });
  await expect(gp.locator('[data-testid="danger-banner"]')).toBeVisible({ timeout: 8000 });
  // All positions revealed for the hider while paused (self + GM + seeker = 3 represented players).
  await expect.poll(() => countMapRepresentedPlayers(hp), { timeout: 8000 }).toBe(3);
  await expect(hp.locator('[data-testid="danger-banner"]')).toContainText('Tiers suspect');
  await expect(hp.locator('[data-testid="danger-banner"]')).toContainText('Point de rassemblement');
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-danger.jpg'), type: 'jpeg', quality: 80 });

  // GM opens the camera drawer and receives emergency streams.
  await gp.locator('[data-testid="rtab-gm"]').click();
  await gp.locator('[data-testid="gm-drawer-cameras"]').click();
  const emergencyTile = gp.locator('[data-testid="stream-tile"]').filter({ hasText: 'Urgence' }).first();
  await expect(emergencyTile).toBeVisible({ timeout: 15000 });
  await expect(emergencyTile.locator('.stream-video')).toBeVisible();
  await expect.poll(async () => emergencyTile.locator('.stream-video').evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth > 0), { timeout: 12000 }).toBe(true);
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-danger-stream.jpg'), type: 'jpeg', quality: 80 });

  // GM resumes → emergency camera stops, hider no longer sees seeker pin.
  await gp.locator('[data-testid="gm-resume-btn"]').click();
  await expect(hp.locator('[data-testid="danger-banner"]')).toHaveCount(0, { timeout: 8000 });
  await expect.poll(() => countMapRepresentedPlayers(hp), { timeout: 8000 }).toBe(2);
  await expect(gp.locator('[data-testid="stream-tile"]')).toHaveCount(0, { timeout: 15000 });
  await expect(hp.locator('[data-testid="phase-clock"]')).toBeVisible();

  // ── Constant live share to GM (toggle) ──
  await hp.locator('[data-testid="toggle-live-share"]').scrollIntoViewIfNeeded();
  await hp.locator('[data-testid="toggle-live-share"]').click();
  const liveTile = gp.locator('[data-testid="stream-tile"]').filter({ hasText: 'Direct GM' }).first();
  await expect(liveTile).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => liveTile.locator('.stream-video').evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth > 0), { timeout: 12000 }).toBe(true);
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-live-stream.jpg'), type: 'jpeg', quality: 80 });
  await hp.locator('[data-testid="toggle-live-share"]').click();
  await expect(gp.locator('[data-testid="stream-tile"]')).toHaveCount(0, { timeout: 15000 });

  // ── Boost spawns inside play area and appears on hider map ──
  await gp.getByRole('button', { name: /Boost cacheur/ }).click();
  await expect(hp.locator('.boost-pin').first()).toBeAttached({ timeout: 8000 });

  // ── Tag → contest → GM rejects → second tag accepted → auto end ──
  await sp.locator(`[data-testid="tag-btn-${hiderUser.username}"]`).scrollIntoViewIfNeeded();
  await sp.locator(`[data-testid="tag-btn-${hiderUser.username}"]`).click();
  await sp.locator('[data-testid="confirm-tag"]').click();
  await expect(hp.locator('[data-testid="tag-contest-modal"]')).toBeVisible({ timeout: 8000 });
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-tag-contest.jpg'), type: 'jpeg', quality: 80 });
  await hp.locator('[data-testid="tag-contest"]').click();
  await hp.locator('[data-testid="contest-reason"]').fill('Il était derrière la grille');
  await hp.locator('[data-testid="tag-contest"]').click();
  await expect(hp.locator('[data-testid="tag-contest-modal"]')).toHaveCount(0, { timeout: 8000 });

  const contestBox = gp.locator('.gm-contests');
  await expect(contestBox).toBeVisible({ timeout: 8000 });
  await expect(contestBox).toContainText('Il était derrière la grille');
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-gm-contest.jpg'), type: 'jpeg', quality: 80 });
  await contestBox.getByRole('button', { name: /Refuser/ }).click();
  await expect(contestBox).toHaveCount(0, { timeout: 8000 });
  await expect(sp.locator('[data-testid="phase-clock"]')).toBeVisible();

  // Hider was reinstated: second tag, accepted this time → all hiders tagged → end.
  await expect(sp.locator(`[data-testid="tag-btn-${hiderUser.username}"]`)).toBeEnabled({ timeout: 8000 });
  await sp.locator(`[data-testid="tag-btn-${hiderUser.username}"]`).click();
  await sp.locator('[data-testid="confirm-tag"]').click();
  await expect(hp.locator('[data-testid="tag-contest-modal"]')).toBeVisible({ timeout: 8000 });
  await hp.locator('[data-testid="tag-accept"]').click();
  await expect(gp.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 10000 });
  await expect(hp.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 10000 });
  await expect(sp.locator('[data-testid="ended-summary"]')).toBeVisible({ timeout: 10000 });
  await expect(hp.locator('.result-banner')).toContainText('Les chasseurs gagnent');
  await expect(gp.locator('.result-banner')).toContainText('Les chasseurs gagnent');
  // Ensure ended screens start at the top of the sheet body (result banner visible in viewport).
  const bannerBox = await hp.locator('.result-banner').boundingBox();
  expect(await hp.locator('.sheet-body').evaluate((el) => el.scrollTop)).toBe(0);
  expect(bannerBox?.y ?? 9999).toBeLessThan(HIDER_VIEW.height - 60);
  expect(bannerBox?.y ?? 0).toBeGreaterThan(80);
  await gp.waitForTimeout(1200);
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-ended.jpg'), type: 'jpeg', quality: 80 });
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-ended.jpg'), type: 'jpeg', quality: 80 });

  // ── History with full route replay + encrypted photo ──
  await gp.locator('[data-testid="exit-game-btn"]').click();
  await gp.locator('[data-testid="exit-confirm"]').click();
  await expect(gp.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 10_000 });
  await gp.locator('[data-testid="side-nav-history"]').click();
  const card = gp.locator('[data-testid="history-card"]').filter({ hasText: 'Traque du soir' }).first();
  await expect(card).toBeVisible({ timeout: 8000 });
  await expect(card).toContainText('Les chasseurs gagnent');
  await card.locator('[data-testid="history-open"]').click();
  await expect(gp.locator('[data-testid="history-map"]')).toBeVisible({ timeout: 10000 });
  await expect(gp.locator('.trail-legend-row')).toHaveCount(3);
  await expect(gp.locator('.trail-legend')).toContainText('Maya');
  await expect(gp.locator('.trail-legend')).toContainText('Sam');
  await expect(gp.locator('.trail-legend')).toContainText('Alex');
  await expect(gp.locator('.photo-card img').first()).toBeVisible({ timeout: 8000 });
  await gp.waitForTimeout(1000);
  await gp.screenshot({ path: path.join(ROOT, 'docs/screenshots/desktop-history-replay.jpg'), type: 'jpeg', quality: 80 });
  await gp.locator('.modal-close').click();

  // Mobile history for hider.
  await hp.locator('[data-testid="exit-game-btn"]').click();
  await hp.locator('[data-testid="exit-confirm"]').click();
  await expect(hp.locator('[data-testid="open-create-game"]')).toBeVisible({ timeout: 10_000 });
  await hp.locator('[data-testid="bottom-nav-history"]').click();
  const mcard = hp.locator('[data-testid="history-card"]').filter({ hasText: 'Traque du soir' }).first();
  await expect(mcard).toBeVisible({ timeout: 8000 });
  await mcard.locator('[data-testid="history-open"]').click();
  await expect(hp.locator('[data-testid="history-map"]')).toBeVisible({ timeout: 10000 });
  await expect(hp.locator('.trail-legend-row')).toHaveCount(3);
  await hp.waitForTimeout(800);
  await hp.screenshot({ path: path.join(ROOT, 'docs/screenshots/mobile-history-replay.jpg'), type: 'jpeg', quality: 80 });
  await hp.locator('.modal-close').click();
  await expectNoHorizontalOverflow(hp, 'mobile history');

  await expectNoPageErrors(gm.errors, 'GM');
  await expectNoPageErrors(hider.errors, 'Hider');
  await expectNoPageErrors(seeker.errors, 'Seeker');

  await gm.context.close();
  await hider.context.close();
  await seeker.context.close();
});
