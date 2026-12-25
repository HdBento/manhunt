import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { DEFAULT_VIBRATION_EVENTS, usePrefs } from '../store/prefs';
import type {
  HeartbeatLevel,
  VibrationEventKey,
  VibrationIntensity,
  VibrationPreset,
} from './types';

export const VIBRATION_INTENSITY_FACTORS: Record<VibrationIntensity, number> = {
  off: 0,
  light: 0.6,
  medium: 1.0,
  strong: 1.4,
};

export const VIBRATION_PRESET_PATTERNS: Record<Exclude<VibrationPreset, 'custom'>, number[]> = {
  pulse: [40],
  double: [45, 50, 45],
  triple: [35, 40, 35, 40, 35],
  heartbeat: [55, 70, 40],
  alarm: [140, 70, 140, 70, 180],
  sos: [70, 50, 70, 50, 70, 110, 180, 60, 180, 60, 180],
};

export const VIBRATION_PRESET_OPTIONS: { id: VibrationPreset; label: string; previewMs: number[] }[] = [
  { id: 'pulse', label: 'Court', previewMs: VIBRATION_PRESET_PATTERNS.pulse },
  { id: 'double', label: 'Double', previewMs: VIBRATION_PRESET_PATTERNS.double },
  { id: 'triple', label: 'Triple', previewMs: VIBRATION_PRESET_PATTERNS.triple },
  { id: 'heartbeat', label: 'Battement', previewMs: VIBRATION_PRESET_PATTERNS.heartbeat },
  { id: 'alarm', label: 'Long', previewMs: VIBRATION_PRESET_PATTERNS.alarm },
  { id: 'sos', label: 'Morse SOS', previewMs: VIBRATION_PRESET_PATTERNS.sos },
  { id: 'custom', label: 'Perso', previewMs: [60, 50, 110] },
];

export const VIBRATION_EVENT_META: { key: VibrationEventKey; label: string; description: string }[] = [
  { key: 'heartbeat', label: 'Battement de cœur', description: 'Chasseur à proximité (niveaux 1 à 4).' },
  { key: 'ping', label: 'Nouveau ping', description: 'Ping automatique, manuel ou forcé.' },
  { key: 'capture', label: 'Tag / Capture', description: 'Contact confirmé, contestation ou bouclier brisé.' },
  { key: 'boost', label: 'Boost activé', description: 'Activation d’un boost tactique ou achat boutique.' },
  { key: 'chest', label: 'Coffre & pièces', description: 'Ouverture d’un coffre ou apparition sur la carte.' },
  { key: 'zone', label: 'Réduction de zone', description: 'Avertissement de rétrécissement ou sortie de zone.' },
  { key: 'separation', label: 'Séparation d’escouade', description: 'Alerte quand ton escouade s’éloigne trop.' },
  { key: 'countdown', label: 'Décompte de départ', description: 'Ticks 3-2-1 et top départ de la chasse.' },
  { key: 'chat', label: 'Messages du chat', description: 'Nouveau message reçu dans un salon.' },
  { key: 'danger', label: 'SOS / Danger', description: 'Alerte d’urgence, blessure ou pause GM.' },
];

export function supportsNativeHaptics(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function supportsWebVibration(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;
  // iOS Safari/WebKit exposes no functional vibration API on web.
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return !isIOS;
}

export function supportsAnyHaptics(): boolean {
  return supportsNativeHaptics() || supportsWebVibration();
}

export function scalePattern(patternMs: number[], intensity: VibrationIntensity): number[] {
  const factor = VIBRATION_INTENSITY_FACTORS[intensity] ?? 1;
  if (factor <= 0 || !patternMs.length) return [];
  return patternMs.map((ms, idx) => {
    const base = Math.max(10, Math.min(1000, Math.round(Number(ms) || 40)));
    // Even indices = vibration pulses (scaled by intensity); odd indices = gaps (preserved for rhythm).
    if (idx % 2 === 0) return Math.max(15, Math.min(1000, Math.round(base * factor)));
    return Math.max(20, Math.min(800, base));
  });
}

export function resolvePatternForEvent(eventKey: VibrationEventKey, overrideIntensity?: VibrationIntensity): number[] {
  const vib = usePrefs.getState().vibration;
  const pref = vib.events[eventKey] || DEFAULT_VIBRATION_EVENTS[eventKey];
  const raw = pref.preset === 'custom'
    ? (pref.customPatternMs?.length ? pref.customPatternMs : [60, 50, 110])
    : (VIBRATION_PRESET_PATTERNS[pref.preset] || VIBRATION_PRESET_PATTERNS.pulse);
  return scalePattern(raw, overrideIntensity ?? vib.intensity);
}

const activeNativeTimers = new Set<number>();

function clearNativeTimers() {
  for (const id of activeNativeTimers) window.clearTimeout(id);
  activeNativeTimers.clear();
}

type NativeCueHint = 'light' | 'medium' | 'heavy' | 'warning' | 'error' | 'success';

function fireNativeHaptics(pattern: number[], hint?: NativeCueHint) {
  if (!pattern.length) return;
  clearNativeTimers();
  const isAndroid = (() => {
    try { return Capacitor.getPlatform() === 'android'; } catch { return false; }
  })();

  if (hint === 'error') {
    Haptics.notification({ type: NotificationType.Error }).catch(() => {});
  } else if (hint === 'warning') {
    Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
  } else if (hint === 'success') {
    Haptics.notification({ type: NotificationType.Success }).catch(() => {});
  }

  let offset = 0;
  for (let i = 0; i < pattern.length; i += 2) {
    const dur = pattern[i];
    const pause = pattern[i + 1] ?? 0;
    const triggerPulse = () => {
      if (isAndroid) {
        Haptics.vibrate({ duration: dur }).catch(() => {});
      } else {
        const style = dur >= 100 || hint === 'heavy'
          ? ImpactStyle.Heavy
          : dur >= 45 || hint === 'medium'
            ? ImpactStyle.Medium
            : ImpactStyle.Light;
        Haptics.impact({ style }).catch(() => {});
      }
    };
    if (offset === 0) {
      triggerPulse();
    } else if (typeof window !== 'undefined') {
      const id = window.setTimeout(() => {
        activeNativeTimers.delete(id);
        triggerPulse();
      }, offset);
      activeNativeTimers.add(id);
    }
    offset += dur + pause;
  }
}

export function vibratePattern(
  pattern: number | number[],
  opts: { force?: boolean; nativeImpact?: NativeCueHint } = {},
): boolean {
  const state = usePrefs.getState();
  const vib = state.vibration;
  if (!opts.force && (!vib.master || vib.intensity === 'off')) return false;
  const arr = (Array.isArray(pattern) ? pattern : [pattern])
    .map((n) => Math.max(10, Math.min(1000, Math.round(Number(n) || 0))))
    .filter((n) => n > 0);
  if (!arr.length) return false;

  if (supportsNativeHaptics()) {
    fireNativeHaptics(arr, opts.nativeImpact);
    return true;
  }
  if (supportsWebVibration()) {
    try {
      return navigator.vibrate(arr);
    } catch {
      return false;
    }
  }
  return false;
}

const EVENT_NATIVE_HINTS: Record<VibrationEventKey, NativeCueHint> = {
  heartbeat: 'medium',
  ping: 'light',
  capture: 'heavy',
  boost: 'success',
  chest: 'success',
  zone: 'warning',
  separation: 'warning',
  chat: 'light',
  countdown: 'light',
  danger: 'error',
};

export function triggerVibration(eventKey: VibrationEventKey, opts: { force?: boolean } = {}): boolean {
  const vib = usePrefs.getState().vibration;
  const pref = vib.events[eventKey] || DEFAULT_VIBRATION_EVENTS[eventKey];
  if (!opts.force) {
    if (!vib.master || vib.intensity === 'off' || !pref.enabled) return false;
  }
  const intensity = opts.force && vib.intensity === 'off' ? 'medium' : vib.intensity;
  const pattern = resolvePatternForEvent(eventKey, intensity);
  return vibratePattern(pattern, { force: opts.force, nativeImpact: EVENT_NATIVE_HINTS[eventKey] });
}

const HEARTBEAT_LEVEL_PATTERNS: Record<Exclude<HeartbeatLevel, 0>, { pattern: number[]; hint: NativeCueHint }> = {
  1: { pattern: [24], hint: 'light' },
  2: { pattern: [36, 55, 28], hint: 'light' },
  3: { pattern: [52, 60, 42], hint: 'medium' },
  4: { pattern: [78, 52, 72], hint: 'heavy' },
};

export function triggerHeartbeatVibration(level: HeartbeatLevel): boolean {
  if (level <= 0) return false;
  const vib = usePrefs.getState().vibration;
  const pref = vib.events.heartbeat || DEFAULT_VIBRATION_EVENTS.heartbeat;
  if (!vib.master || vib.intensity === 'off' || !pref.enabled) return false;

  // Respect user's custom heartbeat pattern if explicitly customized.
  if (pref.preset === 'custom' && pref.customPatternMs?.length) {
    const levelBoost = level === 4 ? 1.2 : level === 3 ? 1.05 : level === 2 ? 0.9 : 0.75;
    const scaled = scalePattern(pref.customPatternMs, vib.intensity).map((v, i) =>
      i % 2 === 0 ? Math.max(15, Math.min(1000, Math.round(v * levelBoost))) : v,
    );
    return vibratePattern(scaled, { nativeImpact: level >= 3 ? 'heavy' : 'medium' });
  }

  const spec = HEARTBEAT_LEVEL_PATTERNS[level as Exclude<HeartbeatLevel, 0>];
  if (!spec) return false;
  return vibratePattern(scalePattern(spec.pattern, vib.intensity), { nativeImpact: spec.hint });
}

export function testPattern(patternMs: number[], intensity?: VibrationIntensity): boolean {
  const effectiveIntensity = intensity && intensity !== 'off'
    ? intensity
    : (usePrefs.getState().vibration.intensity === 'off' ? 'medium' : usePrefs.getState().vibration.intensity);
  const scaled = scalePattern(patternMs, effectiveIntensity);
  return vibratePattern(scaled, { force: true, nativeImpact: 'medium' });
}

export function stopVibration() {
  clearNativeTimers();
  if (supportsWebVibration()) {
    try { navigator.vibrate(0); } catch { /* ignore */ }
  }
}
