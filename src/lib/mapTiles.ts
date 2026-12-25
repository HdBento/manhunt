import * as maplibregl from 'maplibre-gl';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { MapTileStyle, Theme } from './types';

export type MapVisualMode = 'light' | 'night' | 'satellite';

export interface TileLayerSpec {
  id: string;
  label: string;
  shortLabel: string;
  url: string;
  overlayUrl?: string;
  overlayMaxNativeZoom?: number;
  attribution: string;
  subdomains?: string[];
  maxNativeZoom: number;
  maxZoom: number;
  tileSize: number;
  provider: 'google' | 'esri';
  visualMode: MapVisualMode;
  isFallback: boolean;
}

export const OPENFREEMAP_PLANET_URL = 'https://tiles.openfreemap.org/planet';
export const OPENFREEMAP_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const OPENFREEMAP_ATTRIBUTION = '&copy; OpenFreeMap &copy; OpenMapTiles &copy; OpenStreetMap';

/**
 * Verified 8-digit ARGB (#ffRRGGBB) Google Maps native tactical dark style (#6):
 * Crisp dark navy terrain, high-contrast roads & parks, clean retail POI removal.
 * Note: 6-digit #RRGGBB is ignored by Google Maps; 8-digit ARGB is required.
 */
export const GOOGLE_NIGHT_APISTYLE =
  's.e:g|p.c:#ff141b26,' +
  's.e:l.t.f|p.c:#ff9fb3cc,' +
  's.e:l.t.s|p.c:#ff0b1018,' +
  's.t:2.b|p.v:off,' +
  's.t:2|s.e:l.i|p.v:off,' +
  's.t:2.p|s.e:g|p.c:#ff162b26,' +
  's.t:3|s.e:g.f|p.c:#ff243144,' +
  's.t:3|s.e:g.s|p.c:#ff16202e,' +
  's.t:3.h|s.e:g.f|p.c:#ff354966,' +
  's.t:4|s.e:g|p.c:#ff1d293b,' +
  's.t:6|s.e:g|p.c:#ff0a1322';

const GOOGLE_NIGHT_APISTYLE_ENCODED = encodeURIComponent(GOOGLE_NIGHT_APISTYLE);
const GOOGLE_SUBDOMAINS = ['0', '1', '2', '3'];
const GOOGLE_ATTRIBUTION = 'Map data &copy; Google';
const ESRI_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ';

export const TILE_ERROR_THRESHOLD = 4;
export const TILE_ERROR_WINDOW_MS = 5000;

export const ESRI_LIGHT_SPEC: TileLayerSpec = {
  id: 'esri_light',
  label: 'Esri Clair',
  shortLabel: 'L',
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
  attribution: ESRI_ATTRIBUTION,
  maxNativeZoom: 19,
  maxZoom: 21,
  tileSize: 256,
  provider: 'esri',
  visualMode: 'light',
  isFallback: true,
};

export const ESRI_DARK_SPEC: TileLayerSpec = {
  id: 'esri_dark',
  label: 'Esri Sombre',
  shortLabel: 'N',
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  overlayUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
  overlayMaxNativeZoom: 16,
  attribution: ESRI_ATTRIBUTION,
  maxNativeZoom: 16,
  maxZoom: 21,
  tileSize: 256,
  provider: 'esri',
  visualMode: 'night',
  isFallback: true,
};

export const ESRI_SATELLITE_SPEC: TileLayerSpec = {
  id: 'esri_satellite',
  label: 'Esri Satellite',
  shortLabel: 'S',
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  overlayUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  overlayMaxNativeZoom: 17,
  attribution: ESRI_ATTRIBUTION,
  maxNativeZoom: 19,
  maxZoom: 21,
  tileSize: 256,
  provider: 'esri',
  visualMode: 'satellite',
  isFallback: true,
};

export const MAP_TILE_PROVIDERS: Record<MapTileStyle, { primary: TileLayerSpec; fallback: TileLayerSpec }> = {
  google_light: {
    primary: {
      id: 'google_light',
      label: 'Google Clair',
      shortLabel: 'L',
      url: 'https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=fr&scale=2',
      attribution: GOOGLE_ATTRIBUTION,
      subdomains: GOOGLE_SUBDOMAINS,
      maxNativeZoom: 20,
      maxZoom: 21,
      tileSize: 256,
      provider: 'google',
      visualMode: 'light',
      isFallback: false,
    },
    fallback: ESRI_LIGHT_SPEC,
  },
  google_night: {
    primary: {
      id: 'google_night',
      label: 'Google Nuit',
      shortLabel: 'N',
      url: `https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&hl=fr&scale=2&apistyle=${GOOGLE_NIGHT_APISTYLE_ENCODED}`,
      attribution: GOOGLE_ATTRIBUTION,
      subdomains: GOOGLE_SUBDOMAINS,
      maxNativeZoom: 20,
      maxZoom: 21,
      tileSize: 256,
      provider: 'google',
      visualMode: 'night',
      isFallback: false,
    },
    fallback: ESRI_DARK_SPEC,
  },
  google_satellite: {
    primary: {
      id: 'google_satellite',
      label: 'Satellite pur',
      shortLabel: 'S',
      url: 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}&hl=fr&scale=2',
      attribution: GOOGLE_ATTRIBUTION,
      subdomains: GOOGLE_SUBDOMAINS,
      maxNativeZoom: 20,
      maxZoom: 21,
      tileSize: 256,
      provider: 'google',
      visualMode: 'satellite',
      isFallback: false,
    },
    fallback: { ...ESRI_SATELLITE_SPEC, overlayUrl: undefined },
  },
  google_hybrid: {
    primary: {
      id: 'google_hybrid',
      label: 'Google Satellite',
      shortLabel: 'S',
      url: 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=fr&scale=2',
      attribution: GOOGLE_ATTRIBUTION,
      subdomains: GOOGLE_SUBDOMAINS,
      maxNativeZoom: 20,
      maxZoom: 21,
      tileSize: 256,
      provider: 'google',
      visualMode: 'satellite',
      isFallback: false,
    },
    fallback: ESRI_SATELLITE_SPEC,
  },
  esri_dark: {
    primary: { ...ESRI_DARK_SPEC, isFallback: false },
    fallback: ESRI_DARK_SPEC,
  },
  esri_light: {
    primary: { ...ESRI_LIGHT_SPEC, isFallback: false },
    fallback: ESRI_LIGHT_SPEC,
  },
};

export interface MapTileOption {
  style: MapTileStyle;
  label: string;
  shortLabel: string;
  description: string;
  visualMode: MapVisualMode;
}

/** Primary 3-mode user picker (3D Light, 3D Tactical Night, 3D Google Satellite Hybrid). */
export const MAP_TILE_STYLE_OPTIONS: MapTileOption[] = [
  { style: 'google_light', label: 'Clair', shortLabel: 'L', description: 'Carte 3D claire, lisible en plein soleil', visualMode: 'light' },
  { style: 'google_night', label: 'Nuit', shortLabel: 'N', description: 'Carte tactique 3D sombre avec bâtiments', visualMode: 'night' },
  { style: 'google_hybrid', label: 'Satellite', shortLabel: 'S', description: 'Vue aérienne Google + bâtiments 3D', visualMode: 'satellite' },
];

export function resolveMapTileProvider(style: MapTileStyle, useFallback = false): TileLayerSpec {
  const entry = MAP_TILE_PROVIDERS[style] || MAP_TILE_PROVIDERS.google_night;
  return useFallback ? entry.fallback : entry.primary;
}

export function getMapVisualMode(style: MapTileStyle): MapVisualMode {
  return (MAP_TILE_PROVIDERS[style] || MAP_TILE_PROVIDERS.google_night).primary.visualMode;
}

export function cycleMapTileStyle(current: MapTileStyle): MapTileStyle {
  const mode = getMapVisualMode(current);
  if (mode === 'light') return 'google_night';
  if (mode === 'night') return 'google_hybrid';
  return 'google_light';
}

export function tileStyleForTheme(theme: Theme, current: MapTileStyle, autoFollowTheme: boolean): MapTileStyle {
  if (!autoFollowTheme) return current;
  // Preserve explicit satellite / hybrid selections when toggling light <-> dark UI.
  if (current === 'google_satellite' || current === 'google_hybrid') return current;
  if (current === 'esri_dark' || current === 'esri_light') {
    return theme === 'light' ? 'esri_light' : 'esri_dark';
  }
  return theme === 'light' ? 'google_light' : 'google_night';
}

// ───────────────────────── MapLibre GL JS 3D Runtime & Style Builders ─────────────────────────

let workerConfigured = false;

/**
 * Configures MapLibre GL v6's standalone module worker URL using Vite's asset URL.
 * Safe to call repeatedly across MapView & TrailMap mounts.
 */
export function configureMapLibreWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  try {
    if (typeof window !== 'undefined' && maplibreWorkerUrl) {
      const absUrl = new URL(maplibreWorkerUrl, window.location.href).href;
      maplibregl.setWorkerUrl(absUrl);
    }
  } catch {
    // Fallback to MapLibre's default worker resolution.
  }
}

let cachedWebGLSupport: boolean | null = null;

/**
 * Probes WebGL availability and immediately releases the probe context so mobile browsers
 * (especially iOS Safari / WebKit) never lose a WebGL context slot.
 */
export function isWebGLSupported(): boolean {
  if (cachedWebGLSupport !== null) return cachedWebGLSupport;
  if (typeof document === 'undefined') {
    cachedWebGLSupport = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    if (!gl) {
      cachedWebGLSupport = false;
      return false;
    }
    const loseCtx = (gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context');
    loseCtx?.loseContext?.();
    cachedWebGLSupport = true;
    return true;
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}

export interface BuildMapLibreStyleOptions {
  enable3DBuildings?: boolean;
  useFallback?: boolean;
}

function expandSubdomainUrls(spec: TileLayerSpec): string[] {
  if (!spec.url.includes('{s}')) return [spec.url];
  const subs = spec.subdomains?.length ? spec.subdomains : ['a', 'b', 'c'];
  return subs.map((s) => spec.url.replace('{s}', s));
}

function makeRasterFallbackStyle(spec: TileLayerSpec): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    'mh-raster-base': {
      type: 'raster',
      tiles: expandSubdomainUrls(spec),
      tileSize: spec.tileSize,
      maxzoom: spec.maxNativeZoom,
      attribution: spec.attribution,
    },
  };
  const layers: LayerSpecification[] = [
    {
      id: 'mh-bg',
      type: 'background',
      paint: {
        'background-color': spec.visualMode === 'light' ? '#e8edf2' : spec.visualMode === 'satellite' ? '#091018' : '#0c131e',
      },
    },
    {
      id: 'mh-raster-base-layer',
      type: 'raster',
      source: 'mh-raster-base',
      paint: { 'raster-fade-duration': 180 },
    },
  ];
  if (spec.overlayUrl) {
    sources['mh-raster-overlay'] = {
      type: 'raster',
      tiles: [spec.overlayUrl],
      tileSize: spec.tileSize,
      maxzoom: spec.overlayMaxNativeZoom ?? spec.maxNativeZoom,
    };
    layers.push({
      id: 'mh-raster-overlay-layer',
      type: 'raster',
      source: 'mh-raster-overlay',
      paint: { 'raster-fade-duration': 180 },
    });
  }
  return {
    version: 8,
    name: `manhunt-fallback-${spec.id}`,
    sources,
    layers,
  };
}

interface VectorPalette {
  bg: string;
  landuseUrban: string;
  landuseCampus: string;
  park: string;
  wood: string;
  water: string;
  waterLine: string;
  aeroway: string;
  pedestrian: string;
  roadCasing: string;
  roadMinor: string;
  roadSecondary: string;
  roadPrimary: string;
  roadPrimaryCasing: string;
  roadMotorway: string;
  roadMotorwayCasing: string;
  rail: string;
  boundary: string;
  building2dFill: string;
  building2dOutline: string;
  building3dLow: string;
  building3dMid: string;
  building3dTall: string;
  building3dOpacity: number;
  building3dRimColor: string;
  building3dRimOpacity: number;
  labelRoad: string;
  labelPlace: string;
  labelWater: string;
  labelHalo: string;
  lightColor: string;
  lightIntensity: number;
  lightPosition: [number, number, number];
}

const LIGHT_VECTOR_PALETTE: VectorPalette = {
  bg: '#eef2f7',
  landuseUrban: '#e6ecf3',
  landuseCampus: '#dfe8f2',
  park: '#d5ecd7',
  wood: '#c4e3c7',
  water: '#a7d4f6',
  waterLine: '#8ec4ee',
  aeroway: '#dce3ec',
  pedestrian: '#f7f9fc',
  roadCasing: '#c2cedd',
  roadMinor: '#ffffff',
  roadSecondary: '#ffffff',
  roadPrimary: '#fff6de',
  roadPrimaryCasing: '#d9a464',
  roadMotorway: '#fde68a',
  roadMotorwayCasing: '#d97706',
  rail: '#94a3b8',
  boundary: '#94a3b8',
  building2dFill: '#d8e1ed',
  building2dOutline: '#bac7d8',
  building3dLow: '#dce4ef',
  building3dMid: '#cfdbe9',
  building3dTall: '#bdcde2',
  building3dOpacity: 0.88,
  building3dRimColor: '#9fb4ce',
  building3dRimOpacity: 0.45,
  labelRoad: '#334155',
  labelPlace: '#0f172a',
  labelWater: '#2563eb',
  labelHalo: '#ffffff',
  lightColor: '#ffffff',
  lightIntensity: 0.46,
  lightPosition: [1.3, 185, 38],
};

const NIGHT_VECTOR_PALETTE: VectorPalette = {
  bg: '#0c131e',
  landuseUrban: '#101927',
  landuseCampus: '#131f30',
  park: '#102622',
  wood: '#0d201d',
  water: '#060f1d',
  waterLine: '#0d1e38',
  aeroway: '#141e2e',
  pedestrian: '#182436',
  roadCasing: '#080e17',
  roadMinor: '#1f2e44',
  roadSecondary: '#2c415e',
  roadPrimary: '#39557a',
  roadPrimaryCasing: '#0d1828',
  roadMotorway: '#476b96',
  roadMotorwayCasing: '#239cb8',
  rail: '#2b3d54',
  boundary: '#2a3d56',
  building2dFill: '#172335',
  building2dOutline: '#263a54',
  building3dLow: '#1b273a',
  building3dMid: '#213148',
  building3dTall: '#2b4363',
  building3dOpacity: 0.92,
  building3dRimColor: '#35e0ff',
  building3dRimOpacity: 0.24,
  labelRoad: '#a6bdd6',
  labelPlace: '#e2eefb',
  labelWater: '#4a88b8',
  labelHalo: '#070c14',
  lightColor: '#9eeeff',
  lightIntensity: 0.44,
  lightPosition: [1.3, 210, 34],
};

const LABEL_NAME_EXPR: any = [
  'coalesce',
  ['get', 'name:fr'],
  ['get', 'name:latin'],
  ['get', 'name_en'],
  ['get', 'name'],
];

function makeVectorStyle(mode: 'light' | 'night', enable3DBuildings: boolean): StyleSpecification {
  const p = mode === 'light' ? LIGHT_VECTOR_PALETTE : NIGHT_VECTOR_PALETTE;
  const vis3D = enable3DBuildings ? 'visible' : 'none';

  const layers: LayerSpecification[] = [
    { id: 'mh-bg', type: 'background', paint: { 'background-color': p.bg } },

    // Landuse & Landcover
    {
      id: 'ofm-landuse-urban',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['residential', 'commercial', 'industrial', 'retail', 'suburb'], true, false],
      paint: { 'fill-color': p.landuseUrban },
    },
    {
      id: 'ofm-landuse-campus',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['hospital', 'school', 'university', 'stadium', 'pitch', 'cemetery'], true, false],
      paint: { 'fill-color': p.landuseCampus },
    },
    {
      id: 'ofm-park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: { 'fill-color': p.park, 'fill-opacity': 0.82 },
    },
    {
      id: 'ofm-landcover-grass',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['grass', 'park', 'farmland'], true, false],
      paint: { 'fill-color': p.park, 'fill-opacity': 0.72 },
    },
    {
      id: 'ofm-landcover-wood',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], 'wood'],
      paint: { 'fill-color': p.wood, 'fill-opacity': 0.85 },
    },

    // Water
    {
      id: 'ofm-water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': p.water },
    },
    {
      id: 'ofm-waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: {
        'line-color': p.waterLine,
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 15, 2.6, 18, 5],
      },
    },

    // Aeroway
    {
      id: 'ofm-aeroway-fill',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 11,
      paint: { 'fill-color': p.aeroway },
    },

    // Pedestrian & paths
    {
      id: 'ofm-road-pedestrian',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13.5,
      filter: ['match', ['get', 'class'], ['path', 'pedestrian', 'track'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.pedestrian,
        'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 13.5, 0.7, 16, 2.2, 19, 5],
        'line-dasharray': [2, 1.5],
      },
    },

    // Rail
    {
      id: 'ofm-rail',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 12,
      filter: ['match', ['get', 'class'], ['rail', 'transit'], true, false],
      paint: {
        'line-color': p.rail,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1.8],
        'line-dasharray': [3, 3],
        'line-opacity': 0.75,
      },
    },

    // Road casings
    {
      id: 'ofm-road-minor-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['match', ['get', 'class'], ['minor', 'service', 'street', 'street_limited'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadCasing,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 13, 1.8, 16, 7.5, 19, 17],
      },
    },
    {
      id: 'ofm-road-secondary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10,
      filter: ['match', ['get', 'class'], ['secondary', 'tertiary'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadCasing,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 10, 1.4, 14, 5.5, 17, 13.5, 19, 24],
      },
    },
    {
      id: 'ofm-road-primary-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadPrimaryCasing,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 1.4, 13, 5.5, 17, 16, 19, 28],
      },
    },
    {
      id: 'ofm-road-motorway-casing',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['==', ['get', 'class'], 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMotorwayCasing,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 6, 1.4, 12, 5.5, 16, 14, 19, 30],
      },
    },

    // Road fills
    {
      id: 'ofm-road-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13,
      filter: ['match', ['get', 'class'], ['minor', 'service', 'street', 'street_limited'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMinor,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 13, 1, 16, 5.5, 19, 14],
      },
    },
    {
      id: 'ofm-road-secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 10,
      filter: ['match', ['get', 'class'], ['secondary', 'tertiary'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadSecondary,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 10, 0.9, 14, 3.8, 17, 11, 19, 20.5],
      },
    },
    {
      id: 'ofm-road-primary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadPrimary,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, 0.9, 13, 3.8, 17, 13, 19, 24],
      },
    },
    {
      id: 'ofm-road-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 6,
      filter: ['==', ['get', 'class'], 'motorway'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': p.roadMotorway,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 6, 0.9, 12, 3.8, 16, 11.5, 19, 25],
      },
    },

    // Boundaries
    {
      id: 'ofm-boundary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['<=', ['get', 'admin_level'], 4],
      paint: {
        'line-color': p.boundary,
        'line-width': 1,
        'line-dasharray': [4, 3],
        'line-opacity': 0.55,
      },
    },

    // 2D Building footprints (always visible from z13 for clean 2D & mid-zoom urban silhouette)
    {
      id: 'building-2d',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 12.8,
      paint: {
        'fill-color': p.building2dFill,
        'fill-outline-color': p.building2dOutline,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12.8, 0, 13.6, 0.92],
      },
    },

    // Subtle glowing building footprint rim for tactical crispness
    {
      id: 'building-3d-rim',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.2,
      layout: { visibility: vis3D },
      paint: {
        'line-color': p.building3dRimColor,
        'line-width': 0.85,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.2, 0, 14.4, p.building3dRimOpacity],
      },
    },

    // True 3D Extruded Buildings (height-shaded with smooth zoom-in rise)
    {
      id: 'building-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      filter: ['!=', ['get', 'hide_3d'], true],
      layout: { visibility: vis3D },
      paint: {
        'fill-extrusion-color': [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 10],
          0,
          p.building3dLow,
          16,
          p.building3dMid,
          45,
          p.building3dTall,
        ],
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          13.8,
          ['coalesce', ['get', 'render_height'], 9],
        ],
        'fill-extrusion-base': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          13.8,
          ['coalesce', ['get', 'render_min_height'], 0],
        ],
        'fill-extrusion-opacity': p.building3dOpacity,
        'fill-extrusion-vertical-gradient': true,
      },
    },

    // Water labels
    {
      id: 'ofm-water-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'water_name',
      minzoom: 12,
      layout: {
        'text-field': LABEL_NAME_EXPR,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 16, 12.5],
        'symbol-placement': 'line',
      },
      paint: {
        'text-color': p.labelWater,
        'text-halo-color': p.labelHalo,
        'text-halo-width': 1.4,
      },
    },

    // Road name labels (major & minor)
    {
      id: 'ofm-road-label-major',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 12.5,
      filter: ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary', 'trunk'], true, false],
      layout: {
        'symbol-placement': 'line',
        'text-field': LABEL_NAME_EXPR,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 10, 16, 12.5],
        'text-max-angle': 30,
        'symbol-spacing': 260,
      },
      paint: {
        'text-color': p.labelRoad,
        'text-halo-color': p.labelHalo,
        'text-halo-width': 1.6,
      },
    },
    {
      id: 'ofm-road-label-minor',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 14.5,
      filter: ['match', ['get', 'class'], ['minor', 'service', 'street', 'pedestrian'], true, false],
      layout: {
        'symbol-placement': 'line',
        'text-field': LABEL_NAME_EXPR,
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 14.5, 9.5, 17, 12],
        'text-max-angle': 30,
        'symbol-spacing': 280,
      },
      paint: {
        'text-color': p.labelRoad,
        'text-halo-color': p.labelHalo,
        'text-halo-width': 1.5,
      },
    },

    // District / Neighbourhood / Town / City labels
    {
      id: 'ofm-place-neighbourhood',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 11.5,
      maxzoom: 16.5,
      filter: ['match', ['get', 'class'], ['suburb', 'quarter', 'neighbourhood'], true, false],
      layout: {
        'text-field': LABEL_NAME_EXPR,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 15, 13],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
      },
      paint: {
        'text-color': p.labelPlace,
        'text-halo-color': p.labelHalo,
        'text-halo-width': 1.8,
        'text-opacity': 0.85,
      },
    },
    {
      id: 'ofm-place-city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 4,
      maxzoom: 14,
      filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
      layout: {
        'text-field': LABEL_NAME_EXPR,
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 11, 15, 14, 17],
      },
      paint: {
        'text-color': p.labelPlace,
        'text-halo-color': p.labelHalo,
        'text-halo-width': 2,
      },
    },
  ];

  return {
    version: 8,
    name: `manhunt-3d-${mode}`,
    glyphs: OPENFREEMAP_GLYPHS_URL,
    light: {
      anchor: 'viewport',
      color: p.lightColor,
      intensity: p.lightIntensity,
      position: p.lightPosition,
    },
    sources: {
      openmaptiles: {
        type: 'vector',
        url: OPENFREEMAP_PLANET_URL,
        attribution: OPENFREEMAP_ATTRIBUTION,
      },
    },
    layers,
  };
}

function makeSatellite3DStyle(spec: TileLayerSpec, enable3DBuildings: boolean): StyleSpecification {
  const vis3D = enable3DBuildings ? 'visible' : 'none';
  const sources: StyleSpecification['sources'] = {
    'mh-satellite-raster': {
      type: 'raster',
      tiles: expandSubdomainUrls(spec),
      tileSize: spec.tileSize,
      maxzoom: spec.maxNativeZoom,
      attribution: `${spec.attribution} &middot; ${OPENFREEMAP_ATTRIBUTION}`,
    },
    openmaptiles: {
      type: 'vector',
      url: OPENFREEMAP_PLANET_URL,
    },
  };

  const layers: LayerSpecification[] = [
    { id: 'mh-bg', type: 'background', paint: { 'background-color': '#091018' } },
    {
      id: 'mh-satellite-layer',
      type: 'raster',
      source: 'mh-satellite-raster',
      paint: {
        'raster-contrast': 0.04,
        'raster-saturation': 0.06,
        'raster-fade-duration': 180,
      },
    },
    {
      id: 'building-3d-rim',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.4,
      layout: { visibility: vis3D },
      paint: {
        'line-color': '#35e0ff',
        'line-width': 0.85,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.4, 0, 14.6, 0.35],
      },
    },
    {
      id: 'building-3d',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13.2,
      filter: ['!=', ['get', 'hide_3d'], true],
      layout: { visibility: vis3D },
      paint: {
        'fill-extrusion-color': [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 10],
          0,
          '#b9cde3',
          20,
          '#d1e1f2',
          50,
          '#e2eefb',
        ],
        'fill-extrusion-height': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13.2,
          0,
          14.1,
          ['coalesce', ['get', 'render_height'], 9],
        ],
        'fill-extrusion-base': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13.2,
          0,
          14.1,
          ['coalesce', ['get', 'render_min_height'], 0],
        ],
        'fill-extrusion-opacity': 0.44,
        'fill-extrusion-vertical-gradient': true,
      },
    },
  ];

  return {
    version: 8,
    name: `manhunt-3d-${spec.id}`,
    light: {
      anchor: 'viewport',
      color: '#e8f6ff',
      intensity: 0.4,
      position: [1.3, 195, 38],
    },
    sources,
    layers,
  };
}

/**
 * Returns the primary MapLibre source id whose repeated failure should trigger Esri fallback.
 */
export function getPrimaryMapLibreSourceId(tileStyle: MapTileStyle, useFallback = false): string {
  if (useFallback || tileStyle === 'esri_dark' || tileStyle === 'esri_light') return 'mh-raster-base';
  const mode = getMapVisualMode(tileStyle);
  if (mode === 'satellite') return 'mh-satellite-raster';
  return 'openmaptiles';
}

/**
 * Builds a complete MapLibre GL v8 StyleSpecification for Light, Night, or Satellite mode
 * with true 3D building extrusions and independent Esri fallback.
 */
export function buildMapLibreStyle(
  tileStyle: MapTileStyle,
  opts: BuildMapLibreStyleOptions = {},
): StyleSpecification {
  const enable3DBuildings = opts.enable3DBuildings !== false;
  const useFallback = Boolean(opts.useFallback);

  if (useFallback || tileStyle === 'esri_dark' || tileStyle === 'esri_light') {
    const spec = resolveMapTileProvider(tileStyle, useFallback);
    return makeRasterFallbackStyle(spec);
  }

  const mode = getMapVisualMode(tileStyle);
  if (mode === 'satellite') {
    const spec = resolveMapTileProvider(tileStyle, false);
    return makeSatellite3DStyle(spec, enable3DBuildings);
  }

  return makeVectorStyle(mode, enable3DBuildings);
}
