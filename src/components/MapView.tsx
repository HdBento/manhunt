import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { attachTileLayerWithFallback, el } from './TrailMap';
import {
  MapEntityPopover,
  type MapBounty,
  type MapGmMarker,
  type MapPopoverTarget,
} from './MapEntityPopover';
import type {
  Boost,
  DecoyBeacon,
  GameState,
  GeoFix,
  LootChest,
  MapLabelMode,
  MapTileStyle,
  PickMode,
  Ping,
  Player,
  Role,
  Squad,
} from '../lib/types';
import {
  TILE_ERROR_THRESHOLD,
  TILE_ERROR_WINDOW_MS,
  buildMapLibreStyle,
  configureMapLibreWorker,
  getMapVisualMode,
  getPrimaryMapLibreSourceId,
  isWebGLSupported,
} from '../lib/mapTiles';
import { formatDistance } from '../lib/format';
import { haversineMeters } from '../lib/geo';
import { serverAssetUrl } from '../lib/api';
import { gravatarUrl } from '../lib/avatar';
import { needsBlobProxy } from '../lib/useAssetUrl';
import { usePrefs } from '../store/prefs';
import { CUSTOM_EMOJI_MAP, isCustomEmojiShortcode } from '../lib/emojis';

export type { PickMode, MapGmMarker, MapBounty };
export type MapPickMode = PickMode | 'marker';

export interface MapReactionPin {
  id: string;
  userId: string;
  lat?: number | null;
  lng?: number | null;
  emoji: string;
  createdAt: number;
}

export interface MapViewProps {
  state: GameState;
  myFix: GeoFix | null;
  pickMode?: MapPickMode;
  onPick?: (lat: number, lng: number) => void;
  onPingClick: (ping: Ping) => void;
  onChestClick?: (chest: LootChest) => void;
  onTagPlayer?: (player: Player) => void;
  onForcePingPlayer?: (player: Player) => void;
  onRevivePlayer?: (player: Player) => void;
  showTrails?: boolean;
  tileStyle?: MapTileStyle;
  labelMode?: MapLabelMode;
  smoothZoomLod?: boolean;
  showZonePreview?: boolean;
  showChests?: boolean;
  bottomInsetPx?: number;
  topInsetPx?: number;
  focusSignal?: number;
  focusSelfSignal?: number;
  resetNorthSignal?: number;
  reactions?: MapReactionPin[];
  is3D?: boolean;
  onToggle3D?: (next: boolean) => void;
  onBearingChange?: (deg: number) => void;
  gmMarkers?: MapGmMarker[];
  bounties?: MapBounty[];
}

interface Box2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type LabelSlot = 'b' | 't' | 'r' | 'l' | 'hidden';

interface ManagedMarker {
  marker: maplibregl.Marker;
  wrapper: HTMLDivElement;
  sig: string;
  onClick?: (ev: MouseEvent) => void;
}

interface GeoJsonBundle {
  zoneMask: GeoJSON.FeatureCollection;
  zoneCurrent: GeoJSON.FeatureCollection;
  zoneNext: GeoJSON.FeatureCollection;
  selfAccuracy: GeoJSON.FeatureCollection;
  trails: GeoJSON.FeatureCollection;
  pingsCircles: GeoJSON.FeatureCollection;
  chestHalos: GeoJSON.FeatureCollection;
  tethers: GeoJSON.FeatureCollection;
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const ROLE_HEX: Record<Role, string> = {
  seeker: '#ff682e',
  hider: '#3ce2ff',
  gm: '#b892ff',
  spectator: '#94a3b8',
};

const GM_MARKER_ICON: Record<MapGmMarker['kind'], string> = {
  objective: '🎯',
  danger: '⚠️',
  safe: '🛡️',
  bonus: '⭐',
  info: '📌',
};

const PITCH_3D = 52;

function roleClass(role: Role): string {
  if (role === 'seeker') return 'seeker';
  if (role === 'hider') return 'hider';
  if (role === 'spectator') return 'spectator';
  return 'gm';
}

function boxesOverlap(a: Box2D, b: Box2D): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/** Generate closed GeoJSON `[lng, lat]` circle ring around a coordinate. */
function makeCircleRingLngLat(
  lat: number,
  lng: number,
  radiusMeters: number,
  steps = 72,
  clockwise = false,
): [number, number][] {
  const earthR = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.05, Math.cos(latRad));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const idx = clockwise ? steps - i : i;
    const a = (idx / steps) * Math.PI * 2;
    pts.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

/** Generate Leaflet `[lat, lng]` circle ring for WebGL fallback mode. */
function makeCircleRingLatLngs(lat: number, lng: number, radiusMeters: number, steps = 72): [number, number][] {
  const earthR = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.05, Math.cos(latRad));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([lat + Math.sin(a) * dLat, lng + Math.cos(a) * dLng]);
  }
  return pts;
}

const WORLD_OUTER_LNG_LAT: [number, number][] = [
  [-180, -85],
  [180, -85],
  [180, 85],
  [-180, 85],
  [-180, -85],
];

const WORLD_OUTER_LAT_LNG: [number, number][] = [
  [-85, -180],
  [-85, 180],
  [85, 180],
  [85, -180],
];

function boundsForCircleLngLat(lat: number, lng: number, radiusMeters: number): [[number, number], [number, number]] {
  const earthR = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.05, Math.cos(latRad));
  return [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat + dLat],
  ];
}

/** MapLibre uses 512px world tiles (zoom Z in MapLibre == Z+1 in Leaflet). */
function computeMapLibreZoomLod(zoom: number, enabled: boolean): 'close' | 'mid' | 'far' {
  if (!enabled) return 'close';
  if (zoom >= 15) return 'close';
  if (zoom >= 12) return 'mid';
  return 'far';
}

function computeLeafletZoomLod(zoom: number, enabled: boolean): 'close' | 'mid' | 'far' {
  if (!enabled) return 'close';
  if (zoom >= 16) return 'close';
  if (zoom >= 13) return 'mid';
  return 'far';
}

function playerPriority(p: Player, meId: string, myLat: number | null, myLng: number | null, hasBounty: boolean): number {
  if (p.id === meId) return 10000;
  if (p.outsideArea || p.heightViolation) return 9000;
  let base = p.role === 'seeker' ? 6000 : p.role === 'hider' ? 5500 : p.role === 'gm' ? 4500 : 3000;
  if (hasBounty) base += 1800;
  if (myLat != null && myLng != null && p.lat != null && p.lng != null) {
    const d = haversineMeters(myLat, myLng, p.lat, p.lng);
    base += Math.max(0, 1500 - Math.min(1500, d));
  }
  return base;
}

function makeAvatarContent(p: Player): HTMLElement {
  let avatarSrc = p.avatarUrl ? serverAssetUrl(p.avatarUrl) : p.gravatarHash ? gravatarUrl(p.gravatarHash, 96) : null;
  if (needsBlobProxy(avatarSrc)) avatarSrc = null;
  if (avatarSrc) {
    const img = el('img', 'mp-emoji-img');
    img.src = avatarSrc;
    img.alt = '';
    img.draggable = false;
    img.onerror = () => {
      img.replaceWith(el('span', 'mp-emoji', p.emoji));
    };
    return img;
  }
  return el('span', 'mp-emoji', p.emoji);
}

function makeSinglePlayerEl(
  p: Player,
  opts: {
    self?: boolean;
    sim?: boolean;
    heading?: number | null;
    slot: LabelSlot;
    squad?: Squad | null;
    hasActiveBoost?: boolean;
    bounty?: MapBounty | null;
    forceVisibleLabel?: boolean;
  },
): HTMLElement {
  const root = el(
    'div',
    `mp role-${roleClass(p.role)} ${opts.self ? 'self' : ''} ${opts.sim ? 'sim' : ''} ${p.connected === false && !opts.self ? 'off' : ''} ${opts.bounty ? 'has-bounty' : ''}`,
  );
  const pin = el('div', 'mp-pin');
  pin.append(makeAvatarContent(p));
  if (opts.self && opts.heading != null) {
    const h = el('span', 'mp-head');
    h.style.transform = `rotate(${opts.heading}deg)`;
    pin.append(h);
  }
  if (p.outsideArea) pin.append(el('span', 'mp-flag warn', '⚠'));
  if (p.heightViolation) pin.append(el('span', 'mp-flag danger', '↥'));
  if (opts.hasActiveBoost) pin.append(el('span', 'mp-flag boost', '⚡'));
  if (opts.bounty) {
    const bFlag = el('span', 'mp-flag bounty', `🎯${opts.bounty.rewardCoins}`);
    bFlag.title = `Prime : +${opts.bounty.rewardCoins} pièces`;
    pin.append(bFlag);
  }

  const label = el('div', `mp-label ${opts.forceVisibleLabel ? 'force-visible' : ''}`);
  label.dataset.labelSlot = opts.slot;
  if (opts.squad) {
    const dot = el('span', 'mp-squad-dot');
    dot.style.background = opts.squad.color || '#b8ff3b';
    label.append(dot);
  }
  label.append(el('span', 'mp-name', opts.self ? (opts.sim ? 'Toi · sim' : 'Toi') : p.displayName));
  if (p.role === 'gm') label.append(el('span', 'mp-role', 'GM'));
  root.append(pin, label);
  return root;
}

/** Multi-role arc ring SVG for a stack/cluster of overlapping players. */
function makeStackArcsSvg(members: Player[]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('class', 'mp-stack-arcs');
  const r = 21.5;
  const circ = 2 * Math.PI * r;
  const roles = members.slice(0, 6).map((m) => m.role);
  const segLen = circ / roles.length;
  roles.forEach((role, idx) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '24');
    c.setAttribute('cy', '24');
    c.setAttribute('r', String(r));
    c.setAttribute('fill', 'none');
    c.setAttribute('stroke', ROLE_HEX[role] || '#3ce2ff');
    c.setAttribute('stroke-width', '3.5');
    c.setAttribute('stroke-dasharray', `${Math.max(4, segLen - 3)} ${circ}`);
    c.setAttribute('stroke-dashoffset', String(-idx * segLen));
    c.setAttribute('transform', 'rotate(-90 24 24)');
    svg.appendChild(c);
  });
  return svg;
}

function makeStackPinEl(
  members: Player[],
  meId: string,
  opts: { slot: LabelSlot; labelMode: MapLabelMode; hasHub: boolean; hasBounty?: boolean },
): HTMLElement {
  const lead = members[0];
  const root = el('div', `mp-stack ${opts.hasBounty ? 'has-bounty' : ''}`);
  const pin = el('div', 'mp-stack-pin');
  pin.append(makeStackArcsSvg(members), makeAvatarContent(lead));
  const badge = el('span', 'mp-stack-count', `+${members.length - 1}`);
  pin.append(badge);
  if (opts.hasBounty) pin.append(el('span', 'mp-flag bounty stack-bounty', '🎯'));
  root.append(pin);

  if (opts.labelMode === 'all') {
    const stackBox = el('div', 'mp-all-labels-stack');
    const shown = members.slice(0, 5);
    for (const m of shown) {
      const pill = el('div', 'mp-label force-visible');
      const dot = el('span', 'mp-squad-dot');
      dot.style.background = ROLE_HEX[m.role] || '#3ce2ff';
      pill.append(dot, el('span', 'mp-name', m.id === meId ? 'Toi' : m.displayName));
      stackBox.append(pill);
    }
    if (members.length > 5) {
      stackBox.append(el('div', 'mp-label force-visible', `+${members.length - 5} autres`));
    }
    root.append(stackBox);
  } else if (opts.slot !== 'hidden') {
    const label = el('div', 'mp-label');
    label.dataset.labelSlot = opts.slot;
    const leadName = lead.id === meId ? 'Toi' : lead.displayName;
    const suffix = opts.hasHub ? ` +${members.length - 1} · Hub` : ` +${members.length - 1}`;
    label.append(el('span', 'mp-name', `${leadName}${suffix}`));
    root.append(label);
  }
  return root;
}

function makeSimpleMarkerEl(className: string, parts: (string | HTMLElement)[], labelText?: string): HTMLElement {
  const root = el('div', className);
  for (const p of parts) {
    if (typeof p === 'string') root.append(el('span', '', p));
    else root.append(p);
  }
  if (labelText) root.append(el('span', 'lp-label', labelText));
  return root;
}

function makeBoostEl(b: Boost): HTMLElement {
  const root = el('div', `boost-pin ${b.targetRole}`);
  const orb = el('span', 'boost-orb');
  orb.append(el('span', 'boost-emoji', b.icon));
  const roleTag = el('span', 'boost-role', b.targetRole === 'seeker' ? 'CHASSEURS' : 'CACHEURS');
  const label = el('span', 'boost-label', b.label);
  root.append(orb, roleTag, label);
  return root;
}

function makeChestEl(c: LootChest, inRange: boolean): HTMLElement {
  const root = el('div', `chest-pin tier-${c.tier} ${inRange ? 'in-range' : ''}`);
  const orb = el('span', 'chest-orb');
  orb.append(el('span', 'boost-emoji', c.tier === 'epic' ? '💎' : c.tier === 'rare' ? '🎁' : '📦'));
  const tag = el('span', 'chest-tag', inRange ? 'OUVRIR !' : `${c.coinsRange[0]}–${c.coinsRange[1]} 🪙`);
  root.append(orb, tag);
  return root;
}

function makeDecoyEl(d: DecoyBeacon): HTMLElement {
  const root = el('div', 'decoy-pin');
  const orb = el('span', 'decoy-orb');
  orb.append(el('span', 'boost-emoji', '🎭'));
  const tag = el('span', 'boost-label', `Leurre · ${d.ownerName}`);
  root.append(orb, tag);
  return root;
}

function makeGmMarkerEl(m: MapGmMarker): HTMLElement {
  const root = el('div', `gm-marker-pin kind-${m.kind}`);
  root.setAttribute('role', 'button');
  root.setAttribute('aria-label', m.label || 'Repère GM');
  const orb = el('span', 'gm-marker-orb');
  orb.append(el('span', 'gm-marker-ico', GM_MARKER_ICON[m.kind] || '📌'));
  root.append(orb);
  if (m.label) {
    root.append(el('span', 'gm-marker-label', m.label));
  }
  return root;
}

function makeReactionEl(emoji: string): HTMLElement {
  const root = el('div', 'map-reaction-float');
  const display = isCustomEmojiShortcode(emoji) ? CUSTOM_EMOJI_MAP[emoji].fallbackUnicode : emoji;
  root.append(el('span', '', display));
  root.style.fontSize = '24px';
  return root;
}

/**
 * Ensures all Manhunt GeoJSON sources and WebGL layers exist on the MapLibre map instance.
 * Idempotent — safely re-run after every `setStyle()` swap.
 */
function ensureMapLibreOverlayLayers(map: maplibregl.Map, data: GeoJsonBundle): void {
  const addSource = (id: string, fc: GeoJSON.FeatureCollection) => {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'geojson', data: fc });
    } else {
      (map.getSource(id) as maplibregl.GeoJSONSource).setData(fc);
    }
  };

  addSource('mh-zone-mask', data.zoneMask);
  addSource('mh-zone-current', data.zoneCurrent);
  addSource('mh-zone-next', data.zoneNext);
  addSource('mh-self-accuracy', data.selfAccuracy);
  addSource('mh-chest-halos', data.chestHalos);
  addSource('mh-pings-circles', data.pingsCircles);
  addSource('mh-trails', data.trails);
  addSource('mh-tethers', data.tethers);

  if (!map.getLayer('mh-zone-mask-fill')) {
    map.addLayer({
      id: 'mh-zone-mask-fill',
      type: 'fill',
      source: 'mh-zone-mask',
      paint: {
        'fill-color': '#ff3246',
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.14],
      },
    });
  }

  if (!map.getLayer('mh-zone-current-fill')) {
    map.addLayer({
      id: 'mh-zone-current-fill',
      type: 'fill',
      source: 'mh-zone-current',
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#3ce2ff'],
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.03],
      },
    });
  }

  if (!map.getLayer('mh-zone-current-line-solid')) {
    map.addLayer({
      id: 'mh-zone-current-line-solid',
      type: 'line',
      source: 'mh-zone-current',
      filter: ['!=', ['get', 'dashed'], true],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#3ce2ff'],
        'line-width': ['coalesce', ['get', 'width'], 2.4],
        'line-opacity': 0.9,
      },
    });
  }

  if (!map.getLayer('mh-zone-current-line-dashed')) {
    map.addLayer({
      id: 'mh-zone-current-line-dashed',
      type: 'line',
      source: 'mh-zone-current',
      filter: ['==', ['get', 'dashed'], true],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#3ce2ff'],
        'line-width': ['coalesce', ['get', 'width'], 2],
        'line-opacity': 0.88,
        'line-dasharray': [4, 4.5],
      },
    });
  }

  if (!map.getLayer('mh-zone-next-line')) {
    map.addLayer({
      id: 'mh-zone-next-line',
      type: 'line',
      source: 'mh-zone-next',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#e2f8ff'],
        'line-width': 1.8,
        'line-opacity': 0.8,
        'line-dasharray': [4, 4],
      },
    });
  }

  if (!map.getLayer('mh-self-accuracy-fill')) {
    map.addLayer({
      id: 'mh-self-accuracy-fill',
      type: 'fill',
      source: 'mh-self-accuracy',
      paint: { 'fill-color': '#3ce2ff', 'fill-opacity': 0.08 },
    });
  }
  if (!map.getLayer('mh-self-accuracy-line')) {
    map.addLayer({
      id: 'mh-self-accuracy-line',
      type: 'line',
      source: 'mh-self-accuracy',
      paint: { 'line-color': '#3ce2ff', 'line-width': 1.2, 'line-opacity': 0.38 },
    });
  }

  if (!map.getLayer('mh-chest-halos-fill')) {
    map.addLayer({
      id: 'mh-chest-halos-fill',
      type: 'fill',
      source: 'mh-chest-halos',
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#ffd04d'],
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.08],
      },
    });
  }
  if (!map.getLayer('mh-chest-halos-line')) {
    map.addLayer({
      id: 'mh-chest-halos-line',
      type: 'line',
      source: 'mh-chest-halos',
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ffd04d'],
        'line-width': 1.6,
        'line-opacity': ['coalesce', ['get', 'strokeOpacity'], 0.65],
        'line-dasharray': [3, 3],
      },
    });
  }

  if (!map.getLayer('mh-pings-fill')) {
    map.addLayer({
      id: 'mh-pings-fill',
      type: 'fill',
      source: 'mh-pings-circles',
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#ff682e'],
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.12],
      },
    });
  }
  if (!map.getLayer('mh-pings-line-solid')) {
    map.addLayer({
      id: 'mh-pings-line-solid',
      type: 'line',
      source: 'mh-pings-circles',
      filter: ['!=', ['get', 'dashed'], true],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ff8a4d'],
        'line-width': ['coalesce', ['get', 'width'], 2.6],
        'line-opacity': ['coalesce', ['get', 'strokeOpacity'], 0.96],
      },
    });
  }
  if (!map.getLayer('mh-pings-line-dashed')) {
    map.addLayer({
      id: 'mh-pings-line-dashed',
      type: 'line',
      source: 'mh-pings-circles',
      filter: ['==', ['get', 'dashed'], true],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ff682e'],
        'line-width': ['coalesce', ['get', 'width'], 1.8],
        'line-opacity': ['coalesce', ['get', 'strokeOpacity'], 0.8],
        'line-dasharray': [3.5, 4],
      },
    });
  }

  if (!map.getLayer('mh-trails-line')) {
    map.addLayer({
      id: 'mh-trails-line',
      type: 'line',
      source: 'mh-trails',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#3ce2ff'],
        'line-width': ['coalesce', ['get', 'width'], 3],
        'line-opacity': ['coalesce', ['get', 'opacity'], 0.72],
      },
    });
  }

  if (!map.getLayer('mh-tethers-solid')) {
    map.addLayer({
      id: 'mh-tethers-solid',
      type: 'line',
      source: 'mh-tethers',
      filter: ['!=', ['get', 'dashed'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ff475a'],
        'line-width': ['coalesce', ['get', 'width'], 4],
        'line-opacity': 0.92,
      },
    });
  }

  if (!map.getLayer('mh-tethers-dashed')) {
    map.addLayer({
      id: 'mh-tethers-dashed',
      type: 'line',
      source: 'mh-tethers',
      filter: ['==', ['get', 'dashed'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#ff682e'],
        'line-width': ['coalesce', ['get', 'width'], 2.4],
        'line-opacity': 0.9,
        'line-dasharray': [4, 5],
      },
    });
  }
}

function setGeoJsonSource(map: maplibregl.Map | null, id: string, fc: GeoJSON.FeatureCollection): void {
  if (!map) return;
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src && typeof src.setData === 'function') {
    src.setData(fc);
  }
}

function upsertManagedMarker(
  map: maplibregl.Map,
  registry: Map<string, ManagedMarker>,
  key: string,
  lng: number,
  lat: number,
  zIndex: number,
  sig: string,
  buildChild: () => HTMLElement,
  opts: { interactive?: boolean; onClick?: (ev: MouseEvent) => void; extraWrapClass?: string } = {},
): void {
  const existing = registry.get(key);
  if (existing) {
    existing.marker.setLngLat([lng, lat]);
    existing.wrapper.style.zIndex = String(zIndex);
    existing.wrapper.style.pointerEvents = opts.interactive === false ? 'none' : 'auto';
    if (existing.onClick) {
      existing.wrapper.removeEventListener('click', existing.onClick);
      existing.onClick = undefined;
    }
    if (opts.onClick) {
      existing.onClick = opts.onClick;
      existing.wrapper.addEventListener('click', opts.onClick);
    }
    if (existing.sig !== sig) {
      existing.sig = sig;
      existing.wrapper.replaceChildren(buildChild());
    }
    return;
  }

  const wrapper = el('div', `lp-wrap ml-marker-wrap ${opts.extraWrapClass || ''}`.trim());
  wrapper.style.zIndex = String(zIndex);
  wrapper.style.pointerEvents = opts.interactive === false ? 'none' : 'auto';
  wrapper.append(buildChild());
  if (opts.onClick) {
    wrapper.addEventListener('click', opts.onClick);
  }
  const marker = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
    .setLngLat([lng, lat])
    .addTo(map);
  registry.set(key, { marker, wrapper, sig, onClick: opts.onClick });
}

function pruneManagedMarkers(registry: Map<string, ManagedMarker>, activeKeys: Set<string>): void {
  for (const [key, entry] of registry.entries()) {
    if (!activeKeys.has(key)) {
      if (entry.onClick) entry.wrapper.removeEventListener('click', entry.onClick);
      entry.marker.remove();
      registry.delete(key);
    }
  }
}

function clearManagedMarkers(registry: Map<string, ManagedMarker>): void {
  for (const entry of registry.values()) {
    if (entry.onClick) entry.wrapper.removeEventListener('click', entry.onClick);
    entry.marker.remove();
  }
  registry.clear();
}

// ───────────────────────── WebGL-Unavailable Leaflet Fallback ─────────────────────────

function LeafletMapViewFallback({
  state,
  myFix,
  pickMode = null,
  onPick,
  onPingClick,
  onChestClick,
  onTagPlayer,
  onForcePingPlayer,
  onRevivePlayer,
  showTrails,
  tileStyle,
  labelMode,
  smoothZoomLod,
  showZonePreview,
  showChests,
  bottomInsetPx,
  topInsetPx,
  focusSignal,
  focusSelfSignal,
  reactions,
  gmMarkers,
  bounties,
}: Required<Pick<MapViewProps, 'showTrails' | 'tileStyle' | 'labelMode' | 'smoothZoomLod' | 'showZonePreview' | 'showChests' | 'bottomInsetPx' | 'topInsetPx' | 'reactions' | 'gmMarkers' | 'bounties'>> &
  Pick<MapViewProps, 'state' | 'myFix' | 'pickMode' | 'onPick' | 'onPingClick' | 'onChestClick' | 'onTagPlayer' | 'onForcePingPlayer' | 'onRevivePlayer' | 'focusSignal' | 'focusSelfSignal'>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tilesRef = useRef<L.Layer[]>([]);
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  const zoneGroupRef = useRef<L.LayerGroup | null>(null);
  const zoneMaskRef = useRef<L.Polygon | null>(null);
  const currentZoneCircleRef = useRef<L.Circle | null>(null);
  const nextZoneCircleRef = useRef<L.Circle | null>(null);
  const selfAccuracyCircleRef = useRef<L.Circle | null>(null);

  const trailsGroupRef = useRef<L.LayerGroup | null>(null);
  const trailMapRef = useRef<Map<string, L.Polyline>>(new Map());
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const reactionsGroupRef = useRef<L.LayerGroup | null>(null);
  const playersGroupRef = useRef<L.LayerGroup | null>(null);
  const entityMarkersRef = useRef<Map<string, L.Marker>>(new Map());

  const [useFallback, setUseFallback] = useState(false);
  const [popover, setPopover] = useState<MapPopoverTarget | null>(null);
  const [viewportTick, setViewportTick] = useState(0);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 400, h: 400 });

  const pickRef = useRef(pickMode);
  const onPickRef = useRef(onPick);
  const onPingRef = useRef(onPingClick);
  const onChestRef = useRef(onChestClick);
  const stateRef = useRef(state);
  const myFixRef = useRef(myFix);
  const smoothLodRef = useRef(smoothZoomLod);
  const bottomInsetRef = useRef(bottomInsetPx);
  const topInsetRef = useRef(topInsetPx);
  const fitKeyRef = useRef('');

  pickRef.current = pickMode;
  onPickRef.current = onPick;
  onPingRef.current = onPingClick;
  onChestRef.current = onChestClick;
  stateRef.current = state;
  myFixRef.current = myFix;
  smoothLodRef.current = smoothZoomLod;
  bottomInsetRef.current = bottomInsetPx;
  topInsetRef.current = topInsetPx;

  useEffect(() => {
    setUseFallback(false);
  }, [tileStyle]);

  const computeFitPadding = useCallback((): { paddingTopLeft: L.PointExpression; paddingBottomRight: L.PointExpression } => {
    const mobile = typeof window !== 'undefined' && window.innerWidth <= 1024;
    return {
      paddingTopLeft: [22, Math.max(24, topInsetRef.current + 18)],
      paddingBottomRight: [mobile ? 58 : 26, Math.max(28, bottomInsetRef.current + (mobile ? 52 : 24))],
    };
  }, []);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const renderer = L.canvas({ padding: 0.5 });
    canvasRendererRef.current = renderer;

    const map = L.map(node, {
      preferCanvas: true,
      renderer,
      zoomControl: false,
      attributionControl: true,
      minZoom: 3,
      maxZoom: 21,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelDebounceTime: 35,
      wheelPxPerZoomLevel: 90,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
      inertia: true,
      inertiaDeceleration: 2800,
    }).setView([state.settings.hub.lat, state.settings.hub.lng], 15);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    zoneGroupRef.current = L.layerGroup().addTo(map);
    trailsGroupRef.current = L.layerGroup().addTo(map);
    overlayGroupRef.current = L.layerGroup().addTo(map);
    playersGroupRef.current = L.layerGroup().addTo(map);
    reactionsGroupRef.current = L.layerGroup().addTo(map);

    const syncLod = () => {
      if (containerRef.current) {
        containerRef.current.dataset.zoomLod = computeLeafletZoomLod(map.getZoom(), smoothLodRef.current);
      }
    };
    syncLod();

    let moveRaf = 0;
    const scheduleViewportSync = () => {
      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        syncLod();
        setViewportTick((v) => v + 1);
      });
    };

    map.on('zoom', syncLod);
    map.on('zoomend', scheduleViewportSync);
    map.on('moveend', scheduleViewportSync);
    map.on('movestart', () => setPopover(null));
    map.on('click', (e: L.LeafletMouseEvent) => {
      setPopover(null);
      if (pickRef.current && onPickRef.current) onPickRef.current(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBoxSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      try {
        map.invalidateSize({ animate: false });
      } catch {
        /* ignore */
      }
    });
    ro.observe(node);

    return () => {
      if (moveRaf) cancelAnimationFrame(moveRaf);
      ro.disconnect();
      tilesRef.current = [];
      entityMarkersRef.current.clear();
      trailMapRef.current.clear();
      zoneMaskRef.current = null;
      currentZoneCircleRef.current = null;
      nextZoneCircleRef.current = null;
      selfAccuracyCircleRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const layer of tilesRef.current) {
      try {
        map.removeLayer(layer);
      } catch {
        /* ignore */
      }
    }
    tilesRef.current = attachTileLayerWithFallback(map, tileStyle, useFallback, () => setUseFallback(true));
  }, [tileStyle, useFallback]);

  useEffect(() => {
    containerRef.current?.classList.toggle('pick-mode', !!pickMode);
  }, [pickMode]);

  const lastFocusRef = useRef(focusSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSignal === undefined || focusSignal === lastFocusRef.current) return;
    lastFocusRef.current = focusSignal;
    const cur = stateRef.current;
    const zoneCur = cur.zone?.enabled ? cur.zone.current : null;
    const lat = zoneCur?.centerLat ?? cur.settings.playArea.centerLat;
    const lng = zoneCur?.centerLng ?? cur.settings.playArea.centerLng;
    const rad = zoneCur?.radiusMeters ?? cur.settings.playArea.radiusMeters;
    map.fitBounds(L.latLng(lat, lng).toBounds(rad * 2.15), { ...computeFitPadding(), maxZoom: 18, animate: true });
  }, [focusSignal, computeFitPadding]);

  const lastFocusSelfRef = useRef(focusSelfSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSelfSignal === undefined || focusSelfSignal === lastFocusSelfRef.current) return;
    lastFocusSelfRef.current = focusSelfSignal;
    const fix = myFixRef.current;
    const me = stateRef.current.me;
    const lat = fix?.lat ?? me.lat;
    const lng = fix?.lng ?? me.lng;
    if (lat != null && lng != null) {
      map.flyTo([lat, lng], Math.max(map.getZoom(), 16.5), { duration: 0.45 });
    }
  }, [focusSelfSignal]);

  // Zone + accuracy
  useEffect(() => {
    const map = mapRef.current;
    const group = zoneGroupRef.current;
    const renderer = canvasRendererRef.current ?? undefined;
    if (!map || !group) return;
    const visualMode = getMapVisualMode(tileStyle);
    const s = state.settings;
    const zone = state.zone;
    const activeCircle = zone?.enabled ? zone.current : s.playArea;
    const isShrinking = Boolean(zone?.enabled && zone.status === 'shrinking');
    const isWarning = Boolean(zone?.enabled && zone.status === 'warning');
    const zoneStroke = isShrinking ? '#ff475a' : isWarning ? '#f59e0b' : visualMode === 'light' ? '#0284c7' : '#3ce2ff';

    if (!currentZoneCircleRef.current) {
      currentZoneCircleRef.current = L.circle([activeCircle.centerLat, activeCircle.centerLng], {
        radius: activeCircle.radiusMeters,
        color: zoneStroke,
        weight: isShrinking ? 2.8 : 2,
        opacity: 0.88,
        dashArray: zone?.enabled ? undefined : '6 7',
        fillColor: zoneStroke,
        fillOpacity: zone?.enabled ? 0.02 : 0.04,
        interactive: false,
        renderer,
      }).addTo(group);
    } else {
      currentZoneCircleRef.current
        .setLatLng([activeCircle.centerLat, activeCircle.centerLng])
        .setRadius(activeCircle.radiusMeters)
        .setStyle({ color: zoneStroke, weight: isShrinking ? 2.8 : 2, dashArray: zone?.enabled ? undefined : '6 7', fillColor: zoneStroke });
    }

    if (zone?.enabled) {
      const hole = makeCircleRingLatLngs(activeCircle.centerLat, activeCircle.centerLng, activeCircle.radiusMeters);
      if (!zoneMaskRef.current) {
        zoneMaskRef.current = L.polygon([WORLD_OUTER_LAT_LNG, hole], {
          stroke: false,
          fillColor: '#ff3246',
          fillOpacity: visualMode === 'light' ? 0.11 : 0.14,
          interactive: false,
          renderer,
        }).addTo(group);
        zoneMaskRef.current.bringToBack();
      } else {
        zoneMaskRef.current.setLatLngs([WORLD_OUTER_LAT_LNG, hole]);
      }
    } else if (zoneMaskRef.current) {
      group.removeLayer(zoneMaskRef.current);
      zoneMaskRef.current = null;
    }

    if (zone?.enabled && showZonePreview && zone.next) {
      const nextColor = visualMode === 'light' ? '#0f172a' : '#e2f8ff';
      if (!nextZoneCircleRef.current) {
        nextZoneCircleRef.current = L.circle([zone.next.centerLat, zone.next.centerLng], {
          radius: zone.next.radiusMeters,
          color: nextColor,
          weight: 1.75,
          opacity: 0.78,
          dashArray: '6 6',
          fill: false,
          interactive: false,
          renderer,
        }).addTo(group);
      } else {
        nextZoneCircleRef.current.setLatLng([zone.next.centerLat, zone.next.centerLng]).setRadius(zone.next.radiusMeters).setStyle({ color: nextColor });
      }
    } else if (nextZoneCircleRef.current) {
      group.removeLayer(nextZoneCircleRef.current);
      nextZoneCircleRef.current = null;
    }

    if (myFix && myFix.accuracy && myFix.accuracy > 0 && myFix.accuracy < 500) {
      if (!selfAccuracyCircleRef.current) {
        selfAccuracyCircleRef.current = L.circle([myFix.lat, myFix.lng], {
          radius: myFix.accuracy,
          color: '#3ce2ff',
          weight: 1,
          opacity: 0.35,
          fillColor: '#3ce2ff',
          fillOpacity: 0.07,
          interactive: false,
          renderer,
        }).addTo(group);
      } else {
        selfAccuracyCircleRef.current.setLatLng([myFix.lat, myFix.lng]).setRadius(myFix.accuracy);
      }
    } else if (selfAccuracyCircleRef.current) {
      group.removeLayer(selfAccuracyCircleRef.current);
      selfAccuracyCircleRef.current = null;
    }

    const fitKey = `${s.playArea.centerLat.toFixed(5)},${s.playArea.centerLng.toFixed(5)},${s.playArea.radiusMeters},${state.phase === 'lobby' ? 'lobby' : 'play'}`;
    if (fitKeyRef.current !== fitKey) {
      const first = !fitKeyRef.current;
      fitKeyRef.current = fitKey;
      try {
        map.fitBounds(L.latLng(activeCircle.centerLat, activeCircle.centerLng).toBounds(activeCircle.radiusMeters * 2.15), {
          ...computeFitPadding(),
          animate: !first,
          maxZoom: 18,
        });
      } catch {
        /* ignore */
      }
    }
  }, [state.settings.playArea, state.zone, state.phase, myFix?.lat, myFix?.lng, myFix?.accuracy, tileStyle, showZonePreview, computeFitPadding]);

  // Trails
  useEffect(() => {
    const group = trailsGroupRef.current;
    const renderer = canvasRendererRef.current ?? undefined;
    if (!group) return;
    const existing = trailMapRef.current;
    if (!showTrails && state.phase !== 'ended') {
      for (const poly of existing.values()) group.removeLayer(poly);
      existing.clear();
      return;
    }
    const playerById = new Map(state.players.map((p) => [p.id, p]));
    const activeIds = new Set<string>();
    for (const [pid, trail] of Object.entries(state.trails || {})) {
      if (!trail || trail.length < 2) continue;
      activeIds.add(pid);
      const isSelf = pid === state.me.id;
      const p = playerById.get(pid);
      const color = p?.color || (p?.role === 'seeker' ? '#ff682e' : p?.role === 'hider' ? '#3ce2ff' : '#b892ff');
      const latlngs = trail.map((t) => [t.lat, t.lng] as [number, number]);
      const prev = existing.get(pid);
      if (prev) {
        prev.setLatLngs(latlngs);
      } else {
        existing.set(
          pid,
          L.polyline(latlngs, {
            color,
            weight: isSelf ? 4 : 3,
            opacity: state.phase === 'ended' ? 0.9 : isSelf ? 0.8 : 0.55,
            lineJoin: 'round',
            lineCap: 'round',
            interactive: false,
            renderer,
          }).addTo(group),
        );
      }
    }
    for (const [pid, poly] of existing.entries()) {
      if (!activeIds.has(pid)) {
        group.removeLayer(poly);
        existing.delete(pid);
      }
    }
  }, [state.trails, state.players, state.me.id, state.phase, showTrails]);

  // Pings, chests, boosts, decoys, gmMarkers, meet
  useEffect(() => {
    const group = overlayGroupRef.current;
    const renderer = canvasRendererRef.current ?? undefined;
    if (!group) return;
    group.clearLayers();
    const nowMs = Date.now();
    const myLat = myFix?.lat ?? state.me.lat ?? null;
    const myLng = myFix?.lng ?? state.me.lng ?? null;

    for (const ping of state.pings.slice(-26)) {
      const fresh = nowMs - ping.createdAt < 5000;
      if (ping.kind === 'imprecise') {
        L.circle([ping.lat, ping.lng], {
          radius: ping.radiusMeters,
          color: fresh ? '#ff8a4d' : '#ff682e',
          weight: fresh ? 2.6 : 1.8,
          opacity: fresh ? 1 : 0.78,
          fillColor: '#ff682e',
          fillOpacity: fresh ? 0.2 : 0.1,
          dashArray: fresh ? undefined : '5 6',
          renderer,
        })
          .addTo(group)
          .on('click', () => onPingRef.current(ping));
      }
      const hasMedia = Boolean(ping.photoMediaId || ping.note);
      const centerEl =
        ping.kind === 'precise' || hasMedia
          ? makeSimpleMarkerEl(
              `lp lp-ping ping-circle ${hasMedia ? 'has-media' : ''} ${fresh ? 'fresh' : ''}`,
              [ping.photoMediaId ? '📷' : ping.note ? '💬' : '🎯'],
              ping.playerName,
            )
          : el('div', `ping-circle ping-center-dot ${fresh ? 'fresh' : ''}`);
      L.marker([ping.lat, ping.lng], {
        icon: L.divIcon({ className: 'lp-wrap', html: centerEl, iconSize: [0, 0], iconAnchor: [0, 0] }),
        zIndexOffset: 380,
      })
        .addTo(group)
        .on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          onPingRef.current(ping);
        });
    }

    if (showChests && (state.phase === 'active' || state.phase === 'hiding') && state.chests?.length) {
      const collectR = state.settings.chestCollectRadiusMeters || 15;
      for (const chest of state.chests) {
        const dist = myLat != null && myLng != null ? haversineMeters(myLat, myLng, chest.lat, chest.lng) : null;
        const inRange = dist != null && dist <= collectR;
        L.marker([chest.lat, chest.lng], {
          icon: L.divIcon({ className: 'lp-wrap', html: makeChestEl(chest, inRange), iconSize: [0, 0], iconAnchor: [0, 0] }),
          zIndexOffset: 420,
        })
          .addTo(group)
          .on('click', (ev: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(ev);
            if (inRange && onChestRef.current) {
              onChestRef.current(chest);
              return;
            }
            const pt = mapRef.current?.latLngToContainerPoint([chest.lat, chest.lng]);
            if (pt) setPopover({ x: pt.x, y: pt.y, lat: chest.lat, lng: chest.lng, players: [], chest });
          });
      }
    }

    for (const m of gmMarkers) {
      if (m.expiresAt && m.expiresAt <= nowMs) continue;
      L.marker([m.lat, m.lng], {
        icon: L.divIcon({ className: 'lp-wrap', html: makeGmMarkerEl(m), iconSize: [0, 0], iconAnchor: [0, 0] }),
        zIndexOffset: 580,
      })
        .addTo(group)
        .on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(ev);
          const pt = mapRef.current?.latLngToContainerPoint([m.lat, m.lng]);
          if (pt) setPopover({ x: pt.x, y: pt.y, lat: m.lat, lng: m.lng, players: [], gmMarker: m });
        });
    }
  }, [state.pings, state.chests, state.phase, state.settings, myFix, showChests, gmMarkers]);

  // Players & hub
  useEffect(() => {
    const map = mapRef.current;
    const group = playersGroupRef.current;
    if (!map || !group) return;
    const activeKeys = new Set<string>();
    const existing = entityMarkersRef.current;
    const nowMs = state.serverNow || Date.now();
    const bountyByUser = new Map<string, MapBounty>();
    for (const b of bounties) {
      if (!b.expiresAt || b.expiresAt > nowMs) bountyByUser.set(b.targetUserId, b);
    }

    const positioned: Player[] = [];
    for (const p of state.players) {
      if (p.id === state.me.id && myFix) continue;
      if (p.lat == null || p.lng == null) continue;
      positioned.push(p);
    }
    if (myFix) positioned.push({ ...state.me, lat: myFix.lat, lng: myFix.lng, connected: true });

    for (const p of positioned) {
      const key = `p:${p.id}`;
      activeKeys.add(key);
      const isSelf = p.id === state.me.id;
      const node = makeSinglePlayerEl(p, {
        self: isSelf,
        sim: isSelf && myFix?.source === 'sim',
        slot: labelMode === 'compact' && !isSelf ? 'hidden' : 'b',
        bounty: bountyByUser.get(p.id) || null,
        forceVisibleLabel: isSelf || labelMode === 'all',
      });
      const icon = L.divIcon({ className: 'lp-wrap mp-wrap', html: node, iconSize: [0, 0], iconAnchor: [0, 0] });
      const prev = existing.get(key);
      if (prev) {
        prev.setLatLng([p.lat!, p.lng!]);
        prev.setIcon(icon);
      } else {
        existing.set(
          key,
          L.marker([p.lat!, p.lng!], { icon, zIndexOffset: isSelf ? 900 : 620 })
            .addTo(group)
            .on('click', (ev: L.LeafletMouseEvent) => {
              L.DomEvent.stopPropagation(ev);
              const pt = map.latLngToContainerPoint([p.lat!, p.lng!]);
              setPopover({ x: pt.x, y: pt.y, lat: p.lat!, lng: p.lng!, players: [p] });
            }),
        );
      }
    }

    for (const [k, m] of existing.entries()) {
      if (!activeKeys.has(k)) {
        group.removeLayer(m);
        existing.delete(k);
      }
    }
  }, [state.players, state.me, state.serverNow, myFix, labelMode, bounties, viewportTick]);

  const visualMode = getMapVisualMode(tileStyle);

  return (
    <div
      className="map-view"
      ref={containerRef}
      data-testid="game-map"
      data-map-engine="leaflet"
      data-map-ready="true"
      data-map-3d="false"
      data-map-style={visualMode}
      data-tile-fallback={useFallback ? 'esri' : 'primary'}
      data-label-mode={labelMode}
    >
      <MapEntityPopover
        target={popover}
        state={state}
        myFix={myFix}
        containerWidth={boxSize.w}
        containerHeight={boxSize.h}
        topInsetPx={topInsetPx}
        bottomInsetPx={bottomInsetPx}
        bounties={bounties}
        onClose={() => setPopover(null)}
        onCenter={(lat, lng) => {
          mapRef.current?.flyTo([lat, lng], Math.max(mapRef.current.getZoom(), 17), { duration: 0.4 });
          setPopover(null);
        }}
        onTagPlayer={onTagPlayer}
        onForcePingPlayer={onForcePingPlayer}
        onRevivePlayer={onRevivePlayer}
        onCollectChest={onChestClick}
      />
    </div>
  );
}

// ───────────────────────── Primary True 3D MapLibre GL Engine ─────────────────────────

export default function MapView(props: MapViewProps) {
  const {
    state,
    myFix,
    pickMode = null,
    onPick,
    onPingClick,
    onChestClick,
    onTagPlayer,
    onForcePingPlayer,
    onRevivePlayer,
    showTrails: propShowTrails,
    tileStyle: propTileStyle,
    labelMode: propLabelMode,
    smoothZoomLod: propSmoothLod,
    showZonePreview: propShowZonePreview,
    showChests: propShowChests,
    bottomInsetPx = 24,
    topInsetPx = 16,
    focusSignal,
    focusSelfSignal,
    resetNorthSignal,
    reactions = [],
    is3D: propIs3D,
    onToggle3D,
    onBearingChange,
    gmMarkers: propGmMarkers,
    bounties: propBounties,
  } = props;

  const prefMap = usePrefs((s) => s.map);
  const tileStyle = propTileStyle ?? prefMap.tileStyle ?? 'google_night';
  const labelMode = propLabelMode ?? prefMap.labelMode ?? 'smart';
  const showTrails = propShowTrails ?? prefMap.showTrails ?? true;
  const smoothZoomLod = propSmoothLod ?? prefMap.smoothZoomLod ?? true;
  const showZonePreview = propShowZonePreview ?? prefMap.showZonePreview ?? true;
  const showChests = propShowChests ?? prefMap.showChests ?? true;

  // Support explicit props AND optional additive fields from GameState v2.1 seamlessly
  const gmMarkers: MapGmMarker[] = useMemo(() => {
    if (propGmMarkers) return propGmMarkers;
    const raw = (state as unknown as { gmMarkers?: MapGmMarker[] }).gmMarkers;
    return Array.isArray(raw) ? raw : [];
  }, [propGmMarkers, state]);

  const bounties: MapBounty[] = useMemo(() => {
    if (propBounties) return propBounties;
    const raw = (state as unknown as { bounties?: MapBounty[] }).bounties;
    return Array.isArray(raw) ? raw : [];
  }, [propBounties, state]);

  const [webglFailed, setWebglFailed] = useState(() => !isWebGLSupported());
  const [internal3D, setInternal3D] = useState(true);
  const is3D = propIs3D ?? internal3D;

  const [useFallback, setUseFallback] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [popover, setPopover] = useState<MapPopoverTarget | null>(null);
  const [viewportTick, setViewportTick] = useState(0);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 400, h: 400 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapCanvasHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleLoadedRef = useRef(false);
  const appliedStyleKeyRef = useRef('');

  // Persistent diff-based DOM marker registries (zero full DOM thrashing!)
  const entityMarkersRef = useRef<Map<string, ManagedMarker>>(new Map());
  const overlayMarkersRef = useRef<Map<string, ManagedMarker>>(new Map());
  const reactionMarkersRef = useRef<Map<string, ManagedMarker>>(new Map());

  // Latest GeoJSON data ref so `style.load` restores every layer on the first frame after style swaps
  const geoJsonBundleRef = useRef<GeoJsonBundle>({
    zoneMask: EMPTY_FC,
    zoneCurrent: EMPTY_FC,
    zoneNext: EMPTY_FC,
    selfAccuracy: EMPTY_FC,
    trails: EMPTY_FC,
    pingsCircles: EMPTY_FC,
    chestHalos: EMPTY_FC,
    tethers: EMPTY_FC,
  });

  const pickRef = useRef<MapPickMode>(pickMode);
  const onPickRef = useRef(onPick);
  const onPingRef = useRef(onPingClick);
  const onChestRef = useRef(onChestClick);
  const onBearingRef = useRef(onBearingChange);
  const stateRef = useRef(state);
  const myFixRef = useRef(myFix);
  const smoothLodRef = useRef(smoothZoomLod);
  const bottomInsetRef = useRef(bottomInsetPx);
  const topInsetRef = useRef(topInsetPx);
  const tileStyleRef = useRef(tileStyle);
  const useFallbackRef = useRef(useFallback);
  const is3DRef = useRef(is3D);
  const fitKeyRef = useRef('');
  const pingsByIdRef = useRef<Map<string, Ping>>(new Map());

  pickRef.current = pickMode;
  onPickRef.current = onPick;
  onPingRef.current = onPingClick;
  onChestRef.current = onChestClick;
  onBearingRef.current = onBearingChange;
  stateRef.current = state;
  myFixRef.current = myFix;
  smoothLodRef.current = smoothZoomLod;
  bottomInsetRef.current = bottomInsetPx;
  topInsetRef.current = topInsetPx;
  tileStyleRef.current = tileStyle;
  useFallbackRef.current = useFallback;
  is3DRef.current = is3D;

  useEffect(() => {
    setUseFallback(false);
  }, [tileStyle]);

  const computeFitPadding = useCallback((): maplibregl.PaddingOptions => {
    const mobile = typeof window !== 'undefined' && window.innerWidth <= 1024;
    const mapH = containerRef.current?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 700);
    const maxBottom = Math.max(48, Math.round(mapH * (mobile ? 0.5 : 0.34)));
    return {
      top: Math.max(24, Math.min(Math.round(mapH * 0.22), topInsetRef.current + 14)),
      bottom: Math.max(28, Math.min(maxBottom, bottomInsetRef.current + (mobile ? 12 : 20))),
      left: 28,
      right: mobile ? 56 : 28,
    };
  }, []);

  // 1. Initialize MapLibre GL JS once with 3D pitch, bearing, keyboard & smooth LOD tracking
  useEffect(() => {
    if (webglFailed) return;
    const host = mapCanvasHostRef.current;
    const outer = containerRef.current;
    if (!host || !outer) return;

    configureMapLibreWorker();

    const initialStyle = buildMapLibreStyle(tileStyleRef.current, {
      enable3DBuildings: is3DRef.current,
      useFallback: useFallbackRef.current,
    });
    appliedStyleKeyRef.current = `${tileStyleRef.current}|${useFallbackRef.current ? 'fb' : 'pri'}`;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: host,
        style: initialStyle,
        center: [state.settings.hub.lng, state.settings.hub.lat],
        zoom: 14.2,
        pitch: is3DRef.current ? PITCH_3D : 0,
        bearing: 0,
        maxPitch: 68,
        minZoom: 3,
        maxZoom: 20.5,
        attributionControl: { compact: true },
        dragRotate: true,
        touchPitch: true,
        touchZoomRotate: true,
        pitchWithRotate: true,
        keyboard: true,
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, showZoom: true, visualizePitch: true }),
      'bottom-right',
    );
    mapRef.current = map;

    const syncLodAndCameraAttrs = () => {
      if (!containerRef.current) return;
      containerRef.current.dataset.zoomLod = computeMapLibreZoomLod(map.getZoom(), smoothLodRef.current);
      containerRef.current.dataset.mapPitch = String(Math.round(map.getPitch()));
      containerRef.current.dataset.mapBearing = String(Math.round(((map.getBearing() % 360) + 360) % 360));
    };
    syncLodAndCameraAttrs();

    let moveRaf = 0;
    const scheduleViewportSync = () => {
      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        syncLodAndCameraAttrs();
        setViewportTick((v) => v + 1);
      });
    };

    const syncOverlayLayersOnStyle = () => {
      styleLoadedRef.current = true;
      ensureMapLibreOverlayLayers(map, geoJsonBundleRef.current);
      // Sync 3D layer visibility with current is3D state
      const vis = is3DRef.current ? 'visible' : 'none';
      for (const lid of ['building-3d', 'building-3d-rim']) {
        if (map.getLayer(lid)) {
          try {
            map.setLayoutProperty(lid, 'visibility', vis);
          } catch {
            /* ignore */
          }
        }
      }
    };

    map.on('style.load', syncOverlayLayersOnStyle);
    map.on('load', () => {
      setMapReady(true);
      scheduleViewportSync();
    });
    map.on('sourcedata', (ev: maplibregl.MapSourceDataEvent) => {
      if (ev.isSourceLoaded) setMapReady(true);
    });
    map.on('zoom', syncLodAndCameraAttrs);
    map.on('pitch', syncLodAndCameraAttrs);
    map.on('rotate', () => {
      syncLodAndCameraAttrs();
      const deg = Math.round(((map.getBearing() % 360) + 360) % 360);
      onBearingRef.current?.(deg);
    });
    map.on('zoomend', scheduleViewportSync);
    map.on('moveend', scheduleViewportSync);
    map.on('movestart', () => setPopover(null));

    // Clicking on imprecise ping WebGL circle opens Ping detail modal
    map.on('click', 'mh-pings-fill', (e: maplibregl.MapLayerMouseEvent) => {
      if (pickRef.current) return;
      const pid = e.features?.[0]?.properties?.pingId as string | undefined;
      if (!pid) return;
      const ping = pingsByIdRef.current.get(pid);
      if (ping) {
        e.originalEvent?.stopPropagation?.();
        onPingRef.current(ping);
      }
    });
    map.on('mouseenter', 'mh-pings-fill', () => {
      if (!pickRef.current) map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'mh-pings-fill', () => {
      if (!pickRef.current) map.getCanvas().style.cursor = '';
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      setPopover(null);
      if (pickRef.current && onPickRef.current) {
        onPickRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    // Tile provider fallback & WebGL error monitoring
    const tileErrors: number[] = [];
    map.on('error', (ev: any) => {
      const msg = String(ev?.error?.message || ev?.message || '');
      if (/webgl/i.test(msg)) {
        setWebglFailed(true);
        return;
      }
      if (useFallbackRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const primaryId = getPrimaryMapLibreSourceId(tileStyleRef.current, false);
      if (ev?.sourceId && ev.sourceId !== primaryId) return;
      const now = Date.now();
      tileErrors.push(now);
      while (tileErrors.length && now - tileErrors[0] > TILE_ERROR_WINDOW_MS) tileErrors.shift();
      if (tileErrors.length >= TILE_ERROR_THRESHOLD) {
        setUseFallback(true);
      }
    });

    const onWebglLost = (ev: Event) => {
      ev.preventDefault();
    };
    map.getCanvas().addEventListener('webglcontextlost', onWebglLost, false);

    // ResizeObserver keeps WebGL canvas & collision rects crisp across orientation/sheet changes
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBoxSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      try {
        map.resize();
      } catch {
        /* ignore */
      }
    });
    ro.observe(outer);

    return () => {
      if (moveRaf) cancelAnimationFrame(moveRaf);
      ro.disconnect();
      try {
        map.getCanvas().removeEventListener('webglcontextlost', onWebglLost);
      } catch {
        /* ignore */
      }
      clearManagedMarkers(entityMarkersRef.current);
      clearManagedMarkers(overlayMarkersRef.current);
      clearManagedMarkers(reactionMarkersRef.current);
      styleLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglFailed]);

  // Keep LOD attribute synced if user toggles smoothZoomLod
  useEffect(() => {
    const map = mapRef.current;
    const node = containerRef.current;
    if (map && node) node.dataset.zoomLod = computeMapLibreZoomLod(map.getZoom(), smoothZoomLod);
  }, [smoothZoomLod]);

  // 2. Swap MapLibre style cleanly on tileStyle / useFallback change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;
    const key = `${tileStyle}|${useFallback ? 'fb' : 'pri'}`;
    if (appliedStyleKeyRef.current === key) return;
    appliedStyleKeyRef.current = key;
    styleLoadedRef.current = false;
    map.setStyle(buildMapLibreStyle(tileStyle, { enable3DBuildings: is3DRef.current, useFallback }));
  }, [tileStyle, useFallback, webglFailed]);

  // 3. Smoothly animate 2D <-> 3D pitch/bearing & toggle 3D building extrusion visibility (zero style reload!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;
    const vis = is3D ? 'visible' : 'none';
    for (const lid of ['building-3d', 'building-3d-rim']) {
      if (map.getLayer(lid)) {
        try {
          map.setLayoutProperty(lid, 'visibility', vis);
        } catch {
          /* ignore */
        }
      }
    }
    map.easeTo({
      pitch: is3D ? PITCH_3D : 0,
      bearing: is3D ? map.getBearing() : 0,
      duration: 520,
    });
  }, [is3D, webglFailed]);

  // Update pick-mode cursor
  useEffect(() => {
    const node = containerRef.current;
    if (node) node.classList.toggle('pick-mode', !!pickMode);
    const map = mapRef.current;
    if (map) {
      try {
        map.getCanvas().style.cursor = pickMode ? 'crosshair' : '';
      } catch {
        /* ignore */
      }
    }
  }, [pickMode]);

  // Close popover on Escape
  useEffect(() => {
    if (!popover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [popover]);

  // Recenter on play zone
  const lastFocusRef = useRef(focusSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSignal === undefined || focusSignal === lastFocusRef.current) return;
    lastFocusRef.current = focusSignal;
    const cur = stateRef.current;
    const zoneCur = cur.zone?.enabled ? cur.zone.current : null;
    const lat = zoneCur?.centerLat ?? cur.settings.playArea.centerLat;
    const lng = zoneCur?.centerLng ?? cur.settings.playArea.centerLng;
    const rad = zoneCur?.radiusMeters ?? cur.settings.playArea.radiusMeters;
    const bounds = boundsForCircleLngLat(lat, lng, rad * 1.08);
    map.fitBounds(bounds, {
      padding: computeFitPadding(),
      maxZoom: 17,
      pitch: is3DRef.current ? PITCH_3D : 0,
      duration: 550,
    });
  }, [focusSignal, computeFitPadding]);

  // Recenter on self GPS
  const lastFocusSelfRef = useRef(focusSelfSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSelfSignal === undefined || focusSelfSignal === lastFocusSelfRef.current) return;
    lastFocusSelfRef.current = focusSelfSignal;
    const fix = myFixRef.current;
    const me = stateRef.current.me;
    const lat = fix?.lat ?? me.lat;
    const lng = fix?.lng ?? me.lng;
    if (lat != null && lng != null) {
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 15.8),
        pitch: is3DRef.current ? PITCH_3D : 0,
        duration: 480,
      });
    }
  }, [focusSelfSignal]);

  // Reset bearing to North
  const lastResetNorthRef = useRef(resetNorthSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || resetNorthSignal === undefined || resetNorthSignal === lastResetNorthRef.current) return;
    lastResetNorthRef.current = resetNorthSignal;
    map.easeTo({ bearing: 0, duration: 380 });
  }, [resetNorthSignal]);

  // 4. Zone, Inverted Danger Mask & Accuracy Halo (GPU WebGL GeoJSON updates)
  useEffect(() => {
    const map = mapRef.current;
    const visualMode = getMapVisualMode(tileStyle);
    const s = state.settings;
    const zone = state.zone;
    const activeCircle = zone?.enabled ? zone.current : s.playArea;
    const isShrinking = Boolean(zone?.enabled && zone.status === 'shrinking');
    const isWarning = Boolean(zone?.enabled && zone.status === 'warning');
    const zoneStroke = isShrinking
      ? '#ff475a'
      : isWarning
        ? '#f59e0b'
        : visualMode === 'light'
          ? '#0284c7'
          : '#3ce2ff';

    const curRing = makeCircleRingLngLat(activeCircle.centerLat, activeCircle.centerLng, activeCircle.radiusMeters);
    const zoneCurrentFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            color: zoneStroke,
            width: isShrinking ? 2.8 : 2.1,
            dashed: !zone?.enabled,
            fillOpacity: zone?.enabled ? 0.02 : 0.04,
          },
          geometry: { type: 'Polygon', coordinates: [curRing] },
        },
      ],
    };

    const zoneMaskFc: GeoJSON.FeatureCollection = zone?.enabled
      ? {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { fillOpacity: visualMode === 'light' ? 0.12 : 0.16 },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  WORLD_OUTER_LNG_LAT,
                  makeCircleRingLngLat(activeCircle.centerLat, activeCircle.centerLng, activeCircle.radiusMeters, 72, true),
                ],
              },
            },
          ],
        }
      : EMPTY_FC;

    const zoneNextFc: GeoJSON.FeatureCollection =
      zone?.enabled && showZonePreview && zone.next
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { color: visualMode === 'light' ? '#0f172a' : '#e2f8ff' },
                geometry: {
                  type: 'LineString',
                  coordinates: makeCircleRingLngLat(zone.next.centerLat, zone.next.centerLng, zone.next.radiusMeters),
                },
              },
            ],
          }
        : EMPTY_FC;

    const selfAccFc: GeoJSON.FeatureCollection =
      myFix && myFix.accuracy && myFix.accuracy > 0 && myFix.accuracy < 500
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'Polygon',
                  coordinates: [makeCircleRingLngLat(myFix.lat, myFix.lng, myFix.accuracy, 48)],
                },
              },
            ],
          }
        : EMPTY_FC;

    geoJsonBundleRef.current.zoneMask = zoneMaskFc;
    geoJsonBundleRef.current.zoneCurrent = zoneCurrentFc;
    geoJsonBundleRef.current.zoneNext = zoneNextFc;
    geoJsonBundleRef.current.selfAccuracy = selfAccFc;

    if (map && styleLoadedRef.current) {
      setGeoJsonSource(map, 'mh-zone-mask', zoneMaskFc);
      setGeoJsonSource(map, 'mh-zone-current', zoneCurrentFc);
      setGeoJsonSource(map, 'mh-zone-next', zoneNextFc);
      setGeoJsonSource(map, 'mh-self-accuracy', selfAccFc);
    }

    // Fit play area only when initial bounds or play area config changes
    const fitKey = `${s.playArea.centerLat.toFixed(5)},${s.playArea.centerLng.toFixed(5)},${s.playArea.radiusMeters},${state.phase === 'lobby' ? 'lobby' : 'play'}`;
    if (map && fitKeyRef.current !== fitKey) {
      const first = !fitKeyRef.current;
      fitKeyRef.current = fitKey;
      try {
        const bounds = boundsForCircleLngLat(activeCircle.centerLat, activeCircle.centerLng, activeCircle.radiusMeters * 1.08);
        map.fitBounds(bounds, {
          padding: computeFitPadding(),
          animate: !first,
          maxZoom: 17,
          pitch: is3DRef.current ? PITCH_3D : 0,
        });
      } catch {
        /* ignore */
      }
    }
  }, [state.settings.playArea, state.zone, state.phase, myFix?.lat, myFix?.lng, myFix?.accuracy, tileStyle, showZonePreview, computeFitPadding, webglFailed]);

  // 5. GPU-Accelerated GPS Trails (single WebGL line source, 60fps smooth!)
  useEffect(() => {
    const map = mapRef.current;
    if (!showTrails && state.phase !== 'ended') {
      geoJsonBundleRef.current.trails = EMPTY_FC;
      if (map && styleLoadedRef.current) setGeoJsonSource(map, 'mh-trails', EMPTY_FC);
      return;
    }

    const playerById = new Map(state.players.map((p) => [p.id, p]));
    const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    for (const [pid, trail] of Object.entries(state.trails || {})) {
      if (!trail || trail.length < 2) continue;
      const isSelf = pid === state.me.id;
      const p = playerById.get(pid);
      const color = p?.color || (p?.role === 'seeker' ? '#ff682e' : p?.role === 'hider' ? '#3ce2ff' : '#b892ff');
      features.push({
        type: 'Feature',
        properties: {
          color,
          width: isSelf ? 4 : 3,
          opacity: state.phase === 'ended' ? 0.9 : isSelf ? 0.82 : 0.58,
        },
        geometry: {
          type: 'LineString',
          coordinates: trail.map((t) => [t.lng, t.lat]),
        },
      });
    }

    const fc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
    geoJsonBundleRef.current.trails = fc;
    if (map && styleLoadedRef.current) setGeoJsonSource(map, 'mh-trails', fc);
  }, [state.trails, state.players, state.me.id, state.phase, showTrails, webglFailed]);

  // 6. Pings, Legacy Boosts, Loot Chests, Decoys, Tracker Lock, Squad Separation Tethers, GM Markers & Danger Vector
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;

    const registry = overlayMarkersRef.current;
    const activeKeys = new Set<string>();
    const pingFeatures: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
    const chestHaloFeatures: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
    const tetherFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];

    const nowMs = state.serverNow || Date.now();
    const myLat = myFix?.lat ?? state.me.lat ?? null;
    const myLng = myFix?.lng ?? state.me.lng ?? null;

    // Pings
    const pingsById = new Map<string, Ping>();
    const pingsToShow = state.phase === 'ended' ? state.pings.slice(-18) : state.pings.slice(-26);
    for (const ping of pingsToShow) {
      pingsById.set(ping.id, ping);
      const fresh = nowMs - ping.createdAt < 5000;
      if (ping.kind === 'imprecise') {
        pingFeatures.push({
          type: 'Feature',
          properties: {
            pingId: ping.id,
            color: fresh ? '#ff8a4d' : '#ff682e',
            width: fresh ? 2.6 : 1.8,
            strokeOpacity: fresh ? 1 : 0.78,
            fillOpacity: fresh ? 0.2 : 0.1,
            dashed: !fresh,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [makeCircleRingLngLat(ping.lat, ping.lng, ping.radiusMeters, 56)],
          },
        });

        const hasMedia = Boolean(ping.photoMediaId || ping.note);
        const key = `ping:${ping.id}`;
        activeKeys.add(key);
        const sig = `imp|${fresh ? 1 : 0}|${hasMedia ? 1 : 0}|${ping.photoMediaId ? 1 : 0}|${ping.note ? 1 : 0}|${ping.playerName}`;
        upsertManagedMarker(
          map,
          registry,
          key,
          ping.lng,
          ping.lat,
          hasMedia ? 38 : 34,
          sig,
          () => {
            const centerEl = hasMedia
              ? makeSimpleMarkerEl(
                  `lp lp-ping ping-circle has-media ${fresh ? 'fresh' : ''}`,
                  [ping.photoMediaId ? '📷' : '💬'],
                  ping.playerName,
                )
              : el('div', `ping-circle ping-center-dot ${fresh ? 'fresh' : ''}`);
            centerEl.setAttribute('role', 'button');
            centerEl.setAttribute(
              'aria-label',
              `${ping.photoMediaId ? 'Ping photo' : ping.note ? 'Ping note' : 'Ping'} de ${ping.playerName}`,
            );
            return centerEl;
          },
          {
            interactive: !pickMode,
            onClick: (ev) => {
              ev.stopPropagation();
              onPingRef.current(ping);
            },
          },
        );
      } else {
        const key = `ping:${ping.id}`;
        activeKeys.add(key);
        const ico = ping.photoMediaId ? '📷' : ping.note ? '💬' : '🎯';
        const sig = `pre|${fresh ? 1 : 0}|${ico}|${ping.playerName}`;
        upsertManagedMarker(
          map,
          registry,
          key,
          ping.lng,
          ping.lat,
          38,
          sig,
          () => {
            const pinEl = makeSimpleMarkerEl(`lp lp-ping ping-circle ${fresh ? 'fresh' : ''}`, [ico], ping.playerName);
            pinEl.setAttribute('role', 'button');
            return pinEl;
          },
          {
            interactive: !pickMode,
            onClick: (ev) => {
              ev.stopPropagation();
              onPingRef.current(ping);
            },
          },
        );
      }

      if (fresh) {
        const rKey = `ripple:ping:${ping.id}`;
        activeKeys.add(rKey);
        upsertManagedMarker(
          map,
          registry,
          rKey,
          ping.lng,
          ping.lat,
          30,
          'ripple',
          () => el('div', 'map-ripple ping-ripple'),
          { interactive: false, extraWrapClass: 'ripple-wrap' },
        );
      }
    }
    pingsByIdRef.current = pingsById;

    // Legacy boosts
    if (state.phase === 'active' || state.phase === 'hiding') {
      for (const b of state.boosts) {
        const key = `boost:${b.id}`;
        activeKeys.add(key);
        upsertManagedMarker(
          map,
          registry,
          key,
          b.lng,
          b.lat,
          35,
          `${b.targetRole}|${b.icon}|${b.label}`,
          () => makeBoostEl(b),
          { interactive: false },
        );
      }
    }

    // Loot Chests (v2)
    const collectR = state.settings.chestCollectRadiusMeters || 15;
    if (showChests && (state.phase === 'active' || state.phase === 'hiding') && state.chests?.length) {
      for (const chest of state.chests) {
        const dist = myLat != null && myLng != null ? haversineMeters(myLat, myLng, chest.lat, chest.lng) : null;
        const inRange = dist != null && dist <= collectR;
        if (dist != null && dist <= 75) {
          chestHaloFeatures.push({
            type: 'Feature',
            properties: {
              color: inRange ? '#b8ff3b' : '#ffd04d',
              fillOpacity: inRange ? 0.14 : 0.06,
              strokeOpacity: inRange ? 0.92 : 0.58,
            },
            geometry: {
              type: 'Polygon',
              coordinates: [makeCircleRingLngLat(chest.lat, chest.lng, collectR, 40)],
            },
          });
        }
        const key = `chest:${chest.id}`;
        activeKeys.add(key);
        upsertManagedMarker(
          map,
          registry,
          key,
          chest.lng,
          chest.lat,
          42,
          `${chest.tier}|${inRange ? 1 : 0}|${chest.coinsRange[0]}-${chest.coinsRange[1]}`,
          () => makeChestEl(chest, inRange),
          {
            interactive: !pickMode,
            onClick: (ev) => {
              ev.stopPropagation();
              if (inRange && onChestRef.current) {
                onChestRef.current(chest);
                return;
              }
              const pt = map.project([chest.lng, chest.lat]);
              setPopover({ x: pt.x, y: pt.y, lat: chest.lat, lng: chest.lng, players: [], chest });
            },
          },
        );
      }
    }

    // Decoy Beacons
    if (state.decoys?.length && (state.phase === 'active' || state.phase === 'hiding')) {
      for (const decoy of state.decoys) {
        const key = `decoy:${decoy.id}`;
        activeKeys.add(key);
        upsertManagedMarker(
          map,
          registry,
          key,
          decoy.lng,
          decoy.lat,
          38,
          `${decoy.ownerName}`,
          () => makeDecoyEl(decoy),
          { interactive: false },
        );
      }
    }

    // GM Custom Map Markers (v2.1)
    for (const marker of gmMarkers) {
      if (marker.expiresAt && marker.expiresAt <= nowMs) continue;
      const key = `gm:${marker.id}`;
      activeKeys.add(key);
      upsertManagedMarker(
        map,
        registry,
        key,
        marker.lng,
        marker.lat,
        58,
        `${marker.kind}|${marker.label}`,
        () => makeGmMarkerEl(marker),
        {
          interactive: !pickMode,
          onClick: (ev) => {
            ev.stopPropagation();
            const pt = map.project([marker.lng, marker.lat]);
            setPopover({ x: pt.x, y: pt.y, lat: marker.lat, lng: marker.lng, players: [], gmMarker: marker });
          },
        },
      );
    }

    // Tracker Lock (30s solid trail + directional dashed vector + target reticle)
    const lock = state.me.trackerLock;
    if (lock && state.phase === 'active') {
      if (lock.trail?.length >= 2) {
        tetherFeatures.push({
          type: 'Feature',
          properties: { color: '#ff475a', width: 4, dashed: false },
          geometry: { type: 'LineString', coordinates: lock.trail.map((t) => [t.lng, t.lat]) },
        });
      }
      if (myLat != null && myLng != null) {
        tetherFeatures.push({
          type: 'Feature',
          properties: { color: '#ff682e', width: 2.3, dashed: true },
          geometry: {
            type: 'LineString',
            coordinates: [
              [myLng, myLat],
              [lock.lng, lock.lat],
            ],
          },
        });
      }
      const lockKey = 'tracker:lock';
      activeKeys.add(lockKey);
      const lockText = `${lock.targetName} · ${formatDistance(lock.distanceMeters)}`;
      upsertManagedMarker(
        map,
        registry,
        lockKey,
        lock.lng,
        lock.lat,
        78,
        lockText,
        () => makeSimpleMarkerEl('lp lp-ping fresh', ['🧭'], lockText),
        { interactive: false },
      );
      const lockRipKey = 'ripple:tracker';
      activeKeys.add(lockRipKey);
      upsertManagedMarker(
        map,
        registry,
        lockRipKey,
        lock.lng,
        lock.lat,
        30,
        'ripple',
        () => el('div', 'map-ripple ping-ripple'),
        { interactive: false, extraWrapClass: 'ripple-wrap' },
      );
    }

    // Squad Separation Tethers (dashed warning/danger lines + midpoint distance pill)
    if (state.squads?.length && state.phase === 'active') {
      const playerById = new Map(state.players.map((p) => [p.id, p]));
      for (const sq of state.squads) {
        if (!sq.separation?.violating) continue;
        const located = sq.memberIds
          .map((id) => {
            if (id === state.me.id && myFix) return { id, lat: myFix.lat, lng: myFix.lng };
            const pl = playerById.get(id);
            return pl && pl.lat != null && pl.lng != null ? { id, lat: pl.lat, lng: pl.lng } : null;
          })
          .filter(Boolean) as { id: string; lat: number; lng: number }[];
        if (located.length < 2) continue;
        let bestA = located[0];
        let bestB = located[1];
        let bestD = 0;
        for (let i = 0; i < located.length; i++) {
          for (let j = i + 1; j < located.length; j++) {
            const d = haversineMeters(located[i].lat, located[i].lng, located[j].lat, located[j].lng);
            if (d > bestD) {
              bestD = d;
              bestA = located[i];
              bestB = located[j];
            }
          }
        }
        const color = sq.separation.penaltyActive ? '#ff475a' : '#f59e0b';
        tetherFeatures.push({
          type: 'Feature',
          properties: { color, width: 2.6, dashed: true },
          geometry: {
            type: 'LineString',
            coordinates: [
              [bestA.lng, bestA.lat],
              [bestB.lng, bestB.lat],
            ],
          },
        });
        const sepKey = `sep:${sq.id}`;
        activeKeys.add(sepKey);
        const pillText = `⚠ ${formatDistance(bestD)}`;
        upsertManagedMarker(
          map,
          registry,
          sepKey,
          (bestA.lng + bestB.lng) / 2,
          (bestA.lat + bestB.lat) / 2,
          74,
          pillText,
          () => el('div', 'lp sep-dist-pill', pillText),
          { interactive: false },
        );
      }
    }

    // Meeting point & Danger vector line
    const s = state.settings;
    const meet = state.meetingPoint;
    const isDanger = state.phase === 'paused_danger' && Boolean(state.danger);
    const meetLabel = isDanger ? 'Rendez-vous' : 'Rassemblement';
    if (
      meet &&
      (isDanger ||
        state.phase === 'ended' ||
        Math.abs(meet.lat - s.hub.lat) > 0.00008 ||
        Math.abs(meet.lng - s.hub.lng) > 0.00008)
    ) {
      const meetKey = 'poi:meet';
      activeKeys.add(meetKey);
      upsertManagedMarker(
        map,
        registry,
        meetKey,
        meet.lng,
        meet.lat,
        65,
        `${isDanger ? 'sos' : 'meet'}|${meetLabel}`,
        () => makeSimpleMarkerEl(`lp ${isDanger ? 'lp-sos' : 'lp-meet'}`, [isDanger ? '🆘' : '🤝'], meetLabel),
        { interactive: false },
      );
    }
    if (isDanger && meet && myFix) {
      tetherFeatures.push({
        type: 'Feature',
        properties: { color: '#ff475a', width: 2.6, dashed: true },
        geometry: {
          type: 'LineString',
          coordinates: [
            [myFix.lng, myFix.lat],
            [meet.lng, meet.lat],
          ],
        },
      });
      const distText = formatDistance(haversineMeters(myFix.lat, myFix.lng, meet.lat, meet.lng));
      const dKey = 'poi:danger-dist';
      activeKeys.add(dKey);
      upsertManagedMarker(
        map,
        registry,
        dKey,
        (myFix.lng + meet.lng) / 2,
        (myFix.lat + meet.lat) / 2,
        75,
        distText,
        () => el('div', 'lp lp-dist', distText),
        { interactive: false },
      );
    }

    pruneManagedMarkers(registry, activeKeys);

    const pingsFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: pingFeatures };
    const chestHalosFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: chestHaloFeatures };
    const tethersFc: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: tetherFeatures };

    geoJsonBundleRef.current.pingsCircles = pingsFc;
    geoJsonBundleRef.current.chestHalos = chestHalosFc;
    geoJsonBundleRef.current.tethers = tethersFc;

    if (styleLoadedRef.current) {
      setGeoJsonSource(map, 'mh-pings-circles', pingsFc);
      setGeoJsonSource(map, 'mh-chest-halos', chestHalosFc);
      setGeoJsonSource(map, 'mh-tethers', tethersFc);
    }
  }, [
    state.pings,
    state.boosts,
    state.chests,
    state.decoys,
    state.me.trackerLock,
    state.squads,
    state.players,
    state.meetingPoint,
    state.danger,
    state.phase,
    state.settings,
    state.serverNow,
    myFix,
    showChests,
    gmMarkers,
    pickMode,
    webglFailed,
  ]);

  // 7. Floating Map Emoji Reactions
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;
    const registry = reactionMarkersRef.current;
    const activeKeys = new Set<string>();
    const playerById = new Map(state.players.map((p) => [p.id, p]));
    for (const r of reactions) {
      let lat = r.lat;
      let lng = r.lng;
      if (lat == null || lng == null) {
        if (r.userId === state.me.id && myFix) {
          lat = myFix.lat;
          lng = myFix.lng;
        } else {
          const p = playerById.get(r.userId);
          lat = p?.lat ?? null;
          lng = p?.lng ?? null;
        }
      }
      if (lat == null || lng == null) continue;
      const key = `rx:${r.id}`;
      activeKeys.add(key);
      upsertManagedMarker(map, registry, key, lng, lat, 98, r.emoji, () => makeReactionEl(r.emoji), {
        interactive: false,
      });
    }
    pruneManagedMarkers(registry, activeKeys);
  }, [reactions, state.players, state.me.id, myFix, webglFailed]);

  // 8. Screen-Space Player Clustering + 4-Slot Greedy Label Collision Solver + Hub De-Overlap + Bounties
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;

    const myLat = myFix?.lat ?? state.me.lat ?? null;
    const myLng = myFix?.lng ?? state.me.lng ?? null;
    const squadById = new Map<string, Squad>((state.squads || []).map((s) => [s.id, s]));
    const nowMs = state.serverNow || Date.now();
    const bountyByUser = new Map<string, MapBounty>();
    for (const b of bounties) {
      if (!b || !b.targetUserId) continue;
      if (b.expiresAt && b.expiresAt <= nowMs) continue;
      const prev = bountyByUser.get(b.targetUserId);
      if (!prev || b.rewardCoins > prev.rewardCoins) bountyByUser.set(b.targetUserId, b);
    }

    const zoom = map.getZoom();
    const clusterRadiusPx = zoom < 12 ? 44 : 36;

    // Assemble positioned players (merging live self fix)
    const positioned: Player[] = [];
    for (const p of state.players) {
      if (p.id === state.me.id && myFix) continue;
      if (p.lat == null || p.lng == null) continue;
      positioned.push(p);
    }
    if (myFix) {
      positioned.push({
        ...state.me,
        lat: myFix.lat,
        lng: myFix.lng,
        heading: myFix.heading ?? state.me.heading ?? null,
        connected: true,
      });
    }

    positioned.sort(
      (a, b) =>
        playerPriority(b, state.me.id, myLat, myLng, bountyByUser.has(b.id)) -
        playerPriority(a, state.me.id, myLat, myLng, bountyByUser.has(a.id)),
    );

    const projected = positioned.map((p) => {
      const pt = map.project([p.lng!, p.lat!]);
      return { p, x: pt.x, y: pt.y };
    });

    interface Cluster {
      key: string;
      lat: number;
      lng: number;
      x: number;
      y: number;
      members: Player[];
      hasHub: boolean;
    }

    const clusters: Cluster[] = [];
    const used = new Set<number>();
    for (let i = 0; i < projected.length; i++) {
      if (used.has(i)) continue;
      used.add(i);
      const seed = projected[i];
      const members: Player[] = [seed.p];
      let sumX = seed.x;
      let sumY = seed.y;
      let sumLat = seed.p.lat!;
      let sumLng = seed.p.lng!;
      for (let j = i + 1; j < projected.length; j++) {
        if (used.has(j)) continue;
        const cand = projected[j];
        const dx = cand.x - seed.x;
        const dy = cand.y - seed.y;
        if (dx * dx + dy * dy <= clusterRadiusPx * clusterRadiusPx) {
          used.add(j);
          members.push(cand.p);
          sumX += cand.x;
          sumY += cand.y;
          sumLat += cand.p.lat!;
          sumLng += cand.p.lng!;
        }
      }
      const n = members.length;
      const key =
        n === 1
          ? `p:${members[0].id}`
          : `c:${members
              .map((m) => m.id)
              .sort()
              .join(',')}`;
      clusters.push({
        key,
        lat: sumLat / n,
        lng: sumLng / n,
        x: sumX / n,
        y: sumY / n,
        members,
        hasHub: false,
      });
    }

    // Check Hub overlap with clusters so Hub never disappears behind a player pin
    const hub = state.settings.hub;
    let hubCoveredByCluster = false;
    if (hub) {
      const hubPt = map.project([hub.lng, hub.lat]);
      for (const cl of clusters) {
        const dx = cl.x - hubPt.x;
        const dy = cl.y - hubPt.y;
        if (dx * dx + dy * dy <= 32 * 32) {
          cl.hasHub = true;
          hubCoveredByCluster = true;
          break;
        }
      }
    }

    // 4-slot greedy 2D label collision solver with HUD exclusion rects
    const cw = boxSize.w || containerRef.current?.clientWidth || 400;
    const ch = boxSize.h || containerRef.current?.clientHeight || 400;
    const occupied: Box2D[] = [
      { x0: 0, y0: 0, x1: cw, y1: Math.max(12, topInsetPx) },
      { x0: 0, y0: Math.max(0, ch - bottomInsetPx), x1: cw, y1: ch },
      { x0: Math.max(0, cw - 78), y0: 0, x1: cw, y1: 80 },
    ];
    for (const cl of clusters) {
      occupied.push({ x0: cl.x - 19, y0: cl.y - 38, x1: cl.x + 19, y1: cl.y + 4 });
    }

    const activeKeys = new Set<string>();
    const registry = entityMarkersRef.current;

    const placeLabelSlot = (cl: Cluster, estW: number, forceShow: boolean): LabelSlot => {
      if (labelMode === 'compact' && !forceShow) return 'hidden';
      if (labelMode === 'all' && cl.members.length > 1) return 'b';
      const estH = 22;
      const candidates: { slot: LabelSlot; box: Box2D }[] = [
        { slot: 'b', box: { x0: cl.x - estW / 2, y0: cl.y + 8, x1: cl.x + estW / 2, y1: cl.y + 8 + estH } },
        { slot: 't', box: { x0: cl.x - estW / 2, y0: cl.y - 44 - estH, x1: cl.x + estW / 2, y1: cl.y - 44 } },
        { slot: 'r', box: { x0: cl.x + 22, y0: cl.y - 28, x1: cl.x + 22 + estW, y1: cl.y - 28 + estH } },
        { slot: 'l', box: { x0: cl.x - 22 - estW, y0: cl.y - 28, x1: cl.x - 22, y1: cl.y - 28 + estH } },
      ];
      for (const c of candidates) {
        if (c.box.x0 < 4 || c.box.x1 > cw - 4 || c.box.y0 < 4 || c.box.y1 > ch - 4) continue;
        if (!occupied.some((o) => boxesOverlap(c.box, o))) {
          occupied.push(c.box);
          return c.slot;
        }
      }
      if (labelMode === 'all' || forceShow) {
        occupied.push(candidates[0].box);
        return 'b';
      }
      return 'hidden';
    };

    for (const cl of clusters) {
      activeKeys.add(cl.key);
      const isSingle = cl.members.length === 1;
      const lead = cl.members[0];
      const isSelf = lead.id === state.me.id;
      const hasAnyBounty = cl.members.some((m) => bountyByUser.has(m.id));
      const forceVisible = isSelf || hasAnyBounty || cl.members.some((m) => m.outsideArea || m.heightViolation);
      const estName = isSingle
        ? isSelf
          ? 'Toi'
          : lead.displayName
        : `${isSelf ? 'Toi' : lead.displayName} +${cl.members.length - 1}`;
      const estW = Math.max(46, Math.min(126, estName.length * 6.8 + 20));
      const slot = placeLabelSlot(cl, estW, forceVisible);

      let sig: string;
      let buildNode: () => HTMLElement;

      if (isSingle) {
        const eff = lead.activeEffects;
        const hasActiveBoost = Boolean(
          (eff?.ghostUntil && eff.ghostUntil > nowMs) ||
            (eff?.shieldCharges && eff.shieldCharges > 0) ||
            (eff?.trackerUntil && eff.trackerUntil > nowMs) ||
            (eff?.jammerUntil && eff.jammerUntil > nowMs),
        );
        const bounty = bountyByUser.get(lead.id) || null;
        const headingBucket = isSelf && (myFix?.heading ?? lead.heading) != null
          ? Math.round(((myFix?.heading ?? lead.heading)! / 5)) * 5
          : 'none';
        const squad = lead.squadId ? squadById.get(lead.squadId) || null : null;
        sig = [
          's',
          lead.role,
          lead.displayName,
          lead.emoji,
          lead.avatarUrl || lead.gravatarHash || '',
          isSelf ? 1 : 0,
          isSelf && myFix?.source === 'sim' ? 1 : 0,
          lead.connected ? 1 : 0,
          lead.outsideArea ? 1 : 0,
          lead.heightViolation ? 1 : 0,
          hasActiveBoost ? 1 : 0,
          bounty ? bounty.rewardCoins : 0,
          squad?.color || '',
          headingBucket,
          slot,
          labelMode,
        ].join('|');
        buildNode = () =>
          makeSinglePlayerEl(lead, {
            self: isSelf,
            sim: isSelf && myFix?.source === 'sim',
            heading: isSelf ? (myFix?.heading ?? lead.heading ?? null) : null,
            slot,
            squad,
            hasActiveBoost,
            bounty,
            forceVisibleLabel: labelMode === 'all' || forceVisible,
          });
      } else {
        sig = [
          'c',
          cl.members.map((m) => `${m.id}:${m.role}:${m.displayName}:${m.emoji}`).join(';'),
          slot,
          labelMode,
          cl.hasHub ? 1 : 0,
          hasAnyBounty ? 1 : 0,
        ].join('|');
        buildNode = () =>
          makeStackPinEl(cl.members, state.me.id, {
            slot,
            labelMode,
            hasHub: cl.hasHub,
            hasBounty: hasAnyBounty,
          });
      }

      const zIndex = isSelf ? 90 : cl.members.length > 1 ? 82 : lead.role === 'gm' ? 70 : hasAnyBounty ? 68 : 62;
      upsertManagedMarker(map, registry, cl.key, cl.lng, cl.lat, zIndex, sig, buildNode, {
        interactive: !pickMode,
        extraWrapClass: 'mp-wrap',
        onClick: (ev) => {
          ev.stopPropagation();
          const pt = map.project([cl.lng, cl.lat]);
          setPopover({
            x: pt.x,
            y: pt.y,
            lat: cl.lat,
            lng: cl.lng,
            players: cl.members,
            hasHub: cl.hasHub,
          });
        },
      });
    }

    // Hub marker (rendered independently whenever not folded into a co-located player stack)
    if (hub && !hubCoveredByCluster) {
      const hubKey = 'poi:hub';
      activeKeys.add(hubKey);
      const hubText = hub.label && hub.label.length <= 16 ? hub.label : 'Hub';
      upsertManagedMarker(
        map,
        registry,
        hubKey,
        hub.lng,
        hub.lat,
        50,
        `hub|${hubText}`,
        () => makeSimpleMarkerEl('lp lp-hub', ['🏁'], hubText),
        { interactive: false },
      );
    }

    pruneManagedMarkers(registry, activeKeys);
  }, [
    state.players,
    state.me,
    state.squads,
    state.settings.hub,
    state.serverNow,
    myFix,
    labelMode,
    bounties,
    pickMode,
    viewportTick,
    boxSize.w,
    boxSize.h,
    topInsetPx,
    bottomInsetPx,
    webglFailed,
  ]);

  if (webglFailed) {
    return (
      <LeafletMapViewFallback
        state={state}
        myFix={myFix}
        pickMode={pickMode}
        onPick={onPick}
        onPingClick={onPingClick}
        onChestClick={onChestClick}
        onTagPlayer={onTagPlayer}
        onForcePingPlayer={onForcePingPlayer}
        onRevivePlayer={onRevivePlayer}
        showTrails={showTrails}
        tileStyle={tileStyle}
        labelMode={labelMode}
        smoothZoomLod={smoothZoomLod}
        showZonePreview={showZonePreview}
        showChests={showChests}
        bottomInsetPx={bottomInsetPx}
        topInsetPx={topInsetPx}
        focusSignal={focusSignal}
        focusSelfSignal={focusSelfSignal}
        reactions={reactions}
        gmMarkers={gmMarkers}
        bounties={bounties}
      />
    );
  }

  const visualMode = getMapVisualMode(tileStyle);

  const handleToggle3D = () => {
    const next = !is3D;
    if (propIs3D === undefined) setInternal3D(next);
    onToggle3D?.(next);
  };

  return (
    <div
      className="map-view"
      ref={containerRef}
      tabIndex={0}
      onKeyDown={(e) => {
        const map = mapRef.current;
        if (!map) return;
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          map.zoomOut({ duration: 180 });
        } else if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          map.zoomIn({ duration: 180 });
        }
      }}
      data-testid="game-map"
      data-map-engine="maplibre"
      data-map-ready={mapReady ? 'true' : 'false'}
      data-map-3d={is3D ? 'true' : 'false'}
      data-map-style={visualMode}
      data-tile-fallback={useFallback ? 'esri' : 'primary'}
      data-label-mode={labelMode}
    >
      <div ref={mapCanvasHostRef} className="maplibre-canvas-host" />

      {propIs3D === undefined && (
        <button
          type="button"
          className={`map-3d-toggle ${is3D ? 'active' : ''}`}
          onClick={handleToggle3D}
          title={is3D ? 'Basculer en carte 2D plane' : 'Basculer en carte 3D inclinée'}
          aria-label={is3D ? 'Passer en vue 2D' : 'Passer en vue 3D'}
          aria-pressed={is3D}
          data-testid="map-3d-toggle"
        >
          {is3D ? '3D' : '2D'}
        </button>
      )}

      <MapEntityPopover
        target={popover}
        state={state}
        myFix={myFix}
        containerWidth={boxSize.w}
        containerHeight={boxSize.h}
        topInsetPx={topInsetPx}
        bottomInsetPx={bottomInsetPx}
        bounties={bounties}
        onClose={() => setPopover(null)}
        onCenter={(lat, lng) => {
          mapRef.current?.flyTo({
            center: [lng, lat],
            zoom: Math.max(mapRef.current.getZoom(), 16.2),
            duration: 420,
          });
          setPopover(null);
        }}
        onTagPlayer={onTagPlayer}
        onForcePingPlayer={onForcePingPlayer}
        onRevivePlayer={onRevivePlayer}
        onCollectChest={onChestClick}
      />
    </div>
  );
}
