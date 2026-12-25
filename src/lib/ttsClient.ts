import { usePrefs } from '../store/prefs';
import { getApiToken, serverAssetUrl } from './api';
import { replaceShortcodesWithUnicode } from './emojis';
import type { TtsCueId, TtsPlayEvent } from './types';

export type TtsLang = 'fr' | 'en' | 'zh';
export type TtsGender = 'male' | 'female';

export interface TtsPlayEventCompat extends Omit<TtsPlayEvent, 'lang'> {
  lang: TtsLang;
  gender?: TtsGender;
  /** Internal flag for local settings preview to keep explicitly passed lang/gender. */
  respectEventVoice?: boolean;
}

export interface TtsPlaybackState {
  speaking: boolean;
  activeEvent: TtsPlayEventCompat | null;
  source: 'speechify' | 'browser' | null;
  queueLength: number;
  unlocked: boolean;
}

type ExtendedAudioPrefs = ReturnType<typeof usePrefs.getState>['audio'] & {
  ttsLang?: TtsLang;
  ttsGender?: TtsGender;
  ttsVoiceGender?: TtsGender;
};

const PRIORITY_RANK: Record<TtsPlayEvent['priority'], number> = {
  low: 1,
  normal: 2,
  high: 3,
  urgent: 4,
};

const BCP47_BY_LANG: Record<TtsLang, string> = {
  fr: 'fr-FR',
  en: 'en-US',
  zh: 'zh-CN',
};

const MALE_VOICE_HINT_RE = /\b(male|man|homme|thomas|daniel|alex|aaron|oliver|george|wyatt|dominic|kangkang|yunjian|yunxi|yunyang)\b/i;
const FEMALE_VOICE_HINT_RE = /\b(female|woman|femme|am[eé]lie|audrey|aur[eé]lie|samantha|victoria|karen|siri|ting-?ting|mei-?jia|xiaoxiao|xiaoyi|geffen|harper)\b/i;

const MAX_CACHE_ENTRIES = 60;
const STALE_QUEUE_MS = 6500;
const SEEN_TTL_MS = 20000;

const blobUrlCache = new Map<string, string>();
const inflightFetches = new Map<string, Promise<string | null>>();
const seenIds = new Map<string, number>();
const listeners = new Set<(state: TtsPlaybackState) => void>();

let queue: TtsPlayEventCompat[] = [];
let sharedAudio: HTMLAudioElement | null = null;
let unlocked = false;
let currentRunToken = 0;
let activeAbort: (() => void) | null = null;

let playbackState: TtsPlaybackState = {
  speaking: false,
  activeEvent: null,
  source: null,
  queueLength: 0,
  unlocked: false,
};

export function normalizeTtsLang(raw?: unknown, fallback: TtsLang = 'fr'): TtsLang {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'zh' || s.startsWith('zh-') || s.startsWith('zh_') || s === 'cn' || s === 'cmn') return 'zh';
  if (s === 'en' || s.startsWith('en-') || s.startsWith('en_')) return 'en';
  if (s === 'fr' || s.startsWith('fr-') || s.startsWith('fr_')) return 'fr';
  return fallback;
}

export function normalizeTtsGender(raw?: unknown, fallback: TtsGender = 'female'): TtsGender {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'male' || s === 'm' || s === 'homme') return 'male';
  if (s === 'female' || s === 'f' || s === 'femme') return 'female';
  return fallback;
}

function getPreferredAudioSettings(): { audioPrefs: ExtendedAudioPrefs; lang: TtsLang; gender: TtsGender } {
  const audioPrefs = usePrefs.getState().audio as ExtendedAudioPrefs;
  const lang = normalizeTtsLang(audioPrefs.ttsLang, 'fr');
  const gender = normalizeTtsGender(audioPrefs.ttsGender ?? audioPrefs.ttsVoiceGender, 'female');
  return { audioPrefs, lang, gender };
}

/**
 * Rewrites `/api/tts/cue/<cueId>` URLs to apply the player's preferred `lang` (`fr|en|zh`)
 * and `gender` (`male|female`) while leaving explicit dynamic `/api/tts/audio/<hash>` URLs
 * (e.g. GM custom announcements) untouched.
 */
export function resolveTtsAudioUrl(
  audioUrl: string | null | undefined,
  lang: TtsLang,
  gender: TtsGender,
): string | null {
  if (!audioUrl) return null;
  const trimmed = audioUrl.trim();
  if (!trimmed) return null;

  const isCueEndpoint = /(?:^|\/)api\/tts\/cue\/[^/?#]+/i.test(trimmed);
  if (!isCueEndpoint) return trimmed;

  try {
    const isAbsolute = /^https?:\/\//i.test(trimmed);
    const parsed = new URL(trimmed, 'https://manhunt.local');
    parsed.searchParams.set('lang', lang);
    parsed.searchParams.set('gender', gender);
    if (isAbsolute) return parsed.toString();
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const sep = trimmed.includes('?') ? '&' : '?';
    return `${trimmed}${sep}lang=${encodeURIComponent(lang)}&gender=${encodeURIComponent(gender)}`;
  }
}

function notify() {
  const snap: TtsPlaybackState = { ...playbackState, queueLength: queue.length, unlocked };
  for (const cb of listeners) {
    try { cb(snap); } catch { /* ignore listener errors */ }
  }
}

export function getTtsState(): TtsPlaybackState {
  return { ...playbackState, queueLength: queue.length, unlocked };
}

export function subscribeTtsState(cb: (state: TtsPlaybackState) => void): () => void {
  listeners.add(cb);
  cb(getTtsState());
  return () => { listeners.delete(cb); };
}

function getAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    const a = new Audio();
    a.preload = 'auto';
    a.setAttribute('playsinline', 'true');
    sharedAudio = a;
  }
  return sharedAudio;
}

/**
 * Unlocks HTMLAudioElement + speechSynthesis on the first user gesture
 * (required on iOS Safari / WebKit & Android WebView).
 */
export function unlockTtsAudio() {
  if (unlocked || typeof window === 'undefined') return;
  unlocked = true;
  const a = getAudioElement();
  if (a && a.paused && !playbackState.speaking) {
    // 1-sample silent WAV data URI to satisfy WebKit media playback gesture lock.
    a.muted = true;
    a.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    a.play()
      .then(() => {
        a.pause();
        a.muted = false;
        a.removeAttribute('src');
      })
      .catch(() => {
        a.muted = false;
      });
  }
  notify();
}

function cacheBlobUrl(key: string, objectUrl: string) {
  if (blobUrlCache.has(key)) {
    const old = blobUrlCache.get(key)!;
    blobUrlCache.delete(key);
    if (old !== objectUrl) {
      try { URL.revokeObjectURL(old); } catch { /* ignore */ }
    }
  }
  blobUrlCache.set(key, objectUrl);
  while (blobUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = blobUrlCache.get(oldestKey);
    blobUrlCache.delete(oldestKey);
    if (oldestUrl) {
      try { URL.revokeObjectURL(oldestUrl); } catch { /* ignore */ }
    }
  }
}

async function fetchAuthenticatedAudio(audioUrl: string): Promise<string | null> {
  const fullUrl = serverAssetUrl(audioUrl);
  if (!fullUrl) return null;
  const cached = blobUrlCache.get(fullUrl);
  if (cached) {
    // Refresh LRU position.
    blobUrlCache.delete(fullUrl);
    blobUrlCache.set(fullUrl, cached);
    return cached;
  }
  const existing = inflightFetches.get(fullUrl);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5500);
    try {
      const headers: Record<string, string> = {};
      const token = getApiToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(fullUrl, { headers, signal: controller.signal });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.includes('audio') && !ct.includes('octet-stream')) return null;
      const blob = await res.blob();
      if (!blob || blob.size < 64) return null;
      const objectUrl = URL.createObjectURL(blob);
      cacheBlobUrl(fullUrl, objectUrl);
      return objectUrl;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
      inflightFetches.delete(fullUrl);
    }
  })();

  inflightFetches.set(fullUrl, task);
  return task;
}

function playBlobUrl(objectUrl: string, volume: number, runToken: number): Promise<boolean> {
  return new Promise((resolve) => {
    const a = getAudioElement();
    if (!a || runToken !== currentRunToken) { resolve(false); return; }

    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      a.onended = null;
      a.onerror = null;
      activeAbort = null;
      resolve(ok);
    };

    activeAbort = () => {
      try { a.pause(); a.currentTime = 0; } catch { /* ignore */ }
      done(true);
    };

    a.muted = false;
    a.volume = Math.max(0, Math.min(1, volume));
    a.src = objectUrl;
    a.onended = () => done(true);
    a.onerror = () => done(false);
    a.play().catch(() => done(false));
  });
}

function pickBrowserVoice(lang: TtsLang, gender?: TtsGender): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;

  const targetExact = BCP47_BY_LANG[lang].toLowerCase();
  const prefix = lang === 'zh' ? 'zh' : (lang === 'en' ? 'en' : 'fr');

  const localeMatches = voices.filter((v) => {
    const vl = (v.lang || '').toLowerCase().replace('_', '-');
    return vl === targetExact || vl.startsWith(`${prefix}-`) || vl === prefix;
  });
  if (!localeMatches.length) return null;

  const exactMatches = localeMatches.filter((v) => {
    const vl = (v.lang || '').toLowerCase().replace('_', '-');
    if (lang === 'zh') return vl.startsWith('zh-cn') || vl.startsWith('zh-hans');
    return vl.startsWith(targetExact);
  });
  const pool = exactMatches.length > 0 ? exactMatches : localeMatches;

  if (gender) {
    const hintRe = gender === 'male' ? MALE_VOICE_HINT_RE : FEMALE_VOICE_HINT_RE;
    const gendered = pool.find((v) => hintRe.test(`${v.name} ${v.voiceURI}`));
    if (gendered) return gendered;
  }

  return pool[0] || null;
}

function playBrowserSpeech(
  text: string,
  lang: TtsLang,
  volume: number,
  runToken: number,
  gender?: TtsGender,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      resolve(false);
      return;
    }
    if (runToken !== currentRunToken) { resolve(false); return; }

    const clean = replaceShortcodesWithUnicode(text).trim();
    if (!clean) { resolve(false); return; }

    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(safetyTimer);
      activeAbort = null;
      resolve(ok);
    };

    const safetyTimer = window.setTimeout(() => done(true), 12000);

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = BCP47_BY_LANG[lang] || 'fr-FR';
      utter.volume = Math.max(0, Math.min(1, volume));
      utter.rate = 1.04;
      utter.pitch = gender === 'male' ? 0.92 : 0.98;
      const voice = pickBrowserVoice(lang, gender);
      if (voice) utter.voice = voice;
      utter.onend = () => done(true);
      utter.onerror = () => done(false);

      activeAbort = () => {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
        done(true);
      };

      window.speechSynthesis.speak(utter);
    } catch {
      done(false);
    }
  });
}

function pruneStaleQueue() {
  const now = Date.now();
  queue = queue.filter((ev) => ev.priority === 'urgent' || now - ev.createdAt <= STALE_QUEUE_MS);
}

function insertByPriority(ev: TtsPlayEventCompat) {
  const rank = PRIORITY_RANK[ev.priority] || 2;
  let idx = queue.length;
  for (let i = 0; i < queue.length; i++) {
    if ((PRIORITY_RANK[queue[i].priority] || 2) < rank) {
      idx = i;
      break;
    }
  }
  queue.splice(idx, 0, ev);
  if (queue.length > 8) queue.splice(8);
}

async function pumpQueue() {
  if (playbackState.speaking) return;
  pruneStaleQueue();
  const next = queue.shift();
  if (!next) {
    playbackState = { speaking: false, activeEvent: null, source: null, queueLength: 0, unlocked };
    notify();
    return;
  }

  const { audioPrefs, lang: prefLang, gender: prefGender } = getPreferredAudioSettings();
  if (!audioPrefs.sound || !audioPrefs.ttsEnabled || audioPrefs.ttsVolume <= 0) {
    queue = [];
    playbackState = { speaking: false, activeEvent: null, source: null, queueLength: 0, unlocked };
    notify();
    return;
  }

  const effectiveLang = next.respectEventVoice
    ? normalizeTtsLang(next.lang, prefLang)
    : prefLang;
  const effectiveGender = next.respectEventVoice
    ? normalizeTtsGender(next.gender, prefGender)
    : prefGender;
  const effectiveAudioUrl = resolveTtsAudioUrl(next.audioUrl, effectiveLang, effectiveGender);

  const runToken = ++currentRunToken;
  const vol = audioPrefs.ttsVolume;
  playbackState = {
    speaking: true,
    activeEvent: next,
    source: effectiveAudioUrl ? 'speechify' : 'browser',
    queueLength: queue.length,
    unlocked,
  };
  notify();

  let played = false;
  if (effectiveAudioUrl) {
    const objectUrl = await fetchAuthenticatedAudio(effectiveAudioUrl);
    if (runToken !== currentRunToken) return;
    if (objectUrl) {
      playbackState = { ...playbackState, source: 'speechify' };
      notify();
      played = await playBlobUrl(objectUrl, vol, runToken);
    }
  }

  if (runToken !== currentRunToken) return;
  if (!played && next.text) {
    playbackState = { ...playbackState, source: 'browser' };
    notify();
    const fallbackLang = next.audioUrl && !/(?:^|\/)api\/tts\/cue\//i.test(next.audioUrl)
      ? normalizeTtsLang(next.lang, prefLang)
      : effectiveLang;
    await playBrowserSpeech(next.text, fallbackLang, vol, runToken, effectiveGender);
  }

  if (runToken !== currentRunToken) return;
  playbackState = { speaking: false, activeEvent: null, source: null, queueLength: queue.length, unlocked };
  notify();
  if (queue.length > 0) {
    void pumpQueue();
  }
}

export function stopTts() {
  currentRunToken += 1;
  queue = [];
  if (activeAbort) {
    const fn = activeAbort;
    activeAbort = null;
    fn();
  }
  try {
    if (sharedAudio) { sharedAudio.pause(); sharedAudio.currentTime = 0; }
  } catch { /* ignore */ }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch { /* ignore */ }
  playbackState = { speaking: false, activeEvent: null, source: null, queueLength: 0, unlocked };
  notify();
}

export function playTtsEvent(ev: TtsPlayEvent | TtsPlayEventCompat) {
  if (!ev || (!ev.audioUrl && !ev.text)) return;
  const { audioPrefs, lang: prefLang, gender: prefGender } = getPreferredAudioSettings();
  if (!audioPrefs.sound || !audioPrefs.ttsEnabled || audioPrefs.ttsVolume <= 0) return;

  const now = Date.now();
  // Cleanup old seen ids and deduplicate.
  for (const [id, ts] of seenIds) {
    if (now - ts > SEEN_TTL_MS) seenIds.delete(id);
  }
  if (ev.id && seenIds.has(ev.id)) return;
  if (ev.id) seenIds.set(ev.id, now);

  const compatEv = ev as TtsPlayEventCompat;
  const normalized: TtsPlayEventCompat = {
    ...compatEv,
    createdAt: compatEv.createdAt || now,
    priority: compatEv.priority || 'normal',
    lang: normalizeTtsLang(compatEv.lang, prefLang),
    gender: compatEv.gender ? normalizeTtsGender(compatEv.gender, prefGender) : prefGender,
  };

  const shouldInterrupt = Boolean(normalized.interrupt || normalized.priority === 'urgent');
  if (shouldInterrupt && playbackState.speaking) {
    currentRunToken += 1;
    if (activeAbort) {
      const fn = activeAbort;
      activeAbort = null;
      fn();
    }
    playbackState = { speaking: false, activeEvent: null, source: null, queueLength: queue.length, unlocked };
    // Drop low-priority stale lines when interrupted by an urgent cue.
    queue = queue.filter((q) => q.priority === 'urgent' || q.priority === 'high');
    queue.unshift(normalized);
    notify();
    void pumpQueue();
    return;
  }

  insertByPriority(normalized);
  notify();
  if (!playbackState.speaking) {
    void pumpQueue();
  }
}

/** Local preview helper for Profile / GM settings test buttons. */
export function previewTtsText(
  text: string,
  lang?: TtsLang,
  audioUrl: string | null = null,
  gender?: TtsGender,
) {
  const { lang: prefLang, gender: prefGender } = getPreferredAudioSettings();
  const effectiveLang = lang ? normalizeTtsLang(lang, prefLang) : prefLang;
  const effectiveGender = gender ? normalizeTtsGender(gender, prefGender) : prefGender;
  playTtsEvent({
    id: `preview-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    cueId: 'gm_custom',
    text,
    lang: effectiveLang,
    gender: effectiveGender,
    respectEventVoice: Boolean(lang || gender),
    audioUrl,
    priority: 'urgent',
    audience: 'self',
    interrupt: true,
    createdAt: Date.now(),
  });
}

/** Local preview helper for a static pre-generated catalog cue (`fr|en|zh` × `male|female`). */
export function previewTtsCue(
  cueId: TtsCueId,
  text = '',
  lang?: TtsLang,
  gender?: TtsGender,
) {
  const { lang: prefLang, gender: prefGender } = getPreferredAudioSettings();
  const effectiveLang = lang ? normalizeTtsLang(lang, prefLang) : prefLang;
  const effectiveGender = gender ? normalizeTtsGender(gender, prefGender) : prefGender;
  playTtsEvent({
    id: `preview-cue-${cueId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    cueId,
    text,
    lang: effectiveLang,
    gender: effectiveGender,
    respectEventVoice: true,
    audioUrl: `/api/tts/cue/${encodeURIComponent(cueId)}?lang=${effectiveLang}&gender=${effectiveGender}`,
    priority: 'urgent',
    audience: 'self',
    interrupt: true,
    createdAt: Date.now(),
  });
}
