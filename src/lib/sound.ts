import { usePrefs } from '../store/prefs';
import { CUSTOM_EMOJI_MAP, isCustomEmojiShortcode } from './emojis';
import { triggerHeartbeatVibration, vibratePattern } from './haptics';
import { unlockTtsAudio } from './ttsClient';
import type { HeartbeatLevel, ShopBoostKind } from './types';

let ctx: AudioContext | null = null;

function audioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

export function unlockAudio() {
  try {
    const c = audioCtx();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
  } catch { /* ignore */ }
  unlockTtsAudio();
}

function sfxGainScale(): number {
  const st = usePrefs.getState();
  if (!st.sound || !st.audio.sound) return 0;
  return Math.max(0, Math.min(1, st.audio.sfxVolume ?? 0.8));
}

function soundOn(): boolean {
  return sfxGainScale() > 0;
}

function tone(freq: number, delay: number, dur: number, type: OscillatorType = 'sine', gain = 0.12, slideTo?: number) {
  const scale = sfxGainScale();
  if (scale <= 0) return;
  const c = audioCtx();
  if (!c) return;
  const peak = Math.max(0.0002, gain * scale);
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(30, freq), t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(0.02, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.04);
}

function noise(delay: number, dur: number, gain = 0.08, highpass = 1200) {
  const scale = sfxGainScale();
  if (scale <= 0) return;
  const c = audioCtx();
  if (!c) return;
  const t0 = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpass;
  const g = c.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, gain * scale), t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(t0);
}

/** Backwards-compatible vibration helper delegating to the v2 haptics engine. */
export function vibrate(pattern: number | number[]) {
  vibratePattern(pattern);
}

export function playTauntSound(emoji: string) {
  if (!soundOn()) return;
  if (isCustomEmojiShortcode(emoji)) {
    const profile = CUSTOM_EMOJI_MAP[emoji].soundProfile;
    switch (profile) {
      case 'coin': playCoinSound(false); return;
      case 'stealth':
        noise(0, 0.28, 0.07, 2600);
        tone(520, 0.02, 0.22, 'sine', 0.08, 280);
        return;
      case 'alert':
        tone(940, 0, 0.09, 'square', 0.065, 1320);
        tone(1180, 0.1, 0.14, 'triangle', 0.09);
        return;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.065, 0.16, 'triangle', 0.09));
        return;
      case 'ping':
        playPingSound();
        return;
      case 'taunt':
      default:
        tone(680, 0, 0.1, 'sawtooth', 0.075, 1080);
        tone(440, 0.09, 0.16, 'triangle', 0.1, 220);
        return;
    }
  }

  switch (emoji) {
    case '😂': [620, 520, 430, 330].forEach((f, i) => tone(f, i * 0.085, 0.11, 'triangle', 0.13)); break;
    case '👋': tone(520, 0, 0.16, 'sine', 0.11, 980); tone(740, 0.13, 0.18, 'sine', 0.1, 1200); break;
    case '🔥': tone(160, 0, 0.34, 'sawtooth', 0.08, 520); noise(0, 0.35, 0.07, 2200); break;
    case '🫣': tone(950, 0, 0.12, 'sine', 0.1, 1450); tone(1150, 0.12, 0.14, 'sine', 0.08, 1700); break;
    case '🤫': noise(0, 0.5, 0.09, 3000); break;
    case '😱': tone(360, 0, 0.5, 'sawtooth', 0.08, 1250); tone(540, 0.05, 0.45, 'square', 0.035, 1400); break;
    case '🎯': tone(1320, 0, 0.08, 'square', 0.07); tone(1760, 0.08, 0.16, 'sine', 0.11); break;
    case '💨': noise(0, 0.32, 0.1, 700); tone(700, 0, 0.3, 'sine', 0.06, 190); break;
    case '🐔': [700, 480, 720, 460].forEach((f, i) => tone(f, i * 0.085, 0.075, 'square', 0.065)); break;
    case '👀': tone(320, 0, 0.08, 'sine', 0.14, 900); break;
    default: tone(700, 0, 0.12, 'triangle', 0.1);
  }
}

export function playPingSound() {
  if (!soundOn()) return;
  tone(880, 0, 0.1, 'sine', 0.12);
  tone(1320, 0.11, 0.2, 'sine', 0.11);
}

export function playDangerSound() {
  if (!soundOn()) return;
  for (let i = 0; i < 3; i++) {
    tone(720, i * 0.34, 0.2, 'square', 0.075);
    tone(540, i * 0.34 + 0.17, 0.2, 'square', 0.065);
  }
}

export function playSuccessSound() {
  if (!soundOn()) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.09, 0.22, 'triangle', 0.11));
}

export function playMessageSound() {
  if (!soundOn()) return;
  tone(620, 0, 0.07, 'sine', 0.055, 780);
}

export function playTagSound() {
  if (!soundOn()) return;
  tone(440, 0, 0.1, 'square', 0.07, 880);
  tone(660, 0.1, 0.18, 'triangle', 0.1);
}

export function playBoostSound() {
  if (!soundOn()) return;
  [660, 880, 1180].forEach((f, i) => tone(f, i * 0.07, 0.16, 'triangle', 0.1));
}

export function playCoinSound(big = false) {
  if (!soundOn()) return;
  if (big) {
    tone(987.77, 0, 0.08, 'triangle', 0.12);
    tone(1318.51, 0.07, 0.11, 'triangle', 0.12);
    tone(1567.98, 0.15, 0.22, 'sine', 0.13);
  } else {
    tone(1046.5, 0, 0.07, 'triangle', 0.09);
    tone(1396.91, 0.065, 0.14, 'sine', 0.1);
  }
}

export function playChestSound() {
  if (!soundOn()) return;
  [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => {
    tone(f, i * 0.065, 0.2, 'triangle', 0.11);
  });
}

export function playBoostActivateSound(kind?: ShopBoostKind) {
  if (!soundOn()) return;
  switch (kind) {
    case 'ghost':
    case 'smoke_veil':
      noise(0, 0.34, 0.065, 2200);
      tone(620, 0, 0.3, 'sine', 0.09, 260);
      break;
    case 'shield':
      tone(440, 0, 0.14, 'triangle', 0.11, 880);
      tone(880, 0.11, 0.22, 'sine', 0.11, 1174.66);
      break;
    case 'jammer':
      noise(0, 0.25, 0.09, 900);
      tone(220, 0, 0.22, 'sawtooth', 0.08, 85);
      break;
    case 'tracker':
    case 'sonar_pulse':
      tone(1120, 0, 0.09, 'sine', 0.11, 1520);
      tone(1520, 0.11, 0.18, 'sine', 0.1, 1120);
      break;
    case 'coin_surge':
      playCoinSound(true);
      break;
    case 'decoy':
      tone(520, 0, 0.1, 'triangle', 0.09, 760);
      tone(760, 0.1, 0.12, 'triangle', 0.09, 480);
      break;
    case 'tag_reach':
      tone(320, 0, 0.12, 'sawtooth', 0.08, 720);
      tone(720, 0.1, 0.16, 'triangle', 0.1);
      break;
    default:
      playBoostSound();
  }
}

export function playShieldBreakSound() {
  if (!soundOn()) return;
  noise(0, 0.24, 0.12, 1800);
  tone(920, 0, 0.16, 'sawtooth', 0.09, 210);
  tone(160, 0.04, 0.24, 'sine', 0.18, 55);
}

export function playCountdownTickSound(finalGo = false) {
  if (!soundOn()) return;
  if (finalGo) {
    tone(523.25, 0, 0.12, 'sawtooth', 0.08);
    tone(783.99, 0.02, 0.34, 'triangle', 0.14, 1046.5);
  } else {
    tone(740, 0, 0.09, 'sine', 0.11);
  }
}

export function playZoneAlertSound() {
  if (!soundOn()) return;
  tone(420, 0, 0.28, 'sawtooth', 0.075, 680);
  tone(680, 0.3, 0.28, 'sawtooth', 0.075, 380);
}

export function playSeparationAlertSound() {
  if (!soundOn()) return;
  tone(820, 0, 0.08, 'square', 0.065);
  tone(640, 0.11, 0.11, 'square', 0.065);
}

export function playAnnouncementSound(toneKind: 'info' | 'warning' | 'danger' | 'success' = 'info') {
  if (!soundOn()) return;
  if (toneKind === 'danger') {
    tone(660, 0, 0.12, 'square', 0.07);
    tone(880, 0.13, 0.18, 'square', 0.07);
    return;
  }
  tone(587.33, 0, 0.09, 'sine', 0.09);
  tone(880, 0.09, 0.16, 'sine', 0.09);
}

/**
 * Realistic twin "lub-dub" proximity heartbeat.
 * Accepts either a v2 discrete HeartbeatLevel (1 | 2 | 3 | 4) OR a legacy continuous intensity (0..1).
 */
export function playHeartbeat(levelOrIntensity: HeartbeatLevel | number, opts: { vibrate?: boolean } = {}) {
  if (levelOrIntensity <= 0) return;

  const isDiscreteLevel = Number.isInteger(levelOrIntensity) && levelOrIntensity >= 1 && levelOrIntensity <= 4;
  const level: Exclude<HeartbeatLevel, 0> = isDiscreteLevel
    ? (levelOrIntensity as Exclude<HeartbeatLevel, 0>)
    : levelOrIntensity >= 0.8
      ? 4
      : levelOrIntensity >= 0.55
        ? 3
        : levelOrIntensity >= 0.28
          ? 2
          : 1;

  const st = usePrefs.getState();
  if (soundOn() && st.audio.heartbeatSound) {
    const specs: Record<Exclude<HeartbeatLevel, 0>, { f1: number; f2: number; gap: number; gain: number }> = {
      1: { f1: 52, f2: 47, gap: 0.22, gain: 0.12 },
      2: { f1: 58, f2: 52, gap: 0.19, gain: 0.18 },
      3: { f1: 66, f2: 59, gap: 0.16, gain: 0.24 },
      4: { f1: 75, f2: 67, gap: 0.13, gain: 0.31 },
    };
    const sp = specs[level];
    // Lub (S1)
    tone(sp.f1, 0, 0.11, 'sine', sp.gain, sp.f1 * 0.72);
    tone(sp.f1 * 0.55, 0, 0.12, 'triangle', sp.gain * 0.45, sp.f1 * 0.4);
    // Dub (S2)
    tone(sp.f2, sp.gap, 0.12, 'sine', sp.gain * 0.84, sp.f2 * 0.68);
  }

  if (opts.vibrate !== false && (isDiscreteLevel || levelOrIntensity > 0.65)) {
    triggerHeartbeatVibration(level);
  }
}

export type SoundEffectKind =
  | 'ping'
  | 'danger'
  | 'success'
  | 'message'
  | 'tag'
  | 'boost'
  | 'coin'
  | 'chest'
  | 'shield_break'
  | 'countdown'
  | 'countdown_go'
  | 'zone'
  | 'separation'
  | 'announcement';

export function playSound(kind: SoundEffectKind) {
  switch (kind) {
    case 'ping': playPingSound(); break;
    case 'danger': playDangerSound(); break;
    case 'success': playSuccessSound(); break;
    case 'message': playMessageSound(); break;
    case 'tag': playTagSound(); break;
    case 'boost': playBoostSound(); break;
    case 'coin': playCoinSound(false); break;
    case 'chest': playChestSound(); break;
    case 'shield_break': playShieldBreakSound(); break;
    case 'countdown': playCountdownTickSound(false); break;
    case 'countdown_go': playCountdownTickSound(true); break;
    case 'zone': playZoneAlertSound(); break;
    case 'separation': playSeparationAlertSound(); break;
    case 'announcement': playAnnouncementSound('info'); break;
  }
}
