import {
  OPENFREEMAP_GLYPHS_URL,
  OPENFREEMAP_PLANET_URL,
  getMapVisualMode,
  resolveMapTileProvider,
  type MapVisualMode,
} from './mapTiles';
import type { MapTileStyle } from './types';

/** Must stay in exact sync with TILE_CACHE in public/sw.js. */
export const OFFLINE_TILE_CACHE_NAME = 'manhunt-v2.1.0-tiles';
export const OFFLINE_AREAS_STORAGE_KEY = 'mh_offline_map_areas_v1';
export const MAX_OFFLINE_TILES = 220;

const VECTOR_MIN_ZOOM = 12;
const VECTOR_MAX_ZOOM = 14; // OpenFreeMap planet native maxzoom (overzooms smoothly to z21+)
const RASTER_ZOOMS = [12, 13, 14, 15, 16];
const FONT_FAMILIES = ['Noto Sans Regular', 'Noto Sans Bold'];
const FONT_RANGES = ['0-255', '256-511', '8192-8447'];
const CONCURRENCY = 6;
const AVG_ESTIMATED_TILE_BYTES = 28_000;

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface OfflineAreaMeta {
  id: string;
  label?: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  tileStyle: MapTileStyle;
  visualMode: MapVisualMode;
  tileCount: number;
  bytes: number;
  savedAt: number;
}

export interface OfflineDownloadProgress {
  done: number;
  total: number;
  pct: number;
  bytes: number;
  failed: number;
  stage: 'resolving' | 'downloading' | 'done' | 'cancelled';
}

export interface DownloadOfflineAreaOptions {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  tileStyle: MapTileStyle;
  label?: string;
  includeRasterBackup?: boolean;
  maxTiles?: number;
  signal?: AbortSignal;
  onProgress?: (progress: OfflineDownloadProgress) => void;
}

export interface DownloadOfflineAreaResult {
  area: OfflineAreaMeta;
  done: number;
  total: number;
  failed: number;
  bytes: number;
  cancelled: boolean;
}

export interface OfflineCacheStats {
  cachedTileCount: number;
  estimatedMb: number;
  estimatedBytes: number;
  savedAreas: OfflineAreaMeta[];
  supported: boolean;
}

/** Standard Web Mercator XYZ slippy tile coordinate calculation. */
export function latLngToTileXY(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const n = 2 ** zoom;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/**
 * Computes exact XYZ tile coordinates covering `radiusMeters * 1.4` around `(centerLat, centerLng)`
 * across the given zoom levels, capped safely at `maxTiles` while prioritizing lower zooms and
 * tiles closest to the play-area center.
 */
export function computeTilesForArea(
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  zooms: number[],
  maxTiles = MAX_OFFLINE_TILES,
): TileCoord[] {
  const paddedRadius = Math.max(150, radiusMeters) * 1.4;
  const earthR = 6378137;
  const latRad = (centerLat * Math.PI) / 180;
  const dLat = (paddedRadius / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.08, Math.cos(latRad));

  const minLat = centerLat - dLat;
  const maxLat = centerLat + dLat;
  const minLng = centerLng - dLng;
  const maxLng = centerLng + dLng;

  const out: TileCoord[] = [];
  const sortedZooms = [...zooms].sort((a, b) => a - b);

  for (const z of sortedZooms) {
    if (out.length >= maxTiles) break;
    const nw = latLngToTileXY(maxLat, minLng, z);
    const se = latLngToTileXY(minLat, maxLng, z);
    const centerTile = latLngToTileXY(centerLat, centerLng, z);

    const levelTiles: (TileCoord & { dist2: number })[] = [];
    for (let x = nw.x; x <= se.x; x++) {
      for (let y = nw.y; y <= se.y; y++) {
        const dx = x - centerTile.x;
        const dy = y - centerTile.y;
        levelTiles.push({ z, x, y, dist2: dx * dx + dy * dy });
      }
    }
    levelTiles.sort((a, b) => a.dist2 - b.dist2);

    const remaining = maxTiles - out.length;
    for (let i = 0; i < Math.min(levelTiles.length, remaining); i++) {
      const { z: tz, x, y } = levelTiles[i];
      out.push({ z: tz, x, y });
    }
  }

  return out;
}

function buildRasterTileUrl(template: string, subdomains: string[] | undefined, t: TileCoord): string {
  const sub = subdomains?.length ? subdomains[(t.x + t.y) % subdomains.length] : '0';
  return template
    .replace('{s}', sub)
    .replace('{z}', String(t.z))
    .replace('{x}', String(t.x))
    .replace('{y}', String(t.y));
}

function buildGlyphUrls(): string[] {
  const urls: string[] = [];
  for (const font of FONT_FAMILIES) {
    const encoded = encodeURIComponent(font);
    for (const range of FONT_RANGES) {
      urls.push(
        OPENFREEMAP_GLYPHS_URL.replace('{fontstack}', encoded).replace('{range}', range),
      );
    }
  }
  return urls;
}

function readSavedAreas(): OfflineAreaMeta[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OFFLINE_AREAS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a) => a && typeof a.id === 'string' && typeof a.centerLat === 'number');
  } catch {
    return [];
  }
}

function writeSavedAreas(areas: OfflineAreaMeta[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(OFFLINE_AREAS_STORAGE_KEY, JSON.stringify(areas.slice(0, 12)));
  } catch {
    // Ignore storage quota errors.
  }
}

/**
 * Quick synchronous estimate of how many tiles and roughly how many MB an offline download will take.
 */
export function estimateOfflineAreaTiles(opts: {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  tileStyle: MapTileStyle;
  maxTiles?: number;
}): { tileCount: number; estimatedMb: number } {
  const cap = Math.max(16, Math.min(MAX_OFFLINE_TILES, opts.maxTiles ?? MAX_OFFLINE_TILES));
  const vectorTiles = computeTilesForArea(
    opts.centerLat,
    opts.centerLng,
    opts.radiusMeters,
    [VECTOR_MIN_ZOOM, 13, VECTOR_MAX_ZOOM],
    Math.min(60, cap),
  );
  const fixedAssets = 1 + FONT_FAMILIES.length * FONT_RANGES.length;
  const remaining = Math.max(0, cap - vectorTiles.length - fixedAssets);
  const mode = getMapVisualMode(opts.tileStyle);
  const rasterZooms = mode === 'satellite' || opts.tileStyle === 'esri_dark' || opts.tileStyle === 'esri_light'
    ? RASTER_ZOOMS
    : [13, 14, 15];
  const rasterTiles = remaining > 0
    ? computeTilesForArea(opts.centerLat, opts.centerLng, opts.radiusMeters, rasterZooms, remaining)
    : [];
  const total = Math.min(cap, vectorTiles.length + fixedAssets + rasterTiles.length);
  const avgBytes = mode === 'satellite' ? 42_000 : 26_000;
  return {
    tileCount: total,
    estimatedMb: Number(((total * avgBytes) / (1024 * 1024)).toFixed(1)),
  };
}

async function resolveOpenFreeMapTemplate(
  cache: Cache | null,
  signal?: AbortSignal,
): Promise<{ template: string | null; tileJsonBytes: number }> {
  try {
    const req = new Request(OPENFREEMAP_PLANET_URL, { mode: 'cors' });
    const res = await fetch(req, { signal });
    if (res.ok) {
      const cloneForCache = res.clone();
      const text = await res.text();
      if (cache) {
        await cache.put(req, cloneForCache).catch(() => {});
      }
      const parsed = JSON.parse(text) as { tiles?: string[] };
      const template = Array.isArray(parsed.tiles) && parsed.tiles.length > 0 ? parsed.tiles[0] : null;
      return { template, tileJsonBytes: text.length };
    }
  } catch {
    // Fallback to already cached TileJSON if offline.
    if (cache) {
      try {
        const cached = await cache.match(OPENFREEMAP_PLANET_URL, { ignoreVary: true });
        if (cached) {
          const text = await cached.text();
          const parsed = JSON.parse(text) as { tiles?: string[] };
          const template = Array.isArray(parsed.tiles) && parsed.tiles.length > 0 ? parsed.tiles[0] : null;
          return { template, tileJsonBytes: text.length };
        }
      } catch {
        // Ignore parse failures.
      }
    }
  }
  return { template: null, tileJsonBytes: 0 };
}

/**
 * Pre-downloads and caches all map assets covering `radiusMeters * 1.4` across z12..z16
 * (OpenFreeMap 3D vector tiles + TileJSON + font glyphs + Google/Esri raster tiles for the
 * active style) directly into Cache Storage (`manhunt-v2.1.0-tiles`) so the offline map
 * matches online 3D & Satellite quality.
 */
export async function downloadOfflineArea(
  opts: DownloadOfflineAreaOptions,
): Promise<DownloadOfflineAreaResult> {
  const {
    centerLat,
    centerLng,
    radiusMeters,
    tileStyle,
    label,
    includeRasterBackup = true,
    maxTiles = MAX_OFFLINE_TILES,
    signal,
    onProgress,
  } = opts;

  const visualMode = getMapVisualMode(tileStyle);
  const cap = Math.max(16, Math.min(MAX_OFFLINE_TILES, maxTiles));
  const hasCaches = typeof caches !== 'undefined';
  const cache = hasCaches ? await caches.open(OFFLINE_TILE_CACHE_NAME) : null;

  onProgress?.({ done: 0, total: 1, pct: 0, bytes: 0, failed: 0, stage: 'resolving' });

  const urls: string[] = [];
  const seen = new Set<string>();
  const pushUrl = (u: string) => {
    if (!seen.has(u) && urls.length < cap) {
      seen.add(u);
      urls.push(u);
    }
  };

  let bytes = 0;

  // 1. OpenFreeMap TileJSON + z12..z14 vector tiles (3D buildings + crisp roads up to z21+) + glyphs
  const { template: vectorTemplate, tileJsonBytes } = await resolveOpenFreeMapTemplate(cache, signal);
  bytes += tileJsonBytes;

  if (vectorTemplate) {
    const vectorCoords = computeTilesForArea(
      centerLat,
      centerLng,
      radiusMeters,
      [VECTOR_MIN_ZOOM, 13, VECTOR_MAX_ZOOM],
      Math.min(64, cap),
    );
    for (const c of vectorCoords) {
      pushUrl(
        vectorTemplate
          .replace('{z}', String(c.z))
          .replace('{x}', String(c.x))
          .replace('{y}', String(c.y)),
      );
    }
    if (visualMode !== 'satellite') {
      for (const glyphUrl of buildGlyphUrls()) {
        pushUrl(glyphUrl);
      }
    }
  }

  // 2. Active style Google / Esri raster tiles (full z12..z16 for Satellite/Esri, z13..z15 backup for Light/Night)
  const remaining = Math.max(0, cap - urls.length);
  if (remaining > 0 && (visualMode === 'satellite' || tileStyle === 'esri_dark' || tileStyle === 'esri_light' || includeRasterBackup)) {
    const spec = resolveMapTileProvider(tileStyle, false);
    const rasterZooms =
      visualMode === 'satellite' || tileStyle === 'esri_dark' || tileStyle === 'esri_light'
        ? RASTER_ZOOMS
        : [13, 14, 15];
    const rasterCoords = computeTilesForArea(
      centerLat,
      centerLng,
      radiusMeters,
      rasterZooms,
      spec.overlayUrl ? Math.max(1, Math.floor(remaining / 2)) : remaining,
    );
    for (const c of rasterCoords) {
      pushUrl(buildRasterTileUrl(spec.url, spec.subdomains, c));
      if (spec.overlayUrl && c.z <= (spec.overlayMaxNativeZoom ?? spec.maxNativeZoom)) {
        pushUrl(buildRasterTileUrl(spec.overlayUrl, undefined, c));
      }
    }
  }

  const total = Math.max(1, urls.length);
  let done = 0;
  let failed = 0;
  let cancelled = false;

  const emitProgress = (stage: OfflineDownloadProgress['stage']) => {
    onProgress?.({
      done,
      total,
      pct: Math.min(100, Math.round((done / total) * 100)),
      bytes,
      failed,
      stage,
    });
  };

  emitProgress('downloading');

  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      if (signal?.aborted) {
        cancelled = true;
        return;
      }
      const idx = cursor++;
      const url = urls[idx];
      try {
        const req = new Request(url, { mode: 'cors' });
        if (cache) {
          const existing = await cache.match(req, { ignoreVary: true });
          if (existing) {
            const cl = Number(existing.headers.get('content-length') || 0);
            bytes += cl > 0 ? cl : AVG_ESTIMATED_TILE_BYTES;
            done += 1;
            emitProgress('downloading');
            continue;
          }
        }
        const res = await fetch(req, { signal });
        if (res.ok || res.type === 'opaque') {
          const clHeader = Number(res.headers.get('content-length') || 0);
          let entryBytes = clHeader;
          if (cache) {
            await cache.put(req, res.clone());
          }
          if (!entryBytes && res.type !== 'opaque') {
            try {
              const buf = await res.arrayBuffer();
              entryBytes = buf.byteLength;
            } catch {
              entryBytes = AVG_ESTIMATED_TILE_BYTES;
            }
          }
          bytes += entryBytes || AVG_ESTIMATED_TILE_BYTES;
        } else {
          failed += 1;
        }
      } catch {
        if (signal?.aborted) {
          cancelled = true;
          return;
        }
        failed += 1;
      }
      done += 1;
      emitProgress('downloading');
    }
  };

  const workers = Array.from({ length: Math.min(CONCURRENCY, urls.length) }, () => worker());
  await Promise.all(workers);

  const area: OfflineAreaMeta = {
    id: `${centerLat.toFixed(4)}_${centerLng.toFixed(4)}_${Math.round(radiusMeters)}_${tileStyle}`,
    label,
    centerLat,
    centerLng,
    radiusMeters,
    tileStyle,
    visualMode,
    tileCount: Math.max(0, done - failed) + (vectorTemplate ? 1 : 0),
    bytes,
    savedAt: Date.now(),
  };

  if (!cancelled && done > failed) {
    const prev = readSavedAreas().filter((a) => a.id !== area.id);
    writeSavedAreas([area, ...prev]);
  }

  emitProgress(cancelled ? 'cancelled' : 'done');

  return {
    area,
    done,
    total,
    failed,
    bytes,
    cancelled,
  };
}

/**
 * Inspects Cache Storage (`manhunt-v2.1.0-tiles`) and saved area metadata in localStorage.
 */
export async function getOfflineCacheStats(): Promise<OfflineCacheStats> {
  const savedAreas = readSavedAreas();
  if (typeof caches === 'undefined') {
    return {
      cachedTileCount: 0,
      estimatedMb: 0,
      estimatedBytes: 0,
      savedAreas,
      supported: false,
    };
  }

  try {
    const cache = await caches.open(OFFLINE_TILE_CACHE_NAME);
    const keys = await cache.keys();
    const cachedTileCount = keys.length;

    const recordedTiles = savedAreas.reduce((acc, a) => acc + (a.tileCount || 0), 0);
    const recordedBytes = savedAreas.reduce((acc, a) => acc + (a.bytes || 0), 0);
    const extraTiles = Math.max(0, cachedTileCount - recordedTiles);
    const estimatedBytes =
      cachedTileCount === 0
        ? 0
        : recordedBytes > 0
          ? recordedBytes + extraTiles * AVG_ESTIMATED_TILE_BYTES
          : cachedTileCount * AVG_ESTIMATED_TILE_BYTES;

    return {
      cachedTileCount,
      estimatedBytes,
      estimatedMb: Number((estimatedBytes / (1024 * 1024)).toFixed(2)),
      savedAreas,
      supported: true,
    };
  } catch {
    return {
      cachedTileCount: 0,
      estimatedMb: 0,
      estimatedBytes: 0,
      savedAreas,
      supported: false,
    };
  }
}

/**
 * Clears the entire offline map tile cache and saved area metadata cleanly.
 */
export async function clearOfflineTiles(): Promise<void> {
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(OFFLINE_TILE_CACHE_NAME);
    } catch {
      // Ignore cache delete errors.
    }
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(OFFLINE_AREAS_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
}
