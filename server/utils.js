import crypto from 'node:crypto';

export const now = () => Date.now();
export const uuid = () => crypto.randomUUID();
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const round7 = (n) => Math.round(Number(n) * 1e7) / 1e7;
export const round2 = (n) => Math.round(Number(n) * 100) / 100;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(len = 6) {
  let out = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export function cleanText(value, max = 500) {
  if (typeof value !== 'string') return '';
  // Strip control characters except newlines/tabs, trim and cap length.
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

export function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function isLat(v) { return isFiniteNumber(v) && v >= -90 && v <= 90; }
export function isLng(v) { return isFiniteNumber(v) && v >= -180 && v <= 180; }

export function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function destination(lat, lng, bearingDeg, distanceMeters) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);
  const d = distanceMeters / R;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 };
}

export function clampToArea(point, area, factor = 1) {
  const maxR = Math.max(10, area.radiusMeters * factor);
  const d = haversine(area.centerLat, area.centerLng, point.lat, point.lng);
  if (d <= maxR) return { lat: round7(point.lat), lng: round7(point.lng) };
  // Bearing from center to point
  const toRad = (x) => (x * Math.PI) / 180;
  const y = Math.sin(toRad(point.lng - area.centerLng)) * Math.cos(toRad(point.lat));
  const x = Math.cos(toRad(area.centerLat)) * Math.sin(toRad(point.lat)) - Math.sin(toRad(area.centerLat)) * Math.cos(toRad(point.lat)) * Math.cos(toRad(point.lng - area.centerLng));
  let bearing = (Math.atan2(y, x) * 180) / Math.PI;
  if (!Number.isFinite(bearing)) bearing = 0;
  const p = destination(area.centerLat, area.centerLng, bearing, maxR);
  return { lat: round7(p.lat), lng: round7(p.lng) };
}

export function randomPointInArea(area, factor = 0.9) {
  const r = Math.sqrt(Math.random()) * area.radiusMeters * factor;
  const b = Math.random() * 360;
  const p = destination(area.centerLat, area.centerLng, b, r);
  return { lat: round7(p.lat), lng: round7(p.lng) };
}

export function jitterPoint(lat, lng, maxMeters) {
  const dist = Math.random() * maxMeters;
  const p = destination(lat, lng, Math.random() * 360, dist);
  return { lat: round7(p.lat), lng: round7(p.lng) };
}

export function centroid(points) {
  if (!points.length) return null;
  const lat = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lng = points.reduce((s, p) => s + p.lng, 0) / points.length;
  return { lat: round7(lat), lng: round7(lng) };
}

export function safeJsonParse(str, fallback = null) {
  try { return JSON.parse(str); } catch { return fallback; }
}

export function escapeLike(str) {
  return String(str).replace(/[\\%_]/g, (c) => `\\${c}`);
}
