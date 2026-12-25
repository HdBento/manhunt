import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';

import {
  createTtsService,
  TTS_CUES,
  TTS_CUE_IDS,
  TTS_LANGS,
  TTS_GENDERS,
  TTS_HASH_RE,
  DEFAULT_VOICE_MALE,
  DEFAULT_VOICE_FEMALE,
  DEFAULT_VOICE_FR,
  DEFAULT_VOICE_EN,
  DEFAULT_TTS_GENDER,
  DEFAULT_TTS_PACK_DIR,
  extractVoicesList,
  isValidMp3Buffer,
} from '../tts.js';
import { createApiRouter } from '../routes.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db.js';
import { createAuthMiddleware } from '../auth.js';
import { addOnline, removeOnline } from '../presence.js';
import { startTestServer, api, register } from './helpers.js';

const EXPECTED_33_CUES = [
  'countdown_start', 'countdown_3', 'countdown_2', 'countdown_1',
  'headstart_start', 'headstart_warning_30', 'hunt_start',
  'zone_warning', 'zone_shrinking', 'zone_final',
  'player_captured', 'player_revived',
  'boost_ghost', 'boost_shield', 'boost_shield_break', 'boost_decoy',
  'boost_tracker', 'boost_sonar', 'boost_jammer', 'boost_smoke', 'boost_surge',
  'chest_spawn', 'chest_opened',
  'squad_separation_warning', 'squad_separation_penalty', 'squad_reunited',
  'danger_alert', 'game_paused', 'game_resumed',
  'victory_seekers', 'victory_hiders', 'victory_draw',
  'gm_custom',
];

// Minimal valid MP3-like frame bytes for testing binary fidelity
const FAKE_MP3_BYTES = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0xff, 0xfb, 0x90, 0x64, 0xde, 0xad, 0xbe, 0xef]);

function makeTempDir(prefix = 'manhunt-tts-test-') {
  return fs.mkdtempSync(path.join(tmpdir(), prefix));
}

function makeJsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json', ...headers }),
    async json() { return body; },
    async arrayBuffer() {
      const buf = Buffer.from(JSON.stringify(body));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  };
}

function makeBinaryResponse(buffer, status = 200, contentType = 'audio/mpeg') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': contentType }),
    async arrayBuffer() {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
  };
}

async function createStandaloneRouterServer({
  speechifyApiKey = 'test-speechify-key',
  speechifyVoiceMale = DEFAULT_VOICE_MALE,
  speechifyVoiceFemale = DEFAULT_VOICE_FEMALE,
  speechifyVoiceFr = '',
  speechifyVoiceEn = '',
  speechifyVoiceZh = '',
  ttsDefaultGender = DEFAULT_TTS_GENDER,
  ttsPackDir = null,
  fetchImpl,
  ttsSpeakRateLimit = 30,
  gamesMock = null,
  ioMock = null,
} = {}) {
  const dataDir = makeTempDir('manhunt-tts-http-');
  const config = {
    ...loadConfig({
      dataDir,
      port: 0,
      serveWeb: false,
      authRateLimit: false,
      jwtSecret: 'tts-http-secret',
      mediaKey: 'tts-http-media-key',
      speechifyApiKey,
      speechifyVoiceFr,
      speechifyVoiceEn,
    }),
    speechifyVoiceMale,
    speechifyVoiceFemale,
    speechifyVoiceZh,
    ttsDefaultGender,
    ttsPackDir,
    ttsSpeakRateLimit,
  };
  const db = openDatabase(config.dbPath);
  const { authRequired } = createAuthMiddleware({ db, jwtSecret: config.jwtSecret });
  const tts = createTtsService(config, { fetchImpl, ttsPackDir });

  const emitted = [];
  const io = ioMock || {
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };

  const games = gamesMock || {
    games: new Map(),
    listHistoryForUser: () => [],
    refreshUserProfile: () => {},
    getGameForMember: () => null,
    getChatHistory: () => [],
  };

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiRouter({ db, games, io, config, authRequired, tts }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    db,
    config,
    tts,
    emitted,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// ───────────────────────────── Unit Tests: Trilingual Catalog & Contract ─────────────────────────────

test('TTS catalog contains all 33 TtsCueIds in FR, EN, and ZH with clean text, gender URLs, and vars interpolation', () => {
  assert.equal(TTS_CUE_IDS.length, 33);
  assert.deepEqual([...TTS_CUE_IDS].sort(), [...EXPECTED_33_CUES].sort());
  assert.deepEqual([...TTS_LANGS], ['fr', 'en', 'zh']);
  assert.deepEqual([...TTS_GENDERS], ['male', 'female']);

  const dataDir = makeTempDir();
  try {
    const tts = createTtsService({ dataDir, speechifyApiKey: 'key-123' }, { ttsPackDir: null });
    assert.equal(tts.enabled, true);
    assert.equal(tts.liveEnabled, true);
    assert.equal(tts.packAvailable, false);
    assert.equal(tts.defaultLang, 'fr');
    assert.equal(tts.defaultGender, 'female');
    assert.equal(tts.model, 'simba-3.5');
    assert.equal(tts.voices.male, DEFAULT_VOICE_MALE);
    assert.equal(tts.voices.female, DEFAULT_VOICE_FEMALE);

    for (const cueId of EXPECTED_33_CUES) {
      assert.equal(tts.hasCue(cueId), true, `missing cue ${cueId}`);
      const fr = tts.getCueText(cueId, 'fr');
      const en = tts.getCueText(cueId, 'en');
      const zh = tts.getCueText(cueId, 'zh');
      assert.ok(fr.length >= 2, `empty FR text for ${cueId}`);
      assert.ok(en.length >= 2, `empty EN text for ${cueId}`);
      assert.ok(zh.length >= 2, `empty ZH text for ${cueId}`);
      assert.ok(/[\u4e00-\u9fff]/.test(zh), `expected Chinese characters for ZH ${cueId}: ${zh}`);
      assert.ok(!/\{[a-zA-Z0-9_]+\}/.test(fr), `unresolved placeholder in FR ${cueId}: ${fr}`);
      assert.ok(!/\{[a-zA-Z0-9_]+\}/.test(en), `unresolved placeholder in EN ${cueId}: ${en}`);
      assert.ok(!/\{[a-zA-Z0-9_]+\}/.test(zh), `unresolved placeholder in ZH ${cueId}: ${zh}`);

      // Backwards-compat URL without gender
      assert.equal(tts.getCueUrl(cueId, 'fr'), `/api/tts/cue/${cueId}?lang=fr`);
      assert.equal(tts.getCueUrl(cueId, 'en'), `/api/tts/cue/${cueId}?lang=en`);
      assert.equal(tts.getCueUrl(cueId, 'zh'), `/api/tts/cue/${cueId}?lang=zh`);
      // Explicit gender URLs
      assert.equal(tts.getCueUrl(cueId, 'zh', 'male'), `/api/tts/cue/${cueId}?lang=zh&gender=male`);
      assert.equal(tts.getCueUrl(cueId, 'fr', 'female'), `/api/tts/cue/${cueId}?lang=fr&gender=female`);
    }

    // Dynamic variable interpolation across FR, EN, and ZH
    assert.match(tts.getCueText('player_captured', 'fr', { name: 'Alex' }), /Alex/);
    assert.match(tts.getCueText('player_captured', 'en', { name: 'Alex' }), /Alex/);
    assert.match(tts.getCueText('player_captured', 'zh', { name: 'Alex' }), /Alex/);
    assert.equal(tts.getCueText('gm_custom', 'zh', { text: '全员前往北门集合！' }), '全员前往北门集合！');
    assert.match(tts.getCueText('zone_warning', 'en', { stage: 3 }), /Stage 3/);
    assert.match(tts.getCueText('zone_warning', 'zh', { stage: 3 }), /3/);
    assert.match(tts.getCueText('squad_separation_warning', 'fr', { squad: 'Alpha' }), /Alpha/);
    assert.match(tts.getCueText('squad_separation_warning', 'zh', { squad: 'Alpha' }), /Alpha/);

    // buildPlayEvent (backwards-compat without gender + explicit gender)
    const staticEv = tts.buildPlayEvent({ cueId: 'hunt_start', lang: 'fr', priority: 'high', audience: 'all', interrupt: true });
    assert.ok(staticEv.id);
    assert.equal(staticEv.cueId, 'hunt_start');
    assert.equal(staticEv.lang, 'fr');
    assert.equal(staticEv.gender, 'female');
    assert.equal(staticEv.text, TTS_CUES.hunt_start.fr);
    assert.equal(staticEv.audioUrl, '/api/tts/cue/hunt_start?lang=fr');
    assert.equal(staticEv.priority, 'high');
    assert.equal(staticEv.audience, 'all');
    assert.equal(staticEv.interrupt, true);
    assert.equal(typeof staticEv.createdAt, 'number');

    const zhMaleEv = tts.buildPlayEvent({ cueId: 'hunt_start', lang: 'zh', gender: 'male', priority: 'high' });
    assert.equal(zhMaleEv.lang, 'zh');
    assert.equal(zhMaleEv.gender, 'male');
    assert.equal(zhMaleEv.text, TTS_CUES.hunt_start.zh);
    assert.equal(zhMaleEv.audioUrl, '/api/tts/cue/hunt_start?lang=zh&gender=male');

    const customEv = tts.buildPlayEvent({ cueId: 'gm_custom', text: 'Annonce spéciale', lang: 'fr', audioUrl: '/api/tts/audio/0123456789abcdef01234567' });
    assert.equal(customEv.cueId, 'gm_custom');
    assert.equal(customEv.text, 'Annonce spéciale');
    assert.equal(customEv.audioUrl, '/api/tts/audio/0123456789abcdef01234567');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// ───────────────────────────── Pre-Generated 198-File Static Pack Tests ─────────────────────────────

test('Pre-generated static TTS pack contains all 198 valid MP3s (33 cues × 3 langs × 2 genders) and serves offline with 0 API calls', async (t) => {
  const manifestPath = path.join(DEFAULT_TTS_PACK_DIR, 'manifest.json');
  assert.equal(fs.existsSync(manifestPath), true, 'server/assets/tts-pack/manifest.json must exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.totalExpected, 198);
  assert.equal(manifest.totalFiles, 198);
  assert.equal(manifest.model, 'simba-3.5');
  assert.deepEqual(manifest.langs, ['fr', 'en', 'zh']);
  assert.deepEqual(manifest.genders, ['male', 'female']);
  assert.equal(manifest.voices.male, DEFAULT_VOICE_MALE);
  assert.equal(manifest.voices.female, DEFAULT_VOICE_FEMALE);

  let upstreamCalls = 0;
  const neverCalledFetch = async () => {
    upstreamCalls += 1;
    throw new Error('Upstream Speechify MUST NOT be called when static pack serves a cue');
  };

  // Serve directly from pack with NO Speechify API key!
  const srv = await createStandaloneRouterServer({
    speechifyApiKey: '',
    ttsPackDir: DEFAULT_TTS_PACK_DIR,
    fetchImpl: neverCalledFetch,
  });
  t.after(() => srv.close());

  assert.equal(srv.tts.packAvailable, true);
  assert.equal(srv.tts.liveEnabled, false);
  assert.equal(srv.tts.enabled, true);

  // Verify /api/config & /api/health expose protocol + pack metadata
  const cfg = await api(srv.baseUrl, '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.protocolVersion, 2);
  assert.equal(cfg.data.minClientProtocol, 2);
  assert.equal(cfg.data.minClientVersion, '2.0.0');
  assert.equal(cfg.data.ttsEnabled, true);
  assert.equal(cfg.data.ttsPackAvailable, true);
  assert.equal(cfg.data.ttsLiveEnabled, false);
  assert.deepEqual(cfg.data.ttsLangs, ['fr', 'en', 'zh']);
  assert.deepEqual(cfg.data.ttsGenders, ['male', 'female']);

  const health = await api(srv.baseUrl, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.protocolVersion, 2);
  assert.ok(Array.isArray(health.data.capabilities) && health.data.capabilities.includes('tts_multilang_3'));

  const user = await register(srv.baseUrl, 'packuser');

  // Verify GET /api/tts/cues & GET /api/tts/pack
  const cuesRes = await api(srv.baseUrl, '/api/tts/cues', { token: user.token });
  assert.equal(cuesRes.status, 200);
  assert.equal(cuesRes.data.packAvailable, true);
  assert.deepEqual(cuesRes.data.langs, ['fr', 'en', 'zh']);
  assert.deepEqual(cuesRes.data.genders, ['male', 'female']);
  assert.equal(cuesRes.data.voices.male, DEFAULT_VOICE_MALE);
  assert.equal(cuesRes.data.voices.female, DEFAULT_VOICE_FEMALE);
  assert.equal(Object.keys(cuesRes.data.cues).length, 33);
  assert.ok(cuesRes.data.cues.hunt_start.zh);

  const packRes = await api(srv.baseUrl, '/api/tts/pack', { token: user.token });
  assert.equal(packRes.status, 200);
  assert.equal(packRes.data.available, true);
  assert.equal(packRes.data.totalFiles, 198);
  assert.equal(packRes.data.totalExpected, 198);
  assert.ok(packRes.data.totalBytes > 500_000, 'Pack total size should exceed 500 KB');

  // Validate ALL 198 files on disk + serve sample matrix over HTTP for every (lang × gender)
  let checkedCount = 0;
  for (const lang of TTS_LANGS) {
    for (const gender of TTS_GENDERS) {
      for (const cueId of TTS_CUE_IDS) {
        const fp = path.join(DEFAULT_TTS_PACK_DIR, lang, gender, `${cueId}.mp3`);
        assert.equal(fs.existsSync(fp), true, `Missing pack file: ${lang}/${gender}/${cueId}.mp3`);
        const buf = fs.readFileSync(fp);
        assert.ok(buf.length >= 1024, `Unexpectedly tiny MP3 (${buf.length}B): ${lang}/${gender}/${cueId}.mp3`);
        assert.equal(isValidMp3Buffer(buf), true, `Invalid MP3 header: ${lang}/${gender}/${cueId}.mp3`);
        checkedCount += 1;
      }

      // HTTP GET /api/tts/cue/hunt_start?lang=...&gender=...
      const httpCue = await api(
        srv.baseUrl,
        `/api/tts/cue/hunt_start?lang=${lang}&gender=${gender}`,
        { token: user.token, raw: true },
      );
      assert.equal(httpCue.status, 200);
      assert.equal(httpCue.headers.get('content-type'), 'audio/mpeg');
      assert.equal(httpCue.headers.get('x-tts-source'), 'pack');
      assert.equal(httpCue.headers.get('x-tts-cache'), 'hit');
      assert.equal(httpCue.headers.get('x-tts-lang'), lang);
      assert.equal(httpCue.headers.get('x-tts-gender'), gender);
      assert.equal(isValidMp3Buffer(httpCue.data), true);
    }
  }
  assert.equal(checkedCount, 198);

  // Verify male vs female audio differs (different voices)
  const maleZh = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=zh&gender=male', { token: user.token, raw: true });
  const femaleZh = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=zh&gender=female', { token: user.token, raw: true });
  assert.notDeepEqual(maleZh.data, femaleZh.data);

  // Backwards-compat v2.0.0 client omitting gender -> resolves to defaultGender ('female') from pack!
  const legacyNoGender = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=fr', { token: user.token, raw: true });
  assert.equal(legacyNoGender.status, 200);
  assert.equal(legacyNoGender.headers.get('x-tts-source'), 'pack');
  assert.equal(legacyNoGender.headers.get('x-tts-gender'), 'female');
  assert.equal(isValidMp3Buffer(legacyNoGender.data), true);

  // POST /api/tts/speak for a catalog cue serves from pack AND makes /api/tts/audio/:id readable
  const speakPackCue = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { cueId: 'zone_final', lang: 'zh', gender: 'male' },
  });
  assert.equal(speakPackCue.status, 200);
  assert.equal(speakPackCue.data.source, 'pack');
  assert.equal(speakPackCue.data.cached, true);
  assert.equal(speakPackCue.data.lang, 'zh');
  assert.equal(speakPackCue.data.gender, 'male');
  assert.equal(speakPackCue.data.voiceId, DEFAULT_VOICE_MALE);
  const fetchedAudio = await api(srv.baseUrl, speakPackCue.data.url, { token: user.token, raw: true });
  assert.equal(fetchedAudio.status, 200);
  assert.equal(isValidMp3Buffer(fetchedAudio.data), true);

  // Custom GM text without Speechify key still falls back gracefully to browser_tts
  const customNoKey = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { text: '紧急通知：请前往广场集合！', lang: 'zh', gender: 'male' },
  });
  assert.equal(customNoKey.status, 503);
  assert.equal(customNoKey.data.fallback, 'browser_tts');
  assert.equal(customNoKey.data.text, '紧急通知：请前往广场集合！');
  assert.equal(customNoKey.data.lang, 'zh');
  assert.equal(customNoKey.data.gender, 'male');

  assert.equal(upstreamCalls, 0);
});

// ───────────────────────────── Unit Tests: Live Speechify FR/EN/ZH Male & Female Synthesis, Caching & Dedup ─────────────────────────────

test('Speechify simba-3.5 live synthesis in FR/EN/ZH for Male & Female voices, deprecated model upgrade, memory+disk cache, and binary MP3', async (t) => {
  const dataDir = makeTempDir();
  const ttsCacheDir = path.join(dataDir, 'tts-cache');
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  const requests = [];
  const mockFetch = async (url, init) => {
    const parsedBody = init.body ? JSON.parse(init.body) : null;
    requests.push({ url, method: init.method, headers: init.headers, body: parsedBody });
    if (parsedBody?.language === 'en-US') {
      return makeBinaryResponse(FAKE_MP3_BYTES, 200, 'audio/mpeg');
    }
    return makeJsonResponse({
      audio_data: FAKE_MP3_BYTES.toString('base64'),
      audio_format: 'mp3',
      billable_characters_count: 42,
    });
  };

  // Deprecated 'simba-multilingual' MUST upgrade to 'simba-3.5'
  const tts = createTtsService({
    ttsCacheDir,
    speechifyApiKey: 'sp-secret-token',
    speechifyModel: 'simba-multilingual',
    speechifyVoiceMale: 'wyatt_32',
    speechifyVoiceFemale: 'geffen_32',
  }, { fetchImpl: mockFetch, ttsPackDir: null });

  assert.equal(tts.model, 'simba-3.5');

  // Synthesize custom text across all 3 languages × 2 genders
  const combos = [
    { lang: 'fr', locale: 'fr-FR', gender: 'female', expectedVoice: 'geffen_32', text: 'Annonce GM FR femme' },
    { lang: 'fr', locale: 'fr-FR', gender: 'male', expectedVoice: 'wyatt_32', text: 'Annonce GM FR homme' },
    { lang: 'en', locale: 'en-US', gender: 'female', expectedVoice: 'geffen_32', text: 'GM notice EN female' },
    { lang: 'en', locale: 'en-US', gender: 'male', expectedVoice: 'wyatt_32', text: 'GM notice EN male' },
    { lang: 'zh', locale: 'zh-CN', gender: 'female', expectedVoice: 'geffen_32', text: '主持人中文女声广播' },
    { lang: 'zh', locale: 'zh-CN', gender: 'male', expectedVoice: 'wyatt_32', text: '主持人中文男声广播' },
  ];

  let firstHash = null;
  for (let i = 0; i < combos.length; i++) {
    const c = combos[i];
    const r = await tts.synthesize({ text: c.text, lang: c.lang, gender: c.gender });
    assert.equal(r.ok, true);
    assert.equal(r.cached, false);
    assert.equal(r.source, 'speechify');
    assert.equal(r.mime, 'audio/mpeg');
    assert.equal(r.lang, c.lang);
    assert.equal(r.gender, c.gender);
    assert.equal(r.voiceId, c.expectedVoice);
    assert.match(r.hash, TTS_HASH_RE);
    assert.equal(r.url, `/api/tts/audio/${r.hash}`);
    assert.deepEqual(r.buffer, FAKE_MP3_BYTES);
    if (i === 0) firstHash = r.hash;

    assert.deepEqual(requests[i].body, {
      input: c.text,
      voice_id: c.expectedVoice,
      model: 'simba-3.5',
      language: c.locale,
      audio_format: 'mp3',
    });
  }
  assert.equal(requests.length, 6);

  // Verify disk file written & memory LRU hit
  const cachedFile = path.join(ttsCacheDir, `${firstHash}.mp3`);
  assert.equal(fs.existsSync(cachedFile), true);
  assert.deepEqual(fs.readFileSync(cachedFile), FAKE_MP3_BYTES);

  const memHit = await tts.synthesize({ text: combos[0].text, lang: 'fr', gender: 'female' });
  assert.equal(memHit.ok, true);
  assert.equal(memHit.cached, true);
  assert.equal(memHit.source, 'memory');
  assert.equal(memHit.hash, firstHash);
  assert.equal(requests.length, 6);

  // Cold instance -> disk cache hit with 0 upstream calls
  const ttsCold = createTtsService({
    ttsCacheDir,
    speechifyApiKey: 'sp-secret-token',
    speechifyModel: 'simba-3.5',
    speechifyVoiceMale: 'wyatt_32',
    speechifyVoiceFemale: 'geffen_32',
  }, { fetchImpl: mockFetch, ttsPackDir: null });

  const diskHit = await ttsCold.synthesize({ text: combos[0].text, lang: 'fr', gender: 'female' });
  assert.equal(diskHit.ok, true);
  assert.equal(diskHit.cached, true);
  assert.equal(diskHit.source, 'disk');
  assert.deepEqual(diskHit.buffer, FAKE_MP3_BYTES);
  assert.equal(requests.length, 6);

  // Path-traversal rejection on readCachedAudio
  assert.deepEqual(tts.readCachedAudio(firstHash), FAKE_MP3_BYTES);
  assert.equal(tts.readCachedAudio('../etc/passwd'), null);
  assert.equal(tts.readCachedAudio('../../package.json'), null);
  assert.equal(tts.readCachedAudio('ABCDEF0123456789ABCDEF01'), null);
  assert.equal(tts.readCachedAudio('0123456789abcdef'), null);
  assert.equal(tts.readCachedAudio('000000000000000000000000'), null);
});

test('Memory LRU eviction promotes recently used entries and reloads evicted ones from disk; prewarmDynamic supports lang+gender', async (t) => {
  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
  };

  const tts = createTtsService({
    ttsCacheDir: path.join(dataDir, 'lru-cache'),
    speechifyApiKey: 'sp-lru-key',
    speechifyVoiceMale: 'wyatt_32',
    speechifyVoiceFemale: 'geffen_32',
  }, { fetchImpl: mockFetch, maxMemoryEntries: 2, ttsPackDir: null });

  const a = await tts.synthesize({ text: 'Phrase A', lang: 'fr', gender: 'female' });
  const b = await tts.synthesize({ text: 'Phrase B', lang: 'fr', gender: 'male' });
  assert.equal(calls, 2);

  // Touch A so B becomes LRU
  const aTouch = await tts.synthesize({ text: 'Phrase A', lang: 'fr', gender: 'female' });
  assert.equal(aTouch.source, 'memory');

  // Synthesize C -> evicts B from memory
  const c = await tts.prewarmDynamic({ text: 'Phrase C', lang: 'zh', gender: 'male' });
  assert.equal(c.ok, true);
  assert.equal(c.lang, 'zh');
  assert.equal(c.gender, 'male');
  assert.equal(c.audioUrl, `/api/tts/audio/${c.hash}`);
  assert.equal(c.fallback, null);
  assert.equal(calls, 3);

  const aStillMem = await tts.synthesize({ text: 'Phrase A', lang: 'fr', gender: 'female' });
  assert.equal(aStillMem.source, 'memory');
  const bFromDisk = await tts.synthesize({ text: 'Phrase B', lang: 'fr', gender: 'male' });
  assert.equal(bFromDisk.source, 'disk');
  assert.equal(bFromDisk.cached, true);
  assert.equal(bFromDisk.hash, b.hash);
  assert.equal(calls, 3);
});

test('Voice discovery parses both array [...] and paginated { voices, next_cursor, has_more } responses cleanly', async (t) => {
  assert.equal(extractVoicesList([{ id: 'a' }]).length, 1);
  assert.equal(extractVoicesList({ voices: [{ id: 'a' }, { id: 'b' }] }).length, 2);
  assert.equal(extractVoicesList({ data: [{ id: 'a' }] }).length, 1);
  assert.deepEqual(extractVoicesList(null), []);

  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  // 1. Array response format
  let arrayVoicesCalls = 0;
  const arrayFetch = async (url, init) => {
    if (url.includes('/v1/voices')) {
      arrayVoicesCalls += 1;
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Authorization, 'Bearer sp-discover-key');
      return makeJsonResponse([
        {
          id: 'fr_basic',
          display_name: 'Claire',
          gender: 'female',
          locale: 'fr-CA',
          type: 'shared',
          models: [{ name: 'simba-3.0', languages: [{ locale: 'fr-CA' }] }],
          tags: ['casual'],
        },
        {
          id: 'female_dramatic_pro',
          display_name: 'Laurentina',
          gender: 'female',
          locale: 'fr-FR',
          type: 'shared',
          staff_pick_rank: 1,
          models: [{ name: 'simba-3.5', languages: [{ locale: 'fr-FR' }] }],
          tags: ['label:new-voice', 'timbre:deep', 'use-case:narration', 'dramatic'],
        },
        {
          id: 'male_tactical_pro',
          display_name: 'Marcus',
          gender: 'male',
          locale: 'en-US',
          type: 'shared',
          staff_pick_rank: 2,
          models: [{ name: 'simba-3.5', languages: [{ locale: 'en-US' }] }],
          tags: ['label:new-voice', 'authoritative', 'crisp', 'narration'],
        },
      ]);
    }
    return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
  };

  const ttsArr = createTtsService({
    ttsCacheDir: path.join(dataDir, 'cache-arr'),
    speechifyApiKey: 'sp-discover-key',
    speechifyVoiceMale: '',
    speechifyVoiceFemale: '',
    speechifyVoiceFr: '',
    speechifyVoiceEn: '',
  }, { fetchImpl: arrayFetch, ttsPackDir: null, discoverVoices: true });

  const r1 = await ttsArr.synthesize({ text: 'Bonjour', lang: 'fr', gender: 'female' });
  assert.equal(r1.ok, true);
  assert.equal(arrayVoicesCalls, 1);
  assert.equal(ttsArr.voices.female, 'female_dramatic_pro');
  assert.equal(ttsArr.voices.male, 'male_tactical_pro');
  assert.equal(r1.voiceId, 'female_dramatic_pro');

  // 2. Paginated { voices, next_cursor, has_more } object format (live Speechify schema!)
  let pageCalls = 0;
  const objFetch = async (url) => {
    if (url.includes('/v1/voices')) {
      pageCalls += 1;
      if (pageCalls === 1) {
        return makeJsonResponse({
          voices: [
            { id: 'v_female_p1', gender: 'female', locale: 'en-US', type: 'shared', models: [{ name: 'simba-3.5' }], tags: ['use-case:gaming', 'narration'] },
          ],
          has_more: true,
          next_cursor: 'cursor-page-2',
        });
      }
      assert.match(url, /cursor=cursor-page-2/);
      return makeJsonResponse({
        voices: [
          { id: 'v_male_p2', gender: 'male', locale: 'en-US', type: 'shared', staff_pick_rank: 1, models: [{ name: 'simba-3.5' }], tags: ['label:new-voice', 'timbre:deep', 'narration'] },
        ],
        has_more: false,
        next_cursor: null,
      });
    }
    return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
  };

  const ttsObj = createTtsService({
    ttsCacheDir: path.join(dataDir, 'cache-obj'),
    speechifyApiKey: 'sp-discover-obj',
    speechifyVoiceMale: '',
    speechifyVoiceFemale: '',
    speechifyVoiceFr: '',
    speechifyVoiceEn: '',
  }, { fetchImpl: objFetch, ttsPackDir: null, discoverVoices: true });

  const rObj = await ttsObj.synthesize({ text: '测试语音', lang: 'zh', gender: 'male' });
  assert.equal(rObj.ok, true);
  assert.equal(pageCalls, 2);
  assert.equal(ttsObj.voices.female, 'v_female_p1');
  assert.equal(ttsObj.voices.male, 'v_male_p2');
  assert.equal(rObj.voiceId, 'v_male_p2');

  // 3. Fallback defaults when /v1/voices fails
  const fallbackSpeechCalls = [];
  const failingVoicesFetch = async (url, init) => {
    if (url.includes('/v1/voices')) return makeJsonResponse({ error: 'rate limited' }, 503);
    fallbackSpeechCalls.push(JSON.parse(init.body));
    return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
  };
  const ttsFallback = createTtsService({
    ttsCacheDir: path.join(dataDir, 'cache-fb'),
    speechifyApiKey: 'sp-key',
    speechifyVoiceMale: '',
    speechifyVoiceFemale: '',
    speechifyVoiceFr: '',
    speechifyVoiceEn: '',
  }, { fetchImpl: failingVoicesFetch, ttsPackDir: null, discoverVoices: true });

  const rf = await ttsFallback.synthesize({ cueId: 'countdown_1', lang: 'fr' });
  assert.equal(rf.ok, true);
  assert.equal(fallbackSpeechCalls[0].voice_id, DEFAULT_VOICE_FR);
});

test('In-flight deduplication ensures concurrent requests trigger only one Speechify API call', async (t) => {
  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  let speechFetchCount = 0;
  const mockFetch = async () => {
    speechFetchCount += 1;
    await new Promise((r) => setTimeout(r, 60));
    return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
  };

  const tts = createTtsService({
    ttsCacheDir: path.join(dataDir, 'tts-cache'),
    speechifyApiKey: 'sp-dedup-key',
    speechifyVoiceMale: DEFAULT_VOICE_MALE,
    speechifyVoiceFemale: DEFAULT_VOICE_FEMALE,
  }, { fetchImpl: mockFetch, ttsPackDir: null });

  const results = await Promise.all([
    tts.synthesize({ text: 'Dedup test ZH', lang: 'zh', gender: 'male' }),
    tts.synthesize({ text: 'Dedup test ZH', lang: 'zh', gender: 'male' }),
    tts.synthesize({ text: 'Dedup test ZH', lang: 'zh', gender: 'male' }),
    tts.synthesize({ text: 'Dedup test ZH', lang: 'zh', gender: 'male' }),
    tts.synthesize({ text: 'Dedup test ZH', lang: 'zh', gender: 'male' }),
  ]);

  assert.equal(speechFetchCount, 1);
  for (const res of results) {
    assert.equal(res.ok, true);
    assert.equal(res.hash, results[0].hash);
    assert.deepEqual(res.buffer, FAKE_MP3_BYTES);
  }
});

test('Graceful browser_tts fallback when unconfigured (no pack + no key), upstream errors, malformed payload, or timeout', async (t) => {
  const dataDir = makeTempDir();
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  // 1. Unconfigured API key + no static pack
  const ttsDisabled = createTtsService({
    ttsCacheDir: path.join(dataDir, 'disabled'),
    speechifyApiKey: '',
  }, { ttsPackDir: null });
  assert.equal(ttsDisabled.enabled, false);
  assert.equal(ttsDisabled.liveEnabled, false);
  assert.equal(ttsDisabled.packAvailable, false);
  assert.equal(ttsDisabled.getCueUrl('hunt_start', 'fr'), null);

  const disabledRes = await ttsDisabled.synthesize({ cueId: 'hunt_start', lang: 'zh', gender: 'male' });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.fallback, 'browser_tts');
  assert.equal(disabledRes.text, TTS_CUES.hunt_start.zh);

  const prewarmDisabled = await ttsDisabled.prewarmDynamic({ text: 'Alerte GM', lang: 'fr' });
  assert.equal(prewarmDisabled.ok, false);
  assert.equal(prewarmDisabled.audioUrl, null);
  assert.equal(prewarmDisabled.fallback, 'browser_tts');
  assert.equal(prewarmDisabled.text, 'Alerte GM');

  // 2. Upstream HTTP 500
  const tts500 = createTtsService({
    ttsCacheDir: path.join(dataDir, 'err500'),
    speechifyApiKey: 'key',
    speechifyVoiceMale: DEFAULT_VOICE_MALE,
    speechifyVoiceFemale: DEFAULT_VOICE_FEMALE,
  }, {
    ttsPackDir: null,
    fetchImpl: async () => makeJsonResponse({ error: 'internal' }, 500),
  });
  const res500 = await tts500.synthesize({ text: 'Test erreur serveur', lang: 'fr' });
  assert.equal(res500.ok, false);
  assert.equal(res500.fallback, 'browser_tts');
  assert.equal(res500.text, 'Test erreur serveur');

  // 3. Upstream malformed JSON (missing audio_data)
  const ttsBadJson = createTtsService({
    ttsCacheDir: path.join(dataDir, 'badjson'),
    speechifyApiKey: 'key',
    speechifyVoiceMale: DEFAULT_VOICE_MALE,
    speechifyVoiceFemale: DEFAULT_VOICE_FEMALE,
  }, {
    ttsPackDir: null,
    fetchImpl: async () => makeJsonResponse({ unexpected: true }, 200),
  });
  const resBad = await ttsBadJson.synthesize({ text: 'Test payload invalide', lang: 'en' });
  assert.equal(resBad.ok, false);
  assert.equal(resBad.fallback, 'browser_tts');

  // 4. Upstream timeout
  const ttsTimeout = createTtsService({
    ttsCacheDir: path.join(dataDir, 'timeout'),
    speechifyApiKey: 'key',
    speechifyVoiceMale: DEFAULT_VOICE_MALE,
    speechifyVoiceFemale: DEFAULT_VOICE_FEMALE,
  }, {
    ttsPackDir: null,
    timeoutMs: 60,
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }),
  });
  const resTimeout = await ttsTimeout.synthesize({ text: 'Test timeout', lang: 'zh' });
  assert.equal(resTimeout.ok, false);
  assert.equal(resTimeout.fallback, 'browser_tts');
  assert.match(resTimeout.error, /Délai dépassé|timeout/i);
});

// ───────────────────────────── HTTP REST Route Tests (Live Speechify Path) ─────────────────────────────

test('HTTP routes: /api/config, /api/tts/cues, /api/tts/cue/:cueId (fr/en/zh + male/female + legacy), /api/tts/speak, /api/tts/audio/:hash & rate limit', async (t) => {
  const upstreamPayloads = [];
  let failNextUpstream = false;

  const srv = await createStandaloneRouterServer({
    speechifyApiKey: 'http-test-key',
    ttsPackDir: null,
    ttsSpeakRateLimit: 5,
    fetchImpl: async (_url, init) => {
      upstreamPayloads.push(JSON.parse(init.body));
      if (failNextUpstream) {
        return makeJsonResponse({ error: 'upstream outage' }, 502);
      }
      return makeJsonResponse({ audio_data: FAKE_MP3_BYTES.toString('base64') });
    },
  });
  t.after(() => srv.close());

  // 1. GET /api/config exposes v2.1 protocol + TTS metadata
  const cfgRes = await api(srv.baseUrl, '/api/config');
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.data.protocolVersion, 2);
  assert.equal(cfgRes.data.minClientVersion, '2.0.0');
  assert.equal(cfgRes.data.ttsEnabled, true);
  assert.equal(cfgRes.data.ttsDefaultLang, 'fr');
  assert.equal(cfgRes.data.ttsDefaultGender, 'female');
  assert.deepEqual(cfgRes.data.ttsLangs, ['fr', 'en', 'zh']);
  assert.deepEqual(cfgRes.data.ttsGenders, ['male', 'female']);
  assert.ok(Array.isArray(cfgRes.data.presets) && cfgRes.data.presets.length === 4);
  assert.ok(Array.isArray(cfgRes.data.shopCatalog) && cfgRes.data.shopCatalog.length === 9);
  assert.ok(Array.isArray(cfgRes.data.customEmojis) && cfgRes.data.customEmojis.length === 24);

  const user = await register(srv.baseUrl, 'ttsplayer1');

  // 2. GET /api/tts/cues requires auth
  const unauthCues = await api(srv.baseUrl, '/api/tts/cues');
  assert.equal(unauthCues.status, 401);

  const cuesRes = await api(srv.baseUrl, '/api/tts/cues', { token: user.token });
  assert.equal(cuesRes.status, 200);
  assert.equal(cuesRes.data.enabled, true);
  assert.equal(cuesRes.data.defaultLang, 'fr');
  assert.equal(cuesRes.data.defaultGender, 'female');
  assert.deepEqual(cuesRes.data.langs, ['fr', 'en', 'zh']);
  assert.deepEqual(cuesRes.data.genders, ['male', 'female']);
  assert.equal(Object.keys(cuesRes.data.cues).length, 33);

  // 3. GET /api/tts/cue/:cueId via Bearer token (legacy v2.0.0 request omitting gender!)
  const cueMiss = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=fr', { token: user.token, raw: true });
  assert.equal(cueMiss.status, 200);
  assert.equal(cueMiss.headers.get('content-type'), 'audio/mpeg');
  assert.equal(cueMiss.headers.get('cache-control'), 'private, max-age=604800, immutable');
  assert.equal(cueMiss.headers.get('x-tts-cache'), 'miss');
  assert.equal(cueMiss.headers.get('x-tts-gender'), 'female');
  assert.deepEqual(cueMiss.data, FAKE_MP3_BYTES);
  assert.equal(upstreamPayloads.length, 1);
  assert.equal(upstreamPayloads[0].voice_id, DEFAULT_VOICE_FEMALE);
  assert.equal(upstreamPayloads[0].language, 'fr-FR');

  // 4. GET /api/tts/cue/:cueId via ?token= query param -> cache hit!
  const cueHit = await api(
    srv.baseUrl,
    `/api/tts/cue/hunt_start?lang=fr&token=${encodeURIComponent(user.token)}`,
    { raw: true },
  );
  assert.equal(cueHit.status, 200);
  assert.equal(cueHit.headers.get('x-tts-cache'), 'hit');
  assert.deepEqual(cueHit.data, FAKE_MP3_BYTES);
  assert.equal(upstreamPayloads.length, 1);

  // ZH + Male cue
  const cueZhMale = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=zh&gender=male', { token: user.token, raw: true });
  assert.equal(cueZhMale.status, 200);
  assert.equal(cueZhMale.headers.get('x-tts-lang'), 'zh');
  assert.equal(cueZhMale.headers.get('x-tts-gender'), 'male');
  assert.equal(upstreamPayloads.length, 2);
  assert.equal(upstreamPayloads[1].voice_id, DEFAULT_VOICE_MALE);
  assert.equal(upstreamPayloads[1].language, 'zh-CN');

  // Unknown cue -> 404
  const unknownCue = await api(srv.baseUrl, '/api/tts/cue/not_a_real_cue', { token: user.token });
  assert.equal(unknownCue.status, 404);

  // 5. POST /api/tts/speak -> synthesize custom text in ZH Male & stream via /api/tts/audio/:hash
  const speak1 = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { text: '主持人开启最终决赛圈！', lang: 'zh', gender: 'male' },
  });
  assert.equal(speak1.status, 200);
  assert.match(speak1.data.id, TTS_HASH_RE);
  assert.equal(speak1.data.url, `/api/tts/audio/${speak1.data.id}`);
  assert.equal(speak1.data.mime, 'audio/mpeg');
  assert.equal(speak1.data.cached, false);
  assert.equal(speak1.data.lang, 'zh');
  assert.equal(speak1.data.gender, 'male');
  assert.equal(speak1.data.voiceId, DEFAULT_VOICE_MALE);
  assert.equal(speak1.data.text, '主持人开启最终决赛圈！');
  assert.equal(upstreamPayloads.length, 3);
  assert.equal(upstreamPayloads[2].language, 'zh-CN');
  assert.equal(upstreamPayloads[2].voice_id, DEFAULT_VOICE_MALE);

  // Second POST /api/tts/speak for same text/lang/gender -> cached: true
  const speak2 = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { text: '主持人开启最终决赛圈！', lang: 'zh', gender: 'male' },
  });
  assert.equal(speak2.status, 200);
  assert.equal(speak2.data.cached, true);
  assert.equal(speak2.data.id, speak1.data.id);
  assert.equal(upstreamPayloads.length, 3);

  // GET /api/tts/audio/:hash via ?token=
  const audioByQuery = await api(
    srv.baseUrl,
    `${speak1.data.url}?token=${encodeURIComponent(user.token)}`,
    { raw: true },
  );
  assert.equal(audioByQuery.status, 200);
  assert.equal(audioByQuery.headers.get('content-type'), 'audio/mpeg');
  assert.equal(audioByQuery.headers.get('cache-control'), 'private, max-age=86400');
  assert.deepEqual(audioByQuery.data, FAKE_MP3_BYTES);

  // Path traversal & invalid hash rejection on /api/tts/audio/:hash
  const traversalEncoded = await api(srv.baseUrl, '/api/tts/audio/..%2F..%2Fetc%2Fpasswd', { token: user.token });
  assert.equal(traversalEncoded.status, 400);
  const badLen = await api(srv.baseUrl, '/api/tts/audio/deadbeef', { token: user.token });
  assert.equal(badLen.status, 400);
  const badCase = await api(srv.baseUrl, `/api/tts/audio/${'A'.repeat(24)}`, { token: user.token });
  assert.equal(badCase.status, 400);
  const missingHash = await api(srv.baseUrl, `/api/tts/audio/${'f'.repeat(24)}`, { token: user.token });
  assert.equal(missingHash.status, 404);

  // Upstream failure -> 503 with browser_tts fallback
  failNextUpstream = true;
  const speakFail = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { text: 'Phrase non cachée en panne', lang: 'fr' },
  });
  assert.equal(speakFail.status, 503);
  assert.equal(speakFail.data.fallback, 'browser_tts');
  assert.equal(speakFail.data.text, 'Phrase non cachée en panne');

  const cueFail = await api(srv.baseUrl, '/api/tts/cue/zone_final?lang=en', { token: user.token });
  assert.equal(cueFail.status, 503);
  assert.equal(cueFail.data.fallback, 'browser_tts');
  assert.equal(cueFail.data.text, TTS_CUES.zone_final.en);

  // Rate limit check on POST /api/tts/speak (configured limit: 5; already used 3)
  failNextUpstream = false;
  const speak4 = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { cueId: 'countdown_1', lang: 'en', gender: 'female' },
  });
  assert.equal(speak4.status, 200);
  const speak5 = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { cueId: 'countdown_2', lang: 'en', gender: 'female' },
  });
  assert.equal(speak5.status, 200);
  const speak6 = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { cueId: 'countdown_3', lang: 'en', gender: 'female' },
  });
  assert.equal(speak6.status, 429);
});

test('HTTP routes: unconfigured TTS without pack returns ttsEnabled=false and 503 browser_tts fallback', async (t) => {
  const srv = await createStandaloneRouterServer({ speechifyApiKey: '', ttsPackDir: null });
  t.after(() => srv.close());

  const cfg = await api(srv.baseUrl, '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.ttsEnabled, false);
  assert.equal(cfg.data.ttsPackAvailable, false);
  assert.equal(cfg.data.ttsLiveEnabled, false);

  const user = await register(srv.baseUrl, 'ttsdisabled');
  const cueRes = await api(srv.baseUrl, '/api/tts/cue/hunt_start?lang=fr', { token: user.token });
  assert.equal(cueRes.status, 503);
  assert.equal(cueRes.data.fallback, 'browser_tts');
  assert.equal(cueRes.data.text, TTS_CUES.hunt_start.fr);

  const speakRes = await api(srv.baseUrl, '/api/tts/speak', {
    method: 'POST',
    token: user.token,
    body: { text: 'Fallback navigateur' },
  });
  assert.equal(speakRes.status, 503);
  assert.equal(speakRes.data.fallback, 'browser_tts');
  assert.equal(speakRes.data.text, 'Fallback navigateur');
});

test('HTTP routes: GET /api/games/:id/messages?channel=squad and POST /api/groups/:id/invite-game', async (t) => {
  let mockGame = null;
  let resolveKeyCalled = 0;

  const gamesMock = {
    games: new Map(),
    listHistoryForUser: () => [],
    refreshUserProfile: () => {},
    getGameForMember(gameId, userId) {
      if (!mockGame || mockGame.id !== gameId || !mockGame.players[userId]) return null;
      return mockGame;
    },
    resolveMessageChannelKey(game, userId, channel) {
      resolveKeyCalled += 1;
      if (channel === 'squad') {
        const sq = game.players[userId]?.squadId;
        return sq ? `squad:${sq}` : null;
      }
      return channel;
    },
    getChatHistory(game, userId, channel) {
      if (channel === 'squad') {
        const sq = game.players[userId]?.squadId;
        return [{ id: 'm1', channel: 'squad', text: `secret-${sq}`, userId }];
      }
      return [];
    },
  };

  const srv = await createStandaloneRouterServer({ speechifyApiKey: '', ttsPackDir: null, gamesMock });
  t.after(() => srv.close());

  const alice = await register(srv.baseUrl, 'sqalice');
  const bob = await register(srv.baseUrl, 'sqbob');
  const carol = await register(srv.baseUrl, 'sqcarol');
  const outsider = await register(srv.baseUrl, 'sqout');

  mockGame = {
    id: 'game-v2-1',
    code: 'HUNT99',
    name: 'Paris Ops',
    phase: 'lobby',
    players: {
      [alice.user.id]: { id: alice.user.id, role: 'hider', squadId: 'alpha' },
      [bob.user.id]: { id: bob.user.id, role: 'hider', squadId: null },
    },
  };

  const sqAlice = await api(srv.baseUrl, '/api/games/game-v2-1/messages?channel=squad', { token: alice.token });
  assert.equal(sqAlice.status, 200);
  assert.equal(sqAlice.data.channel, 'squad');
  assert.equal(sqAlice.data.messages[0].text, 'secret-alpha');

  const sqBob = await api(srv.baseUrl, '/api/games/game-v2-1/messages?channel=squad', { token: bob.token });
  assert.equal(sqBob.status, 403);
  assert.ok(resolveKeyCalled >= 2);

  await api(srv.baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'sqbob' } });
  await api(srv.baseUrl, '/api/friends/respond', { method: 'POST', token: bob.token, body: { userId: alice.user.id, accept: true } });
  await api(srv.baseUrl, '/api/friends/request', { method: 'POST', token: alice.token, body: { username: 'sqcarol' } });
  await api(srv.baseUrl, '/api/friends/respond', { method: 'POST', token: carol.token, body: { userId: alice.user.id, accept: true } });

  const grpRes = await api(srv.baseUrl, '/api/groups', {
    method: 'POST',
    token: alice.token,
    body: { name: 'Team Nocturne', memberIds: [bob.user.id, carol.user.id] },
  });
  assert.equal(grpRes.status, 201);
  const groupId = grpRes.data.group.id;

  const forbidden = await api(srv.baseUrl, `/api/groups/${groupId}/invite-game`, {
    method: 'POST',
    token: outsider.token,
    body: { gameId: 'game-v2-1' },
  });
  assert.equal(forbidden.status, 403);

  addOnline(carol.user.id);
  addOnline(bob.user.id);
  t.after(() => {
    removeOnline(carol.user.id);
    removeOnline(bob.user.id);
  });

  const invRes = await api(srv.baseUrl, `/api/groups/${groupId}/invite-game`, {
    method: 'POST',
    token: alice.token,
    body: { gameId: 'game-v2-1' },
  });
  assert.equal(invRes.status, 200);
  assert.equal(invRes.data.ok, true);
  assert.deepEqual(invRes.data.invitedUserIds, [carol.user.id]);
  assert.equal(invRes.data.code, 'HUNT99');

  const invites = srv.emitted.filter((e) => e.event === 'game:invite');
  assert.equal(invites.length, 1);
  assert.equal(invites[0].room, `user:${carol.user.id}`);
  assert.equal(invites[0].payload.gameId, 'game-v2-1');
  assert.equal(invites[0].payload.code, 'HUNT99');
  assert.equal(invites[0].payload.gameName, 'Paris Ops');
  assert.equal(invites[0].payload.groupId, groupId);
  assert.equal(invites[0].payload.groupName, 'Team Nocturne');
  assert.equal(invites[0].payload.fromName, alice.user.displayName);
});

test('Full app integration smoke test via startTestServer() serves pre-generated static TTS pack even without API key', async (t) => {
  const srv = await startTestServer({ speechifyApiKey: '' });
  t.after(() => srv.close());

  const cfg = await api(srv.baseUrl, '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.protocolVersion, 2);
  assert.equal(cfg.data.ttsEnabled, true);
  assert.equal(cfg.data.ttsPackAvailable, true);
  assert.equal(cfg.data.ttsLiveEnabled, false);
  assert.equal(cfg.data.presets.length, 4);
  assert.equal(cfg.data.shopCatalog.length, 9);
  assert.equal(cfg.data.customEmojis.length, 24);

  const user = await register(srv.baseUrl, 'smokeuser');
  const cues = await api(srv.baseUrl, '/api/tts/cues', { token: user.token });
  assert.equal(cues.status, 200);
  assert.equal(cues.data.packAvailable, true);
  assert.equal(Object.keys(cues.data.cues).length, 33);

  const zhCue = await api(srv.baseUrl, '/api/tts/cue/countdown_3?lang=zh&gender=female', { token: user.token, raw: true });
  assert.equal(zhCue.status, 200);
  assert.equal(zhCue.headers.get('x-tts-source'), 'pack');
  assert.equal(isValidMp3Buffer(zhCue.data), true);
});
