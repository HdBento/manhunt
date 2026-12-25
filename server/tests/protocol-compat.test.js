import test from 'node:test';
import assert from 'node:assert/strict';
import { io as socketClient } from 'socket.io-client';
import {
  startTestServer, api, register, connectSocket, TEST_CENTER, TEST_BASE_SETTINGS,
} from './helpers.js';
import {
  PROTOCOL_VERSION, MIN_SUPPORTED_PROTOCOL, MIN_COMPAT_CLIENT_VERSION, SERVER_VERSION,
  SUPPORTED_PROTOCOLS, SERVER_CAPABILITIES, getProtocolInfo, negotiateClientHandshake,
} from '../protocol.js';

function connectRawSocket(baseUrl, auth = {}, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const socket = socketClient(baseUrl, {
      auth,
      extraHeaders,
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    let welcome = null;
    socket.on('server:welcome', (payload) => { welcome = payload; });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('raw socket timeout'));
    }, 6000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve({ socket, getWelcome: () => welcome });
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

test('protocol unit: constants, getProtocolInfo(), and negotiateClientHandshake() edge cases', () => {
  assert.equal(PROTOCOL_VERSION, 2);
  assert.equal(MIN_SUPPORTED_PROTOCOL, 2);
  assert.equal(MIN_COMPAT_CLIENT_VERSION, '2.0.0');
  assert.ok(Array.isArray(SUPPORTED_PROTOCOLS) && SUPPORTED_PROTOCOLS.includes(2));
  for (const cap of [
    'squads', 'shop_custom', 'gm_live_rules', 'gm_bounty', 'gm_markers',
    'tts_multilang_3', 'tts_gender', 'map_3d', 'offline_map', 'private_voice',
  ]) {
    assert.ok(SERVER_CAPABILITIES.includes(cap), `missing capability ${cap}`);
  }

  const info = getProtocolInfo();
  assert.equal(info.serverVersion, SERVER_VERSION);
  assert.equal(info.protocolVersion, 2);
  assert.equal(info.minClientProtocol, 2);
  assert.equal(info.minClientVersion, '2.0.0');
  assert.deepEqual(info.supportedProtocols, [2]);
  assert.deepEqual(info.capabilities, [...SERVER_CAPABILITIES]);

  // Omitted headers/meta (legacy v2.0.0 client) MUST succeed cleanly
  const legacy = negotiateClientHandshake({});
  assert.equal(legacy.ok, true);
  assert.equal(legacy.compatible, true);
  assert.equal(legacy.negotiatedProtocol, 2);
  assert.equal(legacy.clientMeta.legacyV200, true);
  assert.equal(legacy.updateRecommended, false);

  // Explicit v2.0.0 client with protocol 2 -> compatible, updateRecommended=true
  const v200 = negotiateClientHandshake({ protocolVersion: 2, clientVersion: '2.0.0', platform: 'android' });
  assert.equal(v200.ok, true);
  assert.equal(v200.negotiatedProtocol, 2);
  assert.equal(v200.updateRecommended, true);
  assert.equal(v200.clientMeta.platform, 'android');

  // Current v2.1.0 client -> compatible, updateRecommended=false
  const v210 = negotiateClientHandshake({
    protocolVersion: 2,
    clientVersion: SERVER_VERSION,
    platform: 'web',
    capabilities: ['map_3d', 'offline_map'],
  });
  assert.equal(v210.ok, true);
  assert.equal(v210.updateRecommended, false);
  assert.deepEqual(v210.clientMeta.capabilities, ['map_3d', 'offline_map']);

  // Future client protocol 3 -> gracefully negotiates to server protocol 2
  const future = negotiateClientHandshake({ protocolVersion: 3, clientVersion: '3.0.0', platform: 'ios' });
  assert.equal(future.ok, true);
  assert.equal(future.negotiatedProtocol, 2);
  assert.equal(future.updateRecommended, false);

  // Explicit old protocol < 2 -> rejected with structured upgrade_required
  const tooOld = negotiateClientHandshake({ protocolVersion: 1, clientVersion: '1.0.1' });
  assert.equal(tooOld.ok, false);
  assert.equal(tooOld.compatible, false);
  assert.equal(tooOld.code, 'upgrade_required');
  assert.equal(tooOld.minClientProtocol, 2);
  assert.equal(tooOld.minClientVersion, '2.0.0');
});

test('protocol HTTP middleware: advertises X-Manhunt headers, allows v2.0.0 & headerless clients, rejects protocol < 2 with 426', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  // 1. Headerless v2.0.0 client succeeds and sees server protocol headers + body capabilities
  const noHdr = await api(baseUrl, '/api/config');
  assert.equal(noHdr.status, 200);
  assert.equal(noHdr.headers.get('x-manhunt-server-protocol'), '2');
  assert.equal(noHdr.headers.get('x-manhunt-min-protocol'), '2');
  assert.equal(noHdr.headers.get('x-manhunt-server-version'), SERVER_VERSION);
  assert.equal(noHdr.data.protocolVersion, 2);
  assert.equal(noHdr.data.minClientProtocol, 2);
  assert.equal(noHdr.data.minClientVersion, '2.0.0');
  assert.equal(noHdr.data.serverVersion, SERVER_VERSION);
  assert.ok(Array.isArray(noHdr.data.capabilities) && noHdr.data.capabilities.includes('shop_custom'));

  // 2. Explicit v2.0.0 headers succeed cleanly
  const v200Hdr = await api(baseUrl, '/api/health', {
    headers: { 'X-Manhunt-Protocol': '2', 'X-Manhunt-Client-Version': '2.0.0' },
  });
  assert.equal(v200Hdr.status, 200);
  assert.equal(v200Hdr.data.ok, true);
  assert.equal(v200Hdr.data.protocolVersion, 2);
  assert.equal(v200Hdr.data.minClientVersion, '2.0.0');
  assert.equal(v200Hdr.headers.get('x-manhunt-server-protocol'), '2');

  // 3. Explicit future protocol 3 succeeds cleanly
  const v3Hdr = await api(baseUrl, '/api/health', {
    headers: { 'X-Manhunt-Protocol': '3', 'X-Manhunt-Client-Version': '3.0.0' },
  });
  assert.equal(v3Hdr.status, 200);

  // 4. Explicit old protocol < 2 receives structured 426 Upgrade Required
  const oldProto = await api(baseUrl, '/api/config', {
    headers: { 'X-Manhunt-Protocol': '1', 'X-Manhunt-Client-Version': '1.0.1' },
  });
  assert.equal(oldProto.status, 426);
  assert.equal(oldProto.data.code, 'upgrade_required');
  assert.equal(oldProto.data.minClientProtocol, 2);
  assert.equal(oldProto.data.minClientVersion, '2.0.0');
  assert.equal(oldProto.data.protocolVersion, 2);
  assert.equal(oldProto.data.serverVersion, SERVER_VERSION);
  assert.ok(typeof oldProto.data.error === 'string' && oldProto.data.error.length > 0);
  assert.equal(oldProto.headers.get('x-manhunt-server-protocol'), '2');
  assert.equal(oldProto.headers.get('x-manhunt-min-protocol'), '2');

  const protoZero = await api(baseUrl, '/api/health', {
    headers: { 'X-Manhunt-Protocol': '0' },
  });
  assert.equal(protoZero.status, 426);
  assert.equal(protoZero.data.code, 'upgrade_required');
});

test('protocol Socket.IO handshake: server:welcome capabilities, v2.0.0 compatibility, and protocol < 2 rejection', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const user = await register(baseUrl, 'proto_sock_u1');

  // 1. Socket with protocolVersion < 2 is rejected with upgrade_required metadata
  let rejectedErr = null;
  try {
    await connectRawSocket(baseUrl, { token: user.token, protocolVersion: 1, clientVersion: '1.0.1' });
  } catch (err) {
    rejectedErr = err;
  }
  assert.ok(rejectedErr, 'protocolVersion: 1 socket should be rejected');
  assert.equal(rejectedErr.data?.code, 'upgrade_required');
  assert.equal(rejectedErr.data?.minClientProtocol, 2);
  assert.equal(rejectedErr.data?.minClientVersion, '2.0.0');

  // 2. Legacy v2.0.0 socket (only { token }, zero protocol fields) connects and receives server:welcome
  const legacyConn = await connectRawSocket(baseUrl, { token: user.token });
  const legacyWelcome = legacyConn.getWelcome() || await new Promise((resolve) => legacyConn.socket.once('server:welcome', resolve));
  assert.equal(legacyWelcome.protocolVersion, 2);
  assert.equal(legacyWelcome.minClientProtocol, 2);
  assert.equal(legacyWelcome.minClientVersion, '2.0.0');
  assert.equal(legacyWelcome.serverVersion, SERVER_VERSION);
  assert.equal(legacyWelcome.updateRecommended, false);
  assert.ok(legacyWelcome.capabilities.includes('shop_custom'));
  assert.ok(legacyWelcome.capabilities.includes('tts_multilang_3'));
  assert.ok(legacyWelcome.capabilities.includes('map_3d'));
  legacyConn.socket.disconnect();

  // 3. Explicit v2.0.0 client gets updateRecommended=true, while v2.1.0 client gets updateRecommended=false
  const v200Conn = await connectRawSocket(baseUrl, {
    token: user.token,
    protocolVersion: 2,
    clientVersion: '2.0.0',
    platform: 'android',
  });
  const v200Welcome = v200Conn.getWelcome() || await new Promise((resolve) => v200Conn.socket.once('server:welcome', resolve));
  assert.equal(v200Welcome.updateRecommended, true);
  v200Conn.socket.disconnect();

  const v210Conn = await connectRawSocket(baseUrl, {
    token: user.token,
    protocolVersion: 2,
    clientVersion: SERVER_VERSION,
    platform: 'ios',
    capabilities: ['map_3d', 'offline_map'],
  });
  const v210Welcome = v210Conn.getWelcome() || await new Promise((resolve) => v210Conn.socket.once('server:welcome', resolve));
  assert.equal(v210Welcome.updateRecommended, false);
  v210Conn.socket.disconnect();
});

test('simulated v2.0.0 legacy client (no protocol header, no gender, no shopConfig, legacy boostPrices) plays a full match cleanly', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const gm = await register(baseUrl, 'legacy_gm');
  const hider = await register(baseUrl, 'legacy_h1');
  const seeker = await register(baseUrl, 'legacy_s1');

  // Create game with ONLY v2.0.0 settings (legacy boostPrices, no shopConfig, no shopOpen, no ttsVoiceGender)
  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: gm.token,
    body: {
      name: 'Legacy v2.0.0 Match',
      role: 'gm',
      settings: {
        ...TEST_BASE_SETTINGS,
        economyEnabled: true,
        shopEnabled: true,
        startingCoins: 100,
        boostPrices: { ghost: 55 },
        ttsAnnouncementsEnabled: true,
        ttsLang: 'fr',
      },
    },
  });
  assert.equal(createRes.status, 201);
  const { code, state: createState } = createRes.data;
  assert.equal(createState.settings.shopOpen, true);
  assert.equal(createState.settings.ttsVoiceGender, 'female');
  const ghostDef = createState.shopCatalog.find((b) => b.kind === 'ghost');
  assert.equal(ghostDef.price, 55, 'legacy boostPrices override must still work seamlessly');
  assert.equal(ghostDef.enabled, true);
  assert.equal(ghostDef.remainingGlobalStock, null);

  // Connect legacy sockets (no protocolVersion / clientVersion / capabilities)
  const gmSock = await connectSocket(baseUrl, gm.token);
  const hSock = await connectSocket(baseUrl, hider.token);
  const sSock = await connectSocket(baseUrl, seeker.token);

  assert.equal((await gmSock.emitAck('game:join', { code })).ok, true);
  assert.equal((await hSock.emitAck('game:join', { code, role: 'hider' })).ok, true);
  assert.equal((await sSock.emitAck('game:join', { code, role: 'seeker' })).ok, true);

  // Start match
  assert.equal((await gmSock.emitAck('game:start')).ok, true);
  const activeState = await hSock.waitForState((s) => s.phase === 'active');
  assert.ok(Array.isArray(activeState.bounties));
  assert.ok(Array.isArray(activeState.gmMarkers));

  // Location updates
  assert.equal((await hSock.emitAck('location:update', TEST_CENTER)).ok, true);
  assert.equal((await sSock.emitAck('location:update', TEST_CENTER)).ok, true);

  // Legacy shop:buy using legacy boostPrices (55 coins -> 45 remaining)
  const buyAck = await hSock.emitAck('shop:buy', { kind: 'ghost', activateNow: false });
  assert.equal(buyAck.ok, true);
  assert.equal(buyAck.coins, 45);
  assert.equal(buyAck.inventory.length, 1);

  // Activate boost
  const actAck = await hSock.emitAck('boost:activate', { kind: 'ghost' });
  assert.equal(actAck.ok, true);

  // Manual ping
  const pingAck = await hSock.emitAck('ping:send', { note: 'v2.0.0 ping check' });
  assert.equal(pingAck.ok, true);

  // Capture & accept -> match auto-ends cleanly with seekers victory!
  const tagAck = await sSock.emitAck('tag:attempt', { targetUserId: hider.user.id });
  assert.equal(tagAck.ok, true);
  const accAck = await hSock.emitAck('tag:accept', { tagId: tagAck.tag.id });
  assert.equal(accAck.ok, true);

  const endState = await gmSock.waitForState((s) => s.phase === 'ended');
  assert.equal(endState.winner, 'seekers');
  assert.equal(endState.endReason, 'all_tagged');
});

test('multilingual TTS settings: zh language + male/female gender propagate through settings, gm:updateRules, and gm:announce', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());
  const { baseUrl } = srv;

  const gm = await register(baseUrl, 'tts_zh_gm');
  const h1 = await register(baseUrl, 'tts_zh_h1');
  const s1 = await register(baseUrl, 'tts_zh_s1');

  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: gm.token,
    body: {
      name: 'ZH TTS Match',
      role: 'gm',
      settings: {
        ...TEST_BASE_SETTINGS,
        ttsAnnouncementsEnabled: true,
        ttsLang: 'zh',
        ttsVoiceGender: 'male',
      },
    },
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.data.state.settings.ttsLang, 'zh');
  assert.equal(createRes.data.state.settings.ttsVoiceGender, 'male');

  const { code } = createRes.data;
  const gmSock = await connectSocket(baseUrl, gm.token);
  const hSock = await connectSocket(baseUrl, h1.token);
  const sSock = await connectSocket(baseUrl, s1.token);
  await gmSock.emitAck('game:join', { code });
  await hSock.emitAck('game:join', { code, role: 'hider' });
  await sSock.emitAck('game:join', { code, role: 'seeker' });

  const huntTts = hSock.waitFor('tts:play', (p) => p.cueId === 'hunt_start', 3000);
  await gmSock.emitAck('game:start');
  const huntEv = await huntTts;
  assert.equal(huntEv.lang, 'zh');
  assert.equal(huntEv.gender, 'male');
  assert.ok(/[\u4e00-\u9fff]/.test(huntEv.text), 'expected Chinese cue text for zh');

  // gm:announce with explicit gender/lang override
  const annTts = hSock.waitFor('tts:play', (p) => p.cueId === 'gm_custom' && p.text === '最后两分钟！', 3000);
  const annAck = await gmSock.emitAck('gm:announce', {
    text: '最后两分钟！',
    audience: 'all',
    tone: 'warning',
    speak: true,
    lang: 'zh',
    gender: 'female',
  });
  assert.equal(annAck.ok, true);
  assert.equal(annAck.announcement.lang, 'zh');
  assert.equal(annAck.announcement.gender, 'female');
  const annEv = await annTts;
  assert.equal(annEv.lang, 'zh');
  assert.equal(annEv.gender, 'female');
});
