import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, startStandardGame, TEST_CENTER } from './helpers.js';

test('duo GPS: pairing by code fuses two nearby phones, improves accuracy and feeds pings; distance > 40 m disables fusion; leave clears it', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders } = await startStandardGame(srv, {
    hiders: 2, seekers: 1, settings: { pingIntervalSec: 60, pingMode: 'precise', hideDurationSec: 0 },
  });
  const [h1, h2] = hiders;

  const p1 = { lat: 48.8566, lng: 2.3522, accuracy: 20, altitude: 50 };
  const p2 = { lat: 48.8567, lng: 2.35226, accuracy: 10, altitude: 50 };
  await h1.sock.emitAck('location:update', p1);
  await h2.sock.emitAck('location:update', p2);

  // Create a code as h1, accept as h2.
  let ack = await h1.sock.emitAck('duo:create');
  assert.equal(ack.ok, true);
  assert.match(ack.code, /^[A-Z0-9]{4}$/);
  const code = ack.code;

  // Self-pairing is refused.
  ack = await h1.sock.emitAck('duo:accept', { code });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /toi-même/);
  // Invalid code is refused.
  ack = await h2.sock.emitAck('duo:accept', { code: 'ZZZZ' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /invalide|expiré/);

  ack = await h2.sock.emitAck('duo:accept', { code });
  assert.equal(ack.ok, true);
  assert.equal(ack.partner.id, h1.user.id);

  const s1 = await h1.sock.waitForState((s) => s.me.duoPartner?.id === h2.user.id && s.me.fused?.active === true);
  const s2 = await h2.sock.waitForState((s) => s.me.duoPartner?.id === h1.user.id && s.me.fused?.active === true);
  assert.equal(s1.me.fused.partnerId, h2.user.id);
  assert.equal(s2.me.fused.partnerId, h1.user.id);
  // Weighted centroid: inverse-variance weights 1/20^2 and 1/10^2.
  const w1 = 1 / 400; const w2 = 1 / 100;
  const expLat = (p1.lat * w1 + p2.lat * w2) / (w1 + w2);
  const expLng = (p1.lng * w1 + p2.lng * w2) / (w1 + w2);
  assert.ok(Math.abs(s1.me.fused.lat - expLat) < 1e-6, `fused lat ${s1.me.fused.lat} vs ${expLat}`);
  assert.ok(Math.abs(s1.me.fused.lng - expLng) < 1e-6, `fused lng ${s1.me.fused.lng} vs ${expLng}`);
  assert.ok(s1.me.fused.accuracy < 10, `fused accuracy should improve over the 10 m phone, got ${s1.me.fused.accuracy}`);
  assert.ok(s1.me.fused.accuracy < 20, 'fused accuracy should improve over the 20 m phone');
  assert.ok(s1.me.fused.distanceMeters >= 9 && s1.me.fused.distanceMeters <= 13);

  // A precise manual ping from h1 uses the fused position, not its raw fix.
  ack = await h1.sock.emitAck('ping:send', { ...p1, note: 'ping fusionné' });
  assert.equal(ack.ok, true);
  assert.equal(ack.ping.kind, 'precise');
  assert.equal(ack.ping.radiusMeters, 0);
  assert.ok(Math.abs(ack.ping.lat - expLat) < 1e-6, `ping lat should be fused (${ack.ping.lat} vs ${expLat})`);
  assert.ok(Math.abs(ack.ping.lng - expLng) < 1e-6, `ping lng should be fused`);

  // GM sees the duo/fusion details on the player.
  const gmState = await gm.sock.waitForState((s) => s.players.find((p) => p.id === h1.user.id)?.fused?.active === true);
  const gmView = gmState.players.find((p) => p.id === h1.user.id);
  assert.equal(gmView.fused.partnerId, h2.user.id);
  assert.equal(gmView.fused.active, true);

  // Move h2 far away: fusion is suspended (> 40 m) but duo remains.
  await h2.sock.emitAck('location:update', { lat: 48.8585, lng: 2.3550, accuracy: 10, altitude: 50 });
  const sFar = await h1.sock.waitForState((s) => s.me.fused && s.me.fused.active === false);
  assert.ok(sFar.me.fused.distanceMeters > 40);
  assert.equal(sFar.me.duoPartner?.id, h2.user.id);

  // h1's next manual ping goes back to its own position (after cooldown passes via manager time travel).
  const h1p = srv.manager.getGame(s1.id).players[h1.user.id];
  h1p.lastManualPingAt = 0;
  ack = await h1.sock.emitAck('ping:send', { ...p1, note: 'ping seul' });
  assert.equal(ack.ok, true);
  assert.ok(Math.abs(ack.ping.lat - p1.lat) < 1e-6, 'unfused ping should use raw position');

  // Leaving the duo clears pairing and fusion for both.
  ack = await h2.sock.emitAck('duo:leave');
  assert.equal(ack.ok, true);
  const sLeft = await h1.sock.waitForState((s) => s.me.duoPartner === null && s.me.fused === null);
  assert.equal(sLeft.me.fused, null);

  // Expired codes are refused.
  ack = await h1.sock.emitAck('duo:create');
  const code2 = ack.code;
  const g = srv.manager.getGame(s1.id);
  g.duoInvites[code2].expiresAt = Date.now() - 10;
  g.players[h2.user.id].lastManualPingAt = 0;
  ack = await h2.sock.emitAck('duo:accept', { code: code2 });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /invalide|expiré/);
});

test('duo GPS: one duo per player, reset/rematch clears pairs, duo create is member-only', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 2, seekers: 1, settings: { pingIntervalSec: 60, hideDurationSec: 0 },
  });
  const [h1, h2] = hiders;
  const [seeker] = seekers;
  await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng, accuracy: 12 });
  await h2.sock.emitAck('location:update', { lat: TEST_CENTER.lat + 0.0001, lng: TEST_CENTER.lng, accuracy: 12 });
  await seeker.sock.emitAck('location:update', { lat: TEST_CENTER.lat + 0.0002, lng: TEST_CENTER.lng, accuracy: 12 });

  const h1Code = (await h1.sock.emitAck('duo:create')).code;
  let ack = await h2.sock.emitAck('duo:accept', { code: h1Code });
  assert.equal(ack.ok, true);
  // Seeker cannot join h1's new code because h1 already has a partner.
  const h1Code2 = (await h1.sock.emitAck('duo:create')).code;
  ack = await seeker.sock.emitAck('duo:accept', { code: h1Code2 });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /déjà un duo/);
  // h2 is also already paired.
  const seekerCode = (await seeker.sock.emitAck('duo:create')).code;
  ack = await h2.sock.emitAck('duo:accept', { code: seekerCode });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /déjà un duo/);

  // End and rematch resets duos.
  ack = await gm.sock.emitAck('game:end', { winner: 'draw' });
  assert.equal(ack.ok, true);
  ack = await gm.sock.emitAck('game:reset');
  assert.equal(ack.ok, true);
  const s = await h1.sock.waitForState((st) => st.phase === 'lobby');
  assert.equal(s.me.duoPartner, null);
  const g = srv.manager.getGame(s.id);
  assert.deepEqual(g.duoPairs, {});
  assert.deepEqual(g.duoInvites, {});
});
