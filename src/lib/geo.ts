import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import type { GeoFix } from './types';

export type GeoStatus = 'idle' | 'requesting' | 'watching' | 'denied' | 'unavailable' | 'sim';

export interface GeoState {
  fix: GeoFix | null;
  status: GeoStatus;
  error: string | null;
}

function toFixFromWeb(pos: GeolocationPosition): GeoFix {
  const c = pos.coords;
  return {
    lat: c.latitude,
    lng: c.longitude,
    accuracy: Number.isFinite(c.accuracy) ? c.accuracy : null,
    altitude: c.altitude != null && Number.isFinite(c.altitude) ? c.altitude : null,
    heading: c.heading != null && Number.isFinite(c.heading) ? c.heading : null,
    speed: c.speed != null && Number.isFinite(c.speed) ? c.speed : null,
    ts: pos.timestamp || Date.now(),
    source: 'gps',
  };
}

function webGeoError(err: GeolocationPositionError): string {
  if (err.code === 1) return 'Localisation refusée. Autorise la position dans les réglages du navigateur puis réessaie.';
  if (err.code === 2) return 'Position indisponible. Vérifie que le GPS est activé.';
  if (err.code === 3) return 'Le GPS met trop de temps à répondre.';
  return 'Impossible d’obtenir ta position.';
}

/**
 * Watches device GPS (web or Capacitor native), unless a simulated fix is active.
 */
export function useGeolocation(enabled: boolean, simulated: boolean, simFix: GeoFix | null): GeoState {
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || simulated) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    setStatus('requesting');
    setError(null);

    if (Capacitor.isNativePlatform()) {
      (async () => {
        try {
          const { Geolocation } = await import('@capacitor/geolocation');
          const perm = await Geolocation.requestPermissions({ permissions: ['location', 'coarseLocation'] });
          if (cancelled) return;
          if (perm.location === 'denied' && perm.coarseLocation === 'denied') {
            setStatus('denied');
            setError('Localisation refusée. Autorise la position dans les réglages de l’application puis réessaie.');
            return;
          }
          const id = await Geolocation.watchPosition(
            { enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 },
            (pos, err) => {
              if (cancelled) return;
              if (err) { setError('Signal GPS indisponible.'); return; }
              if (!pos) return;
              const c = pos.coords;
              setFix({
                lat: c.latitude, lng: c.longitude,
                accuracy: Number.isFinite(c.accuracy) ? c.accuracy : null,
                altitude: c.altitude != null && Number.isFinite(c.altitude) ? c.altitude : null,
                heading: c.heading != null && Number.isFinite(c.heading) ? c.heading : null,
                speed: c.speed != null && Number.isFinite(c.speed) ? c.speed : null,
                ts: pos.timestamp || Date.now(), source: 'gps',
              });
              setStatus('watching');
              setError(null);
            },
          );
          cleanup = () => { Geolocation.clearWatch({ id }).catch(() => {}); };
          setStatus('watching');
        } catch (err: any) {
          if (cancelled) return;
          setStatus('unavailable');
          setError(err?.message || 'Service de localisation indisponible.');
        }
      })();
    } else if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setError('La géolocalisation n’est pas disponible sur cet appareil.');
    } else {
      const watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (cancelled) return;
          setFix(toFixFromWeb(pos));
          setStatus('watching');
          setError(null);
        },
        (err) => {
          if (cancelled) return;
          if (err.code === 1) { setStatus('denied'); setError(webGeoError(err)); }
          else { setError(webGeoError(err)); if (!fix) setStatus('unavailable'); }
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
      );
      cleanup = () => navigator.geolocation.clearWatch(watchId);
    }

    return () => {
      cancelled = true;
      cleanup?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, simulated]);

  if (simulated) {
    return { fix: simFix, status: 'sim', error: null };
  }
  return { fix, status, error };
}

export interface CompassState {
  heading: number | null;
  needsPermission: boolean;
  permissionDenied: boolean;
  supported: boolean;
  requestPermission: () => Promise<void>;
}

/** Device compass (DeviceOrientationEvent), with iOS 13+ permission prompt handled by user gesture. */
export function useCompass(enabled: boolean): CompassState {
  const [heading, setHeading] = useState<number | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [granted, setGranted] = useState(false);
  const [supported, setSupported] = useState(false);
  const listeningRef = useRef(false);

  const attach = useCallback(() => {
    if (listeningRef.current) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      const anyE = e as DeviceOrientationEvent & { webkitCompassHeading?: number; absolute?: boolean };
      let h: number | null = null;
      if (typeof anyE.webkitCompassHeading === 'number' && Number.isFinite(anyE.webkitCompassHeading)) {
        h = anyE.webkitCompassHeading;
      } else if (typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
        // alpha is counter-clockwise from north; adjust for screen rotation when available.
        const angle = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation as number || 0);
        h = (360 - e.alpha + angle) % 360;
      }
      if (h != null) setHeading(((h % 360) + 360) % 360);
    };
    window.addEventListener('deviceorientation', onOrient, true);
    listeningRef.current = true;
    return () => {
      window.removeEventListener('deviceorientation', onOrient, true);
      listeningRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const D = (window as any).DeviceOrientationEvent;
    if (!D) { setSupported(false); return; }
    setSupported(true);
    if (typeof D.requestPermission === 'function') {
      // iOS: requires explicit user gesture every page load.
      setNeedsPermission(true);
      return;
    }
    const detach = attach();
    return detach;
  }, [enabled, attach]);

  useEffect(() => {
    if (!enabled || !supported || !granted) return;
    const detach = attach();
    return detach;
  }, [enabled, supported, granted, attach]);

  const requestPermission = useCallback(async () => {
    const D = (window as any).DeviceOrientationEvent;
    if (!D) return;
    try {
      if (typeof D.requestPermission === 'function') {
        const result = await D.requestPermission();
        if (result === 'granted') {
          setGranted(true);
          setNeedsPermission(false);
          setPermissionDenied(false);
        } else {
          setPermissionDenied(true);
        }
      }
    } catch {
      setPermissionDenied(true);
    }
  }, []);

  return { heading, needsPermission, permissionDenied, supported, requestPermission };
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function destinationPoint(lat: number, lng: number, bearingDeg: number, distanceMeters: number): { lat: number; lng: number } {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);
  const d = distanceMeters / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 };
}

export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
