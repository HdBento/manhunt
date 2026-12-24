import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, api, register, startStandardGame, TEST_CENTER, sleep,
} from './helpers.js';
import { haversine, destination } from '../utils.js';

test('chat: channel access enforced for send, socket delivery and REST history', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const { gameId, gm, hiders, seekers } = await startStandardGame(srv, { hiders: 2, seekers: 1 });
  const [h1, h2] = hiders;
  const [s1] = seekers;
  const outsider = await register(baseUrl, 'outsider');

  // Forbidden sends.
  const denied = [
    [h1, 'seekers', 'hiders cannot write seekers'],
    [h1, 'gm', 'hiders cannot write gm'],
    [s1, 'hiders', 'seekers cannot write hiders'],
    [s1, 'gm', 'seekers cannot write gm'],
    [gm, 'hiders', 'gm cannot write hiders'],
    [gm, 'seekers', 'gm cannot write seekers'],
    [h1, 'nope', 'invalid channel'],
  ];
  for (const [who, channel] of denied) {
    const ack = await who.sock.emitAck('chat:send', { channel, text: `nope ${channel}` });
    assert.equal(ack.ok, false, `${who.user.username} -> ${channel} should be denied`);
  }
  let ack = await h1.sock.emitAck('chat:send', { channel: 'global', text: '   ' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /vide/);

  // Hiders channel: both hiders receive, seeker and GM do not.
  ack = await h1.sock.emitAck('chat:send', { channel: 'hiders', text: 'hiders secret' });
  assert.equal(ack.ok, true);
  assert.equal(ack.message.channel, 'hiders');
  assert.equal(ack.message.userId, h1.user.id);
  assert.equal(ack.message.role, 'hider');
  assert.equal(ack.message.text, 'hiders secret');
  const h2Got = await h2.sock.waitFor('chat:new', (m) => m.text === 'hiders secret', 3000);
  assert.equal(h2Got.channel, 'hiders');
  await h1.sock.waitFor('chat:new', (m) => m.text === 'hiders secret', 3000);
  await sleep(200);
  assert.equal(s1.sock.count('chat:new', (m) => m.text === 'hiders secret'), 0);
  assert.equal(gm.sock.count('chat:new', (m) => m.text === 'hiders secret'), 0);

  // Seekers channel: only seekers.
  ack = await s1.sock.emitAck('chat:send', { channel: 'seekers', text: 'seekers secret' });
  assert.equal(ack.ok, true);
  await s1.sock.waitFor('chat:new', (m) => m.text === 'seekers secret', 3000);
  await sleep(150);
  assert.equal(h1.sock.count('chat:new', (m) => m.text === 'seekers secret'), 0);
  assert.equal(h2.sock.count('chat:new', (m) => m.text === 'seekers secret'), 0);
  assert.equal(gm.sock.count('chat:new', (m) => m.text === 'seekers secret'), 0);

  // GM channel: only GM.
  ack = await gm.sock.emitAck('chat:send', { channel: 'gm', text: 'gm secret' });
  assert.equal(ack.ok, true);
  await gm.sock.waitFor('chat:new', (m) => m.text === 'gm secret', 3000);
  await sleep(150);
  assert.equal(h1.sock.count('chat:new', (m) => m.text === 'gm secret'), 0);
  assert.equal(s1.sock.count('chat:new', (m) => m.text === 'gm secret'), 0);

  // Global channel: everyone.
  ack = await h1.sock.emitAck('chat:send', { channel: 'global', text: 'hello all' });
  assert.equal(ack.ok, true);
  for (const who of [gm, h2, s1]) {
    const msg = await who.sock.waitFor('chat:new', (m) => m.text === 'hello all', 3000);
    assert.equal(msg.channel, 'global');
    assert.equal(msg.userId, h1.user.id);
  }

  // REST history enforcement.
  const get = (token, channel) => api(baseUrl, `/api/games/${gameId}/messages?channel=${channel}`, { token });
  let res = await get(h1.token, 'hiders');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['hiders secret']);
  res = await get(h2.token, 'hiders');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['hiders secret']);
  res = await get(h1.token, 'seekers');
  assert.equal(res.status, 403);
  res = await get(h1.token, 'gm');
  assert.equal(res.status, 403);
  res = await get(s1.token, 'seekers');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['seekers secret']);
  res = await get(s1.token, 'hiders');
  assert.equal(res.status, 403);
  res = await get(s1.token, 'gm');
  assert.equal(res.status, 403);
  res = await get(gm.token, 'gm');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['gm secret']);
  res = await get(gm.token, 'seekers');
  assert.equal(res.status, 403);
  res = await get(gm.token, 'hiders');
  assert.equal(res.status, 403);
  res = await get(h1.token, 'global');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['hello all']);
  res = await get(outsider.token, 'global');
  assert.equal(res.status, 404);
});

test('taunts: allowed emoji, per-player rate limit and broadcast to all game members', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;

  let ack = await h1.sock.emitAck('taunt:send', { emoji: '😂' });
  assert.equal(ack.ok, true);
  assert.equal(ack.taunt.emoji, '😂');
  assert.equal(ack.taunt.userId, h1.user.id);
  assert.equal(ack.taunt.name, h1.user.displayName);
  assert.equal(ack.taunt.role, 'hider');
  for (const who of [gm, h1, s1]) {
    const taunt = await who.sock.waitFor('taunt:new', (p) => p.userId === h1.user.id && p.emoji === '😂', 3000);
    assert.equal(taunt.role, 'hider');
    assert.equal(taunt.name, h1.user.displayName);
    assert.ok(taunt.id);
    assert.ok(taunt.createdAt > 0);
  }

  // Rate limit: same player immediately -> refused.
  ack = await h1.sock.emitAck('taunt:send', { emoji: '🔥' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /Doucement/);
  await sleep(100);
  assert.equal(gm.sock.count('taunt:new', (p) => p.emoji === '🔥'), 0);

  // Invalid emoji refused for another player.
  ack = await gm.sock.emitAck('taunt:send', { emoji: '💩' });
  assert.equal(ack.ok, false);
  assert.match(ack.error, /invalide/);

  // Other players are not rate limited by hider's taunt.
  ack = await gm.sock.emitAck('taunt:send', { emoji: '👋' });
  assert.equal(ack.ok, true);
  const gmTaunt = await h1.sock.waitFor('taunt:new', (p) => p.userId === gm.user.id, 3000);
  assert.equal(gmTaunt.emoji, '👋');
  assert.equal(gmTaunt.role, 'gm');
  await s1.sock.waitFor('taunt:new', (p) => p.userId === gm.user.id, 3000);
});

test('voice: join/leave broadcasts and signal relay restricted to voice members', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;

  // Hider joins voice.
  let ack = await h1.sock.emitAck('voice:join');
  assert.equal(ack.ok, true);
  assert.deepEqual(ack.peers, []);
  assert.equal(ack.members.length, 1);
  assert.equal(ack.members[0].id, h1.user.id);
  assert.equal(ack.members[0].role, 'hider');
  const joined = await gm.sock.waitFor('voice:peer-joined', (p) => p.userId === h1.user.id, 3000);
  assert.equal(joined.displayName, h1.user.displayName);
  await s1.sock.waitFor('voice:update', (p) => p.members.length === 1 && p.members[0].id === h1.user.id, 3000);
  await h1.sock.waitFor('voice:update', (p) => p.members.length === 1, 3000);

  // GM joins voice.
  ack = await gm.sock.emitAck('voice:join');
  assert.equal(ack.ok, true);
  assert.equal(ack.peers.length, 1);
  assert.equal(ack.peers[0].id, h1.user.id);
  assert.equal(ack.members.length, 2);
  await h1.sock.waitFor('voice:peer-joined', (p) => p.userId === gm.user.id, 3000);
  await s1.sock.waitFor('voice:update', (p) => p.members.length === 2, 3000);

  // Signals refused unless both peers are in voice.
  ack = await s1.sock.emitAck('voice:signal', { to: h1.user.id, signal: { type: 'offer', sdp: 'x' } });
  assert.equal(ack.ok, false);
  ack = await h1.sock.emitAck('voice:signal', { to: s1.user.id, signal: { type: 'offer', sdp: 'x' } });
  assert.equal(ack.ok, false);

  // Valid relay: target receives from+signal, others do not.
  ack = await h1.sock.emitAck('voice:signal', { to: gm.user.id, signal: { type: 'offer', sdp: 'v=0' } });
  assert.equal(ack.ok, true);
  const gmSig = await gm.sock.waitFor('voice:signal', (p) => p.from === h1.user.id, 3000);
  assert.deepEqual(gmSig.signal, { type: 'offer', sdp: 'v=0' });
  await sleep(150);
  assert.equal(s1.sock.count('voice:signal'), 0);

  ack = await gm.sock.emitAck('voice:signal', { to: h1.user.id, signal: { type: 'answer', sdp: 'a=0' } });
  assert.equal(ack.ok, true);
  const h1Sig = await h1.sock.waitFor('voice:signal', (p) => p.from === gm.user.id, 3000);
  assert.deepEqual(h1Sig.signal, { type: 'answer', sdp: 'a=0' });

  // Hider leaves: peer-left + update.
  ack = await h1.sock.emitAck('voice:leave');
  assert.equal(ack.ok, true);
  assert.equal(ack.members.length, 1);
  assert.equal(ack.members[0].id, gm.user.id);
  const left = await gm.sock.waitFor('voice:peer-left', (p) => p.userId === h1.user.id, 3000);
  assert.equal(left.userId, h1.user.id);
  await s1.sock.waitFor('voice:update', (p) => p.members.length === 1 && p.members[0].id === gm.user.id, 3000);
});

test('streaming: relays chunks/end only to managers with expected payload shape', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, { hiders: 1, seekers: 1 });
  const [h1] = hiders;
  const [s1] = seekers;

  // Non-manager hider streams -> only GM receives.
  h1.sock.emit('stream:chunk', { streamId: 's1', kind: 'live', seq: 1, mime: 'video/webm', data: 'aGVsbG8=' });
  const chunk = await gm.sock.waitFor('stream:chunk', (p) => p.streamId === 's1', 4000);
  assert.equal(chunk.fromUserId, h1.user.id);
  assert.equal(chunk.fromName, h1.user.displayName);
  assert.equal(chunk.fromEmoji, h1.user.emoji);
  assert.equal(chunk.fromColor, h1.user.color);
  assert.equal(chunk.streamId, 's1');
  assert.equal(chunk.kind, 'live');
  assert.equal(chunk.seq, 1);
  assert.equal(chunk.mime, 'video/webm');
  assert.equal(chunk.data, 'aGVsbG8=');
  assert.equal(typeof chunk.ts, 'number');
  await sleep(250);
  assert.equal(s1.sock.count('stream:chunk', (p) => p.streamId === 's1'), 0);
  assert.equal(h1.sock.count('stream:chunk', (p) => p.streamId === 's1'), 0);

  h1.sock.emit('stream:end', { streamId: 's1', kind: 'live' });
  const end = await gm.sock.waitFor('stream:end', (p) => p.streamId === 's1', 4000);
  assert.equal(end.fromUserId, h1.user.id);
  assert.equal(end.fromName, h1.user.displayName);
  assert.equal(end.streamId, 's1');
  assert.equal(end.kind, 'live');
  await sleep(200);
  assert.equal(s1.sock.count('stream:end', (p) => p.streamId === 's1'), 0);
  assert.equal(h1.sock.count('stream:end', (p) => p.streamId === 's1'), 0);

  // Manager streams -> non-managers must not receive.
  gm.sock.emit('stream:chunk', { streamId: 's2', kind: 'live', seq: 1, mime: 'video/webm', data: 'Z20=' });
  await sleep(350);
  assert.equal(h1.sock.count('stream:chunk', (p) => p.streamId === 's2'), 0);
  assert.equal(s1.sock.count('stream:chunk', (p) => p.streamId === 's2'), 0);
  assert.equal(gm.sock.count('stream:chunk', (p) => p.streamId === 's2'), 0);
});

test('proximity: heartbeat goes to hiders with distance/intensity, never to seekers or GM', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { gm, hiders, seekers } = await startStandardGame(srv, {
    hiders: 1,
    seekers: 1,
    settings: { heartbeatMeters: 35, pingIntervalSec: 600 },
  });
  const [h1] = hiders;
  const [s1] = seekers;
  const hLoc = { ...TEST_CENTER };
  const sLoc = destination(TEST_CENTER.lat, TEST_CENTER.lng, 90, 10);
  await h1.sock.emitAck('location:update', hLoc);
  await s1.sock.emitAck('location:update', sLoc);

  const dist = haversine(hLoc.lat, hLoc.lng, sLoc.lat, sLoc.lng);
  const expectedMeters = Math.round(dist);
  const expectedIntensity = Math.round(Math.max(0, Math.min(1, 1 - dist / 35)) * 100) / 100;

  const p = await h1.sock.waitFor('proximity', (x) => x.meters === expectedMeters && x.max === 35, 7000);
  assert.equal(p.meters, expectedMeters);
  assert.equal(p.max, 35);
  assert.equal(p.intensity, expectedIntensity);
  assert.ok(p.intensity > 0 && p.intensity <= 1);
  assert.equal(typeof p.createdAt, 'number');

  await sleep(250);
  assert.equal(s1.sock.count('proximity'), 0, 'seekers must not receive proximity heartbeats');
  assert.equal(gm.sock.count('proximity'), 0, 'GM must not receive proximity heartbeats');
});
