import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestServer, api, register, connectSocket, startStandardGame } from './helpers.js';

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const GIF_1x1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function formWith(buffer, filename, type) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type }), filename);
  return form;
}

test('profile: email → Gravatar hash, private email, PATCH email and validation', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const created = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { username: 'grav1', password: 'password123', displayName: 'Grav', email: '  Theo@Example.COM ' },
  });
  assert.equal(created.status, 201);
  const expectedHash = crypto.createHash('sha256').update('theo@example.com').digest('hex');
  assert.equal(created.data.user.email, 'theo@example.com');
  assert.equal(created.data.user.gravatarHash, expectedHash);
  assert.equal(created.data.user.avatarUrl, null);
  const token = created.data.token;

  // Invalid email is rejected at registration and update.
  let res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'grav2', password: 'password123', email: 'not-an-email' } });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /e-mail/i);
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { email: 'still-bad' } });
  assert.equal(res.status, 400);

  // /auth/me includes own email; public search exposes Gravatar hash but never the raw email.
  const me = await api(baseUrl, '/api/auth/me', { token });
  assert.equal(me.data.user.email, 'theo@example.com');
  const other = await register(baseUrl, 'grav_other');
  res = await api(baseUrl, `/api/users/search?q=grav1`, { token: other.token });
  assert.equal(res.status, 200);
  const found = res.data.users.find((u) => u.username === 'grav1');
  assert.equal(found.gravatarHash, expectedHash);
  assert.equal(found.email, undefined);

  // Updating email recomputes the hash; clearing removes it.
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { email: 'new@hdbento.com' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.gravatarHash, crypto.createHash('sha256').update('new@hdbento.com').digest('hex'));
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { email: '' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.email, null);
  assert.equal(res.data.user.gravatarHash, null);
});

test('profile pictures: PNG and animated GIF upload, public serving, replacement, delete, validation and game propagation', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const reg = await register(baseUrl, 'avatar1');
  const token = reg.token;

  // PNG upload
  let res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token, form: formWith(PNG_1x1, 'me.png', 'image/png') });
  assert.equal(res.status, 201);
  const pngUrl = res.data.user.avatarUrl;
  assert.match(pngUrl, /^\/api\/avatars\/.+\?v=\d+$/);
  let media = await api(baseUrl, pngUrl, { raw: true });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(media.data, PNG_1x1);

  // GIF upload replaces PNG and keeps bytes intact (animation preserved, not re-encoded).
  res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token, form: formWith(GIF_1x1, 'anim.gif', 'image/gif') });
  assert.equal(res.status, 201);
  const gifUrl = res.data.user.avatarUrl;
  assert.notEqual(gifUrl, pngUrl);
  media = await api(baseUrl, gifUrl, { raw: true });
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/gif');
  assert.deepEqual(media.data, GIF_1x1);
  // Old PNG file is removed from disk.
  const uploads = (await import('node:fs')).readdirSync(srv.config.avatarsDir);
  assert.equal(uploads.filter((f) => f.startsWith(`${reg.user.id}-`)).length, 1);

  // Content is sniffed from magic bytes, declared MIME is ignored (HTML/SVG/text rejected even with image/png header).
  res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token, form: formWith(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'x.png', 'image/png') });
  assert.equal(res.status, 415);
  assert.match(res.data.error, /PNG, GIF/i);

  // File too large (5 MB + 1) rejected.
  const big = Buffer.concat([PNG_1x1, Buffer.alloc(5 * 1024 * 1024)]);
  res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token, form: formWith(big, 'big.png', 'image/png') });
  assert.equal(res.status, 413);

  // Public profile payloads propagate the avatar URL but not the raw email.
  const other = await register(baseUrl, 'avatar_viewer');
  res = await api(baseUrl, `/api/users/search?q=avatar1`, { token: other.token });
  const found = res.data.users.find((u) => u.username === 'avatar1');
  assert.equal(found.avatarUrl, gifUrl);
  assert.equal(found.email, undefined);

  // Avatar changes propagate to an active game state (players + chat payloads).
  const { gm, hiders } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  await h1.sock.emitAck('location:update', { lat: 48.8566, lng: 2.3522, accuracy: 10 });
  await h1.sock.emitAck('chat:send', { channel: 'hiders', text: 'hello avec avatar' });
  const gmState = await gm.sock.waitForState((s) => s.players.find((p) => p.id === h1.user.id)?.avatarUrl === null);
  assert.equal(gmState.players.find((p) => p.id === h1.user.id).avatarUrl, null);

  // h1 uploads an avatar mid-game → state broadcast includes the new URL for other players.
  res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token: h1.token, form: formWith(PNG_1x1, 'h1.png', 'image/png') });
  assert.equal(res.status, 201);
  const newUrl = res.data.user.avatarUrl;
  const updated = await gm.sock.waitForState((s) => s.players.find((p) => p.id === h1.user.id)?.avatarUrl === newUrl, 8000);
  assert.equal(updated.players.find((p) => p.id === h1.user.id).avatarUrl, newUrl);

  // Delete avatar (as h1, the owner of newUrl) → public URL 404, avatarUrl null.
  res = await api(baseUrl, '/api/auth/avatar', { method: 'DELETE', token: h1.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.avatarUrl, null);
  res = await api(baseUrl, newUrl);
  assert.equal(res.status, 404);
});

test('profile pictures: a socket opened before the upload still joins a new game with the fresh avatar (no stale handshake profile)', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const reg = await register(baseUrl, 'stale_sock');
  // Socket connects BEFORE the avatar exists (like the SPA connecting at login).
  const sock = await connectSocket(baseUrl, reg.token);
  const res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token: reg.token, form: formWith(PNG_1x1, 'late.png', 'image/png') });
  assert.equal(res.status, 201);
  const avatarUrl = res.data.user.avatarUrl;
  const created = await api(baseUrl, '/api/games', { method: 'POST', token: reg.token, body: { name: 'Late Avatar', role: 'gm' } });
  assert.equal(created.status, 201);
  const ack = await sock.emitAck('game:join', { code: created.data.code });
  assert.equal(ack.ok, true);
  const me = ack.state.players.find((p) => p.id === reg.user.id);
  assert.equal(me.avatarUrl, avatarUrl, 'game:join must refresh the user row from the database');
  sock.disconnect();
});

test('profile pictures: JPEG and WebP magic bytes accepted', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const reg = await register(baseUrl, 'avatar_fmt');
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);
  let res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token: reg.token, form: formWith(jpeg, 'p.jpg', 'image/jpeg') });
  assert.equal(res.status, 201);
  let media = await api(baseUrl, res.data.user.avatarUrl, { raw: true });
  assert.equal(media.headers.get('content-type'), 'image/jpeg');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
  res = await api(baseUrl, '/api/auth/avatar', { method: 'POST', token: reg.token, form: formWith(webp, 'p.webp', 'image/webp') });
  assert.equal(res.status, 201);
  media = await api(baseUrl, res.data.user.avatarUrl, { raw: true });
  assert.equal(media.headers.get('content-type'), 'image/webp');
});
