/* Manhunt service worker — offline app shell + 3D/raster map tile cache + pre-generated TTS cues */
const VERSION = 'manhunt-v2.1.0';
const SHELL_CACHE = `${VERSION}-shell`;
const TILE_CACHE = `${VERSION}-tiles`;
const TTS_CACHE = `${VERSION}-tts`;
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png'];
const MAX_TILES = 900;
const MAX_TTS_CUES = 250;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.allSettled(SHELL_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const keep = new Set([SHELL_CACHE, TILE_CACHE, TTS_CACHE]);
    // Preserve the companion field kit's own cache prefix (/field-kit/ has a dedicated service worker).
    await Promise.all(keys.filter((k) => !keep.has(k) && !k.startsWith('manhunt-kit-')).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

function isTileRequest(url) {
  return (
    /(^|\.)tiles\.openfreemap\.org$/i.test(url.hostname) ||
    /^mt\d\.google\.com$/i.test(url.hostname) ||
    /^khms\d\.google\.com$/i.test(url.hostname) ||
    /(^|\.)(server\.arcgisonline\.com|tile\.openstreetmap\.fr|tile\.openstreetmap\.org|tile\.opentopomap\.org)$/i.test(url.hostname)
  );
}

function isTtsCueRequest(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/api/tts/cue/');
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  for (const key of keys.slice(0, keys.length - maxEntries)) await cache.delete(key);
}

async function handleTile(request) {
  const cache = await caches.open(TILE_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      cache.put(request, response.clone()).then(() => trimCache(TILE_CACHE, MAX_TILES)).catch(() => {});
    }
    return response;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline tile' });
  }
}

async function handleTtsCue(request) {
  const cache = await caches.open(TTS_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).then(() => trimCache(TTS_CACHE, MAX_TTS_CUES)).catch(() => {});
    }
    return response;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline TTS cue' });
  }
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put('/index.html', response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match('/index.html')) || (await cache.match('/')) || new Response('<h1>Manhunt hors-ligne</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

async function handleAsset(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
    return response;
  }).catch(() => null);
  if (cached) return cached;
  const fresh = await network;
  return fresh || new Response('', { status: 504, statusText: 'Offline asset' });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // The companion field kit at /field-kit/ ships its own service worker & cache: never intercept it here.
  if (url.pathname === '/field-kit' || url.pathname.startsWith('/field-kit/')) return;
  if (isTtsCueRequest(url)) { event.respondWith(handleTtsCue(request)); return; }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) return;
  if (url.pathname.startsWith('/downloads/')) return; // Large APK downloads stay network-only.
  if (isTileRequest(url)) { event.respondWith(handleTile(request)); return; }
  if (request.mode === 'navigate') { event.respondWith(handleNavigation(request)); return; }
  if (url.origin === self.location.origin) { event.respondWith(handleAsset(request)); }
});
