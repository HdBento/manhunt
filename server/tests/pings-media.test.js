import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer, api, register, startStandardGame, TEST_CENTER } from './helpers.js';
import { haversine } from '../utils.js';

function photoForm(bytes, { kind = 'photo', pingId, filename = 'evidence.jpg', type = 'image/jpeg' } = {}) {
  const form = new FormData();
  if (kind !== null) form.append('kind', kind);
  if (pingId) form.append('pingId', pingId);
  form.append('file', new Blob([bytes], { type }), filename);
  return form;
}

test('pings: manual ping requires note/photo, enforces cooldown and role, imprecise mode jitters with radius > 0, force ping is manager-only', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;
  const real = { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng };
  await h1.sock.emitAck('location:update', real);
  await s1.sock.emitAck('location:update', { lat: 48.85695, lng: 2.35235 });

  // Only hiders can send manual pings.
  let ack = await s1.sock.emitAck('ping:send', { note: 'seeker ping' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /cacheurs/);

  // Note or photo is required.
  ack = await h1.sock.emitAck('ping:send', {});
  assert.equal(ack.ok, false);
  assert.match(ack.error, /note ou une photo/);
  ack = await h1.sock.emitAck('ping:send', { note: '   ' });
  assert.equal(ack.ok, false);

  // Valid manual ping.
  ack = await h1.sock.emitAck('ping:send', { note: 'hello world' });
  assert.equal(ack.ok, true);
  const ping = ack.ping;
  assert.equal(ping.playerId, h1.user.id);
  assert.equal(ping.kind, 'imprecise');
  assert.equal(ping.radiusMeters, 80);
  assert.equal(ping.reason, 'manual');
  assert.equal(ping.note, 'hello world');
  assert.equal(ping.photoMediaId, null);
  const offset = haversine(real.lat, real.lng, ping.lat, ping.lng);
  assert.ok(offset > 0, 'imprecise ping center should be jittered');
  assert.ok(offset <= 80 * 0.35 + 0.5, `jitter ${offset}m should stay within radius * 0.35`);

  // Immediate second manual ping hits the 4s cooldown.
  ack = await h1.sock.emitAck('ping:send', { note: 'again' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /recharge/);

  // Force ping is manager-only and only targets hiders.
  ack = await h1.sock.emitAck('ping:force', {});
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Game Master/);
  ack = await s1.sock.emitAck('ping:force', {});
  assert.equal(ack.ok, false);
  ack = await gm.sock.emitAck('ping:force', { targetUserId: s1.user.id });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /cacheur/);
  ack = await gm.sock.emitAck('ping:force', {});
  assert.equal(ack.ok, true);
  assert.equal(ack.pings.length, 1);
  assert.equal(ack.pings[0].reason, 'forced');
  assert.equal(ack.pings[0].playerId, h1.user.id);
  assert.equal(ack.pings[0].radiusMeters, 80);
  ack = await gm.sock.emitAck('ping:force', { targetUserId: h1.user.id });
  assert.equal(ack.ok, true);
  assert.equal(ack.pings.length, 1);

  const gmState = await gm.sock.waitForState((s) => s.pings.length === 3);
  assert.deepEqual(gmState.pings.map((p) => p.reason).sort(), ['forced', 'forced', 'manual']);
  const h1State = await h1.sock.waitForState((s) => s.pings.length === 3);
  assert.ok(h1State.pings.every((p) => p.playerId === h1.user.id));
  assert.equal(game.pings.length, 3);
});

test('pings: precise mode produces radius 0 and exact coordinates', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { pingMode: 'precise', pingRadiusMeters: 80 },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', { lat: 48.85661, lng: 2.35223 });
  await s1.sock.emitAck('location:update', { lat: 48.8569, lng: 2.3523 });

  const active = await h1.sock.waitForState((s) => s.phase === 'active');
  assert.equal(active.me.pingRadiusNow, 0);

  let ack = await h1.sock.emitAck('ping:send', { note: 'exact' });
  assert.equal(ack.ok, true);
  assert.equal(ack.ping.kind, 'precise');
  assert.equal(ack.ping.radiusMeters, 0);
  assert.equal(ack.ping.lat, 48.85661);
  assert.equal(ack.ping.lng, 2.35223);

  ack = await gm.sock.emitAck('ping:force', {});
  assert.equal(ack.ok, true);
  assert.equal(ack.pings[0].kind, 'precise');
  assert.equal(ack.pings[0].radiusMeters, 0);
  assert.equal(ack.pings[0].lat, 48.85661);
  assert.equal(ack.pings[0].lng, 2.35223);
});

test('pings: auto scheduled ping fires around pingIntervalSec and advances nextPingAt', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { game, gm, hiders } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { pingIntervalSec: 3, pingRadiusMeters: 80, pingMode: 'imprecise' },
  });
  const [h1] = hiders;
  await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng });
  const hiderState = game.players[h1.user.id];
  const startedAt = game.activeStartedAt;
  const prevNext = hiderState.nextPingAt;
  assert.ok(prevNext >= startedAt + 2900 && prevNext <= startedAt + 3100, 'nextPingAt scheduled at ~start + interval');

  const state = await h1.sock.waitForState(
    (s) => s.pings.some((p) => p.reason === 'auto') && s.me.nextPingAt > prevNext,
    7000,
  );
  const autoPing = state.pings.find((p) => p.reason === 'auto');
  assert.equal(autoPing.playerId, h1.user.id);
  assert.equal(autoPing.kind, 'imprecise');
  assert.equal(autoPing.radiusMeters, 80);
  assert.equal(autoPing.note, null);
  const firedAfter = autoPing.createdAt - startedAt;
  assert.ok(firedAfter >= 2500 && firedAfter <= 5500, `auto ping should fire around 3s, got ${firedAfter}ms`);
  const delta = state.me.nextPingAt - prevNext;
  assert.ok(delta >= 3000 && delta <= 5000, `nextPingAt should advance by ~interval, delta=${delta}`);
  assert.equal(game.pings.filter((p) => p.reason === 'auto').length, 1);
});

test('media: photo encrypted at rest, download auth by role/phase, and attachment to a ping updates DB + live state', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const { gameId, game, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 2, seekers: 1 });
  const [h1, h2] = hiders;
  const [s1] = seekers;
  await h1.sock.emitAck('location:update', { lat: TEST_CENTER.lat, lng: TEST_CENTER.lng });
  const outsider = await register(baseUrl, 'outsider');
  const marker = 'MANHUNT_PLAINTEXT_MARKER_7c1e';
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF\0'),
    Buffer.from(marker),
    Buffer.from([0xff, 0xd9]),
  ]);

  // Upload as hider1.
  let res = await api(baseUrl, `/api/games/${gameId}/media`, { method: 'POST', token: h1.token, form: photoForm(jpeg) });
  assert.equal(res.status, 201);
  const media = res.data.media;
  assert.ok(media.id);
  assert.equal(media.kind, 'photo');
  assert.equal(media.mime, 'image/jpeg');
  assert.equal(media.size, jpeg.length);
  assert.equal(media.encrypted, true);
  assert.equal(media.pingId, null);

  // Encrypted at rest.
  assert.equal(media.encrypted, true);
  const blob = readFileSync(join(srv.config.uploadsDir, `${media.id}.enc`));
  assert.equal(blob.includes(Buffer.from(marker)), false, 'encrypted file must not contain plaintext marker');
  assert.equal(blob.includes(Buffer.from('JFIF')), false, 'encrypted file must not contain plaintext JPEG header');
  assert.ok(blob.length >= jpeg.length + 28);
  const row = srv.db.prepare('SELECT * FROM media WHERE id = ?').get(media.id);
  assert.equal(row.encrypted, 1);
  assert.equal(row.filename, `${media.id}.enc`);
  assert.equal(row.ping_id, null);
  assert.equal(row.game_id, gameId);
  assert.equal(row.user_id, h1.user.id);

  // Validation errors.
  res = await api(baseUrl, `/api/games/${gameId}/media`, { method: 'POST', token: outsider.token, form: photoForm(jpeg) });
  assert.equal(res.status, 404);
  res = await api(baseUrl, `/api/games/${gameId}/media`, { method: 'POST', token: h1.token, form: photoForm(jpeg, { kind: 'bogus' }) });
  assert.equal(res.status, 400);
  res = await api(baseUrl, `/api/games/${gameId}/media`, { method: 'POST', token: h1.token, form: photoForm(jpeg, { type: 'text/plain' }) });
  assert.equal(res.status, 415);

  // Download authorization while active.
  res = await api(baseUrl, `/api/media/${media.id}`, { raw: true });
  assert.equal(res.status, 401);
  for (const who of [h1, gm, s1]) {
    res = await api(baseUrl, `/api/media/${media.id}`, { token: who.token, raw: true });
    assert.equal(res.status, 200, `expected access for ${who.user.username}`);
    assert.equal(res.data.equals(jpeg), true);
    assert.match(res.headers.get('content-type'), /image\/jpeg/);
  }
  res = await api(baseUrl, `/api/media/${media.id}`, { token: h2.token });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/media/${media.id}`, { token: outsider.token });
  assert.equal(res.status, 404);
  res = await api(baseUrl, `/api/games/${gameId}/media`, { token: h1.token });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/games/${gameId}/media`, { token: gm.token });
  assert.equal(res.status, 200);
  assert.ok(res.data.media.some((m) => m.id === media.id));

  // Attach photo to a packed ping.
  let ack = await h1.sock.emitAck('ping:send', { photoMediaId: 'does-not-exist', note: 'x' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Photo introuvable/);
  ack = await h1.sock.emitAck('ping:send', { photoMediaId: media.id, note: 'photo evidence' });
  assert.equal(ack.ok, true);
  const ping = ack.ping;
  assert.equal(ping.photoMediaId, media.id);
  assert.equal(ping.reason, 'photo');
  assert.equal(ping.note, 'photo evidence');
  const rowAfter = srv.db.prepare('SELECT * FROM media WHERE id = ?').get(media.id);
  assert.equal(rowAfter.ping_id, ping.id);
  const gmState = await gm.sock.waitForState((s) => s.pings.some((p) => p.id === ping.id && p.photoMediaId === media.id));
  assert.equal(gmState.pings.find((p) => p.id === ping.id).note, 'photo evidence');

  // Photo-only ping is accepted too (time-travel past the 4s manual cooldown).
  res = await api(baseUrl, `/api/games/${gameId}/media`, { method: 'POST', token: h1.token, form: photoForm(jpeg) });
  assert.equal(res.status, 201);
  const media2 = res.data.media;
  const liveGame = srv.manager.getGame(gameId);
  const photoOnly = srv.manager.manualPing(liveGame, h1.user.id, { photoMediaId: media2.id }, Date.now() + 5000);
  assert.ok(photoOnly);
  assert.equal(photoOnly.reason, 'photo');
  assert.equal(photoOnly.note, null);
  assert.equal(photoOnly.photoMediaId, media2.id);
  assert.equal(srv.db.prepare('SELECT ping_id FROM media WHERE id = ?').get(media2.id).ping_id, photoOnly.id);

  // Uploading directly with pingId attaches the photo to the ping as well.
  res = await api(baseUrl, `/api/games/${gameId}/media`, {
    method: 'POST', token: h1.token, form: photoForm(jpeg, { pingId: photoOnly.id }),
  });
  assert.equal(res.status, 201);
  const media3 = res.data.media;
  assert.equal(media3.pingId, photoOnly.id);
  assert.equal(liveGame.pings.find((p) => p.id === photoOnly.id).photoMediaId, media3.id);
  assert.equal(srv.db.prepare('SELECT ping_id FROM media WHERE id = ?').get(media3.id).ping_id, photoOnly.id);

  // paused_danger temporarily reveals photos to other hiders.
  ack = await s1.sock.emitAck('danger:trigger', { type: 'danger', message: 'check' });
  assert.equal(ack.ok, true);
  await gm.sock.waitForState((s) => s.phase === 'paused_danger');
  res = await api(baseUrl, `/api/media/${media.id}`, { token: h2.token, raw: true });
  assert.equal(res.status, 200);
  assert.equal(res.data.equals(jpeg), true);
  srv.manager.resumeDanger(srv.manager.getGame(gameId), gm.user.id, srv.manager.getGame(gameId).pauseStartedAt + 1000);
  await gm.sock.waitForState((s) => s.phase === 'active');
  res = await api(baseUrl, `/api/media/${media.id}`, { token: h2.token });
  assert.equal(res.status, 403);

  // Once ended, another hider can download the photo.
  ack = await gm.sock.emitAck('game:end', { winner: 'hiders', message: 'done' });
  assert.equal(ack.ok, true);
  await h2.sock.waitForState((s) => s.phase === 'ended');
  res = await api(baseUrl, `/api/media/${media.id}`, { token: h2.token, raw: true });
  assert.equal(res.status, 200);
  assert.equal(res.data.equals(jpeg), true);
  assert.ok(game);
});
