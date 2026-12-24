import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, api, register, connectSocket, startStandardGame } from './helpers.js';

test('lobby: REST create with custom settings, socket join by code, roles and settings authorization', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const gm = await register(baseUrl, 'gm1');
  const hider = await register(baseUrl, 'hider1');
  const seeker = await register(baseUrl, 'seeker1');

  const settings = {
    pingMode: 'imprecise',
    pingIntervalSec: 5,
    pingRadiusMeters: 120,
    hideDurationSec: 0,
    boostsEnabled: false,
    playArea: { centerLat: 45.764, centerLng: 4.8357, radiusMeters: 500 },
    hub: { lat: 45.764, lng: 4.8357, label: 'Départ' },
    meetingPoint: { lat: 45.765, lng: 4.8357, label: 'Rassemblement' },
  };
  let res = await api(baseUrl, '/api/games', { method: 'POST', token: gm.token, body: { name: 'Lyon Hunt', role: 'gm', settings } });
  assert.equal(res.status, 201);
  const { gameId, code, state } = res.data;
  assert.ok(gameId);
  assert.match(code, /^[A-Z0-9]{6,7}$/);
  assert.equal(state.phase, 'lobby');
  assert.equal(state.me.role, 'gm');
  assert.equal(state.me.canManage, true);
  assert.equal(state.settings.pingIntervalSec, 5);
  assert.equal(state.settings.pingRadiusMeters, 120);
  assert.equal(state.settings.hideDurationSec, 0);
  assert.deepEqual(state.settings.playArea, { centerLat: 45.764, centerLng: 4.8357, radiusMeters: 500 });
  assert.equal(state.settings.hub.lat, 45.764);
  assert.equal(state.settings.hub.label, 'Départ');
  assert.equal(state.settings.meetingPoint.lat, 45.765);
  assert.equal(state.settings.meetingPoint.label, 'Rassemblement');

  const gmSock = await connectSocket(baseUrl, gm.token);
  const hiderSock = await connectSocket(baseUrl, hider.token);
  const seekerSock = await connectSocket(baseUrl, seeker.token);

  let ack = await gmSock.emitAck('game:join', { code });
  assert.equal(ack.ok, true);
  assert.equal(ack.gameId, gameId);
  assert.equal(ack.state.me.role, 'gm');

  ack = await hiderSock.emitAck('game:join', { code: code.toLowerCase(), role: 'hider' });
  assert.equal(ack.ok, true);
  assert.equal(ack.state.me.role, 'hider');
  ack = await seekerSock.emitAck('game:join', { code, role: 'seeker' });
  assert.equal(ack.ok, true);
  assert.equal(ack.state.me.role, 'seeker');

  const gmState = await gmSock.waitForState((s) => s.players.length === 3);
  const byRole = Object.fromEntries(gmState.players.map((p) => [p.id, p.role]));
  assert.equal(byRole[gm.user.id], 'gm');
  assert.equal(byRole[hider.user.id], 'hider');
  assert.equal(byRole[seeker.user.id], 'seeker');

  // Lobby role switch (hider <-> seeker), GM role locked.
  ack = await hiderSock.emitAck('lobby:setRole', { role: 'seeker' });
  assert.equal(ack.ok, true);
  assert.equal(ack.role, 'seeker');
  ack = await hiderSock.emitAck('lobby:setRole', { role: 'hider' });
  assert.equal(ack.ok, true);
  ack = await gmSock.emitAck('lobby:setRole', { role: 'hider' });
  assert.equal(ack.ok, false);
  ack = await hiderSock.emitAck('lobby:setRole', { role: 'gm' });
  assert.equal(ack.ok, false);

  // Settings authorization and clamping.
  ack = await hiderSock.emitAck('lobby:updateSettings', { settings: { pingMode: 'precise' } });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await seekerSock.emitAck('lobby:updateSettings', { pingMode: 'precise' });
  assert.equal(ack.ok, false);
  ack = await gmSock.emitAck('lobby:updateSettings', { settings: { pingMode: 'precise', pingIntervalSec: 1, pingRadiusMeters: 5 } });
  assert.equal(ack.ok, true);
  assert.equal(ack.settings.pingMode, 'precise');
  assert.equal(ack.settings.pingIntervalSec, 3);
  assert.equal(ack.settings.pingRadiusMeters, 10);
  await hiderSock.waitForState((s) => s.settings.pingMode === 'precise' && s.settings.pingIntervalSec === 3);
});

test('lobby: start validation requires hider and seeker, non-manager cannot start or change role after start', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const gm = await register(baseUrl, 'gm1');
  const hider = await register(baseUrl, 'hider1');
  const seeker = await register(baseUrl, 'seeker1');
  const settings = { hideDurationSec: 0, pingIntervalSec: 600, boostsEnabled: false, noCamping: false, loopShrink: false, heightLimitEnabled: false };

  let res = await api(baseUrl, '/api/games', { method: 'POST', token: gm.token, body: { name: 'Start', role: 'gm', settings } });
  assert.equal(res.status, 201);
  const { gameId, code } = res.data;

  const gmSock = await connectSocket(baseUrl, gm.token);
  const hiderSock = await connectSocket(baseUrl, hider.token);
  const seekerSock = await connectSocket(baseUrl, seeker.token);
  assert.equal((await gmSock.emitAck('game:join', { code })).ok, true);

  // No players at all.
  let ack = await gmSock.emitAck('game:start');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /cacheur/);

  // Only hider present.
  await hiderSock.emitAck('game:join', { code, role: 'hider' });
  ack = await gmSock.emitAck('game:start');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /chasseur/);

  // Non-manager cannot start even once roles are valid.
  await seekerSock.emitAck('game:join', { code, role: 'seeker' });
  ack = await hiderSock.emitAck('game:start');
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);

  ack = await gmSock.emitAck('game:start');
  assert.equal(ack.ok, true);
  const active = await hiderSock.waitForState((s) => s.phase === 'active');
  assert.equal(active.phase, 'active');
  assert.equal(active.startedAt > 0, true);
  assert.equal(active.hideEndsAt, null);
  assert.equal(active.me.role, 'hider');
  assert.equal(active.me.startingRole, 'hider');
  assert.equal(active.me.canManage, false);
  assert.equal(typeof active.me.nextPingAt, 'number');
  const gmState = await gmSock.waitForState((s) => s.phase === 'active');
  assert.equal(gmState.me.canManage, true);
  assert.equal(gmState.players.find((p) => p.id === seeker.user.id).role, 'seeker');

  // Role changes locked once started.
  ack = await hiderSock.emitAck('lobby:setRole', { role: 'seeker' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /salon/);

  // Game state exists in manager under expected id.
  assert.equal(srv.manager.getGame(gameId).phase, 'active');
});

test('lobby (suspected bug): omitted hub/meetingPoint should follow custom playArea center', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const host = await register(baseUrl, 'host');
  const hider = await register(baseUrl, 'hider1');
  const lyon = { centerLat: 45.764, centerLng: 4.8357, radiusMeters: 500 };

  // Host starts as seeker (still manager since there is no GM) and configures a custom play area
  // without explicitly sending hub/meetingPoint.
  const res = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: host.token,
    body: {
      name: 'Lyon',
      role: 'seeker',
      settings: { playArea: lyon, hideDurationSec: 0, pingIntervalSec: 600, boostsEnabled: false },
    },
  });
  assert.equal(res.status, 201);
  const { gameId, code, state } = res.data;
  assert.deepEqual(state.settings.playArea, lyon);
  assert.equal(state.settings.hub.lat, lyon.centerLat, 'hub.lat should default to playArea.centerLat');
  assert.equal(state.settings.hub.lng, lyon.centerLng, 'hub.lng should default to playArea.centerLng');
  assert.equal(state.settings.meetingPoint.lat, lyon.centerLat, 'meetingPoint.lat should default to playArea.centerLat');
  assert.equal(state.settings.meetingPoint.lng, lyon.centerLng, 'meetingPoint.lng should default to playArea.centerLng');

  const hostSock = await connectSocket(baseUrl, host.token);
  const hiderSock = await connectSocket(baseUrl, hider.token);
  await hostSock.emitAck('game:join', { code });
  await hiderSock.emitAck('game:join', { code, role: 'hider' });
  const ack = await hostSock.emitAck('game:start');
  assert.equal(ack.ok, true);
  const active = await hiderSock.waitForState((s) => s.phase === 'active');
  assert.equal(active.settings.hub.lat, lyon.centerLat);
  assert.equal(active.settings.meetingPoint.lat, lyon.centerLat);
  assert.equal(active.settings.playArea.centerLat, lyon.centerLat);
  assert.equal(srv.manager.getGame(gameId).settings.hub.lat, lyon.centerLat);
});

test('state privacy: live positions tailored per role, GM visible to all, same-role teammates see each other', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 2, seekers: 2 });
  const [h1, h2] = hiders;
  const [s1, s2] = seekers;

  const locs = {
    gm: { lat: 48.85658, lng: 2.35218, altitude: 2 },
    h1: { lat: 48.85661, lng: 2.35221, altitude: 2 },
    h2: { lat: 48.85672, lng: 2.35235, altitude: 2 },
    s1: { lat: 48.85701, lng: 2.35255, altitude: 2 },
    s2: { lat: 48.85695, lng: 2.3527, altitude: 2 },
  };
  const sockByKey = { gm: gm.sock, h1: h1.sock, h2: h2.sock, s1: s1.sock, s2: s2.sock };
  for (const [key, sock] of Object.entries(sockByKey)) {
    const ack = await sock.emitAck('location:update', locs[key]);
    assert.equal(ack.ok, true);
    assert.equal(ack.outsideArea, false);
  }

  const idByKey = { gm: gm.user.id, h1: h1.user.id, h2: h2.user.id, s1: s1.user.id, s2: s2.user.id };
  const player = (state, key) => state.players.find((p) => p.id === idByKey[key]);

  // GM sees everyone live.
  const gmState = await gm.sock.waitForState((st) => ['gm', 'h1', 'h2', 's1', 's2'].every((k) => player(st, k)?.lat != null));
  for (const key of ['gm', 'h1', 'h2', 's1', 's2']) {
    assert.equal(player(gmState, key).lat, locs[key].lat);
    assert.equal(player(gmState, key).lng, locs[key].lng);
  }

  // Hider1 sees self, teammate hider2 and the GM live, but never seekers.
  const h1State = await h1.sock.waitForState((st) => player(st, 'h2')?.lat != null && player(st, 'gm')?.lat != null);
  assert.equal(player(h1State, 'h1').lat, locs.h1.lat);
  assert.equal(player(h1State, 'h2').lat, locs.h2.lat);
  assert.equal(player(h1State, 'h2').lng, locs.h2.lng);
  assert.equal(player(h1State, 'gm').lat, locs.gm.lat);
  assert.equal(player(h1State, 'gm').lng, locs.gm.lng);
  assert.equal(player(h1State, 's1').lat, undefined);
  assert.equal(player(h1State, 's1').lng, undefined);
  assert.equal('lat' in player(h1State, 's1'), false);
  assert.equal('lng' in player(h1State, 's1'), false);
  assert.equal('altitude' in player(h1State, 's1'), false);
  assert.equal('updatedAt' in player(h1State, 's1'), false);
  assert.equal('lat' in player(h1State, 's2'), false);
  assert.equal(player(h1State, 's1').role, 'seeker');
  assert.ok(player(h1State, 's1').stats);

  // Seeker1 sees self, teammate seeker2 and GM live, but hiders only have profile/stats.
  const s1State = await s1.sock.waitForState((st) => player(st, 's2')?.lat != null && player(st, 'gm')?.lat != null);
  assert.equal(player(s1State, 's1').lat, locs.s1.lat);
  assert.equal(player(s1State, 's2').lat, locs.s2.lat);
  assert.equal(player(s1State, 's2').lng, locs.s2.lng);
  assert.equal(player(s1State, 'gm').lat, locs.gm.lat);
  for (const hk of ['h1', 'h2']) {
    const hp = player(s1State, hk);
    assert.equal('lat' in hp, false, `seeker must not receive ${hk}.lat`);
    assert.equal('lng' in hp, false, `seeker must not receive ${hk}.lng`);
    assert.equal('altitude' in hp, false);
    assert.equal('heading' in hp, false);
    assert.equal('speed' in hp, false);
    assert.equal('updatedAt' in hp, false);
    assert.equal(hp.role, 'hider');
    assert.ok(hp.displayName);
    assert.ok(hp.stats);
  }

  // Seeker2 sanity: sees seeker1 live, not hider1.
  const s2State = await s2.sock.waitForState((st) => player(st, 's1')?.lat != null && player(st, 'gm')?.lat != null);
  assert.equal(player(s2State, 's1').lat, locs.s1.lat);
  assert.equal('lat' in player(s2State, 'h1'), false);
  // No hider live leak in trails either.
  assert.equal(Object.keys(h1State.trails).includes(idByKey.s1), false);
  assert.equal(Object.keys(h1State.trails).includes(idByKey.s2), false);
  assert.equal(Object.keys(s1State.trails).includes(idByKey.h1), false);
  assert.ok(Array.isArray(h1State.trails[idByKey.h1]));
  assert.ok(Array.isArray(h1State.trails[idByKey.h2]));
});

test('ping visibility: hiders only see their own pings, seekers/GM see all; ended reveals all positions and pings', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 2, seekers: 1 });
  const [h1, h2] = hiders;
  const [s1] = seekers;
  const h1Loc = { lat: 48.85662, lng: 2.35222 };
  const h2Loc = { lat: 48.85675, lng: 2.3524 };
  const s1Loc = { lat: 48.857, lng: 2.3526 };
  await h1.sock.emitAck('location:update', h1Loc);
  await h2.sock.emitAck('location:update', h2Loc);
  await s1.sock.emitAck('location:update', s1Loc);

  const ack1 = await h1.sock.emitAck('ping:send', { note: 'from hider1' });
  assert.equal(ack1.ok, true);
  const ack2 = await h2.sock.emitAck('ping:send', { note: 'from hider2' });
  assert.equal(ack2.ok, true);

  const gmState = await gm.sock.waitForState((s) => s.pings.length === 2);
  assert.deepEqual(gmState.pings.map((p) => p.playerId).sort(), [h1.user.id, h2.user.id].sort());
  const s1State = await s1.sock.waitForState((s) => s.pings.length === 2);
  assert.equal(s1State.pings.length, 2);

  const h1State = await h1.sock.waitForState((s) => s.pings.length === 1 && s.pings[0].note === 'from hider1');
  assert.equal(h1State.pings.length, 1);
  assert.equal(h1State.pings[0].playerId, h1.user.id);
  // Hider1 still cannot see seeker live position while active.
  assert.equal('lat' in h1State.players.find((p) => p.id === s1.user.id), false);
  const h2State = await h2.sock.waitForState((s) => s.pings.length === 1 && s.pings[0].note === 'from hider2');
  assert.equal(h2State.pings.length, 1);
  assert.equal(h2State.pings[0].playerId, h2.user.id);

  // Keep hider states clean of the other ping after a little while (no delayed leak).
  const ackEnd = await gm.sock.emitAck('game:end', { winner: 'hiders', message: 'done' });
  assert.equal(ackEnd.ok, true);
  const ended = await h1.sock.waitForState((s) => s.phase === 'ended');
  assert.equal(ended.winner, 'hiders');
  assert.equal(ended.endMessage, 'done');
  assert.equal(ended.pings.length, 2);
  // Ended reveals all positions to everyone.
  const s1p = ended.players.find((p) => p.id === s1.user.id);
  assert.equal(s1p.lat, s1Loc.lat);
  assert.equal(s1p.lng, s1Loc.lng);
  const h2p = ended.players.find((p) => p.id === h2.user.id);
  assert.equal(h2p.lat, h2Loc.lat);
  const s1Ended = await s1.sock.waitForState((s) => s.phase === 'ended');
  const h1p = s1Ended.players.find((p) => p.id === h1.user.id);
  assert.equal(h1p.lat, h1Loc.lat);
  assert.equal(s1Ended.pings.length, 2);
  assert.ok(game);
});
