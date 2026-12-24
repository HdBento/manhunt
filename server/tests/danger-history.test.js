import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startTestServer, api, register, connectSocket, startStandardGame, TEST_CENTER,
} from './helpers.js';
import { haversine, destination } from '../utils.js';

const findPlayer = (state, id) => state.players.find((p) => p.id === id);
const round7 = (n) => Math.round(Number(n) * 1e7) / 1e7;

test('danger: active pause reveals all, freezes pings, and resume shifts nextPingAt/boost expiry/nextBoostAt by pause duration', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      hideDurationSec: 0,
      pingIntervalSec: 3,
      boostsEnabled: true,
      boostIntervalSec: 30,
      boostTtlSec: 180,
      maxBoosts: 6,
      noCamping: false,
      loopShrink: false,
      heightLimitEnabled: false,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  const hLoc = { ...TEST_CENTER };
  const sLoc = { lat: 48.857, lng: 2.353 };
  await h1.sock.emitAck('location:update', hLoc);
  await s1.sock.emitAck('location:update', sLoc);

  // Spawn a real boost so its expiry can be verified across the pause.
  let ack = await gm.sock.emitAck('boost:spawn', { targetRole: 'hider', kind: 'ghost' });
  assert.equal(ack.ok, true);
  const boostId = ack.boost.id;
  const boost = game.boosts.find((b) => b.id === boostId);
  assert.equal(boost.collectedBy, null);

  // Only manager can gm_pause.
  ack = await h1.sock.emitAck('danger:trigger', { type: 'gm_pause' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  assert.equal(game.phase, 'active');

  // Any player can trigger injury; emergency video request is broadcast.
  const videoReq = s1.sock.waitFor('emergency:video-request', (p) => p.type === 'injury', 3000);
  ack = await h1.sock.emitAck('danger:trigger', {
    type: 'injury',
    message: 'cheville tordue',
    lat: hLoc.lat,
    lng: hLoc.lng,
  });
  assert.equal(ack.ok, true);
  const danger = ack.danger;
  assert.equal(danger.type, 'injury');
  assert.equal(danger.message, 'cheville tordue');
  assert.equal(danger.byUserId, h1.user.id);
  assert.equal(danger.active, true);
  assert.equal(danger.videoRequested, true);
  await videoReq;
  assert.equal(game.phase, 'paused_danger');
  const pauseStart = game.pauseStartedAt;
  assert.equal(pauseStart, danger.createdAt);

  // Rendezvous = centroid of located connected players (hider + seeker).
  const expectedLat = round7((hLoc.lat + sLoc.lat) / 2);
  const expectedLng = round7((hLoc.lng + sLoc.lng) / 2);
  assert.equal(danger.rendezvous.lat, expectedLat);
  assert.equal(danger.rendezvous.lng, expectedLng);

  // paused_danger reveals all live positions and the rendezvous as meetingPoint.
  const s1State = await s1.sock.waitForState((s) => s.phase === 'paused_danger');
  assert.equal(findPlayer(s1State, h1.user.id).lat, hLoc.lat);
  assert.equal(findPlayer(s1State, h1.user.id).lng, hLoc.lng);
  assert.equal(s1State.meetingPoint.lat, expectedLat);
  assert.equal(s1State.meetingPoint.lng, expectedLng);
  assert.equal(s1State.danger.active, true);
  const h1State = await h1.sock.waitForState((s) => s.phase === 'paused_danger');
  assert.equal(findPlayer(h1State, s1.user.id).lat, sLoc.lat);
  assert.equal(findPlayer(h1State, s1.user.id).lng, sLoc.lng);
  const gmState = await gm.sock.waitForState((s) => s.phase === 'paused_danger');
  assert.equal(findPlayer(gmState, h1.user.id).lat, hLoc.lat);
  assert.equal(findPlayer(gmState, s1.user.id).lat, sLoc.lat);
  assert.ok(gmState.events.some((e) => e.type === 'danger_injury' && e.audience === 'all'));

  // Pings frozen while paused.
  const pingsBefore = game.pings.length;
  ack = await h1.sock.emitAck('ping:send', { note: 'during pause' });
  assert.equal(ack.ok, false);
  assert.ok(/pause|suspend/i.test(ack.error));
  const hider = game.players[h1.user.id];
  const nextPingBefore = hider.nextPingAt;
  const boostExpiryBefore = boost.expiresAt;
  const boostSpawnedBefore = boost.spawnedAt;
  const nextBoostBefore = game.nextBoostAt;
  const hideEndsBefore = game.hideEndsAt;
  srv.manager.tick(pauseStart + 4000); // would have fired the 3s auto-ping if not frozen
  assert.equal(game.phase, 'paused_danger');
  assert.equal(game.pings.length, pingsBefore);
  assert.equal(hider.nextPingAt, nextPingBefore);
  assert.equal(boost.expiresAt, boostExpiryBefore);
  assert.equal(game.nextBoostAt, nextBoostBefore);

  // Resume is manager-only.
  ack = await h1.sock.emitAck('danger:resume');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);

  // Deterministic resume: 5s pause via manager time travel.
  const endEvt = s1.sock.waitFor('emergency:end', () => true, 3000);
  srv.manager.resumeDanger(game, gm.user.id, pauseStart + 5000);
  await endEvt;
  assert.equal(game.phase, 'active');
  assert.equal(game.danger, null);
  assert.equal(game.pausedFromPhase, null);
  assert.equal(game.pauseStartedAt, null);
  assert.equal(game.totalPausedMs, 5000);
  assert.equal(hider.nextPingAt, nextPingBefore + 5000);
  assert.equal(boost.expiresAt, boostExpiryBefore + 5000);
  assert.equal(boost.spawnedAt, boostSpawnedBefore + 5000);
  assert.equal(game.nextBoostAt, nextBoostBefore + 5000);
  assert.equal(game.hideEndsAt, hideEndsBefore); // was null in active
  assert.ok(game.events.some((e) => e.type === 'danger_resume' && e.audience === 'all'));
  await s1.sock.waitForState((s) => s.phase === 'active' && s.danger === null);

  // No ping fires at resume time; it fires at the shifted time.
  srv.manager.tick(pauseStart + 5000);
  assert.equal(game.pings.length, pingsBefore);
  srv.manager.tick(hider.nextPingAt);
  assert.equal(game.pings.length, pingsBefore + 1);
  assert.equal(game.pings.at(-1).reason, 'auto');
});

test('danger: pause during hiding shifts hideEndsAt/nextPingAt/nextBoostAt and freezes phase progression', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: {
      hideDurationSec: 30,
      pingIntervalSec: 3,
      boostsEnabled: true,
      boostIntervalSec: 30,
      boostTtlSec: 180,
    },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  assert.equal(game.phase, 'hiding');
  const hideEndsBefore = game.hideEndsAt;
  const nextPingBefore = game.players[h1.user.id].nextPingAt;
  const nextBoostBefore = game.nextBoostAt;
  assert.equal(nextPingBefore, hideEndsBefore + 3000);
  assert.equal(nextBoostBefore, hideEndsBefore + 10000);

  let ack = await s1.sock.emitAck('danger:trigger', { type: 'danger', message: 'pause during hiding' });
  assert.equal(ack.ok, true);
  await gm.sock.waitForState((s) => s.phase === 'paused_danger');
  const pauseStart = game.pauseStartedAt;
  assert.equal(game.pausedFromPhase, 'hiding');

  // Time travel far beyond hideEndsAt during pause: nothing advances.
  srv.manager.tick(hideEndsBefore + 1000);
  assert.equal(game.phase, 'paused_danger');
  assert.equal(game.hideEndsAt, hideEndsBefore);
  assert.equal(game.pings.length, 0);
  assert.equal(game.boosts.length, 0);

  // Resume after a 7s pause.
  srv.manager.resumeDanger(game, gm.user.id, pauseStart + 7000);
  assert.equal(game.phase, 'hiding');
  assert.equal(game.hideEndsAt, hideEndsBefore + 7000);
  assert.equal(game.players[h1.user.id].nextPingAt, nextPingBefore + 7000);
  assert.equal(game.nextBoostAt, nextBoostBefore + 7000);
  assert.equal(game.totalPausedMs, 7000);

  // Hiding ends at the shifted time and pings/boosts are rescheduled from active start.
  srv.manager.tick(game.hideEndsAt);
  assert.equal(game.phase, 'active');
  assert.equal(game.activeStartedAt, hideEndsBefore + 7000);
  assert.equal(game.players[h1.user.id].nextPingAt, game.activeStartedAt + 3000);
  assert.equal(game.nextBoostAt, game.activeStartedAt + 10000);
  await gm.sock.waitForState((s) => s.phase === 'active');
});

test('danger: rendezvous clamps to 92% of play area when located players are far outside; socket resume is manager-only', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const far = destination(TEST_CENTER.lat, TEST_CENTER.lng, 45, 5000);
  let ack = await h1.sock.emitAck('location:update', { lat: far.lat, lng: far.lng });
  assert.equal(ack.ok, true);
  assert.equal(ack.outsideArea, true);

  ack = await h1.sock.emitAck('danger:trigger', { type: 'danger', message: 'perdu' });
  assert.equal(ack.ok, true);
  const rendezvous = ack.danger.rendezvous;
  const dist = haversine(TEST_CENTER.lat, TEST_CENTER.lng, rendezvous.lat, rendezvous.lng);
  const maxR = 750 * 0.92; // 690 m
  assert.ok(Math.abs(dist - maxR) <= 2, `rendezvous should be clamped to ~${maxR}m, got ${dist}m`);
  assert.ok(dist <= maxR + 0.5);
  const gmState = await gm.sock.waitForState((s) => s.phase === 'paused_danger');
  assert.deepEqual(gmState.meetingPoint, rendezvous);
  assert.equal(gmState.danger.rendezvous.lat, rendezvous.lat);
  const hiderP = findPlayer(gmState, h1.user.id);
  assert.ok(Math.abs(hiderP.lat - round7(far.lat)) < 1e-6);
  assert.equal(hiderP.outsideArea, true);

  // Resume through sockets: non-manager refused, GM succeeds.
  ack = await h1.sock.emitAck('danger:resume');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  assert.equal(game.phase, 'paused_danger');
  ack = await gm.sock.emitAck('danger:resume');
  assert.equal(ack.ok, true);
  const active = await h1.sock.waitForState((s) => s.phase === 'active' && s.danger === null);
  assert.equal(active.danger, null);
  assert.equal(active.meetingPoint.lat, TEST_CENTER.lat);
  assert.equal(active.meetingPoint.lng, TEST_CENTER.lng);
  assert.ok(game.events.some((e) => e.type === 'danger_resume'));
});

test('end/reset: endGame winner validation and manager-only; reset restores roles and clears run state/history', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const { gameId, game, gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { tagRadiusMeters: 12, contestWindowSec: 10 },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522 });
  await s1.sock.emitAck('location:update', { lat: 48.85663, lng: 2.3522 });
  let ack = await s1.sock.emitAck('tag:attempt', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  assert.equal(game.players[h1.user.id].role, 'seeker');
  assert.equal(game.players[h1.user.id].startingRole, 'hider');

  // Only manager can end.
  ack = await h1.sock.emitAck('game:end', { winner: 'hiders' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await s1.sock.emitAck('game:end', { winner: 'hiders' });
  assert.equal(ack.ok, false);

  // Invalid winner falls back to draw.
  ack = await gm.sock.emitAck('game:end', { winner: 'aliens', message: 'Weird winner' });
  assert.equal(ack.ok, true);
  let ended = await h1.sock.waitForState((s) => s.phase === 'ended');
  assert.equal(ended.winner, 'draw');
  assert.equal(ended.endReason, 'gm_end');
  assert.equal(ended.endMessage, 'Weird winner');
  assert.ok(ended.endedAt > 0);
  assert.equal(game.players[h1.user.id].role, 'seeker');
  assert.equal(game.players[h1.user.id].startingRole, 'hider');

  // Reset is manager-only.
  ack = await h1.sock.emitAck('game:reset');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await gm.sock.emitAck('game:reset');
  assert.equal(ack.ok, true);
  let lobby = await h1.sock.waitForState((s) => s.phase === 'lobby');
  assert.equal(lobby.me.role, 'hider');
  assert.equal(lobby.me.startingRole, 'hider');
  assert.equal(lobby.winner, null);
  assert.equal(lobby.endReason, null);
  assert.equal(lobby.endMessage, null);
  assert.equal(lobby.endedAt, null);
  assert.equal(lobby.danger, null);
  assert.deepEqual(lobby.pings, []);
  assert.deepEqual(lobby.boosts, []);
  assert.deepEqual(lobby.tags, []);
  assert.equal(findPlayer(lobby, h1.user.id).role, 'hider');
  assert.equal(findPlayer(lobby, s1.user.id).role, 'seeker');
  assert.equal(findPlayer(lobby, gm.user.id).role, 'gm');
  assert.ok(lobby.events.some((e) => e.type === 'rematch'));

  const row = srv.db.prepare('SELECT ended_at FROM games WHERE id = ?').get(gameId);
  assert.equal(row.ended_at, null);
  const hist = await api(baseUrl, '/api/games/history', { token: h1.token });
  assert.equal(hist.status, 200);
  assert.equal(hist.data.games.some((g) => g.id === gameId), false);
  const detail = await api(baseUrl, `/api/games/history/${gameId}`, { token: h1.token });
  assert.equal(detail.status, 404);
});

test('history: ending while paused records pause-adjusted duration, trails, stats, winner and endMessage; reset removes it', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const { gameId, game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;
  const outsider = await register(baseUrl, 'outsider');

  await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng });
  const moved = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 20);
  let ack = await h1.sock.emitAck('location:update', { lat: moved.lat, lng: moved.lng });
  assert.equal(ack.ok, true);
  const sLoc = { lat: 48.8569, lng: 2.3524 };
  await s1.sock.emitAck('location:update', sLoc);
  ack = await h1.sock.emitAck('ping:send', { note: 'p1' });
  assert.equal(ack.ok, true);
  const pingId = ack.ping.id;
  assert.equal(game.players[h1.user.id].trail.length >= 2, true);
  assert.ok(game.players[h1.user.id].trailDistanceMeters >= 19);

  // Trigger danger, then end while paused with a deterministic 2s pause duration.
  ack = await s1.sock.emitAck('danger:trigger', { type: 'danger', message: 'stop' });
  assert.equal(ack.ok, true);
  await gm.sock.waitForState((s) => s.phase === 'paused_danger');
  const pauseStart = game.pauseStartedAt;
  const startedAt = game.startedAt;
  srv.manager.endGame(game, gm.user.id, { winner: 'seekers', reason: 'danger_stop', message: 'Safety stop' }, pauseStart + 2000);
  assert.equal(game.phase, 'ended');
  assert.equal(game.winner, 'seekers');
  assert.equal(game.endReason, 'danger_stop');
  assert.equal(game.endMessage, 'Safety stop');
  assert.equal(game.totalPausedMs, 2000);
  assert.equal(game.danger, null);
  assert.equal(game.pausedFromPhase, null);
  assert.equal(game.pauseStartedAt, null);
  assert.equal(game.endedAt, pauseStart + 2000);
  assert.ok(game.events.some((e) => e.type === 'game_end' && e.message.includes('Safety stop')));

  const endedState = await gm.sock.waitForState((s) => s.phase === 'ended');
  assert.equal(endedState.winner, 'seekers');
  assert.equal(endedState.endReason, 'danger_stop');
  assert.equal(endedState.endMessage, 'Safety stop');

  // History for a player includes trails for all players, stats, winner, endMessage, duration.
  let res = await api(baseUrl, '/api/games/history', { token: h1.token });
  assert.equal(res.status, 200);
  const entry = res.data.games.find((g) => g.id === gameId);
  assert.ok(entry, 'ended game should be listed in history');
  assert.equal(entry.winner, 'seekers');
  assert.equal(entry.endReason, 'danger_stop');
  assert.equal(entry.endMessage, 'Safety stop');
  assert.equal(entry.durationMs, pauseStart - startedAt);
  assert.equal(entry.playerCount, 3);
  assert.equal(entry.players.length, 3);
  for (const p of entry.players) {
    assert.ok(Array.isArray(p.trail), `history player ${p.username} should include a trail array`);
    assert.ok(p.stats);
  }
  const hEntry = entry.players.find((p) => p.id === h1.user.id);
  assert.ok(hEntry.trail.length >= 2);
  assert.ok(Math.abs(hEntry.trail.at(-1).lat - round7(moved.lat)) < 1e-6);
  assert.ok(hEntry.trailDistanceMeters >= 19);
  assert.equal(hEntry.stats.pingsSent, 1);
  assert.equal(hEntry.stats.tagsMade, 0);
  assert.equal(hEntry.stats.boostsCollected, 0);
  const sEntry = entry.players.find((p) => p.id === s1.user.id);
  assert.ok(sEntry.trail.length >= 1);
  assert.equal(entry.pingsCount, 1);
  assert.equal(entry.pings.length, 1);
  assert.equal(entry.pings[0].id, pingId);
  assert.equal(entry.pings[0].note, 'p1');
  assert.equal(entry.me.role, 'hider');
  assert.equal(entry.me.stats.pingsSent, 1);
  assert.equal(entry.tags.length, 0);

  res = await api(baseUrl, `/api/games/history/${gameId}`, { token: h1.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.game.id, gameId);
  assert.equal(res.data.game.winner, 'seekers');
  assert.equal(res.data.game.players.length, 3);
  res = await api(baseUrl, `/api/games/history/${gameId}`, { token: outsider.token });
  assert.equal(res.status, 404);

  // Reset removes it from history and clears ended_at.
  ack = await gm.sock.emitAck('game:reset');
  assert.equal(ack.ok, true);
  await h1.sock.waitForState((s) => s.phase === 'lobby' && s.endedAt === null);
  res = await api(baseUrl, '/api/games/history', { token: h1.token });
  assert.equal(res.data.games.some((g) => g.id === gameId), false);
  res = await api(baseUrl, `/api/games/history/${gameId}`, { token: h1.token });
  assert.equal(res.status, 404);
  assert.equal(srv.db.prepare('SELECT ended_at FROM games WHERE id = ?').get(gameId).ended_at, null);
});

test('persistence: active game survives server restart and players can reconnect', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'manhunt-test-'));
  const srv1 = await startTestServer({ dataDir });
  t.after(() => srv1.close());
  const { gameId, code, gm, hiders } = await startStandardGame(srv1, {
    hiders: 1,
    seekers: 1,
    settings: {
      pingIntervalSec: 45,
      pingMode: 'imprecise',
      hideDurationSec: 0,
      playArea: { centerLat: TEST_CENTER.lat, centerLng: TEST_CENTER.lng, radiusMeters: 600 },
    },
  });
  const [h1] = hiders;
  await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng });
  const pingAck = await h1.sock.emitAck('ping:send', { note: 'persist me' });
  assert.equal(pingAck.ok, true);
  assert.equal(srv1.manager.getGame(gameId).phase, 'active');
  await srv1.close();

  // Restart on the same dataDir.
  const srv2 = await startTestServer({ dataDir });
  t.after(() => srv2.close());
  const loaded = srv2.manager.getGame(gameId);
  assert.ok(loaded, 'active game should be reloaded from disk');
  assert.equal(loaded.phase, 'active');
  assert.equal(loaded.players[gm.user.id].role, 'gm');
  assert.equal(loaded.players[h1.user.id].role, 'hider');
  assert.equal(loaded.settings.playArea.radiusMeters, 600);
  assert.equal(loaded.pings.length, 1);
  assert.equal(loaded.pings[0].note, 'persist me');

  // Login again on the new server (same DB).
  const login = async (username) => {
    const r = await api(srv2.baseUrl, '/api/auth/login', { method: 'POST', body: { username, password: 'password123' } });
    assert.equal(r.status, 200);
    return r.data;
  };
  const gm2 = await login('gm1');
  const h12 = await login('hider1');

  const gmSock = await connectSocket(srv2.baseUrl, gm2.token);
  let ack = await gmSock.emitAck('game:join', { gameId });
  assert.equal(ack.ok, true);
  assert.equal(ack.gameId, gameId);
  assert.equal(ack.state.phase, 'active');
  assert.equal(ack.state.me.role, 'gm');
  assert.equal(ack.state.pings.length, 1);
  assert.equal(ack.state.pings[0].note, 'persist me');
  assert.equal(ack.state.settings.playArea.radiusMeters, 600);

  const hSock = await connectSocket(srv2.baseUrl, h12.token);
  ack = await hSock.emitAck('game:join', { code });
  assert.equal(ack.ok, true);
  assert.equal(ack.gameId, gameId);
  assert.equal(ack.state.me.role, 'hider');
  assert.equal(typeof ack.state.me.nextPingAt, 'number');
  assert.equal(findPlayer(ack.state, gm2.user.id).connected, true);
  const gmState = await gmSock.waitForState((s) => findPlayer(s, h12.user.id)?.connected === true);
  assert.equal(findPlayer(gmState, h12.user.id).connected, true);

  // Location updates still work after reconnect.
  ack = await hSock.emitAck('location:update', { lat: 48.8567, lng: 2.3523 });
  assert.equal(ack.ok, true);
  const moved = await gmSock.waitForState((s) => findPlayer(s, h12.user.id).lat === 48.8567);
  assert.equal(findPlayer(moved, h12.user.id).lng, 2.3523);
});
