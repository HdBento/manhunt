import { usePrefs } from '../store/prefs';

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
  } catch { return null; }
}

export function unlockAudio() {
  try {
    const c = audioCtx();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
  } catch { /* ignore */ }
}

function soundOn(): boolean {
  return usePrefs.getState().sound;
}

function tone(freq: number, delay: number, dur: number, type: OscillatorType = 'sine', gain = 0.12, slideTo?: number) {
  const c = audioCtx();
  if (!c) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(30, freq), t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.02, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.04);
}

function noise(delay: number, dur: number, gain = 0.08, highpass = 1200) {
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
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(c.destination);
  src.start(t0);
}

export function vibrate(pattern: number | number[]) {
  if (!usePrefs.getState().haptics) return;
  try { if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(pattern); } catch { /* ignore */ }
}

export function playTauntSound(emoji: string) {
  if (!soundOn()) return;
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

/** One "lub-dub" heartbeat cycle, louder and higher when the seeker is close. */
export function playHeartbeat(intensity: number) {
  if (!soundOn() || intensity <= 0) return;
  const k = Math.max(0.15, Math.min(1, intensity));
  const freq = 50 + k * 26;
  const gain = 0.09 + k * 0.2;
  tone(freq, 0, 0.11, 'sine', gain, freq * 0.8);
  tone(freq * 0.92, 0.19, 0.13, 'sine', gain * 0.8, freq * 0.72);
  if (k > 0.65) vibrate([35, 45, 35]);
}

export function playBoostSound() {
  if (!soundOn()) return;
  [660, 880, 1180].forEach((f, i) => tone(f, i * 0.07, 0.16, 'triangle', 0.1));
}
