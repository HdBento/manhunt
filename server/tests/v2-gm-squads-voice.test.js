import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, api, register, connectSocket, startStandardGame, TEST_CENTER, TEST_BASE_SETTINGS, sleep,
} from './helpers.js';
import { destination } from '../utils.js';

test('v2 private voice rooms: hiders/seekers/squad isolation, cross-room signal block, and auto-eviction on role change', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    start: false,
    hiders: 2,
    seekers: 2,
    settings: { tagRadiusMeters: 15, contestWindowSec: 10 },
  });
  const [h1, h2] = hiders;
  const [s1, s2] = seekers;

  // Create two squads in lobby so we can also test squad voice & chat isolation.
  const sqH = await h1.sock.emitAck('squad:create', { name: 'Alpha Hiders' });
  assert.equal(sqH.ok, true);
  await h2.sock.emitAck('squad:join', { squadId: sqH.squad.id });
  const sqS = await s1.sock.emitAck('squad:create', { name: 'Beta Seekers' });
  assert.equal(sqS.ok, true);
  await s2.sock.emitAck('squad:join', { squadId: sqS.squad.id });

  await gm.sock.emitAck('game:start');
  await h1.sock.waitForState((s) => s.phase === 'active');

  // Hiders join private 'hiders' voice channel; seekers are refused!
  let ack = await s1.sock.emitAck('voice:join', { channel: 'hiders' });
  assert.equal(ack.ok, false);
  ack = await h1.sock.emitAck('voice:join', { channel: 'hiders' });
  assert.equal(ack.ok, true);
  assert.equal(ack.channel, 'hiders');
  assert.equal(ack.members.length, 1);

  // Seekers MUST NOT receive voice:peer-joined or voice:update for private hiders room!
  await sleep(120);
  assert.equal(s1.sock.count('voice:peer-joined', (p) => p.channel === 'hiders'), 0);
  assert.equal(s1.sock.count('voice:update', (p) => p.channel === 'hiders'), 0);

  // h2 joins 'hiders' voice -> sees h1 as peer.
  ack = await h2.sock.emitAck('voice:join', { channel: 'hiders' });
  assert.equal(ack.ok, true);
  assert.equal(ack.peers.length, 1);
  assert.equal(ack.peers[0].id, h1.user.id);

  // s1 joins 'seekers' voice -> cross-room signal to h1 MUST be refused!
  ack = await s1.sock.emitAck('voice:join', { channel: 'seekers' });
  assert.equal(ack.ok, true);
  assert.equal(ack.channel, 'seekers');
  ack = await s1.sock.emitAck('voice:signal', { to: h1.user.id, signal: { type: 'offer', sdp: 'x' } });
  assert.equal(ack.ok, false);

  // Same-room signal h1 -> h2 succeeds!
  ack = await h1.sock.emitAck('voice:signal', { to: h2.user.id, signal: { type: 'offer', sdp: 'v=0' } });
  assert.equal(ack.ok, true);
  const sig = await h2.sock.waitFor('voice:signal', (p) => p.from === h1.user.id, 3000);
  assert.equal(sig.channel, 'hiders');

  // When h1 gets tagged and becomes seeker -> SERVER AUTO-EVICTS h1 from 'hiders' voice!
  await h1.sock.emitAck('location:update', TEST_CENTER);
  await s1.sock.emitAck('location:update', TEST_CENTER);
  const forceLeave = h1.sock.waitFor('voice:force-leave', (p) => p.channel === 'hiders', 3000);
  const peerLeft = h2.sock.waitFor('voice:peer-left', (p) => p.userId === h1.user.id && p.channel === 'hiders', 3000);
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  await forceLeave;
  await peerLeft;

  // Squad text chat isolation: s1 sends to 'squad' -> s2 receives, h2 & gm do NOT!
  ack = await s1.sock.emitAck('chat:send', { channel: 'squad', text: 'beta secret plan' });
  assert.equal(ack.ok, true);
  const s2Msg = await s2.sock.waitFor('chat:new', (m) => m.text === 'beta secret plan', 3000);
  assert.equal(s2Msg.channel, 'squad');
  await sleep(120);
  assert.equal(h2.sock.count('chat:new', (m) => m.text === 'beta secret plan'), 0);
  assert.equal(gm.sock.count('chat:new', (m) => m.text === 'beta secret plan'), 0);
});

test('v2 squads: friend-group import, late-joiner auto-join, whole-squad role assign, autoAssign keeping squads together, and no-split enforcement', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const gmReg = await register(baseUrl, 'gm_sq');
  const p1 = await register(baseUrl, 'sq_p1');
  const p2 = await register(baseUrl, 'sq_p2');
  const p3 = await register(baseUrl, 'sq_p3');
  const solo = await register(baseUrl, 'sq_solo');

  // Create persistent Friend Group with p1, p2, p3 (via invite code).
  const grpRes = await api(baseUrl, '/api/groups', { method: 'POST', token: p1.token, body: { name: 'Les Loups' } });
  assert.equal(grpRes.status, 201);
  const group = grpRes.data.group;
  await api(baseUrl, '/api/groups/join', { method: 'POST', token: p2.token, body: { code: group.inviteCode } });
  await api(baseUrl, '/api/groups/join', { method: 'POST', token: p3.token, body: { code: group.inviteCode } });

  // Create game & join gm, p1, p2, solo (p3 joins later to verify auto-join via sourceGroupId!).
  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: gmReg.token,
    body: {
      name: 'Squad Hunt',
      role: 'gm',
      settings: {
        ...TEST_BASE_SETTINGS,
        hunterGroupNoSplit: true,
        hiderGroupNoSplit: true,
        groupMaxSeparationMeters: 30,
        groupSeparationGraceSec: 5,
        groupSeparationPenalty: 'capture_lock',
        tagRadiusMeters: 15,
      },
    },
  });
  const { gameId, code } = createRes.data;
  const gmSock = await connectSocket(baseUrl, gmReg.token);
  const s1 = await connectSocket(baseUrl, p1.token);
  const s2 = await connectSocket(baseUrl, p2.token);
  const s3 = await connectSocket(baseUrl, p3.token);
  const sSolo = await connectSocket(baseUrl, solo.token);

  await gmSock.emitAck('game:join', { code });
  await s1.emitAck('game:join', { code, role: 'hider' });
  await s2.emitAck('game:join', { code, role: 'hider' });
  await sSolo.emitAck('game:join', { code, role: 'hider' });

  // Invite group -> p3 receives game:invite!
  const inviteWait = s3.waitFor('game:invite', (inv) => inv.code === code && inv.groupName === 'Les Loups', 3000);
  const invAck = await s1.emitAck('game:inviteGroup', { groupId: group.id });
  assert.equal(invAck.ok, true);
  assert.ok(invAck.invitedUserIds.includes(p3.user.id));
  await inviteWait;

  // Import Friend Group as Squad -> pulls p1 & p2.
  const impAck = await s1.emitAck('squad:importGroup', { groupId: group.id });
  assert.equal(impAck.ok, true);
  assert.equal(impAck.squad.name, 'Les Loups');
  assert.equal(impAck.squad.memberIds.length, 2);
  const squadId = impAck.squad.id;

  // p3 joins lobby -> automatically joins 'Les Loups' squad!
  await s3.emitAck('game:join', { code, role: 'hider' });
  const game = srv.manager.getGame(gameId);
  assert.equal(game.squads[squadId].memberIds.length, 3);
  assert.equal(game.players[p3.user.id].squadId, squadId);

  // 1-click assign ENTIRE 3-player squad to Seekers!
  const roleAck = await gmSock.emitAck('squad:assignRole', { squadId, role: 'seeker' });
  assert.equal(roleAck.ok, true);
  assert.equal(roleAck.updatedUserIds.length, 3);
  for (const u of [p1, p2, p3]) assert.equal(game.players[u.user.id].role, 'seeker');

  // Auto-assign keeping squads together: p1/p2/p3 MUST all end up on the SAME role!
  const autoAck = await gmSock.emitAck('lobby:autoAssign', { keepSquadsTogether: true });
  assert.equal(autoAck.ok, true);
  const r1 = game.players[p1.user.id].role;
  assert.equal(game.players[p2.user.id].role, r1);
  assert.equal(game.players[p3.user.id].role, r1);
  assert.notEqual(game.players[solo.user.id].role, r1);

  // Set squad as seekers and solo as hider, start game, test no-split capture_lock!
  await gmSock.emitAck('squad:assignRole', { squadId, role: 'seeker' });
  await gmSock.emitAck('gm:setPlayerRole', { userId: solo.user.id, role: 'hider' });
  assert.equal((await gmSock.emitAck('game:start')).ok, true);

  await sSolo.emitAck('location:update', TEST_CENTER);
  await s1.emitAck('location:update', TEST_CENTER);
  await s2.emitAck('location:update', TEST_CENTER);
  // Move p3 80m away (> 30m limit)!
  const farLoc = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 80);
  await s3.emitAck('location:update', farLoc);

  const sepStart = Date.now();
  srv.manager.tick(sepStart);
  assert.equal(game.squads[squadId].separation.violating, true);
  assert.equal(game.squads[squadId].separation.penaltyActive, false);

  // After 5s grace -> captureLocked becomes true -> s1 CANNOT tag solo even at 0m!
  srv.manager.tick(sepStart + 6000);
  assert.equal(game.squads[squadId].separation.penaltyActive, true);
  assert.equal(game.squads[squadId].separation.captureLocked, true);
  assert.equal(game.players[p1.user.id].captureLocked, true);

  let tagAck = await s1.emitAck('tag:attempt', { targetUserId: solo.user.id });
  assert.equal(tagAck.ok, false);
  assert.match(tagAck.error, /séparée/i);

  // p3 regroups -> lock clears -> tag succeeds!
  await s3.emitAck('location:update', TEST_CENTER);
  srv.manager.tick(sepStart + 7000);
  assert.equal(game.players[p1.user.id].captureLocked, false);
  tagAck = await s1.emitAck('tag:attempt', { targetUserId: solo.user.id });
  assert.equal(tagAck.ok, true);
});

test('v2 permissions split (Host-without-GM fair play) and all priority GM controls', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  // 1. Playing Host (role='seeker', no GM): canManage=true, hasOmniscience=false (no enemy GPS leak!).
  const host = await register(baseUrl, 'host_fair');
  const hider = await register(baseUrl, 'hider_fair');
  const hider2 = await register(baseUrl, 'hider_fair2');
  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: host.token,
    body: { name: 'Fair Host', role: 'seeker', settings: { ...TEST_BASE_SETTINGS, economyEnabled: true, startingCoins: 100 } },
  });
  const { gameId, code } = createRes.data;
  const hostSock = await connectSocket(baseUrl, host.token);
  const h1Sock = await connectSocket(baseUrl, hider.token);
  const h2Sock = await connectSocket(baseUrl, hider2.token);
  await hostSock.emitAck('game:join', { code });
  await h1Sock.emitAck('game:join', { code, role: 'hider' });
  await h2Sock.emitAck('game:join', { code, role: 'hider' });
  await hostSock.emitAck('game:start');
  await h1Sock.emitAck('location:update', TEST_CENTER);
  await hostSock.emitAck('location:update', destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 50));

  const hostState = await hostSock.waitForState((s) => s.phase === 'active' && s.me.lat != null);
  assert.equal(hostState.me.canManage, true);
  assert.equal(hostState.me.hasOmniscience, false);
  const hiderView = hostState.players.find((p) => p.id === hider.user.id);
  assert.equal('lat' in hiderView, false, 'Playing Host without omniscience MUST NOT see enemy hider live GPS!');

  // 2. Priority GM/Host controls executed cleanly by Host WITHOUT leaking hider GPS/rewards:
  // gm:pause defaults revealAll=false so tactical pause does not expose hiders to playing Host!
  let ack = await hostSock.emitAck('gm:pause', { reason: 'Pause eau' });
  assert.equal(ack.ok, true);
  assert.equal(ack.danger.videoRequested, false);
  assert.equal(ack.danger.revealAll, false);
  const pausedHostState = await hostSock.waitForState((s) => s.phase === 'paused_danger');
  assert.equal('lat' in pausedHostState.players.find((p) => p.id === hider.user.id), false, 'tactical gm:pause must not leak hider GPS to playing Host');
  ack = await hostSock.emitAck('gm:resume');
  assert.equal(ack.ok, true);

  // gm:mute ack must not leak hider GPS to playing Host!
  const muteCheck = await hostSock.emitAck('gm:mute', { userId: hider.user.id, chatMuted: false });
  assert.equal(muteCheck.ok, true);
  assert.equal('lat' in muteCheck.player, false, 'gm:mute ack must not leak hider GPS to playing Host');

  // gm:spawnChest ack must not leak hidden coinsReward/bonusBoostKind to playing Host!
  const chestFairAck = await hostSock.emitAck('gm:spawnChest', { tier: 'rare', coinsReward: 75, bonusBoostKind: 'shield' });
  assert.equal(chestFairAck.ok, true);
  assert.equal('coinsReward' in chestFairAck.chest, false, 'gm:spawnChest must not leak coinsReward to non-omniscient Host');
  await hostSock.emitAck('gm:removeChest', { all: true });

  // Hider opening a chest must NOT emit chest:opened to playing seeker Host!
  const hChestAck = await hostSock.emitAck('gm:spawnChest', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, coinsReward: 50 });
  hostSock.clear();
  const hColAck = await h1Sock.emitAck('chest:collect', { chestId: hChestAck.chest.id });
  assert.equal(hColAck.ok, true);
  await sleep(100);
  assert.equal(hostSock.count('chest:opened'), 0, 'seeker Host must not receive hider chest:opened coordinates');

  // gm:adjustCoins & gm:grantBoost & gm:clearBoosts (hider has 100 starting + 50 chest + 50 adjust = 200)
  ack = await hostSock.emitAck('gm:adjustCoins', { target: 'hiders', delta: 50, reason: 'Bonus' });
  assert.equal(ack.ok, true);
  assert.equal(ack.updated[hider.user.id], 200);
  ack = await hostSock.emitAck('gm:grantBoost', { userId: hider.user.id, kind: 'shield', activateNow: true });
  assert.equal(ack.ok, true);
  const game = srv.manager.getGame(gameId);
  assert.equal(game.players[hider.user.id].activeEffects.shieldCharges, 1);
  ack = await hostSock.emitAck('gm:clearBoosts', { target: hider.user.id });
  assert.equal(ack.ok, true);
  assert.equal(game.players[hider.user.id].activeEffects.shieldCharges, 0);

  // gm:capture + gm:revive (grants spawn immunity)
  ack = await hostSock.emitAck('gm:capture', { userId: hider.user.id, reason: 'hors limite' });
  assert.equal(ack.ok, true);
  assert.equal(game.players[hider.user.id].role, 'seeker');
  ack = await hostSock.emitAck('gm:revive', { userId: hider.user.id, shieldSec: 12 });
  assert.equal(ack.ok, true);
  assert.equal(game.players[hider.user.id].role, 'hider');
  assert.ok(game.players[hider.user.id].activeEffects.tagImmunityUntil > Date.now());

  // gm:mute (chatMuted blocks chat, voiceMuted emits voice:server-mute)
  const serverMuteWait = h1Sock.waitFor('voice:server-mute', (p) => p.muted === true, 3000);
  ack = await hostSock.emitAck('gm:mute', { userId: hider.user.id, chatMuted: true, voiceMuted: true });
  assert.equal(ack.ok, true);
  await serverMuteWait;
  const mutedChat = await h1Sock.emitAck('chat:send', { channel: 'global', text: 'hello' });
  assert.equal(mutedChat.ok, false);

  // gm:moveZone & gm:zoneControl & gm:spawnChest & gm:removeChest
  ack = await hostSock.emitAck('gm:moveZone', { centerLat: 48.86, centerLng: 2.36, radiusMeters: 500 });
  assert.equal(ack.ok, true);
  assert.equal(ack.zone.current.radiusMeters, 500);
  ack = await hostSock.emitAck('gm:zoneControl', { action: 'trigger_next_stage', targetRadiusMeters: 300, durationSec: 20 });
  assert.equal(ack.ok, true);
  assert.equal(ack.zone.status, 'shrinking');
  ack = await hostSock.emitAck('gm:zoneControl', { action: 'pause_shrink' });
  assert.equal(ack.ok, true);
  assert.equal(ack.zone.status, 'paused');
  ack = await hostSock.emitAck('gm:zoneControl', { action: 'resume_shrink' });
  assert.equal(ack.ok, true);
  assert.equal(ack.zone.status, 'shrinking');

  ack = await hostSock.emitAck('gm:spawnChest', { tier: 'epic', coinsReward: 120 });
  assert.equal(ack.ok, true);
  ack = await hostSock.emitAck('gm:removeChest', { all: true });
  assert.equal(ack.ok, true);
  assert.equal(ack.removedCount, 1);

  // gm:revealAll reveals hider live GPS to everyone temporarily!
  ack = await hostSock.emitAck('gm:revealAll', { durationSec: 20 });
  assert.equal(ack.ok, true);
  const revState = await hostSock.waitForState((s) => s.revealAllUntil != null && s.players.find((p) => p.id === hider.user.id)?.lat != null);
  assert.equal(revState.players.find((p) => p.id === hider.user.id).lat, TEST_CENTER.lat);

  // gm:announce broadcasts gm:announcement + tts:play!
  const annWait = h1Sock.waitFor('gm:announcement', (a) => a.text === 'Dernière minute !', 3000);
  const ttsWait = h1Sock.waitFor('tts:play', (p) => p.cueId === 'gm_custom' && p.text === 'Dernière minute !', 3000);
  ack = await hostSock.emitAck('gm:announce', { text: 'Dernière minute !', audience: 'all', tone: 'danger', speak: true });
  assert.equal(ack.ok, true);
  await annWait;
  await ttsWait;

  // gm:kick works during active match!
  const kickedWait = h2Sock.waitFor('game:kicked', () => true, 3000);
  ack = await hostSock.emitAck('gm:kick', { userId: hider2.user.id, reason: 'AFK' });
  assert.equal(ack.ok, true);
  await kickedWait;
  assert.equal(game.players[hider2.user.id], undefined);
});

test('v2.1 gm:updateShop: per-boost disable, price/duration/cooldown/role/stock limits, presets, resetStock, and shop open/close', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers, game } = await startStandardGame(srv, {
    start: false,
    hiders: 2,
    seekers: 1,
    settings: { economyEnabled: true, shopEnabled: true, startingCoins: 500, ttsAnnouncementsEnabled: true },
  });
  const [h1, h2] = hiders;
  const [s1] = seekers;

  // 1. Works in lobby: disable ghost, customize shield price/duration/cooldown/stock/maxPerPlayer, allow seekers to buy smoke_veil
  let ack = await gm.sock.emitAck('gm:updateShop', {
    shopConfig: {
      ghost: { enabled: false },
      shield: { price: 40, durationSec: 20, cooldownSec: 15, maxPerPlayer: 1, globalStock: 1 },
      smoke_veil: { allowedRoles: ['hider', 'seeker'], price: 25 },
    },
  });
  assert.equal(ack.ok, true);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'ghost').enabled, false);
  const shieldDef = ack.shopCatalog.find((b) => b.kind === 'shield');
  assert.equal(shieldDef.price, 40);
  assert.equal(shieldDef.durationSec, 20);
  assert.equal(shieldDef.cooldownSec, 15);
  assert.equal(shieldDef.maxPerPlayer, 1);
  assert.equal(shieldDef.globalStock, 1);
  assert.equal(shieldDef.remainingGlobalStock, 1);

  // Non-manager cannot update shop
  const nonMgrAck = await h1.sock.emitAck('gm:updateShop', { shopOpen: false });
  assert.equal(nonMgrAck.ok, false);

  await gm.sock.emitAck('game:start');
  await h1.sock.waitForState((s) => s.phase === 'active');

  // 2. Disabled boost (ghost) is strictly blocked in shop:buy
  ack = await h1.sock.emitAck('shop:buy', { kind: 'ghost' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /désactivé/i);

  // 3. Customized allowedRoles lets seeker buy smoke_veil at custom price 25
  ack = await s1.sock.emitAck('shop:buy', { kind: 'smoke_veil', activateNow: false });
  assert.equal(ack.ok, true);
  assert.equal(ack.coins, 475);

  // 4. Stock & per-player enforcement on shield (maxPerPlayer=1, globalStock=1) + custom duration/cooldown
  const beforeBuy = Date.now();
  ack = await h1.sock.emitAck('shop:buy', { kind: 'shield', activateNow: true });
  assert.equal(ack.ok, true);
  assert.equal(ack.coins, 460);
  assert.equal(ack.remainingGlobalStock, 0);
  const h1Player = game.players[h1.user.id];
  const shieldDur = h1Player.activeEffects.shieldUntil - beforeBuy;
  assert.ok(shieldDur >= 18000 && shieldDur <= 22000, `expected custom ~20s duration, got ${shieldDur}ms`);
  const shieldCd = h1Player.economy.cooldowns.shield - beforeBuy;
  assert.ok(shieldCd >= 13000 && shieldCd <= 17000, `expected custom ~15s cooldown, got ${shieldCd}ms`);

  // Second purchase by h1 blocked by maxPerPlayer=1
  ack = await h1.sock.emitAck('shop:buy', { kind: 'shield' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /limite personnelle/i);

  // Purchase by h2 blocked by globalStock exhausted (0/1)
  ack = await h2.sock.emitAck('shop:buy', { kind: 'shield' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /stock épuisé/i);

  // 5. resetStock restores global & per-player counts live
  ack = await gm.sock.emitAck('gm:updateShop', { resetStock: true });
  assert.equal(ack.ok, true);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'shield').remainingGlobalStock, 1);
  ack = await h2.sock.emitAck('shop:buy', { kind: 'shield', activateNow: false });
  assert.equal(ack.ok, true);
  assert.equal(ack.remainingGlobalStock, 0);

  // 6. Close shop live -> blocks all purchases; reopen -> restores
  ack = await gm.sock.emitAck('gm:updateShop', { shopOpen: false });
  assert.equal(ack.ok, true);
  assert.equal(ack.shopOpen, false);
  ack = await h1.sock.emitAck('shop:buy', { kind: 'coin_surge' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /fermée/i);

  // 7. Flash sale preset + announce: true -> opens shop, halves prices, emits TTS announcement!
  const flashTts = h1.sock.waitFor('tts:play', (p) => p.cueId === 'gm_custom', 3000);
  ack = await gm.sock.emitAck('gm:updateShop', { shopPreset: 'flash_sale', shopConfig: { ghost: { enabled: true } }, announce: true });
  assert.equal(ack.ok, true);
  assert.equal(ack.shopOpen, true);
  assert.equal(ack.settings.shopPriceMultiplier, 0.5);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'ghost').price, 40, 'ghost base 80 * 0.5 = 40');
  await flashTts;

  ack = await h1.sock.emitAck('shop:buy', { kind: 'ghost', activateNow: false });
  assert.equal(ack.ok, true);
  assert.equal(ack.coins, 420);

  // 8. stealth_only & hardcore presets work cleanly
  ack = await gm.sock.emitAck('gm:updateShop', { shopPreset: 'stealth_only' });
  assert.equal(ack.ok, true);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'tracker').enabled, false);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'ghost').enabled, true);

  ack = await gm.sock.emitAck('gm:updateShop', { shopPreset: 'hardcore' });
  assert.equal(ack.ok, true);
  assert.equal(ack.settings.shopPriceMultiplier, 1.5);
  assert.equal(ack.shopCatalog.find((b) => b.kind === 'ghost').maxPerPlayer, 1);
});

test('v2.1 gm:updateRules mid-game, gm:setBounty payout on capture, gm:placeMarker/clearMarkers audience filter, and gm:bulkAction', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers, game } = await startStandardGame(srv, {
    start: true,
    hiders: 2,
    seekers: 1,
    settings: {
      economyEnabled: true,
      shopEnabled: true,
      startingCoins: 100,
      captureRewardCoins: 75,
      pingIntervalSec: 300,
      pingRadiusMeters: 80,
      tagRadiusMeters: 15,
      ttsAnnouncementsEnabled: true,
    },
  });
  const [h1, h2] = hiders;
  const [s1] = seekers;

  await h1.sock.emitAck('location:update', TEST_CENTER);
  await h2.sock.emitAck('location:update', destination(TEST_CENTER.lat, TEST_CENTER.lng, 45, 40));
  await s1.sock.emitAck('location:update', TEST_CENTER);

  // 1. gm:updateRules mid-game without restart + smooth timer re-sync + whitelist protection
  const rulesAck = await gm.sock.emitAck('gm:updateRules', {
    pingIntervalSec: 20,
    pingRadiusMeters: 50,
    captureRewardCoins: 90,
    tagRadiusMeters: 18,
    heartbeatMeters: 55,
    ttsLang: 'zh',
    ttsVoiceGender: 'male',
    startingCoins: 9999, // NOT a live rule -> must be ignored!
  });
  assert.equal(rulesAck.ok, true);
  assert.equal(rulesAck.settings.pingIntervalSec, 20);
  assert.equal(rulesAck.settings.pingRadiusMeters, 50);
  assert.equal(rulesAck.settings.captureRewardCoins, 90);
  assert.equal(rulesAck.settings.tagRadiusMeters, 18);
  assert.equal(rulesAck.settings.heartbeatMeters, 55);
  assert.equal(rulesAck.settings.ttsLang, 'zh');
  assert.equal(rulesAck.settings.ttsVoiceGender, 'male');
  assert.equal(rulesAck.settings.startingCoins, 100, 'non-whitelisted startingCoins must remain untouched');
  assert.ok(rulesAck.changedKeys.includes('pingIntervalSec'));
  assert.ok(game.players[h1.user.id].nextPingAt <= Date.now() + 21000, 'nextPingAt smoothly clamped to new 20s interval');

  // 2. gm:setBounty -> visible to all players, emits TTS, pays out extra rewardCoins on confirmed capture!
  const badBounty = await gm.sock.emitAck('gm:setBounty', { targetUserId: s1.user.id, rewardCoins: 200 });
  assert.equal(badBounty.ok, false, 'bounty on seeker must be rejected');

  const bountyTts = s1.sock.waitFor('tts:play', (p) => p.cueId === 'gm_custom' && p.lang === 'zh', 3000);
  const bountyAck = await gm.sock.emitAck('gm:setBounty', {
    targetUserId: h1.user.id,
    rewardCoins: 150,
    durationSec: 180,
  });
  assert.equal(bountyAck.ok, true);
  assert.equal(bountyAck.bounty.rewardCoins, 150);
  await bountyTts;

  const s1StateWithBounty = await s1.sock.waitForState((st) => st.bounties?.some((b) => b.targetUserId === h1.user.id));
  assert.equal(s1StateWithBounty.bounties[0].rewardCoins, 150);

  // s1 tags h1, h1 accepts -> s1 gets captureRewardCoins (90) + bounty (150) = +240 coins (100 -> 340)!
  const tagAck = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(tagAck.ok, true);
  const accAck = await h1.sock.emitAck('tag:accept', { tagId: tagAck.tag.id });
  assert.equal(accAck.ok, true);
  assert.equal(game.players[s1.user.id].economy.coins, 340, 'seeker should receive 100 start + 90 capture + 150 bounty = 340');
  assert.equal(game.bounties.length, 0, 'claimed bounty should be cleared');

  // Test contested + rejected tag preserves bounty, and clear bounty removes it
  await gm.sock.emitAck('gm:setBounty', { targetUserId: h2.user.id, rewardCoins: 120 });
  assert.equal(game.bounties.length, 1);
  await s1.sock.emitAck('location:update', destination(TEST_CENTER.lat, TEST_CENTER.lng, 45, 40));
  const contestTag = await s1.sock.emitAck('tag:attempt', { targetUserId: h2.user.id });
  assert.equal(contestTag.ok, true);
  await h2.sock.emitAck('tag:contest', { tagId: contestTag.tag.id, reason: 'missed' });
  await gm.sock.emitAck('tag:resolve', { tagId: contestTag.tag.id, uphold: false });
  assert.equal(game.bounties.length, 1, 'bounty must remain active when contested tag is rejected');
  const clearBountyAck = await gm.sock.emitAck('gm:setBounty', { targetUserId: h2.user.id, clear: true });
  assert.equal(clearBountyAck.ok, true);
  assert.equal(game.bounties.length, 0);

  // 3. gm:placeMarker / gm:removeMarker / gm:clearMarkers with strict audience filtering & TTL expiration!
  const mExpiring = await gm.sock.emitAck('gm:placeMarker', {
    lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, label: 'Éphémère', kind: 'bonus', audience: 'all', ttlSec: 5,
  });
  assert.equal(mExpiring.ok, true);
  srv.manager.tick(Date.now() + 6000);
  assert.equal(game.gmMarkers.some((m) => m.id === mExpiring.marker.id), false, 'expired marker should be removed on tick');
  const mAll = await gm.sock.emitAck('gm:placeMarker', {
    lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, label: 'Point Alpha', kind: 'objective', audience: 'all', ttlSec: 300,
  });
  const mHiders = await gm.sock.emitAck('gm:placeMarker', {
    lat: TEST_CENTER.lat + 0.001, lng: TEST_CENTER.lng, label: 'Cachette Secrète', kind: 'safe', audience: 'hiders',
  });
  const mSeekers = await gm.sock.emitAck('gm:placeMarker', {
    lat: TEST_CENTER.lat - 0.001, lng: TEST_CENTER.lng, label: 'Embuscade Chasseurs', kind: 'danger', audience: 'seekers',
  });
  assert.equal(mAll.ok, true);
  assert.equal(mHiders.ok, true);
  assert.equal(mSeekers.ok, true);

  const h2State = await h2.sock.waitForState((st) => st.gmMarkers?.some((m) => m.id === mHiders.marker.id));
  assert.ok(h2State.gmMarkers.some((m) => m.id === mAll.marker.id));
  assert.ok(h2State.gmMarkers.some((m) => m.id === mHiders.marker.id));
  assert.equal(h2State.gmMarkers.some((m) => m.id === mSeekers.marker.id), false, 'hider MUST NOT see seekers-only marker');

  const s1State = await s1.sock.waitForState((st) => st.gmMarkers?.some((m) => m.id === mSeekers.marker.id));
  assert.ok(s1State.gmMarkers.some((m) => m.id === mAll.marker.id));
  assert.ok(s1State.gmMarkers.some((m) => m.id === mSeekers.marker.id));
  assert.equal(s1State.gmMarkers.some((m) => m.id === mHiders.marker.id), false, 'seeker MUST NOT see hiders-only marker');
  assert.equal(s1State.events.some((e) => e.message.includes('Cachette Secrète')), false, 'seeker MUST NOT see hiders-only marker event');

  const gmState = await gm.sock.waitForState((st) => st.gmMarkers?.length === 3);
  assert.equal(gmState.gmMarkers.length, 3);

  const remAck = await gm.sock.emitAck('gm:removeMarker', { markerId: mAll.marker.id });
  assert.equal(remAck.ok, true);
  const clrHiderAck = await gm.sock.emitAck('gm:clearMarkers', { audience: 'hiders' });
  assert.equal(clrHiderAck.ok, true);
  assert.equal(clrHiderAck.removedCount, 1);
  assert.equal(game.gmMarkers.length, 1);
  const clrAllAck = await gm.sock.emitAck('gm:clearMarkers', {});
  assert.equal(clrAllAck.ok, true);
  assert.equal(clrAllAck.removedCount, 1);
  assert.equal(game.gmMarkers.length, 0);

  // 4. gm:bulkAction: revive_all, ping_player, ping_hiders, lock_shop_player, swap_teams
  // Currently h1 is captured (role='seeker', startingRole='hider'), h2 is 'hider', s1 is 'seeker' (startingRole='seeker').
  const revAllAck = await gm.sock.emitAck('gm:bulkAction', { action: 'revive_all', shieldSec: 15 });
  assert.equal(revAllAck.ok, true);
  assert.deepEqual(revAllAck.revivedUserIds, [h1.user.id]);
  assert.equal(game.players[h1.user.id].role, 'hider');
  assert.equal(game.players[s1.user.id].role, 'seeker', 'original seeker stays seeker on revive_all');
  assert.ok(game.players[h1.user.id].activeEffects.tagImmunityUntil > Date.now());

  // ping_player & ping_hiders
  const pingOneAck = await gm.sock.emitAck('gm:bulkAction', { action: 'ping_player', userId: h2.user.id });
  assert.equal(pingOneAck.ok, true);
  assert.equal(pingOneAck.ping.playerId, h2.user.id);

  const pingAllAck = await gm.sock.emitAck('gm:bulkAction', { action: 'ping_hiders' });
  assert.equal(pingAllAck.ok, true);
  assert.equal(pingAllAck.count, 2);

  // lock_shop_player blocks h2's shop purchases without blocking h1!
  const lockAck = await gm.sock.emitAck('gm:bulkAction', { action: 'lock_shop_player', userId: h2.user.id, locked: true });
  assert.equal(lockAck.ok, true);
  assert.equal(lockAck.shopLocked, true);
  const h2BlockedBuy = await h2.sock.emitAck('shop:buy', { kind: 'coin_surge' });
  assert.equal(h2BlockedBuy.ok, false);
  assert.match(h2BlockedBuy.error, /verrouillée/i);
  const h1AllowedBuy = await h1.sock.emitAck('shop:buy', { kind: 'coin_surge' });
  assert.equal(h1AllowedBuy.ok, true);

  const unlockAck = await gm.sock.emitAck('gm:bulkAction', { action: 'lock_shop_player', userId: h2.user.id, locked: false });
  assert.equal(unlockAck.ok, true);
  assert.equal(unlockAck.shopLocked, false);
  assert.equal((await h2.sock.emitAck('shop:buy', { kind: 'coin_surge' })).ok, true);

  // swap_teams swaps all hiders <-> seekers cleanly
  const swapAck = await gm.sock.emitAck('gm:bulkAction', { action: 'swap_teams' });
  assert.equal(swapAck.ok, true);
  assert.equal(game.players[h1.user.id].role, 'seeker');
  assert.equal(game.players[h2.user.id].role, 'seeker');
  assert.equal(game.players[s1.user.id].role, 'hider');
});

test('v2.1 fair-play privacy: non-omniscient playing Host using gm:bulkAction never leaks enemy hider raw GPS', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const host = await register(baseUrl, 'host_bulk_priv');
  const hider = await register(baseUrl, 'hider_bulk_priv');
  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: host.token,
    body: {
      name: 'Fair Bulk Host',
      role: 'seeker',
      settings: { ...TEST_BASE_SETTINGS, pingMode: 'imprecise', pingRadiusMeters: 120 },
    },
  });
  const { code } = createRes.data;
  const hostSock = await connectSocket(baseUrl, host.token);
  const hSock = await connectSocket(baseUrl, hider.token);
  await hostSock.emitAck('game:join', { code });
  await hSock.emitAck('game:join', { code, role: 'hider' });
  await hostSock.emitAck('game:start');
  await hSock.emitAck('location:update', TEST_CENTER);

  // lock_shop_player ack MUST NOT leak enemy hider live GPS to non-omniscient playing Host
  const lockAck = await hostSock.emitAck('gm:bulkAction', {
    action: 'lock_shop_player',
    userId: hider.user.id,
    locked: true,
  });
  assert.equal(lockAck.ok, true);
  assert.equal('lat' in lockAck.player, false, 'lock_shop_player ack must not leak hider GPS to non-omniscient Host');

  // ping_player respects imprecise ping mode (radiusMeters > 0, never exposes raw player object)
  const pingAck = await hostSock.emitAck('gm:bulkAction', {
    action: 'ping_player',
    userId: hider.user.id,
  });
  assert.equal(pingAck.ok, true);
  assert.equal(pingAck.ping.kind, 'imprecise');
  assert.ok(pingAck.ping.radiusMeters > 0);
});
