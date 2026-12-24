import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { DARK_TILES, TILE_ATTRIBUTION, TILE_MAX_NATIVE_ZOOM, el } from './TrailMap';
import type { Boost, GameState, GeoFix, Ping, Player, Role } from '../lib/types';
import { formatDistance } from '../lib/format';
import { haversineMeters } from '../lib/geo';
import { serverAssetUrl } from '../lib/api';
import { gravatarUrl } from '../lib/avatar';
import { needsBlobProxy } from '../lib/useAssetUrl';

export type PickMode = 'hub' | 'meeting' | 'sim' | null;

interface MapViewProps {
  state: GameState;
  myFix: GeoFix | null;
  pickMode?: PickMode;
  onPick?: (lat: number, lng: number) => void;
  onPingClick: (ping: Ping) => void;
  showTrails?: boolean;
  focusSignal?: number;
}

function roleClass(role: Role): string {
  return role === 'seeker' ? 'seeker' : role === 'hider' ? 'hider' : 'gm';
}

function makePlayerEl(p: Player, meId: string, opts: { self?: boolean; sim?: boolean; heading?: number | null } = {}): HTMLElement {
  const root = el('div', `mp role-${roleClass(p.role)} ${opts.self ? 'self' : ''} ${opts.sim ? 'sim' : ''} ${p.connected === false && !opts.self ? 'off' : ''}`);
  const pin = el('div', 'mp-pin');
  let avatarSrc = p.avatarUrl ? serverAssetUrl(p.avatarUrl) : p.gravatarHash ? gravatarUrl(p.gravatarHash, 96) : null;
  // Mixed-content workaround for uploaded avatars on native apps using a LAN HTTP server: keep the emoji pin on the map.
  if (needsBlobProxy(avatarSrc)) avatarSrc = null;
  if (avatarSrc) {
    const img = el('img', 'mp-emoji-img');
    img.src = avatarSrc; img.alt = ''; img.draggable = false;
    img.onerror = () => { img.replaceWith(el('span', 'mp-emoji', p.emoji)); };
    pin.append(img);
  } else {
    pin.append(el('span', 'mp-emoji', p.emoji));
  }
  if (opts.self && opts.heading != null) {
    const h = el('span', 'mp-head');
    h.style.transform = `rotate(${opts.heading}deg)`;
    pin.append(h);
  }
  if (p.outsideArea) pin.append(el('span', 'mp-flag warn', '⚠'));
  if (p.heightViolation) pin.append(el('span', 'mp-flag danger', '↥'));
  const label = el('div', 'mp-label');
  label.append(el('span', 'mp-name', opts.self ? (opts.sim ? 'Toi · simulé' : 'Toi') : p.displayName));
  if (p.role === 'gm') label.append(el('span', 'mp-role', 'GM'));
  root.append(pin, label);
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

export default function MapView({ state, myFix, pickMode = null, onPick, onPingClick, showTrails = true, focusSignal }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.LayerGroup | null>(null);
  const pickRef = useRef<PickMode>(pickMode);
  const onPickRef = useRef(onPick);
  const onPingRef = useRef(onPingClick);
  const fitKeyRef = useRef('');
  pickRef.current = pickMode;
  onPickRef.current = onPick;
  onPingRef.current = onPingClick;

  // Init map once.
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const map = L.map(node, {
      zoomControl: false,
      attributionControl: true,
      minZoom: 3,
      maxZoom: 20,
      zoomSnap: 0.5,
      wheelPxPerZoomLevel: 100,
    }).setView([state.settings.hub.lat, state.settings.hub.lng], 15);
    L.tileLayer(DARK_TILES, { attribution: TILE_ATTRIBUTION, maxNativeZoom: TILE_MAX_NATIVE_ZOOM, maxZoom: 19, crossOrigin: true, updateWhenZooming: false }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (pickRef.current && onPickRef.current) onPickRef.current(e.latlng.lat, e.latlng.lng);
    });
    const overlay = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayRef.current = overlay;
    const ro = new ResizeObserver(() => { try { map.invalidateSize({ animate: false }); } catch { /* ignore */ } });
    ro.observe(node);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update cursor for pick mode.
  useEffect(() => {
    const node = containerRef.current;
    if (node) node.classList.toggle('pick-mode', !!pickMode);
  }, [pickMode]);

  // Recenter on the play area when requested.
  const lastFocusRef = useRef(focusSignal);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focusSignal === undefined || focusSignal === lastFocusRef.current) return;
    lastFocusRef.current = focusSignal;
    const area = stateRef.current?.settings.playArea || state.settings.playArea;
    const bounds = L.latLng(area.centerLat, area.centerLng).toBounds(area.radiusMeters * 2.15);
    map.fitBounds(bounds, { padding: [26, 26], maxZoom: 18 });
  }, [focusSignal, state.settings.playArea]);
  const stateRef = useRef(state);
  stateRef.current = state;

  // Render overlays on state / position updates.
  useEffect(() => {
    const map = mapRef.current;
    const layers = overlayRef.current;
    if (!map || !layers) return;
    layers.clearLayers();

    const s = state.settings;
    const area = s.playArea;
    const areaCircle = L.circle([area.centerLat, area.centerLng], {
      radius: area.radiusMeters, color: '#35e0ff', weight: 1.5, opacity: 0.75, dashArray: '5 7',
      fillColor: '#35e0ff', fillOpacity: 0.045, interactive: false,
    }).addTo(layers);

    const playerById = new Map(state.players.map((p) => [p.id, p]));
    const colorFor = (pid: string, fallbackRole?: Role) => {
      const p = playerById.get(pid);
      return p?.color || (fallbackRole === 'seeker' ? '#ff5a1f' : fallbackRole === 'hider' ? '#35e0ff' : '#b794ff');
    };

    // Trails.
    if (showTrails || state.phase === 'ended') {
      for (const [pid, trail] of Object.entries(state.trails || {})) {
        if (!trail || trail.length < 2) continue;
        const isSelf = pid === state.me.id;
        L.polyline(trail.map((t) => [t.lat, t.lng] as [number, number]), {
          color: colorFor(pid, playerById.get(pid)?.role), weight: isSelf ? 4 : 3, opacity: state.phase === 'ended' ? 0.9 : isSelf ? 0.8 : 0.55,
          lineJoin: 'round', lineCap: 'round', interactive: false,
        }).addTo(layers);
      }
    }

    // Hub.
    if (s.hub) {
      const hub = makeSimpleMarkerEl('lp lp-hub', ['🏁'], 'Hub');
      L.marker([s.hub.lat, s.hub.lng], { icon: L.divIcon({ className: 'lp-wrap', html: hub, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 500 }).addTo(layers);
    }

    // Meeting point / rendezvous.
    const meet = state.meetingPoint;
    const isDanger = state.phase === 'paused_danger' && state.danger;
    const meetLabel = isDanger ? 'Rendez-vous' : state.phase === 'ended' ? 'Rassemblement' : 'Rassemblement';
    if (meet && (isDanger || state.phase === 'ended' || Math.abs(meet.lat - s.hub.lat) > 0.00008 || Math.abs(meet.lng - s.hub.lng) > 0.00008)) {
      const meetEl = makeSimpleMarkerEl(`lp ${isDanger ? 'lp-sos' : 'lp-meet'}`, [isDanger ? '🆘' : '🤝'], meetLabel);
      L.marker([meet.lat, meet.lng], { icon: L.divIcon({ className: 'lp-wrap', html: meetEl, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 650 }).addTo(layers);
    }

    // Boosts (only active phase).
    if (state.phase === 'active' || state.phase === 'hiding') {
      for (const b of state.boosts) {
        const boostEl = makeBoostEl(b);
        L.marker([b.lat, b.lng], { icon: L.divIcon({ className: 'lp-wrap', html: boostEl, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 350 }).addTo(layers);
      }
    }

    // Pings.
    const pingsToShow = state.phase === 'ended' ? state.pings.slice(-18) : state.pings.slice(-26);
    const nowMs = Date.now();
    for (const ping of pingsToShow) {
      const fresh = nowMs - ping.createdAt < 5000;
      if (ping.kind === 'imprecise') {
        const circle = L.circle([ping.lat, ping.lng], {
          radius: ping.radiusMeters, color: fresh ? '#ff8a4d' : '#ff6a2a', weight: fresh ? 2.6 : 1.8, opacity: fresh ? 1 : 0.78,
          fillColor: '#ff5a1f', fillOpacity: fresh ? 0.2 : 0.1, dashArray: fresh ? undefined : '5 6',
          className: `ping-circle ${fresh ? 'fresh' : ''}`,
        }).addTo(layers);
        circle.on('click', () => onPingRef.current(ping));
        L.circleMarker([ping.lat, ping.lng], { radius: fresh ? 6 : 4.5, color: '#ffe1d1', weight: 2, fillColor: '#ff5a1f', fillOpacity: 1, interactive: false, className: 'ping-dot' }).addTo(layers);
        if (fresh) addRipple(layers, ping.lat, ping.lng, 'ping-ripple');
      } else {
        const pinEl = makeSimpleMarkerEl(`lp lp-ping ${fresh ? 'fresh' : ''}`, ['🎯'], ping.playerName);
        const icon = L.divIcon({ className: 'lp-wrap', html: pinEl, iconSize: [0, 0], iconAnchor: [0, 0] });
        const marker = L.marker([ping.lat, ping.lng], { icon, zIndexOffset: 320 }).addTo(layers);
        marker.on('click', () => onPingRef.current(ping));
        if (fresh) addRipple(layers, ping.lat, ping.lng, 'ping-ripple');
      }
    }

    // Players visible with live positions.
    if (myFix) {
      // Self accuracy halo.
      if (myFix.accuracy && myFix.accuracy > 0 && myFix.accuracy < 500) {
        L.circle([myFix.lat, myFix.lng], { radius: myFix.accuracy, color: '#35e0ff', weight: 1, opacity: 0.35, fillColor: '#35e0ff', fillOpacity: 0.07, interactive: false }).addTo(layers);
      }
    }
    for (const p of state.players) {
      if (p.lat == null || p.lng == null) continue;
      if (p.id === state.me.id && myFix) continue; // live self marker below
      const self = p.id === state.me.id;
      const pin = makePlayerEl(p, state.me.id, { self, heading: null });
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'lp-wrap mp-wrap', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: self ? 800 : p.role === 'gm' ? 700 : 600 }).addTo(layers);
    }
    if (myFix) {
      const selfBase: Player = { ...state.me, lat: myFix.lat, lng: myFix.lng, emoji: state.me.emoji, color: state.me.color, role: state.me.role, connected: true };
      const pin = makePlayerEl(selfBase, state.me.id, { self: true, sim: myFix.source === 'sim', heading: myFix.heading ?? null });
      L.marker([myFix.lat, myFix.lng], { icon: L.divIcon({ className: 'lp-wrap mp-wrap', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 900 }).addTo(layers);
    }

    // Danger: line from self to rendezvous with distance label.
    if (isDanger && meet && myFix) {
      L.polyline([[myFix.lat, myFix.lng], [meet.lat, meet.lng]], { color: '#ff4054', weight: 2.5, dashArray: '7 8', opacity: 0.9, interactive: false }).addTo(layers);
      const dist = haversineMeters(myFix.lat, myFix.lng, meet.lat, meet.lng);
      const mid = [(myFix.lat + meet.lat) / 2, (myFix.lng + meet.lng) / 2] as [number, number];
      const distEl = el('div', 'lp lp-dist');
      distEl.append(el('span', '', formatDistance(dist)));
      L.marker(mid, { icon: L.divIcon({ className: 'lp-wrap', html: distEl, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 750 }).addTo(layers);
    }

    // Fit play area when it changes (and on first render).
    const fitKey = `${area.centerLat.toFixed(5)},${area.centerLng.toFixed(5)},${area.radiusMeters},${state.phase === 'lobby' ? 'lobby' : 'play'}`;
    if (fitKeyRef.current !== fitKey) {
      const first = !fitKeyRef.current;
      fitKeyRef.current = fitKey;
      // Refit only when the play area / phase changes, never on every GPS update.
      try {
        const bounds = areaCircle.getBounds();
        map.fitBounds(bounds, { padding: [26, 26], animate: !first, maxZoom: 18 });
      } catch { /* ignore */ }
    }
  }, [state, myFix, showTrails]);

  return <div ref={containerRef} className="map-view" data-testid="game-map" />;
}

function addRipple(layers: L.LayerGroup, lat: number, lng: number, className: string) {
  const ripple = el('div', `map-ripple ${className}`);
  L.marker([lat, lng], { icon: L.divIcon({ className: 'lp-wrap ripple-wrap', html: ripple, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 300 }).addTo(layers);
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
