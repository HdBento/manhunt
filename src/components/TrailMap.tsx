import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { HistoryGame, HistoryPlayer } from '../lib/types';

// Esri World Dark Gray Canvas — keyless, production-friendly dark raster basemap (replaces OSM volunteer tiles).
export const DARK_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
export const TILE_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ';
export const TILE_MAX_NATIVE_ZOOM = 16;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export default function TrailMap({ game }: { game: HistoryGame }) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const area = game.route.playArea;
    const map = L.map(node, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      dragging: true,
    });
    L.tileLayer(DARK_TILES, { attribution: TILE_ATTRIBUTION, maxNativeZoom: TILE_MAX_NATIVE_ZOOM, maxZoom: 19, crossOrigin: true, updateWhenZooming: false }).addTo(map);
    const areaCircle = L.circle([area.centerLat, area.centerLng], {
      radius: area.radiusMeters, color: '#35e0ff', weight: 1.5, opacity: 0.75, dashArray: '5 7', fillColor: '#35e0ff', fillOpacity: 0.05, interactive: false,
    }).addTo(map);

    // Hub marker
    const hubEl = el('div', 'lp lp-hub');
    hubEl.append(el('span', 'lp-ico', '🏁'), el('span', 'lp-label', 'Hub'));
    if (game.route.hub) {
      L.marker([game.route.hub.lat, game.route.hub.lng], { icon: L.divIcon({ className: 'lp-wrap', html: hubEl, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 600 }).addTo(map);
    }
    // Meeting point marker
    const mp = game.route.meetingPoint;
    if (mp && game.route.hub && (Math.abs(mp.lat - game.route.hub.lat) > 0.00008 || Math.abs(mp.lng - game.route.hub.lng) > 0.00008)) {
      const mpEl = el('div', 'lp lp-meet');
      mpEl.append(el('span', 'lp-ico', '🤝'), el('span', 'lp-label', 'Rassemblement'));
      L.marker([mp.lat, mp.lng], { icon: L.divIcon({ className: 'lp-wrap', html: mpEl, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: 550 }).addTo(map);
    }

    // Trails
    for (const p of game.players) {
      if (!p.trail || p.trail.length < 2) continue;
      const pts = p.trail.map((t) => [t.lat, t.lng] as [number, number]);
      L.polyline(pts, { color: p.color || (p.startingRole === 'seeker' ? '#ff5a1f' : '#35e0ff'), weight: 3.5, opacity: 0.85, lineJoin: 'round', lineCap: 'round' }).addTo(map);
      addPlayerPin(map, p, p.trail[0], 'start', 400);
      addPlayerPin(map, p, p.trail[p.trail.length - 1], 'end', 500);
    }
    // Pings (only precise/interesting ones shown small)
    for (const ping of game.pings || []) {
      if (ping.kind === 'precise') {
        L.circleMarker([ping.lat, ping.lng], { radius: 4, color: '#ff5a1f', weight: 2, fillColor: '#ff5a1f', fillOpacity: 0.5 }).addTo(map);
      }
    }

    const fitBounds = L.latLng(area.centerLat, area.centerLng).toBounds(area.radiusMeters * 2.08);
    map.fitBounds(fitBounds, { padding: [26, 26], animate: false });
    const t = window.setTimeout(() => { try { map.invalidateSize({ animate: false }); map.fitBounds(fitBounds, { padding: [26, 26], animate: false }); } catch { /* ignore */ } }, 140);
    return () => {
      window.clearTimeout(t);
      map.remove();
    };
  }, [game]);

  return <div ref={containerRef} className="trail-map" role="img" aria-label={`Carte du tracé de la partie ${game.name}`} data-testid="history-map" />;
}

function addPlayerPin(map: L.Map, p: HistoryPlayer, pos: { lat: number; lng: number }, kind: 'start' | 'end', z: number) {
  const pin = el('div', `trail-pin ${kind}`);
  const dot = el('span', 'trail-pin-dot');
  dot.style.background = p.color || '#ff5a1f';
  pin.append(dot);
  if (kind === 'end') pin.append(el('span', 'trail-pin-emoji', p.emoji));
  L.marker([pos.lat, pos.lng], { icon: L.divIcon({ className: 'lp-wrap', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: z }).addTo(map);
}
