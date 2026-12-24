import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, api, register, connectSocket, startStandardGame, TEST_CENTER, TEST_BASE_SETTINGS,
} from './helpers.js';
import { haversine, destination } from '../utils.js';

const findPlayer = (state, id) => state.players.find((p) => p.id === id);

test('boosts: GM spawn only, inside play area, role/radius-gated collection and removal from state', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', TEST_CENTER);
  await s1.sock.emitAck('location:update', { lat: 48.8568, lng: 2.3523 });

  let ack = await h1.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'ghost' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await s1.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'ghost' });
  assert.equal(ack.ok, false);
  ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'ghost' });
  assert.equal(ack.ok, true);
  const boost = ack.boost;
  assert.equal(boost.kind, 'ghost');
  assert.equal(boost.targetRole, 'hider');
  assert.equal(boost.collectedBy, null);
  assert.ok(boost.expiresAt > boost.spawnedAt);
  const fromCenter = haversine(TEST_CENTER.lat, TEST_CENTER.lng, boost.lat, boost.lng);
  assert.ok(fromCenter <= 750, `boost should spawn inside play area, got ${fromCenter}m`);
  await gm.sock.waitForState((s) => s.boosts.some((b) => b.id === boost.id));

  // Wrong role (seeker) standing on the boost does not collect it.
  ack = await s1.sock.emitAck('location:update', { lat: boost.lat, lng: boost.lng });
  assert.equal(ack.ok, true);
  assert.equal(game.boosts.find((b) => b.id === boost.id).collectedBy, null);
  assert.equal(game.players[s1.user.id].effects.ghostPings, 0);

  // Matching role but outside the 12 m collect radius does not collect.
  const farPoint = destination(boost.lat, boost.lng, 90, 30);
  ack = await h1.sock.emitAck('location:update', farPoint);
  assert.equal(ack.ok, true);
  assert.equal(game.boosts.find((b) => b.id === boost.id).collectedBy, null);
  assert.equal(game.players[h1.user.id].boostsCollected, 0);

  // Matching role within radius collects.
  ack = await h1.sock.emitAck('location:update', { lat: boost.lat, lng: boost.lng });
  assert.equal(ack.ok, true);
  const collected = game.boosts.find((b) => b.id === boost.id);
  assert.equal(collected.collectedBy, h1.user.id);
  assert.equal(game.players[h1.user.id].boostsCollected, 1);
  assert.equal(game.players[h1.user.id].effects.ghostPings, 1);
  await gm.sock.waitForState((s) => !s.boosts.some((b) => b.id === boost.id));
  await h1.sock.waitForState((s) => !s.boosts.some((b) => b.id === boost.id));
});

test('boosts: seeker radar and lock trigger pings (imprecise scan and precise nearest hider)', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 2, seekers: 1 });
  const [h1, h2] = hiders;
  const [s1] = seekers;
  const h1Loc = { lat: 48.85662, lng: 2.35222 };
  const h2Loc = { lat: 48.85672, lng: 2.35235 };
  await h1.sock.emitAck('location:update', h1Loc);
  await h2.sock.emitAck('location:update', h2Loc);
  await s1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });

  // Radar.
  let ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'seeker', kind: 'radar' });
  assert.equal(ack.ok, true);
  const radarBoost = ack.boost;
  ack = await s1.sock.emitAck('location:update', { lat: radarBoost.lat, lng: radarBoost.lng });
  assert.equal(ack.ok, true);
  assert.equal(game.boosts.find((b) => b.id === radarBoost.id).collectedBy, s1.user.id);
  let radarPings = game.pings.filter((p) => p.reason === 'radar');
  assert.equal(radarPings.length, 2);
  assert.deepEqual(radarPings.map((p) => p.playerId).sort(), [h1.user.id, h2.user.id].sort());
  for (const p of radarPings) {
    assert.equal(p.kind, 'imprecise');
    assert.equal(p.radiusMeters, 80);
  }
  assert.ok(game.events.some((e) => e.type === 'boost_radar' && e.audience === 'all'));
  await gm.sock.waitForState((s) => s.pings.filter((p) => p.reason === 'radar').length === 2);

  // Lock: nearest hider revealed precisely.
  ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'seeker', kind: 'lock' });
  assert.equal(ack.ok, true);
  const lockBoost = ack.boost;
  ack = await s1.sock.emitAck('location:update', { lat: lockBoost.lat, lng: lockBoost.lng });
  assert.equal(ack.ok, true);
  const lockPings = game.pings.filter((p) => p.reason === 'lock');
  assert.equal(lockPings.length, 1);
  const lp = lockPings[0];
  assert.equal(lp.kind, 'precise');
  assert.equal(lp.radiusMeters, 0);
  assert.ok([h1.user.id, h2.user.id].includes(lp.playerId));
  const targetLoc = lp.playerId === h1.user.id ? h1Loc : h2Loc;
  assert.equal(lp.lat, targetLoc.lat);
  assert.equal(lp.lng, targetLoc.lng);
  assert.equal(game.players[s1.user.id].boostsCollected, 2);
  assert.ok(game.events.some((e) => e.type === 'boost_lock'));
  await gm.sock.waitForState((s) => s.pings.some((p) => p.reason === 'lock' && p.radiusMeters === 0));
});

test('boosts: ghost suppresses next scheduled ping, decoy shifts it away from the real position', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { pingIntervalSec: 600, pingRadiusMeters: 80, pingMode: 'imprecise' },
  });
  const [h1] = hiders;
  await h1.sock.emitAck('location:update', TEST_CENTER);
  const p = game.players[h1.user.id];

  // Collect ghost.
  let ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'ghost' });
  assert.equal(ack.ok, true);
  ack = await h1.sock.emitAck('location:update', { lat: ack.boost.lat, lng: ack.boost.lng });
  assert.equal(ack.ok, true);
  assert.equal(p.effects.ghostPings, 1);
  await h1.sock.emitAck('location:update', TEST_CENTER);

  const next1 = p.nextPingAt;
  assert.ok(typeof next1 === 'number');
  const ghostNotice = h1.sock.waitFor('notice', (m) => /Fantôme/.test(m.message), 4000);
  srv.manager.tick(next1);
  await ghostNotice;
  assert.equal(game.pings.length, 0, 'ghost must suppress the scheduled ping');
  assert.equal(p.pingsSent, 0);
  assert.equal(p.effects.ghostPings, 0);
  assert.equal(p.nextPingAt, next1 + 600000);
  assert.ok(game.events.some((e) => e.type === 'boost_effect' && e.audience === 'gm'));

  // Collect decoy.
  ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'decoy' });
  assert.equal(ack.ok, true);
  ack = await h1.sock.emitAck('location:update', { lat: ack.boost.lat, lng: ack.boost.lng });
  assert.equal(ack.ok, true);
  assert.equal(p.effects.decoyNext, true);
  await h1.sock.emitAck('location:update', TEST_CENTER);

  const next2 = p.nextPingAt;
  const decoyNotice = h1.sock.waitFor('notice', (m) => /Leurre/.test(m.message), 4000);
  srv.manager.tick(next2);
  await decoyNotice;
  assert.equal(p.effects.decoyNext, false);
  assert.equal(game.pings.length, 1);
  const ping = game.pings[0];
  assert.equal(ping.playerId, h1.user.id);
  assert.equal(ping.reason, 'auto');
  assert.equal(ping.kind, 'imprecise');
  assert.equal(ping.radiusMeters, 80);
  assert.equal(ping._decoy, true);
  const offset = haversine(TEST_CENTER.lat, TEST_CENTER.lng, ping.lat, ping.lng);
  assert.ok(offset > 1, `decoy ping should be shifted away from the real position, got ${offset}m`);
  assert.equal(p.pingsSent, 1);
  assert.equal(p.nextPingAt, next2 + 600000);
  const state = await h1.sock.waitForState((s) => s.pings.some((x) => x.id === ping.id));
  assert.equal(state.pings.find((x) => x.id === ping.id)._decoy, undefined);
  assert.ok(seekers[0].sock);
});

test('boosts: auto spawn fires at boostIntervalSec when enabled', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { boostsEnabled: true, boostIntervalSec: 3, maxBoosts: 6, boostTtlSec: 180 },
  });
  assert.equal(typeof game.nextBoostAt, 'number');
  const initialDelay = game.nextBoostAt - game.activeStartedAt;
  assert.ok(initialDelay >= 2900 && initialDelay <= 3100, `first boost scheduled ~3s after start, got ${initialDelay}`);
  const tickAt = game.nextBoostAt;
  srv.manager.tick(tickAt);
  assert.equal(game.boosts.length, 1);
  const boost = game.boosts[0];
  assert.ok(['hider', 'seeker'].includes(boost.targetRole));
  assert.ok(['ghost', 'decoy', 'radar', 'lock'].includes(boost.kind));
  const dist = haversine(TEST_CENTER.lat, TEST_CENTER.lng, boost.lat, boost.lng);
  assert.ok(dist <= 750, `auto boost inside play area, got ${dist}m`);
  assert.equal(game.nextBoostAt, tickAt + 3000);
  assert.equal(game.boostSpawnCounter, 1);
  await gm.sock.waitForState((s) => s.boosts.length === 1);
});

test('tags: proximity enforced, conversion to seeker, acceptance confirms and auto-ends game when all hiders tagged', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { tagRadiusMeters: 12, contestWindowSec: 10 },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });
  await s1.sock.emitAck('location:update', { lat: 48.8576, lng: 2.3522 });

  // Far away (~111m) -> refused.
  let ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Trop loin/);

  // Move within tag radius.
  await s1.sock.emitAck('location:update', { lat: 48.85663, lng: 2.3522 });
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  const tag = ack.tag;
  assert.equal(tag.status, 'pending');
  assert.equal(tag.targetId, h1.user.id);
  assert.equal(tag.seekerId, s1.user.id);
  assert.equal(tag.expiresAt - tag.createdAt, 10000);
  assert.ok(tag.distance <= 12);

  // Target is immediately converted to seeker and stops being a hider.
  assert.equal(game.players[h1.user.id].role, 'seeker');
  assert.equal(game.players[h1.user.id].nextPingAt, null);
  assert.equal(game.players[h1.user.id].activeTagId, tag.id);
  assert.equal(game.phase, 'active', 'pending tag keeps game open');
  const targetState = await h1.sock.waitForState((s) => s.me.role === 'seeker' && s.me.activeTagId === tag.id);
  assert.equal(findPlayer(targetState, s1.user.id).lat, 48.85663);
  assert.equal(findPlayer(targetState, h1.user.id).role, 'seeker');

  // Only the target can accept.
  ack = await s1.sock.emitAck('tag:accept', { tagId: tag.id });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /ne te concerne pas/);
  ack = await gm.sock.emitAck('tag:accept', { tagId: tag.id });
  assert.equal(ack.ok, false);
  ack = await h1.sock.emitAck('tag:accept', { tagId: tag.id });
  assert.equal(ack.ok, true);
  assert.equal(ack.tag.status, 'confirmed');
  assert.equal(ack.tag.resolvedBy, 'target');
  assert.equal(game.players[h1.user.id].activeTagId, null);

  // Last hider confirmed -> seekers win.
  const ended = await h1.sock.waitForState((s) => s.phase === 'ended');
  assert.equal(ended.winner, 'seekers');
  assert.equal(ended.endReason, 'all_tagged');
  assert.match(ended.endMessage, /chasseurs gagnent/);
  assert.equal(ended.tags.find((x) => x.id === tag.id).status, 'confirmed');
  await s1.sock.waitForState((s) => s.phase === 'ended' && s.winner === 'seekers');
});

test('tags: contest reverts to hider, GM reject keeps hider, GM uphold re-converts and auto-ends', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { tagRadiusMeters: 12, contestWindowSec: 10 },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });
  await s1.sock.emitAck('location:update', { lat: 48.85664, lng: 2.3522 });

  let ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  const tag1 = ack.tag;

  ack = await h1.sock.emitAck('tag:contest', { tagId: tag1.id, reason: 'je n’étais pas là' });
  assert.equal(ack.ok, true);
  assert.equal(ack.tag.status, 'contested');
  assert.equal(ack.tag.contestReason, 'je n’étais pas là');
  assert.equal(ack.tag.resolveAt - ack.tag.contestedAt, 30000);
  assert.equal(game.players[h1.user.id].role, 'hider');
  assert.equal(game.players[h1.user.id].activeTagId, tag1.id);
  assert.equal(game.phase, 'active');
  await h1.sock.waitForState((s) => s.me.role === 'hider' && s.tags.some((x) => x.id === tag1.id && x.status === 'contested'));

  // Only manager can resolve.
  ack = await h1.sock.emitAck('tag:resolve', { tagId: tag1.id, uphold: true });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await s1.sock.emitAck('tag:resolve', { tagId: tag1.id, uphold: true });
  assert.equal(ack.ok, false);

  // GM rejects tag1 -> hider stays hider.
  ack = await gm.sock.emitAck('tag:resolve', { tagId: tag1.id, uphold: false });
  assert.equal(ack.ok, true);
  assert.equal(ack.tag.status, 'rejected');
  assert.equal(ack.tag.resolvedBy, gm.user.id);
  assert.equal(game.players[h1.user.id].role, 'hider');
  assert.equal(game.players[h1.user.id].activeTagId, null);
  assert.equal(game.phase, 'active');
  await gm.sock.waitForState((s) => s.tags.some((x) => x.id === tag1.id && x.status === 'rejected'));

  // Tag2 -> contest -> GM upholds -> target becomes seeker, last hider => seekers win.
  ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  const tag2 = ack.tag;
  ack = await h1.sock.emitAck('tag:contest', { tagId: tag2.id, reason: 'encore non' });
  assert.equal(ack.ok, true);
  assert.equal(game.players[h1.user.id].role, 'hider');
  ack = await gm.sock.emitAck('tag:resolve', { tagId: tag2.id, uphold: true });
  assert.equal(ack.ok, true);
  assert.equal(ack.tag.status, 'upheld');
  assert.equal(ack.tag.resolvedBy, gm.user.id);
  assert.equal(game.players[h1.user.id].role, 'seeker');
  assert.equal(game.players[h1.user.id].activeTagId, null);
  assert.equal(game.phase, 'ended');
  assert.equal(game.winner, 'seekers');
  assert.equal(game.endReason, 'all_tagged');
  await h1.sock.waitForState((s) => s.phase === 'ended' && s.winner === 'seekers');
  for (const type of ['tag', 'tag_contested', 'tag_rejected', 'tag_upheld', 'game_end']) {
    assert.ok(game.events.some((e) => e.type === type), `expected event ${type}`);
  }
  assert.equal(game.players[s1.user.id].tagsMade, 2);
});

test('tags: pending auto-confirms after contestWindowSec and ends the game; contested with no GM auto-rejects after ~30s', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  // Part 1: auto-confirm pending after contestWindowSec (3s) -> auto-end.
  {
    const { game, hiders, seekers } = await startStandardGame(srv, {
      hiders: 1,
      seekers: 1,
      settings: { tagRadiusMeters: 12, contestWindowSec: 3 },
    });
    const [h1] = hiders;
    const [s1] = seekers;
    await h1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });
    await s1.sock.emitAck('location:update', { lat: 48.85663, lng: 2.3522 });
    const ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
    assert.equal(ack.ok, true);
    const tag = ack.tag;
    assert.equal(game.phase, 'active');
    srv.manager.tick(tag.expiresAt + 1);
    const liveTag = game.tags.find((t) => t.id === tag.id);
    assert.equal(liveTag.status, 'confirmed');
    assert.equal(liveTag.resolvedBy, 'auto');
    assert.equal(game.phase, 'ended');
    assert.equal(game.winner, 'seekers');
    assert.equal(game.endReason, 'all_tagged');
    assert.equal(game.endedAt, tag.expiresAt + 1);
    assert.equal(game.players[h1.user.id].activeTagId, null);
    await s1.sock.waitForState((s) => s.phase === 'ended' && s.winner === 'seekers');
  }

  // Part 2: contested with no GM auto-rejects after resolveAt (~30s).
  {
    const host = await register(baseUrl, 'host1');
    const target = await register(baseUrl, 'target1');
    const res = await api(baseUrl, '/api/games', {
      method: 'POST',
      token: host.token,
      body: {
        name: 'No GM',
        role: 'seeker',
        settings: { ...TEST_BASE_SETTINGS, tagRadiusMeters: 12, contestWindowSec: 3 },
      },
    });
    assert.equal(res.status, 201);
    const { gameId, code } = res.data;
    const hostSock = await connectSocket(baseUrl, host.token);
    const targetSock = await connectSocket(baseUrl, target.token);
    await hostSock.emitAck('game:join', { code });
    await targetSock.emitAck('game:join', { code, role: 'hider' });
    let ack = await hostSock.emitAck('game:start');
    assert.equal(ack.ok, true);
    const game = srv.manager.getGame(gameId);
    await hostSock.waitForState((s) => s.phase === 'active');
    await targetSock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });
    await hostSock.emitAck('location:update', { lat: 48.85664, lng: 2.3522 });
    ack = await hostSock.emitAck('tag:attempt', { targetUserId: target.user.id });
    assert.equal(ack.ok, true);
    const tag = ack.tag;
    ack = await targetSock.emitAck('tag:contest', { tagId: tag.id, reason: 'non' });
    assert.equal(ack.ok, true);
    const liveTag = game.tags.find((t) => t.id === tag.id);
    assert.equal(liveTag.resolveAt - liveTag.contestedAt, 30000);
    assert.equal(game.players[target.user.id].role, 'hider');

    srv.manager.tick(liveTag.resolveAt - 1000);
    assert.equal(liveTag.status, 'contested');
    assert.equal(game.phase, 'active');
    srv.manager.tick(liveTag.resolveAt + 1);
    assert.equal(liveTag.status, 'rejected');
    assert.equal(liveTag.resolvedBy, 'auto_no_gm');
    assert.equal(game.players[target.user.id].role, 'hider');
    assert.equal(game.phase, 'active');
    const rejEvent = game.events.find((e) => e.type === 'tag_rejected');
    assert.ok(rejEvent);
    assert.match(rejEvent.message, /aucun GM/i);
    await hostSock.waitForState((s) => s.tags.some((x) => x.id === tag.id && x.status === 'rejected'));
  }
});

test('rules: camping warning then forced precise ping after campingSeconds', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    start: false,
    hiders: 1,
    seekers: 1,
    settings: {
      noCamping: true,
      campingSeconds: 10,
      campingRadiusMeters: 15,
      pingIntervalSec: 600,
      pingMode: 'imprecise',
      pingRadiusMeters: 80,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', TEST_CENTER);
  await s1.sock.emitAck('location:update', { lat: 48.8569, lng: 2.3525 });
  let ack = await gm.sock.emitAck('game:start');
  assert.equal(ack.ok, true);
  await gm.sock.waitForState((s) => s.phase === 'active');
  const p = game.players[h1.user.id];
  assert.equal(p.camping.anchorLat, TEST_CENTER.lat);
  assert.equal(p.camping.since, game.activeStartedAt);
  const since = p.camping.since;

  // Warning at 70% of campingSeconds.
  const warnNotice = h1.sock.waitFor('notice', (m) => m.tone === 'warning' && /Anti-camping/.test(m.message), 4000);
  srv.manager.tick(since + 8000);
  await warnNotice;
  assert.equal(p.camping.warned, true);
  assert.equal(p.camping.flagged, false);
  assert.equal(game.pings.length, 0);
  const warnEvent = game.events.find((e) => e.type === 'camping_warning');
  assert.ok(warnEvent);
  assert.equal(warnEvent.audience, 'gm');

  // Forced precise ping after campingSeconds.
  const dangerNotice = h1.sock.waitFor('notice', (m) => m.tone === 'danger' && /campé/.test(m.message), 4000);
  srv.manager.tick(since + 11000);
  await dangerNotice;
  assert.equal(p.camping.flagged, true);
  assert.equal(p.camping.flaggedCount, 1);
  assert.equal(p.pingsSent, 1);
  const campingPings = game.pings.filter((x) => x.reason === 'camping');
  assert.equal(campingPings.length, 1);
  const cp = campingPings[0];
  assert.equal(cp.kind, 'precise');
  assert.equal(cp.radiusMeters, 0);
  assert.equal(cp.playerId, h1.user.id);
  assert.equal(cp.lat, TEST_CENTER.lat);
  assert.equal(cp.lng, TEST_CENTER.lng);
  const gmState = await gm.sock.waitForState(
    (s) => s.pings.some((x) => x.reason === 'camping' && x.kind === 'precise' && x.radiusMeters === 0)
      && s.events.some((e) => e.type === 'camping')
      && s.events.some((e) => e.type === 'camping_warning'),
  );
  assert.equal(findPlayer(gmState, h1.user.id).stats.pingsSent, 1);
  const h1State = await h1.sock.waitForState(
    (s) => s.pings.some((x) => x.reason === 'camping')
      && s.events.some((e) => e.type === 'camping')
      && !s.events.some((e) => e.type === 'camping_warning'),
  );
  assert.equal(h1State.pings.find((x) => x.reason === 'camping').kind, 'precise');
  await s1.sock.waitForState((s) => s.pings.some((x) => x.reason === 'camping' && x.radiusMeters === 0));
  assert.ok(game.events.some((e) => e.type === 'camping' && e.audience === 'all'));
});

test('rules: loop-shrink reduces pingShrinkFactor, shrinks imprecise radius and emits loop event', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      loopShrink: true,
      loopWindowSec: 10,
      loopRadiusMeters: 15,
      pingIntervalSec: 600,
      pingMode: 'imprecise',
      pingRadiusMeters: 80,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', TEST_CENTER);
  const p = game.players[h1.user.id];
  assert.equal(p.pingShrinkFactor, 1);

  const loopNotice = h1.sock.waitFor('notice', (m) => /tournes en rond/.test(m.message), 4000);
  const base = Date.now();
  const points = 16;
  for (let i = 0; i < points; i++) {
    const loc = destination(TEST_CENTER.lat, TEST_CENTER.lng, (360 * i) / points, 14);
    srv.manager.updateLocation(game, h1.user.id, loc, base + i * 550);
  }
  // Return to the starting point to close the loop within the 10s window.
  srv.manager.updateLocation(game, h1.user.id, TEST_CENTER, base + points * 550);
  await loopNotice;
  assert.equal(p.pingShrinkFactor, 0.65);
  assert.ok(p.pingShrinkFactor < 1);
  const expectedRadius = Math.max(10, Math.round(80 * 0.65)); // 52
  const loopEvent = game.events.find((e) => e.type === 'loop');
  assert.ok(loopEvent, 'loop event should be emitted');
  assert.equal(loopEvent.audience, 'all');
  assert.match(loopEvent.message, /Boucle détectée/);

  srv.manager.broadcastNow(game);
  const h1State = await h1.sock.waitForState((s) => s.me.pingShrinkFactor === 0.65);
  assert.equal(h1State.me.pingRadiusNow, expectedRadius);
  assert.equal(h1State.me.effectivePingRadiusMeters, expectedRadius);
  assert.ok(h1State.events.some((e) => e.type === 'loop'));
  const gmState = await gm.sock.waitForState((s) => findPlayer(s, h1.user.id)?.pingShrinkFactor === 0.65);
  assert.equal(findPlayer(gmState, h1.user.id).effectivePingRadiusMeters, expectedRadius);

  // Next imprecise ping uses the shrunk radius.
  const ack = await h1.sock.emitAck('ping:send', { note: 'after loop' });
  assert.equal(ack.ok, true);
  assert.equal(ack.ping.kind, 'imprecise');
  assert.equal(ack.ping.radiusMeters, expectedRadius);
  const s1State = await s1.sock.waitForState((s) => s.pings.some((x) => x.id === ack.ping.id));
  assert.equal(s1State.pings.find((x) => x.id === ack.ping.id).radiusMeters, expectedRadius);
});

test('rules: height limit triggers heightViolation + precise height ping; outside area flags and notifies GM only', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      heightLimitEnabled: true,
      referenceAltitudeMeters: 0,
      maxHeightMeters: 6,
      pingIntervalSec: 600,
      pingRadiusMeters: 80,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  const p = game.players[h1.user.id];

  // Under limit: fine.
  let ack = await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, altitude: 3 });
  assert.equal(ack.ok, true);
  assert.equal(p.heightViolation, false);
  assert.equal(game.pings.length, 0);

  // Over limit: violation + precise ping.
  ack = await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, altitude: 10 });
  assert.equal(ack.ok, true);
  assert.equal(p.heightViolation, true);
  const heightPings = game.pings.filter((x) => x.reason === 'height');
  assert.equal(heightPings.length, 1);
  const hp = heightPings[0];
  assert.equal(hp.kind, 'precise');
  assert.equal(hp.radiusMeters, 0);
  assert.equal(hp.playerId, h1.user.id);
  assert.equal(hp.lat, TEST_CENTER.lat);
  assert.equal(hp.lng, TEST_CENTER.lng);
  assert.ok(game.events.some((e) => e.type === 'height' && e.audience === 'gm'));
  assert.ok(game.events.some((e) => e.type === 'height_ping' && e.audience === 'all'));
  await h1.sock.waitFor('notice', (m) => m.tone === 'warning' && /Hauteur max/.test(m.message), 3000);

  const gmState = await gm.sock.waitForState(
    (s) => findPlayer(s, h1.user.id).heightViolation === true
      && s.pings.some((x) => x.reason === 'height')
      && s.events.some((e) => e.type === 'height')
      && s.events.some((e) => e.type === 'height_ping'),
  );
  assert.equal(findPlayer(gmState, h1.user.id).heightViolation, true);
  const h1State = await h1.sock.waitForState(
    (s) => s.pings.some((x) => x.reason === 'height')
      && s.events.some((e) => e.type === 'height_ping')
      && !s.events.some((e) => e.type === 'height'),
  );
  assert.equal(h1State.me.heightViolation, true);
  await s1.sock.waitForState(
    (s) => s.pings.some((x) => x.reason === 'height')
      && s.events.some((e) => e.type === 'height_ping')
      && !s.events.some((e) => e.type === 'height'),
  );

  // Cooldown: second violating update within 15s does not add another ping.
  ack = await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, altitude: 12 });
  assert.equal(ack.ok, true);
  assert.equal(game.pings.filter((x) => x.reason === 'height').length, 1);
  assert.equal(p.heightViolation, true);

  // Back under limit clears violation.
  ack = await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, altitude: 2 });
  assert.equal(ack.ok, true);
  assert.equal(p.heightViolation, false);

  // Outside play area.
  const outside = destination(TEST_CENTER.lat, TEST_CENTER.lng, 0, 900);
  ack = await h1.sock.emitAck('location:update', { lat: outside.lat, lng: outside.lng, altitude: 2 });
  assert.equal(ack.ok, true);
  assert.equal(ack.outsideArea, true);
  assert.equal(p.outsideArea, true);
  const outsideEvents = game.events.filter((e) => e.type === 'outside_area');
  assert.equal(outsideEvents.length, 1);
  assert.equal(outsideEvents[0].audience, 'gm');
  const gmOut = await gm.sock.waitForState(
    (s) => s.events.some((e) => e.type === 'outside_area') && findPlayer(s, h1.user.id).outsideArea === true,
  );
  assert.equal(findPlayer(gmOut, h1.user.id).outsideArea, true);
  const h1Out = await h1.sock.waitForState(
    (s) => s.me.outsideArea === true && !s.events.some((e) => e.type === 'outside_area'),
  );
  assert.equal(h1Out.me.outsideArea, true);

  // Back inside clears flag without a new GM event.
  ack = await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, altitude: 2 });
  assert.equal(ack.ok, true);
  assert.equal(ack.outsideArea, false);
  assert.equal(p.outsideArea, false);
  assert.equal(game.events.filter((e) => e.type === 'outside_area').length, 1);
});

test('GM claim: allowHiderGm gating, hider -> GM, second claim refused, manager rights transfer', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const host = await register(baseUrl, 'host1');
  const hider2 = await register(baseUrl, 'hider2');
  const hider3 = await register(baseUrl, 'hider3');
  const seeker = await register(baseUrl, 'seeker1');
  const res = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: host.token,
    body: {
      name: 'Claim GM',
      role: 'hider',
      settings: { ...TEST_BASE_SETTINGS, allowHiderGm: false },
    },
  });
  assert.equal(res.status, 201);
  const { gameId, code } = res.data;
  const hostSock = await connectSocket(baseUrl, host.token);
  const h2Sock = await connectSocket(baseUrl, hider2.token);
  const h3Sock = await connectSocket(baseUrl, hider3.token);
  const seekerSock = await connectSocket(baseUrl, seeker.token);
  assert.equal((await hostSock.emitAck('game:join', { code })).ok, true);
  assert.equal((await h2Sock.emitAck('game:join', { code, role: 'hider' })).ok, true);
  assert.equal((await h3Sock.emitAck('game:join', { code, role: 'hider' })).ok, true);
  assert.equal((await seekerSock.emitAck('game:join', { code, role: 'seeker' })).ok, true);
  const game = srv.manager.getGame(gameId);
  assert.equal(srv.manager.canManage(game, host.user.id), true);
  assert.equal(srv.manager.canManage(game, hider2.user.id), false);

  // allowHiderGm = false -> refused.
  let ack = await h2Sock.emitAck('game:claimGm');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /autorisé/);

  // Host (manager, no GM yet) enables allowHiderGm.
  ack = await hostSock.emitAck('lobby:updateSettings', { settings: { allowHiderGm: true } });
  assert.equal(ack.ok, true);
  assert.equal(ack.settings.allowHiderGm, true);

  // hider2 claims GM.
  ack = await h2Sock.emitAck('game:claimGm');
  assert.equal(ack.ok, true);
  assert.equal(game.players[hider2.user.id].role, 'gm');
  assert.equal(game.players[hider2.user.id].startingRole, 'gm');
  assert.equal(srv.manager.canManage(game, hider2.user.id), true);
  assert.equal(srv.manager.canManage(game, host.user.id), false);
  const newGmState = await h2Sock.waitForState((s) => s.me.role === 'gm' && s.me.canManage === true);
  assert.equal(newGmState.me.canManage, true);
  const hostState = await hostSock.waitForState((s) => s.me.canManage === false);
  assert.equal(hostState.me.canManage, false);
  assert.equal(findPlayer(hostState, hider2.user.id).role, 'gm');

  // Second claim refused (a GM already exists).
  ack = await h3Sock.emitAck('game:claimGm');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /déjà présent/);
  ack = await seekerSock.emitAck('game:claimGm');
  assert.equal(ack.ok, false);

  // Manager rights transferred to the new GM.
  ack = await hostSock.emitAck('lobby:updateSettings', { settings: { pingIntervalSec: 30 } });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await h2Sock.emitAck('lobby:updateSettings', { settings: { pingIntervalSec: 30 } });
  assert.equal(ack.ok, true);
  assert.equal(ack.settings.pingIntervalSec, 30);
  ack = await hostSock.emitAck('game:start');
  assert.equal(ack.ok, false);
  ack = await h2Sock.emitAck('game:start');
  assert.equal(ack.ok, true);
  const active = await h2Sock.waitForState((s) => s.phase === 'active');
  assert.equal(active.me.canManage, true);
});

test('GM claim: last remaining hider refused during active; with two hiders claim succeeds and transfers rights', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const host = await register(baseUrl, 'host1');
  const seeker = await register(baseUrl, 'seeker1');
  const hider2 = await register(baseUrl, 'hider2');
  const res = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: host.token,
    body: {
      name: 'Claim Active',
      role: 'hider',
      settings: { ...TEST_BASE_SETTINGS, allowHiderGm: true },
    },
  });
  assert.equal(res.status, 201);
  const { gameId, code } = res.data;
  const hostSock = await connectSocket(baseUrl, host.token);
  const seekerSock = await connectSocket(baseUrl, seeker.token);
  await hostSock.emitAck('game:join', { code });
  await seekerSock.emitAck('game:join', { code, role: 'seeker' });
  let ack = await hostSock.emitAck('game:start');
  assert.equal(ack.ok, true);
  await hostSock.waitForState((s) => s.phase === 'active');
  const game = srv.manager.getGame(gameId);
  assert.equal(game.players[host.user.id].role, 'hider');
  assert.equal(srv.manager.canManage(game, host.user.id), true);

  // Last hider cannot become GM during active game.
  ack = await hostSock.emitAck('game:claimGm');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /dernier cacheur/);
  assert.equal(game.players[host.user.id].role, 'hider');

  // A second hider joins during active, then claims GM.
  const h2Sock = await connectSocket(baseUrl, hider2.token);
  ack = await h2Sock.emitAck('game:join', { code, role: 'hider' });
  assert.equal(ack.ok, true);
  assert.equal(ack.state.me.role, 'hider');
  assert.equal(game.players[hider2.user.id].role, 'hider');
  ack = await h2Sock.emitAck('game:claimGm');
  assert.equal(ack.ok, true);
  assert.equal(game.players[hider2.user.id].role, 'gm');
  assert.equal(game.players[hider2.user.id].nextPingAt, null);
  assert.equal(srv.manager.canManage(game, hider2.user.id), true);
  assert.equal(srv.manager.canManage(game, host.user.id), false);
  await hostSock.waitForState((s) => s.me.canManage === false);
  await h2Sock.waitForState((s) => s.me.role === 'gm' && s.me.canManage === true);

  // Old host lost manager powers; new GM has them.
  ack = await hostSock.emitAck('lobby:updateSettings', { settings: { pingIntervalSec: 30 } });
  assert.equal(ack.ok, false);
  ack = await hostSock.emitAck('game:end', { winner: 'hiders' });
  assert.equal(ack.ok, false);
  ack = await h2Sock.emitAck('lobby:updateSettings', { settings: { pingIntervalSec: 30 } });
  assert.equal(ack.ok, true);
  ack = await h2Sock.emitAck('ping:force', {});
  assert.equal(ack.ok, false); // host hider has no location yet -> error is about location, not auth
  assert.match(ack.error, /localisé/);
  // Host claim again is refused.
  ack = await hostSock.emitAck('game:claimGm');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /déjà présent/);
  assert.ok(gameId);
});
