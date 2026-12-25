import { useEffect, useState } from 'react';
import { CHANNEL_LABELS, ROLE_LABELS, type Channel, type Phase, type Role } from './types';

export function formatClock(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '--:--';
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, '0')} s`;
  return `${s} s`;
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1).replace('.', ',')} km`;
}

export function formatCoins(amount: number | null | undefined, opts: { signed?: boolean } = {}): string {
  if (amount == null || !Number.isFinite(amount)) return '0';
  const n = Math.round(amount);
  const abs = Math.abs(n).toLocaleString('fr-FR');
  if (opts.signed) {
    if (n > 0) return `+${abs}`;
    if (n < 0) return `−${abs}`;
    return '0';
  }
  return n < 0 ? `−${abs}` : abs;
}

const COMPASS_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] as const;

export function formatBearing(deg: number | null | undefined): string {
  if (deg == null || !Number.isFinite(deg)) return '--°';
  const norm = ((Math.round(deg) % 360) + 360) % 360;
  const sector = COMPASS_POINTS[Math.round(norm / 45) % 8];
  return `${String(norm).padStart(3, '0')}° ${sector}`;
}

/** Initial compass bearing in degrees clockwise from true North (0..359). */
export function bearingDeg(fromLat: number, fromLng: number, toLat: number, toLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const lat1 = toRad(fromLat);
  const lat2 = toRad(toLat);
  const dLng = toRad(toLng - fromLng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return ((brng % 360) + 360) % 360;
}

export function formatRelative(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const diff = Math.max(0, now - ts);
  if (diff < 10000) return "à l'instant";
  if (diff < 60000) return `il y a ${Math.floor(diff / 1000)} s`;
  if (diff < 3600000) return `il y a ${Math.floor(diff / 60000)} min`;
  if (diff < 86400000) return `il y a ${Math.floor(diff / 3600000)} h`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function formatDateTime(ts: number): string {
  return `${formatDate(ts)} · ${formatTime(ts)}`;
}

export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase();
}

export function phaseLabel(phase: Phase): string {
  switch (phase) {
    case 'lobby': return 'Salon';
    case 'countdown': return 'Décompte';
    case 'hiding': return 'Cachette';
    case 'active': return 'Chasse';
    case 'paused_danger': return 'Pause';
    case 'ended': return 'Terminé';
  }
}

export function roleLabel(role: Role | string): string {
  if (role in ROLE_LABELS) return ROLE_LABELS[role as Role];
  if (role === 'spectator') return 'Spectateur';
  if (role === 'squad') return 'Escouade';
  return role;
}

export function channelLabel(channel: Channel | string): string {
  if (channel in CHANNEL_LABELS) return CHANNEL_LABELS[channel as Channel];
  if (channel === 'squad') return 'Escouade';
  return channel;
}

export function winnerLabel(winner: string | null | undefined): string {
  if (winner === 'seekers') return 'Les chasseurs gagnent';
  if (winner === 'hiders') return 'Les cacheurs gagnent';
  if (winner === 'draw') return 'Égalité';
  return 'Partie terminée';
}

export function roleColor(role: Role | string): string {
  if (role === 'seeker') return 'var(--orange)';
  if (role === 'hider') return 'var(--cyan)';
  if (role === 'gm') return 'var(--violet)';
  if (role === 'squad') return 'var(--lime)';
  if (role === 'spectator') return 'var(--muted)';
  return 'var(--muted)';
}

export function altRelative(fixAltitude: number | null | undefined, ref: number): number | null {
  if (fixAltitude == null || !Number.isFinite(fixAltitude)) return null;
  return fixAltitude - ref;
}

export function useTick(intervalMs = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
