import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, api, register, connectSocket, sleep } from './helpers.js';

test('auth: register/login/me/patch, duplicates, bad password and validation', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  // Validation.
  let res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'ab', password: 'password123' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'alice', password: '123' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'bad name!', password: 'password123' } });
  assert.equal(res.status, 400);

  // Register.
  res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'password123', displayName: 'Alice' } });
  assert.equal(res.status, 201);
  const alice = res.data;
  assert.ok(alice.token);
  assert.equal(alice.user.username, 'alice');
  assert.equal(alice.user.displayName, 'Alice');
  assert.equal(alice.user.password_hash, undefined);
  assert.equal(alice.user.passwordHash, undefined);

  // Duplicate username, case-insensitive.
  res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'password123' } });
  assert.equal(res.status, 409);
  res = await api(baseUrl, '/api/auth/register', { method: 'POST', body: { username: 'ALICE', password: 'password123' } });
  assert.equal(res.status, 409);

  // Login failures / success.
  res = await api(baseUrl, '/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'wrong-password' } });
  assert.equal(res.status, 401);
  res = await api(baseUrl, '/api/auth/login', { method: 'POST', body: { username: 'nobody', password: 'password123' } });
  assert.equal(res.status, 401);
  res = await api(baseUrl, '/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'password123' } });
  assert.equal(res.status, 200);
  assert.ok(res.data.token);
  assert.equal(res.data.user.id, alice.user.id);
  const token = res.data.token;

  // me.
  res = await api(baseUrl, '/api/auth/me');
  assert.equal(res.status, 401);
  res = await api(baseUrl, '/api/auth/me', { token });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.username, 'alice');
  assert.equal(res.data.user.online, true);
  assert.deepEqual(res.data.stats, { gamesPlayed: 0 });

  // patch.
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { displayName: 'Alice A', emoji: '🦊', color: '#35e0ff' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.user.displayName, 'Alice A');
  assert.equal(res.data.user.emoji, '🦊');
  assert.equal(res.data.user.color, '#35e0ff');
  res = await api(baseUrl, '/api/auth/me', { token });
  assert.equal(res.data.user.displayName, 'Alice A');
  assert.equal(res.data.user.emoji, '🦊');

  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { displayName: '   ' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { emoji: '💩' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, '/api/auth/me', { method: 'PATCH', token, body: { color: '#000000' } });
  assert.equal(res.status, 400);
});

test('friends: search, request, auto-accept reverse, respond, reject and delete', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const alice = await register(baseUrl, 'alice');
  const bob = await register(baseUrl, 'bob');
  const carol = await register(baseUrl, 'carol');
  const dave = await register(baseUrl, 'dave');

  // Search.
  let res = await api(baseUrl, '/api/users/search?q=a', { token: alice.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.users, []);
  res = await api(baseUrl, '/api/users/search?q=bo', { token: alice.token });
  assert.equal(res.status, 200);
  const foundBob = res.data.users.find((u) => u.id === bob.user.id);
  assert.ok(foundBob);
  assert.equal(foundBob.relationship, 'none');
  assert.equal(foundBob.username, 'bob');

  // Request validation.
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'alice' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'ghost' } });
  assert.equal(res.status, 404);
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: '' } });
  assert.equal(res.status, 400);

  // Request alice -> bob.
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'bob' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.autoAccepted, undefined);
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'bob' } });
  assert.equal(res.status, 409);

  res = await api(baseUrl, '/api/friends', { token: alice.token });
  assert.equal(res.data.friends.length, 0);
  assert.equal(res.data.outgoing.length, 1);
  assert.equal(res.data.outgoing[0].id, bob.user.id);
  res = await api(baseUrl, '/api/friends', { token: bob.token });
  assert.equal(res.data.incoming.length, 1);
  assert.equal(res.data.incoming[0].id, alice.user.id);

  // Bob accepts.
  res = await api(baseUrl, '/api/friends/respond', { method: 'POST', token: bob.token, body: { userId: alice.user.id, accept: true } });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/friends', { token: alice.token });
  assert.equal(res.data.friends.length, 1);
  assert.equal(res.data.friends[0].id, bob.user.id);
  assert.equal(res.data.outgoing.length, 0);
  res = await api(baseUrl, '/api/friends/respond', { method: 'POST', token: bob.token, body: { userId: alice.user.id, accept: true } });
  assert.equal(res.status, 404);

  res = await api(baseUrl, '/api/users/search?q=bob', { token: alice.token });
  assert.equal(res.data.users.find((u) => u.id === bob.user.id).relationship, 'friends');

  // Reverse auto-accept: carol asks alice, then alice asks carol.
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: carol.token, body: { username: 'alice' } });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'carol' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.autoAccepted, true);
  assert.equal(res.data.user.id, carol.user.id);
  res = await api(baseUrl, '/api/friends', { token: carol.token });
  assert.ok(res.data.friends.some((u) => u.id === alice.user.id));
  assert.equal(res.data.incoming.length, 0);
  assert.equal(res.data.outgoing.length, 0);

  // Reject.
  res = await api(baseUrl, '/api/friends/request', { method: 'POST', token: dave.token, body: { username: 'alice' } });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/friends/respond', { method: 'POST', token: alice.token, body: { userId: dave.user.id, accept: false } });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/friends', { token: alice.token });
  assert.ok(!res.data.friends.some((u) => u.id === dave.user.id));
  assert.ok(!res.data.incoming.some((u) => u.id === dave.user.id));
  assert.ok(!res.data.outgoing.some((u) => u.id === dave.user.id));

  // Delete.
  res = await api(baseUrl, `/api/friends/${bob.user.id}`, { method: 'DELETE', token: alice.token });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/friends', { token: alice.token });
  assert.ok(!res.data.friends.some((u) => u.id === bob.user.id));
  res = await api(baseUrl, `/api/friends/${bob.user.id}`, { method: 'DELETE', token: alice.token });
  assert.equal(res.status, 404);
});

test('groups: create, invite join, friend/non-friend members, messages + socket notify, leave/transfer and delete', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;
  const owner = await register(baseUrl, 'owner');
  const friend = await register(baseUrl, 'friend');
  const friend2 = await register(baseUrl, 'friend2');
  const joiner = await register(baseUrl, 'joiner');
  const outsider = await register(baseUrl, 'outsider');

  async function makeFriends(a, b) {
    await api(baseUrl, '/api/friends/request', { method: 'POST', token: a.token, body: { username: b.user.username } });
    const r = await api(baseUrl, '/api/friends/respond', { method: 'POST', token: b.token, body: { userId: a.user.id, accept: true } });
    assert.equal(r.status, 200);
  }
  await makeFriends(owner, friend);
  await makeFriends(owner, friend2);

  // Create with memberIds: friend added, outsider silently skipped.
  let res = await api(baseUrl, '/api/groups', {
    method: 'POST', token: owner.token,
    body: { name: 'Team Alpha', memberIds: [friend.user.id, outsider.user.id] },
  });
  assert.equal(res.status, 201);
  const group = res.data.group;
  assert.equal(group.name, 'Team Alpha');
  assert.equal(group.ownerId, owner.user.id);
  assert.equal(group.isOwner, true);
  assert.ok(group.inviteCode && group.inviteCode.length >= 6);
  assert.deepEqual(group.members.map((m) => m.id).sort(), [owner.user.id, friend.user.id].sort());

  // Short name validation.
  res = await api(baseUrl, '/api/groups', { method: 'POST', token: owner.token, body: { name: 'x' } });
  assert.equal(res.status, 400);

  // Invite code join (lowercase accepted).
  res = await api(baseUrl, '/api/groups/join', { method: 'POST', token: joiner.token, body: { code: 'ZZZZZZ' } });
  assert.equal(res.status, 404);
  res = await api(baseUrl, '/api/groups/join', { method: 'POST', token: joiner.token, body: { code: group.inviteCode.toLowerCase() } });
  assert.equal(res.status, 200);
  assert.ok(res.data.group.members.some((m) => m.id === joiner.user.id));

  // Add friend member vs non-friend refusal.
  res = await api(baseUrl, `/api/groups/${group.id}/members`, { method: 'POST', token: owner.token, body: { username: friend.user.username } });
  assert.equal(res.status, 409);
  res = await api(baseUrl, `/api/groups/${group.id}/members`, { method: 'POST', token: owner.token, body: { username: outsider.user.username } });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/groups/${group.id}/members`, { method: 'POST', token: owner.token, body: { username: friend2.user.username } });
  assert.equal(res.status, 200);
  assert.ok(res.data.group.members.some((m) => m.id === friend2.user.id));
  res = await api(baseUrl, `/api/groups/${group.id}/members`, { method: 'POST', token: outsider.token, body: { username: friend2.user.username } });
  assert.equal(res.status, 403);

  // Group chat + socket notification.
  const ownerSock = await connectSocket(baseUrl, owner.token);
  const joinerSock = await connectSocket(baseUrl, joiner.token);

  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { method: 'POST', token: outsider.token, body: { text: 'intrusion' } });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { method: 'POST', token: joiner.token, body: { text: '   ' } });
  assert.equal(res.status, 400);
  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { method: 'POST', token: joiner.token, body: { text: 'hello team' } });
  assert.equal(res.status, 201);
  assert.equal(res.data.message.text, 'hello team');
  assert.equal(res.data.message.userId, joiner.user.id);

  const notified = await ownerSock.waitFor('group:message', (p) => p.message?.text === 'hello team', 4000);
  assert.equal(notified.groupId, group.id);
  assert.equal(notified.message.userId, joiner.user.id);
  assert.equal(notified.message.displayName, 'joiner');
  await sleep(150);
  assert.equal(joinerSock.count('group:message', (p) => p.message?.text === 'hello team'), 0);

  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { token: outsider.token });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { token: friend.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.messages.map((m) => m.text), ['hello team']);
  res = await api(baseUrl, '/api/groups', { token: joiner.token });
  assert.equal(res.data.groups.length, 1);

  // Non-owner cannot remove another member.
  res = await api(baseUrl, `/api/groups/${group.id}/members/${friend2.user.id}`, { method: 'DELETE', token: joiner.token });
  assert.equal(res.status, 403);

  // Owner leaves -> earliest remaining member (friend) becomes owner.
  res = await api(baseUrl, `/api/groups/${group.id}/members/${owner.user.id}`, { method: 'DELETE', token: owner.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.group.ownerId, friend.user.id);
  res = await api(baseUrl, '/api/groups', { token: friend.token });
  const friendGroup = res.data.groups.find((g) => g.id === group.id);
  assert.ok(friendGroup);
  assert.equal(friendGroup.isOwner, true);

  // New owner removes joiner.
  res = await api(baseUrl, `/api/groups/${group.id}/members/${joiner.user.id}`, { method: 'DELETE', token: friend.token });
  assert.equal(res.status, 200);
  assert.ok(!res.data.group.members.some((m) => m.id === joiner.user.id));
  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { token: joiner.token });
  assert.equal(res.status, 403);

  // Delete group (owner only).
  res = await api(baseUrl, `/api/groups/${group.id}`, { method: 'DELETE', token: friend2.token });
  assert.equal(res.status, 403);
  res = await api(baseUrl, `/api/groups/${group.id}`, { method: 'DELETE', token: friend.token });
  assert.equal(res.status, 200);
  res = await api(baseUrl, '/api/groups', { token: friend.token });
  assert.equal(res.data.groups.length, 0);
  res = await api(baseUrl, `/api/groups/${group.id}/messages`, { token: friend.token });
  assert.equal(res.status, 404);
});
