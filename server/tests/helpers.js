import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io } from 'socket.io-client';
import { createManhuntServer } from '../app.js';

// Every socket created through connectSocket() is tracked per baseUrl so
// startTestServer().close() can always disconnect sockets before closing.
const trackedSockets = new Map();

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startTestServer(overrides = {}) {
  const dataDir = overrides.dataDir ?? mkdtempSync(join(tmpdir(), 'manhunt-test-'));
  const srv = await createManhuntServer({
    dataDir,
    port: 0,
    serveWeb: false,
    authRateLimit: false,
    jwtSecret: 'test-secret',
    mediaKey: 'test-media-key',
    ...overrides,
    dataDir,
  });
  const baseUrl = `http://127.0.0.1:${srv.port}`;
  trackedSockets.set(baseUrl, new Set());

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    const sockets = trackedSockets.get(baseUrl);
    if (sockets) {
      for (const s of [...sockets]) s.disconnect();
      trackedSockets.delete(baseUrl);
    }
    await srv.close();
  }

  return { ...srv, baseUrl, close };
}

export async function api(baseUrl, path, { method = 'GET', token, body, form, raw = false, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  let fetchBody;
  if (form !== undefined) {
    fetchBody = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: fetchBody });
  const contentType = res.headers.get('content-type') || '';
  let data;
  if (raw) {
    data = Buffer.from(await res.arrayBuffer());
  } else if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    data = await res.text();
  }
  return { status: res.status, ok: res.ok, data, headers: res.headers };
}

export async function register(baseUrl, username, password = 'password123') {
  const res = await api(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { username, password, displayName: username },
  });
  if (res.status !== 201) {
    throw new Error(`register(${username}) failed: ${res.status} ${JSON.stringify(res.data)}`);
  }
  return res.data; // { token, user }
}

function safeTest(predicate, payload) {
  try {
    return !!predicate(payload);
  } catch {
    return false;
  }
}

export async function connectSocket(baseUrl, token) {
  const socket = io(baseUrl, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const log = [];
  const waiters = new Set();
  let disconnected = false;

  const wrapper = {
    raw: socket,
    id: socket.id,
    state: null,
    log,

    emit(event, payload) {
      socket.emit(event, payload ?? {});
    },

    emitAck(event, payload = {}, timeout = 8000) {
      return new Promise((resolve, reject) => {
        if (disconnected) return reject(new Error(`socket closed before ack for ${event}`));
        socket.timeout(timeout).emit(event, payload ?? {}, (err, response) => {
          if (err) return reject(new Error(`ack timeout for ${event}`));
          resolve(response);
        });
      });
    },

    waitFor(event, predicate = () => true, timeout = 8000) {
      if (event === 'game:state') return wrapper.waitForState(predicate, timeout);
      // Check events that already arrived but were not consumed yet.
      for (const entry of log) {
        if (!entry.claimed && entry.event === event && safeTest(predicate, entry.payload)) {
          entry.claimed = true;
          return Promise.resolve(entry.payload);
        }
      }
      return new Promise((resolve, reject) => {
        const waiter = { event, predicate, resolve, reject, timer: null, liveOnly: false };
        waiter.timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error(`waitFor(${event}) timed out after ${timeout}ms`));
        }, timeout);
        waiters.add(waiter);
      });
    },

    waitForState(predicate = () => true, timeout = 8000) {
      if (wrapper.state && safeTest(predicate, wrapper.state)) return Promise.resolve(wrapper.state);
      return new Promise((resolve, reject) => {
        const waiter = { event: 'game:state', predicate, resolve, reject, timer: null, liveOnly: true };
        waiter.timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error(`waitForState timed out after ${timeout}ms`));
        }, timeout);
        waiters.add(waiter);
      });
    },

    events(event, predicate = () => true) {
      return log.filter((e) => e.event === event && safeTest(predicate, e.payload)).map((e) => e.payload);
    },

    count(event, predicate = () => true) {
      return wrapper.events(event, predicate).length;
    },

    clear() {
      log.length = 0;
    },

    disconnect() {
      if (disconnected) return;
      disconnected = true;
      for (const w of [...waiters]) {
        clearTimeout(w.timer);
        waiters.delete(w);
      }
      socket.removeAllListeners();
      socket.disconnect();
    },
  };

  socket.onAny((event, payload) => {
    if (event === 'game:state') wrapper.state = payload;
    const entry = { event, payload, at: Date.now(), claimed: false };
    log.push(entry);
    for (const w of [...waiters]) {
      if (w.event !== event) continue;
      if (!safeTest(w.predicate, payload)) continue;
      entry.claimed = true;
      clearTimeout(w.timer);
      waiters.delete(w);
      w.resolve(payload);
    }
  });

  trackedSockets.get(baseUrl)?.add(wrapper);
  return wrapper;
}

export const TEST_CENTER = { lat: 48.8566, lng: 2.3522 };

export const TEST_BASE_SETTINGS = {
  pingMode: 'imprecise',
  pingRadiusMeters: 80,
  pingIntervalSec: 600,
  hideDurationSec: 0,
  playArea: { centerLat: TEST_CENTER.lat, centerLng: TEST_CENTER.lng, radiusMeters: 750 },
  noCamping: false,
  loopShrink: false,
  heightLimitEnabled: false,
  boostsEnabled: false,
  seekerTaggingEnabled: true,
  tagRadiusMeters: 12,
  contestWindowSec: 10,
  timeLimitMin: 0,
};

/**
 * Convenience helper: creates a game as gm1, joins hiders and seekers via sockets,
 * starts it, and returns users, sockets and the live manager game.
 */
export async function startStandardGame(srv, {
  settings = {},
  hiders = 1,
  seekers = 1,
  gmName = 'gm1',
  start = true,
} = {}) {
  const { baseUrl } = srv;
  const gmReg = await register(baseUrl, gmName);
  const createRes = await api(baseUrl, '/api/games', {
    method: 'POST',
    token: gmReg.token,
    body: { name: 'Test Game', role: 'gm', settings: { ...TEST_BASE_SETTINGS, ...settings } },
  });
  if (createRes.status !== 201) throw new Error(`create game failed: ${createRes.status} ${JSON.stringify(createRes.data)}`);
  const { gameId, code } = createRes.data;
  const gmSock = await connectSocket(baseUrl, gmReg.token);
  let ack = await gmSock.emitAck('game:join', { code });
  if (!ack.ok) throw new Error(`gm join failed: ${ack.error}`);

  const hiderList = [];
  for (let i = 0; i < hiders; i++) {
    const reg = await register(baseUrl, `hider${i + 1}`);
    const sock = await connectSocket(baseUrl, reg.token);
    ack = await sock.emitAck('game:join', { code, role: 'hider' });
    if (!ack.ok) throw new Error(`hider join failed: ${ack.error}`);
    hiderList.push({ user: reg.user, token: reg.token, sock });
  }
  const seekerList = [];
  for (let i = 0; i < seekers; i++) {
    const reg = await register(baseUrl, `seeker${i + 1}`);
    const sock = await connectSocket(baseUrl, reg.token);
    ack = await sock.emitAck('game:join', { code, role: 'seeker' });
    if (!ack.ok) throw new Error(`seeker join failed: ${ack.error}`);
    seekerList.push({ user: reg.user, token: reg.token, sock });
  }
  if (start && hiders > 0 && seekers > 0) {
    ack = await gmSock.emitAck('game:start');
    if (!ack.ok) throw new Error(`game start failed: ${ack.error}`);
    await gmSock.waitForState((s) => s.phase === 'active' || s.phase === 'hiding');
  }
  return {
    gameId,
    code,
    gm: { user: gmReg.user, token: gmReg.token, sock: gmSock },
    hiders: hiderList,
    seekers: seekerList,
    game: srv.manager.getGame(gameId),
  };
}
