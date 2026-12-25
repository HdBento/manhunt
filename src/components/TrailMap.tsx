import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { HistoryGame, HistoryPlayer, MapTileStyle } from '../lib/types';
import {
  ESRI_DARK_SPEC,
  TILE_ERROR_THRESHOLD,
  TILE_ERROR_WINDOW_MS,
  buildMapLibreStyle,
  configureMapLibreWorker,
  getMapVisualMode,
  getPrimaryMapLibreSourceId,
  isWebGLSupported,
  resolveMapTileProvider,
} from '../lib/mapTiles';
import { usePrefs } from '../store/prefs';

// Backwards-compatible exports for v1/v2 consumers and Leaflet fallback.
export const DARK_TILES = ESRI_DARK_SPEC.url;
export const TILE_ATTRIBUTION = ESRI_DARK_SPEC.attribution;
export const TILE_MAX_NATIVE_ZOOM = ESRI_DARK_SPEC.maxNativeZoom;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function attachTileLayerWithFallback(
  map: L.Map,
  style: MapTileStyle,
  useFallback: boolean,
  onFallbackNeeded: () => void,
): L.Layer[] {
  const spec = resolveMapTileProvider(style, useFallback);
  const created: L.Layer[] = [];

  const base = L.tileLayer(spec.url, {
    attribution: spec.attribution,
    subdomains: spec.subdomains ?? 'abc',
    maxNativeZoom: spec.maxNativeZoom,
    maxZoom: spec.maxZoom,
    tileSize: spec.tileSize,
    keepBuffer: 6,
    updateWhenZooming: false,
    updateWhenIdle: false,
    crossOrigin: true,
  });

  if (!useFallback && spec.provider === 'google') {
    const errors: number[] = [];
    base.on('tileerror', () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      errors.push(now);
      while (errors.length && now - errors[0] > TILE_ERROR_WINDOW_MS) errors.shift();
      if (errors.length >= TILE_ERROR_THRESHOLD) {
        onFallbackNeeded();
      }
    });
  }

  base.addTo(map);
  created.push(base);

  if (spec.overlayUrl) {
    const overlay = L.tileLayer(spec.overlayUrl, {
      attribution: '',
      maxNativeZoom: spec.overlayMaxNativeZoom ?? spec.maxNativeZoom,
      maxZoom: spec.maxZoom,
      tileSize: spec.tileSize,
      keepBuffer: 4,
      updateWhenZooming: false,
      updateWhenIdle: false,
      crossOrigin: true,
    });
    overlay.addTo(map);
    created.push(overlay);
  }

  return created;
}

function makeCircleRingLngLat(lat: number, lng: number, radiusMeters: number, steps = 72): [number, number][] {
  const earthR = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const dLat = (radiusMeters / earthR) * (180 / Math.PI);
  const dLng = dLat / Math.max(0.05, Math.cos(latRad));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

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

function makeTrailPinNode(p: HistoryPlayer, kind: 'start' | 'end'): HTMLElement {
  const wrap = el('div', 'lp-wrap ml-marker-wrap');
  const pin = el('div', `trail-pin ${kind}`);
  const dot = el('span', 'trail-pin-dot');
  dot.style.background = p.color || '#ff682e';
  pin.append(dot);
  if (kind === 'end') pin.append(el('span', 'trail-pin-emoji', p.emoji));
  wrap.append(pin);
  return wrap;
}

function LeafletTrailMapFallback({
  game,
  tileStyle,
}: {
  game: HistoryGame;
  tileStyle: MapTileStyle;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tilesRef = useRef<L.Layer[]>([]);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    setUseFallback(false);
  }, [tileStyle]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const area = game.route.playArea;
    const map = L.map(node, {
      preferCanvas: true,
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      dragging: true,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      zoomAnimation: true,
      fadeAnimation: true,
    });
    mapRef.current = map;

    const visualMode = getMapVisualMode(tileStyle);
    const zoneStroke = visualMode === 'light' ? '#0284c7' : '#3ce2ff';

    L.circle([area.centerLat, area.centerLng], {
      radius: area.radiusMeters,
      color: zoneStroke,
      weight: 2,
      opacity: 0.82,
      dashArray: '5 7',
      fillColor: zoneStroke,
      fillOpacity: 0.05,
      interactive: false,
    }).addTo(map);

    if (game.route.hub) {
      const hubEl = el('div', 'lp lp-hub');
      hubEl.append(el('span', 'lp-ico', '🏁'), el('span', 'lp-label', 'Hub'));
      L.marker([game.route.hub.lat, game.route.hub.lng], {
        icon: L.divIcon({ className: 'lp-wrap', html: hubEl, iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: false,
        zIndexOffset: 600,
      }).addTo(map);
    }

    const mp = game.route.meetingPoint;
    if (
      mp &&
      game.route.hub &&
      (Math.abs(mp.lat - game.route.hub.lat) > 0.00008 || Math.abs(mp.lng - game.route.hub.lng) > 0.00008)
    ) {
      const mpEl = el('div', 'lp lp-meet');
      mpEl.append(el('span', 'lp-ico', '🤝'), el('span', 'lp-label', 'Rassemblement'));
      L.marker([mp.lat, mp.lng], {
        icon: L.divIcon({ className: 'lp-wrap', html: mpEl, iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: false,
        zIndexOffset: 550,
      }).addTo(map);
    }

    for (const p of game.players) {
      if (!p.trail || p.trail.length < 2) continue;
      const pts = p.trail.map((t) => [t.lat, t.lng] as [number, number]);
      L.polyline(pts, {
        color: p.color || (p.startingRole === 'seeker' ? '#ff682e' : '#3ce2ff'),
        weight: 3.5,
        opacity: 0.88,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(map);
      addLeafletPlayerPin(map, p, p.trail[0], 'start', 400);
      addLeafletPlayerPin(map, p, p.trail[p.trail.length - 1], 'end', 500);
    }

    for (const ping of game.pings || []) {
      if (ping.kind === 'precise') {
        L.circleMarker([ping.lat, ping.lng], {
          radius: 4,
          color: '#ff682e',
          weight: 2,
          fillColor: '#ff682e',
          fillOpacity: 0.5,
        }).addTo(map);
      }
    }

    const fitBounds = L.latLng(area.centerLat, area.centerLng).toBounds(area.radiusMeters * 2.08);
    map.fitBounds(fitBounds, { padding: [26, 26], animate: false });
    const t = window.setTimeout(() => {
      try {
        map.invalidateSize({ animate: false });
        map.fitBounds(fitBounds, { padding: [26, 26], animate: false });
      } catch {
        /* ignore */
      }
    }, 140);

    return () => {
      window.clearTimeout(t);
      tilesRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game]);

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

  const visualMode = getMapVisualMode(tileStyle);

  return (
    <div
      ref={containerRef}
      className="trail-map map-view"
      style={{ position: 'relative' }}
      data-map-engine="leaflet"
      data-map-3d="false"
      data-map-style={visualMode}
      data-tile-fallback={useFallback ? 'esri' : 'primary'}
      role="img"
      aria-label={`Carte du tracé de la partie ${game.name}`}
      data-testid="history-map"
    />
  );
}

export default function TrailMap({
  game,
  tileStyle: propTileStyle,
  is3D: propIs3D,
}: {
  game: HistoryGame;
  tileStyle?: MapTileStyle;
  is3D?: boolean;
}) {
  const prefTileStyle = usePrefs((s) => s.map.tileStyle);
  const tileStyle = propTileStyle ?? prefTileStyle ?? 'google_night';

  const [webglFailed, setWebglFailed] = useState(() => !isWebGLSupported());
  const [useFallback, setUseFallback] = useState(false);
  const [internal3D, setInternal3D] = useState(true);
  const [mapReady, setMapReady] = useState(false);

  const is3D = propIs3D ?? internal3D;
  const is3DRef = useRef(is3D);
  is3DRef.current = is3D;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const tileStyleRef = useRef(tileStyle);
  const useFallbackRef = useRef(useFallback);
  const initStyleKeyRef = useRef('');

  tileStyleRef.current = tileStyle;
  useFallbackRef.current = useFallback;

  useEffect(() => {
    setUseFallback(false);
  }, [tileStyle]);

  useEffect(() => {
    if (webglFailed) return;
    const node = containerRef.current;
    if (!node) return;

    configureMapLibreWorker();
    const area = game.route.playArea;
    const visualMode = getMapVisualMode(tileStyleRef.current);
    const initialStyle = buildMapLibreStyle(tileStyleRef.current, {
      enable3DBuildings: is3DRef.current,
      useFallback: useFallbackRef.current,
    });
    initStyleKeyRef.current = `${tileStyleRef.current}|${useFallbackRef.current ? 'fb' : 'pri'}`;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: node,
        style: initialStyle,
        center: [area.centerLng, area.centerLat],
        zoom: 14,
        pitch: is3DRef.current ? 42 : 0,
        bearing: 0,
        maxPitch: 68,
        minZoom: 3,
        maxZoom: 20,
        scrollZoom: false,
        attributionControl: { compact: true },
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: true, showZoom: true, visualizePitch: true }), 'bottom-right');
    mapRef.current = map;

    const addOverlays = () => {
      const mode = getMapVisualMode(tileStyleRef.current);
      const zoneStroke = mode === 'light' ? '#0284c7' : '#3ce2ff';

      // Play area circle
      const ring = makeCircleRingLngLat(area.centerLat, area.centerLng, area.radiusMeters);
      if (!map.getSource('trail-area')) {
        map.addSource('trail-area', {
          type: 'geojson',
          data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } },
        });
        map.addLayer({
          id: 'trail-area-fill',
          type: 'fill',
          source: 'trail-area',
          paint: { 'fill-color': zoneStroke, 'fill-opacity': 0.05 },
        });
        map.addLayer({
          id: 'trail-area-line',
          type: 'line',
          source: 'trail-area',
          paint: { 'line-color': zoneStroke, 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [4, 5] },
        });
      }

      // Trails
      const trailFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
      for (const p of game.players) {
        if (!p.trail || p.trail.length < 2) continue;
        trailFeatures.push({
          type: 'Feature',
          properties: {
            color: p.color || (p.startingRole === 'seeker' ? '#ff682e' : '#3ce2ff'),
          },
          geometry: {
            type: 'LineString',
            coordinates: p.trail.map((t) => [t.lng, t.lat]),
          },
        });
      }
      if (!map.getSource('trail-lines')) {
        map.addSource('trail-lines', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: trailFeatures },
        });
        map.addLayer({
          id: 'trail-lines-layer',
          type: 'line',
          source: 'trail-lines',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 3.5,
            'line-opacity': 0.9,
          },
        });
      }

      // Precise pings
      const pingFeatures: GeoJSON.Feature<GeoJSON.Point>[] = (game.pings || [])
        .filter((ping) => ping.kind === 'precise')
        .map((ping) => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [ping.lng, ping.lat] },
        }));
      if (!map.getSource('trail-pings')) {
        map.addSource('trail-pings', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: pingFeatures },
        });
        map.addLayer({
          id: 'trail-pings-layer',
          type: 'circle',
          source: 'trail-pings',
          paint: {
            'circle-radius': 4.5,
            'circle-color': '#ff682e',
            'circle-opacity': 0.65,
            'circle-stroke-color': '#ff8a4d',
            'circle-stroke-width': 2,
          },
        });
      }
    };

    map.on('style.load', addOverlays);
    map.on('load', () => setMapReady(true));
    map.on('sourcedata', (ev: maplibregl.MapSourceDataEvent) => {
      if (ev.isSourceLoaded) setMapReady(true);
    });

    // Source fallback monitoring
    const errors: number[] = [];
    map.on('error', (ev: any) => {
      if (useFallbackRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const primaryId = getPrimaryMapLibreSourceId(tileStyleRef.current, false);
      if (ev?.sourceId && ev.sourceId !== primaryId) return;
      const msg = String(ev?.error?.message || ev?.message || '');
      if (/webgl/i.test(msg)) {
        setWebglFailed(true);
        return;
      }
      const now = Date.now();
      errors.push(now);
      while (errors.length && now - errors[0] > TILE_ERROR_WINDOW_MS) errors.shift();
      if (errors.length >= TILE_ERROR_THRESHOLD) {
        setUseFallback(true);
      }
    });

    // Markers (Hub, Meeting point, player start/end)
    const createdMarkers: maplibregl.Marker[] = [];
    if (game.route.hub) {
      const wrap = el('div', 'lp-wrap ml-marker-wrap');
      wrap.style.zIndex = '60';
      const hubEl = el('div', 'lp lp-hub');
      hubEl.append(el('span', 'lp-ico', '🏁'), el('span', 'lp-label', 'Hub'));
      wrap.append(hubEl);
      createdMarkers.push(
        new maplibregl.Marker({ element: wrap, anchor: 'center' })
          .setLngLat([game.route.hub.lng, game.route.hub.lat])
          .addTo(map),
      );
    }

    const mp = game.route.meetingPoint;
    if (
      mp &&
      game.route.hub &&
      (Math.abs(mp.lat - game.route.hub.lat) > 0.00008 || Math.abs(mp.lng - game.route.hub.lng) > 0.00008)
    ) {
      const wrap = el('div', 'lp-wrap ml-marker-wrap');
      wrap.style.zIndex = '55';
      const mpEl = el('div', 'lp lp-meet');
      mpEl.append(el('span', 'lp-ico', '🤝'), el('span', 'lp-label', 'Rassemblement'));
      wrap.append(mpEl);
      createdMarkers.push(
        new maplibregl.Marker({ element: wrap, anchor: 'center' })
          .setLngLat([mp.lng, mp.lat])
          .addTo(map),
      );
    }

    for (const p of game.players) {
      if (!p.trail || p.trail.length < 2) continue;
      const startWrap = makeTrailPinNode(p, 'start');
      startWrap.style.zIndex = '40';
      createdMarkers.push(
        new maplibregl.Marker({ element: startWrap, anchor: 'center' })
          .setLngLat([p.trail[0].lng, p.trail[0].lat])
          .addTo(map),
      );
      const endWrap = makeTrailPinNode(p, 'end');
      endWrap.style.zIndex = '50';
      const last = p.trail[p.trail.length - 1];
      createdMarkers.push(
        new maplibregl.Marker({ element: endWrap, anchor: 'center' })
          .setLngLat([last.lng, last.lat])
          .addTo(map),
      );
    }
    markersRef.current = createdMarkers;

    const bounds = boundsForCircleLngLat(area.centerLat, area.centerLng, area.radiusMeters * 1.06);
    try {
      map.fitBounds(bounds, { padding: 28, animate: false, maxZoom: 17 });
      if (is3DRef.current) map.setPitch(42);
    } catch {
      /* ignore */
    }

    const t = window.setTimeout(() => {
      try {
        map.resize();
        map.fitBounds(bounds, { padding: 28, animate: false, maxZoom: 17 });
        if (is3DRef.current) map.setPitch(42);
      } catch {
        /* ignore */
      }
    }, 150);

    return () => {
      window.clearTimeout(t);
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, webglFailed]);

  // Swap MapLibre style on tileStyle / fallback change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFailed) return;
    const key = `${tileStyle}|${useFallback ? 'fb' : 'pri'}`;
    if (initStyleKeyRef.current === key) return;
    initStyleKeyRef.current = key;
    map.setStyle(buildMapLibreStyle(tileStyle, { enable3DBuildings: is3DRef.current, useFallback }));
  }, [tileStyle, useFallback, webglFailed]);

  // Smoothly toggle 2D / 3D pitch & extruded buildings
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
      pitch: is3D ? 42 : 0,
      bearing: is3D ? map.getBearing() : 0,
      duration: 420,
    });
  }, [is3D, webglFailed]);

  if (webglFailed) {
    return <LeafletTrailMapFallback game={game} tileStyle={tileStyle} />;
  }

  const visualMode = getMapVisualMode(tileStyle);

  return (
    <div
      ref={containerRef}
      className="trail-map map-view"
      style={{ position: 'relative' }}
      data-map-engine="maplibre"
      data-map-ready={mapReady ? 'true' : 'false'}
      data-map-3d={is3D ? 'true' : 'false'}
      data-map-style={visualMode}
      data-tile-fallback={useFallback ? 'esri' : 'primary'}
      role="img"
      aria-label={`Carte du tracé de la partie ${game.name}`}
      data-testid="history-map"
    >
      {propIs3D === undefined && (
        <button
          type="button"
          className={`map-3d-toggle trail-3d-toggle ${is3D ? 'active' : ''}`}
          onClick={() => setInternal3D((v) => !v)}
          title={is3D ? 'Passer en vue 2D' : 'Passer en vue 3D'}
          aria-label={is3D ? 'Passer en vue 2D' : 'Passer en vue 3D'}
        >
          {is3D ? '3D' : '2D'}
        </button>
      )}
    </div>
  );
}

function addLeafletPlayerPin(
  map: L.Map,
  p: HistoryPlayer,
  pos: { lat: number; lng: number },
  kind: 'start' | 'end',
  z: number,
) {
  const pin = el('div', `trail-pin ${kind}`);
  const dot = el('span', 'trail-pin-dot');
  dot.style.background = p.color || '#ff682e';
  pin.append(dot);
  if (kind === 'end') pin.append(el('span', 'trail-pin-emoji', p.emoji));
  L.marker([pos.lat, pos.lng], {
    icon: L.divIcon({ className: 'lp-wrap', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }),
    interactive: false,
    zIndexOffset: z,
  }).addTo(map);
}
