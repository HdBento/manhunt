import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, api, register, connectSocket, startStandardGame, TEST_CENTER, sleep,
} from './helpers.js';
import { destination, haversine } from '../utils.js';

test('v2 start timer: countdown (3-2-1 TTS) -> hiding (hub warning) -> active (hunt_start TTS) + skip/adjust', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    start: false,
    hiders: 1,
    seekers: 1,
    settings: {
      countdownSec: 5,
      hideDurationSec: 30,
      seekerHubWarningMeters: 20,
      ttsAnnouncementsEnabled: true,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;

  const startTts = h1.sock.waitFor('tts:play', (p) => p.cueId === 'countdown_start', 3000);
  const ack = await gm.sock.emitAck('game:start');
  assert.equal(ack.ok, true);
  await startTts;

  assert.equal(game.phase, 'countdown');
  assert.ok(game.countdownEndsAt > game.startedAt);
  const cdState = await h1.sock.waitForState((s) => s.phase === 'countdown');
  assert.equal(cdState.countdownEndsAt, game.countdownEndsAt);

  // Tick down to 3, 2, 1 -> verify TTS cues fire.
  const tts3 = h1.sock.waitFor('tts:play', (p) => p.cueId === 'countdown_3', 3000);
  srv.manager.tick(game.countdownEndsAt - 2500);
  await tts3;
  const tts1 = h1.sock.waitFor('tts:play', (p) => p.cueId === 'countdown_1', 3000);
  srv.manager.tick(game.countdownEndsAt - 500);
  await tts1;

  // Finish countdown -> transitions to hiding with headstart_start TTS.
  const hideTts = h1.sock.waitFor('tts:play', (p) => p.cueId === 'headstart_start', 3000);
  srv.manager.tick(game.countdownEndsAt + 10);
  await hideTts;
  assert.equal(game.phase, 'hiding');
  assert.ok(game.hideEndsAt > 0);

  // Seeker wanders > 20m from hub during hiding -> gets hub warning notice.
  const farFromHub = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 50);
  await s1.sock.emitAck('location:update', farFromHub);
  const warnNotice = s1.sock.waitFor('notice', (n) => /hub/i.test(n.message), 3000);
  srv.manager.tick(game.phaseStartedAt + 2000);
  await warnNotice;

  // GM adjusts hide timer (+60s) then skips phase -> active with hunt_start TTS.
  const prevHideEnd = game.hideEndsAt;
  const adjAck = await gm.sock.emitAck('gm:adjustTimer', { target: 'hide', deltaSec: 60 });
  assert.equal(adjAck.ok, true);
  assert.equal(game.hideEndsAt, prevHideEnd + 60000);

  const huntTts = s1.sock.waitFor('tts:play', (p) => p.cueId === 'hunt_start', 3000);
  const skipAck = await gm.sock.emitAck('gm:skipPhase');
  assert.equal(skipAck.ok, true);
  assert.equal(skipAck.phase, 'active');
  await huntTts;
  await s1.sock.waitForState((s) => s.phase === 'active');
});

test('v2 shrinking zone: multi-stage waiting -> warning -> shrinking interpolation -> final + out-of-zone penalties', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      playArea: { centerLat: TEST_CENTER.lat, centerLng: TEST_CENTER.lng, radiusMeters: 600 },
      shrinkingZoneEnabled: true,
      zoneFinalRadiusMeters: 200,
      zoneShrinkStartDelaySec: 30,
      zoneShrinkDurationSec: 40,
      zoneShrinkStages: 2,
      zoneStageHoldSec: 10,
      zoneDriftCenter: false,
      zoneOutsideGraceSec: 10,
      zoneOutsidePenalty: 'ping_reveal',
      pingIntervalSec: 600,
    },
  });
  const [h1] = hiders;

  assert.equal(game.zone.enabled, true);
  assert.equal(game.zone.status, 'waiting');
  assert.equal(game.zone.current.radiusMeters, 600);
  const t0 = game.activeStartedAt;

  // Enter stage 1 warning at t0 + 30s (next radius = 400m).
  srv.manager.tick(t0 + 30000);
  assert.equal(game.zone.status, 'warning');
  assert.equal(game.zone.stage, 1);
  assert.equal(game.zone.next.radiusMeters, 400);

  // Enter stage 1 shrinking at t0 + 40s (perStage = 20s -> ends at t0 + 60s).
  srv.manager.tick(t0 + 40000);
  assert.equal(game.zone.status, 'shrinking');
  assert.equal(game.zone.shrinkStartedAt, t0 + 40000);
  assert.equal(game.zone.shrinkEndsAt, t0 + 60000);

  // Mid-shrink interpolation at t0 + 50s -> radius ~500m!
  srv.manager.tick(t0 + 50000);
  assert.equal(game.zone.current.radiusMeters, 500);

  // Place hider at 550m (outside the 500m shrunk circle!) -> out-of-zone grace starts.
  const pt550 = destination(TEST_CENTER.lat, TEST_CENTER.lng, 0, 550);
  srv.manager.updateLocation(game, h1.user.id, pt550, t0 + 50000);
  assert.equal(game.players[h1.user.id].outsideArea, true);
  assert.equal(game.players[h1.user.id].outsideSince, t0 + 50000);

  // Finish stage 1 at t0 + 60s -> transitions to stage 2 warning (radius=400m, next=200m) AND 10s grace expires -> forced precise ping!
  srv.manager.tick(t0 + 60000);
  assert.equal(game.zone.stage, 2);
  assert.equal(game.zone.current.radiusMeters, 400);
  assert.equal(game.zone.next.radiusMeters, 200);
  assert.ok(game.pings.some((p) => p.reason === 'out_of_zone' && p.kind === 'precise'));

  // Switch penalty to auto_capture & test stage 2 -> final.
  await gm.sock.emitAck('lobby:updateSettings', { settings: { zoneOutsidePenalty: 'auto_capture' } });
  srv.manager.tick(t0 + 70000); // stage 2 shrinking starts
  assert.equal(game.zone.status, 'shrinking');
  // Since hider stayed outside > grace, auto_capture eliminates/converts hider and ends game!
  assert.equal(game.phase, 'ended');
  assert.equal(game.winner, 'seekers');
});

test('v2 multi-level heartbeat (levels 0-4) and Ghost boost suppression', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      heartbeatEnabled: true,
      heartbeatThresholds: [100, 60, 30, 12],
      startingCoins: 200,
      economyEnabled: true,
      shopEnabled: true,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;

  await h1.sock.emitAck('location:update', TEST_CENTER);
  const checkAt = async (metersAway, expectedLevel, expectedBpm) => {
    const loc = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, metersAway);
    await s1.sock.emitAck('location:update', loc);
    h1.sock.clear();
    const wait = h1.sock.waitFor('proximity', () => true, 3000);
    srv.manager.emitProximity(game, Date.now());
    const p = await wait;
    assert.equal(p.level, expectedLevel, `at ${metersAway}m expected level ${expectedLevel}, got ${p.level}`);
    assert.equal(p.bpm, expectedBpm);
    assert.equal(p.suppressedByGhost, false);
    assert.deepEqual(p.thresholds, [100, 60, 30, 12]);
  };

  await checkAt(150, 0, 0);
  await checkAt(80, 1, 65);
  await checkAt(45, 2, 90);
  await checkAt(20, 3, 125);
  await checkAt(8, 4, 165);

  // Activate Ghost boost from shop -> suppresses heartbeat completely (level 0, suppressedByGhost: true)!
  const buyAck = await h1.sock.emitAck('shop:buy', { kind: 'ghost', activateNow: true });
  assert.equal(buyAck.ok, true);
  assert.equal(buyAck.activated, true);

  h1.sock.clear();
  const waitSuppressed = h1.sock.waitFor('proximity', () => true, 3000);
  srv.manager.emitProximity(game, Date.now());
  const sup = await waitSuppressed;
  assert.equal(sup.level, 0);
  assert.equal(sup.intensity, 0);
  assert.equal(sup.meters, null);
  assert.equal(sup.suppressedByGhost, true);
});

test('v2 economy, passive survival coins, loot chests & all 9 tactical boosts', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 2,
    seekers: 1,
    settings: {
      economyEnabled: true,
      shopEnabled: true,
      startingCoins: 500,
      passiveCoinsEnabled: true,
      passiveCoinsAmount: 20,
      seekerPassiveCoinsAmount: 10,
      passiveCoinsIntervalSec: 30,
      chestsEnabled: true,
      chestCollectRadiusMeters: 20,
      tagRadiusMeters: 12,
      pingMode: 'precise',
      pingRadiusMeters: 80,
      pingIntervalSec: 600,
    },
  });
  const [h1, h2] = hiders;
  const [s1] = seekers;

  const h1Loc = { ...TEST_CENTER };
  const h2Loc = destination(TEST_CENTER.lat, TEST_CENTER.lng, 180, 150);
  const s1Loc = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 16); // 16m away (> 12m base tagRadius!)
  await h1.sock.emitAck('location:update', h1Loc);
  await h2.sock.emitAck('location:update', h2Loc);
  await s1.sock.emitAck('location:update', s1Loc);

  // 1. Coin Surge + Passive coins (2x = +40 instead of +20!)
  let ack = await h1.sock.emitAck('shop:buy', { kind: 'coin_surge', activateNow: true });
  assert.equal(ack.ok, true);
  const coinsAfterSurge = game.players[h1.user.id].economy.coins; // 500 - 45 = 455
  assert.equal(coinsAfterSurge, 455);
  srv.manager.tick(game.players[h1.user.id].economy.nextPassiveCoinAt + 5);
  assert.equal(game.players[h1.user.id].economy.coins, coinsAfterSurge + 40);

  // 2. Loot chest spawn + manual collect (2x from coin_surge!)
  const chestAck = await gm.sock.emitAck('gm:spawnChest', {
    lat: h1Loc.lat, lng: h1Loc.lng, tier: 'rare', coinsReward: 50, bonusBoostKind: 'smoke_veil',
  });
  assert.equal(chestAck.ok, true);
  const chestId = chestAck.chest.id;

  // Seeker 16m away (<= 20m radius) or hider 0m away -> let h1 collect manually.
  const chestOpenedWait = gm.sock.waitFor('chest:opened', (e) => e.chestId === chestId, 3000);
  const colAck = await h1.sock.emitAck('chest:collect', { chestId });
  assert.equal(colAck.ok, true);
  assert.equal(colAck.coinsGained, 100); // 50 * 2x coin_surge!
  assert.equal(colAck.bonusBoost.kind, 'smoke_veil');
  await chestOpenedWait;

  // 3. Smoke Veil activated from inventory -> forces imprecise 2x radius even in precise pingMode!
  const smokeAck = await h1.sock.emitAck('boost:activate', { kind: 'smoke_veil' });
  assert.equal(smokeAck.ok, true);
  const pingAck = await h1.sock.emitAck('ping:send', { note: 'smoky' });
  assert.equal(pingAck.ok, true);
  assert.equal(pingAck.ping.kind, 'imprecise');
  assert.equal(pingAck.ping.radiusMeters, 160);

  // 4. Tag Reach (+50% = 18m) + Shield blocks capture!
  // Base 12m refuses at 16m:
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, false);
  // Seeker buys & activates tag_reach -> maxDist = 18m!
  ack = await s1.sock.emitAck('shop:buy', { kind: 'tag_reach', activateNow: true });
  assert.equal(ack.ok, true);
  // Hider buys & activates Shield!
  ack = await h1.sock.emitAck('shop:buy', { kind: 'shield', activateNow: true });
  assert.equal(ack.ok, true);
  // Seeker attempts tag at 16m -> reaches, hits Shield -> BLOCKED!
  const blockedWait = h1.sock.waitFor('tag:blocked', (e) => e.reason === 'shield', 3000);
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  assert.equal(ack.blocked, true);
  assert.equal(ack.reason, 'shield');
  assert.equal(game.players[h1.user.id].role, 'hider'); // still hider!
  await blockedWait;

  // 5. Decoy beacon + Sonar pulse
  ack = await h2.sock.emitAck('shop:buy', { kind: 'decoy', activateNow: true });
  assert.equal(ack.ok, true);
  assert.equal(game.decoys.length, 1);
  // Seekers do NOT see decoys array in state; hiders & GM do!
  const s1St = await s1.sock.waitForState((s) => s.pings.length >= 1);
  assert.deepEqual(s1St.decoys, []);
  const h2St = await h2.sock.waitForState((s) => s.decoys.length === 1);
  assert.equal(h2St.decoys.length, 1);

  // Sonar pulse scans hiders + decoy!
  const beforeSonar = game.pings.length;
  ack = await s1.sock.emitAck('shop:buy', { kind: 'sonar_pulse', activateNow: true });
  assert.equal(ack.ok, true);
  assert.ok(game.pings.length >= beforeSonar + 3); // h1 + h2 + decoy

  // 6. Tracker lock + Jammer breaks it!
  ack = await s1.sock.emitAck('shop:buy', { kind: 'tracker', activateNow: true, targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  const trackSt = await s1.sock.waitForState((s) => s.me.trackerLock?.targetId === h1.user.id);
  assert.equal(trackSt.me.trackerLock.targetName, h1.user.displayName);
  assert.ok(trackSt.me.trackerLock.bearingDeg >= 0 && trackSt.me.trackerLock.bearingDeg < 360);

  // Hider activates Jammer (within 250m) -> breaks seeker's tracker lock and sets jammedUntil!
  ack = await h1.sock.emitAck('shop:buy', { kind: 'jammer', activateNow: true });
  assert.equal(ack.ok, true);
  const jammedSt = await s1.sock.waitForState((s) => s.me.trackerLock === null && s.me.jammedUntil != null);
  assert.equal(jammedSt.me.trackerLock, null);
  assert.ok(jammedSt.me.jammedUntil > Date.now());

  // Failed tracker activation while jammed MUST NOT steal coins, consume inventory, or set cooldown!
  game.players[s1.user.id].economy.cooldowns.tracker = 0;
  const coinsBeforeFail = game.players[s1.user.id].economy.coins;
  ack = await s1.sock.emitAck('shop:buy', { kind: 'tracker', activateNow: true });
  assert.equal(ack.ok, false);
  assert.equal(game.players[s1.user.id].economy.coins, coinsBeforeFail, 'failed shop:buy must not deduct coins');
  assert.equal(game.players[s1.user.id].economy.cooldowns.tracker, 0, 'failed shop:buy must not set cooldown');

  // Buying into inventory then failing activateBoost must keep item in inventory!
  ack = await s1.sock.emitAck('shop:buy', { kind: 'tracker', activateNow: false });
  assert.equal(ack.ok, true);
  const invLen = game.players[s1.user.id].economy.inventory.length;
  ack = await s1.sock.emitAck('boost:activate', { kind: 'tracker' });
  assert.equal(ack.ok, false);
  assert.equal(game.players[s1.user.id].economy.inventory.length, invLen, 'failed boost:activate must keep item');
});

test('v2 presets, spectator role, captureMode=eliminate_spectator, and custom emoji taunts', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    start: false,
    hiders: 2,
    seekers: 1,
    settings: {
      playArea: { centerLat: 45.764, centerLng: 4.8357, radiusMeters: 750 },
      hub: { lat: 45.764, lng: 4.8357, label: 'Lyon Hub' },
    },
  });
  const [h1, h2] = hiders;
  const [s1] = seekers;

  // Apply Battle Royale preset -> preserves Lyon hub/center!
  let ack = await gm.sock.emitAck('lobby:applyPreset', { presetId: 'battle_royale' });
  assert.equal(ack.ok, true);
  assert.equal(ack.settings.presetId, 'battle_royale');
  assert.equal(ack.settings.shrinkingZoneEnabled, true);
  assert.equal(ack.settings.playArea.centerLat, 45.764);
  assert.equal(ack.settings.hub.label, 'Lyon Hub');

  // Switch h2 to spectator in lobby, disable countdown/hide for quick test, enable eliminate_spectator.
  ack = await h2.sock.emitAck('lobby:setRole', { role: 'spectator' });
  assert.equal(ack.ok, true);
  await gm.sock.emitAck('lobby:updateSettings', {
    settings: { countdownSec: 0, hideDurationSec: 0, captureMode: 'eliminate_spectator', contestWindowSec: 5 },
  });
  ack = await gm.sock.emitAck('game:start');
  assert.equal(ack.ok, true);

  // Custom emoji shortcode taunt accepted!
  const tauntWait = gm.sock.waitFor('taunt:new', (p) => p.emoji === ':ghost:' && p.mapPin === true, 3000);
  ack = await h1.sock.emitAck('taunt:send', { emoji: ':ghost:', mapPin: true });
  assert.equal(ack.ok, true);
  await tauntWait;

  // Tag h1 -> with captureMode=eliminate_spectator, h1 becomes 'spectator' (not seeker)!
  await h1.sock.emitAck('location:update', { lat: 45.764, lng: 4.8357 });
  await s1.sock.emitAck('location:update', { lat: 45.76402, lng: 4.8357 });
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  assert.equal(game.players[h1.user.id].role, 'spectator');
});
