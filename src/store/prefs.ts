import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CustomEmojiShortcode } from '../lib/emojis';
import { cycleMapTileStyle, tileStyleForTheme } from '../lib/mapTiles';
import type {
  AudioPrefs,
  MapLabelMode,
  MapPrefs,
  MapTileStyle,
  Theme,
  VibrationEventKey,
  VibrationEventPref,
  VibrationIntensity,
  VibrationPrefs,
} from '../lib/types';

export const DEFAULT_VIBRATION_EVENTS: Record<VibrationEventKey, VibrationEventPref> = {
  heartbeat: { enabled: true, preset: 'heartbeat' },
  ping: { enabled: true, preset: 'pulse' },
  capture: { enabled: true, preset: 'triple' },
  boost: { enabled: true, preset: 'double' },
  chest: { enabled: true, preset: 'double' },
  zone: { enabled: true, preset: 'alarm' },
  separation: { enabled: true, preset: 'double' },
  chat: { enabled: false, preset: 'pulse' },
  countdown: { enabled: true, preset: 'pulse' },
  danger: { enabled: true, preset: 'sos' },
};

export const DEFAULT_VIBRATION_PREFS: VibrationPrefs = {
  master: true,
  intensity: 'medium',
  events: DEFAULT_VIBRATION_EVENTS,
};

export const DEFAULT_MAP_PREFS: MapPrefs = {
  tileStyle: 'google_night',
  autoFollowTheme: true,
  labelMode: 'smart',
  showTrails: true,
  showZonePreview: true,
  showChests: true,
  smoothZoomLod: true,
  enable3D: true,
};

export const DEFAULT_AUDIO_PREFS: AudioPrefs = {
  sound: true,
  ttsEnabled: true,
  ttsVolume: 0.9,
  ttsLang: 'fr',
  ttsGender: 'female',
  sfxVolume: 0.8,
  heartbeatSound: true,
};

const THEME_META_COLORS: Record<Theme, string> = {
  light: '#f1f4f9',
  dark: '#080b10',
  night: '#050303',
};

export function resolveSystemTheme(): Theme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyThemeToDocument(theme: Theme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  const color = THEME_META_COLORS[theme] || THEME_META_COLORS.dark;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', color);

  try {
    if (Capacitor.isNativePlatform()) {
      StatusBar.setStyle({ style: theme === 'light' ? Style.Light : Style.Dark }).catch(() => {});
      if (Capacitor.getPlatform() === 'android') {
        StatusBar.setBackgroundColor({ color }).catch(() => {});
        (
          window as unknown as {
            ManhuntChrome?: { setChromeColor?: (hex: string, lightBars: boolean) => void };
          }
        ).ManhuntChrome?.setChromeColor?.(color, theme === 'light');
      }
    }
  } catch {
    // Ignore on web or unsupported runtime.
  }
}

type LegacyPrefKey = 'theme' | 'sound' | 'haptics' | 'showTrails' | 'autoStream' | 'simulator';

export interface PrefsState {
  // Top-level fields (backwards-compatible with v1 consumers)
  theme: Theme;
  followSystemTheme: boolean;
  sound: boolean;
  haptics: boolean;
  showTrails: boolean;
  autoStream: boolean;
  simulator: boolean;

  // Structured v2 preference slices
  vibration: VibrationPrefs;
  map: MapPrefs;
  audio: AudioPrefs;
  recentEmojis: CustomEmojiShortcode[];

  // Actions
  setPref: <K extends LegacyPrefKey>(key: K, value: PrefsState[K]) => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  cycleTheme: () => void;
  setFollowSystemTheme: (follow: boolean) => void;

  setVibrationMaster: (enabled: boolean) => void;
  setVibrationIntensity: (intensity: VibrationIntensity) => void;
  setVibrationEvent: (eventKey: VibrationEventKey, patch: Partial<VibrationEventPref>) => void;
  resetVibrations: () => void;

  setMapPref: <K extends keyof MapPrefs>(key: K, value: MapPrefs[K]) => void;
  setMapTileStyle: (style: MapTileStyle) => void;
  cycleMapStyle: () => void;
  cycleLabelMode: () => void;

  setAudioPref: <K extends keyof AudioPrefs>(key: K, value: AudioPrefs[K]) => void;
  pushRecentEmoji: (code: CustomEmojiShortcode) => void;
}

function mergeVibrationPrefs(raw?: Partial<VibrationPrefs> | null, legacyHaptics = true): VibrationPrefs {
  const master = typeof raw?.master === 'boolean' ? raw.master : legacyHaptics;
  const intensity: VibrationIntensity =
    raw?.intensity && ['off', 'light', 'medium', 'strong'].includes(raw.intensity)
      ? raw.intensity
      : 'medium';
  const mergedEvents = { ...DEFAULT_VIBRATION_EVENTS };
  if (raw?.events && typeof raw.events === 'object') {
    for (const key of Object.keys(DEFAULT_VIBRATION_EVENTS) as VibrationEventKey[]) {
      const ev = raw.events[key];
      if (ev && typeof ev === 'object') {
        mergedEvents[key] = {
          ...DEFAULT_VIBRATION_EVENTS[key],
          ...ev,
        };
      }
    }
  }
  return { master, intensity, events: mergedEvents };
}

function mergeMapPrefs(raw?: Partial<MapPrefs> | null, theme: Theme = 'dark', legacyTrails = true): MapPrefs {
  const base: MapPrefs = {
    ...DEFAULT_MAP_PREFS,
    tileStyle: theme === 'light' ? 'google_light' : 'google_night',
    showTrails: legacyTrails,
  };
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    showTrails: typeof raw.showTrails === 'boolean' ? raw.showTrails : legacyTrails,
    enable3D: typeof raw.enable3D === 'boolean' ? raw.enable3D : true,
  };
}

function mergeAudioPrefs(raw?: Partial<AudioPrefs> | null, legacySound = true): AudioPrefs {
  const base: AudioPrefs = { ...DEFAULT_AUDIO_PREFS, sound: legacySound };
  if (!raw || typeof raw !== 'object') return base;
  const ttsLang = raw.ttsLang === 'en' || raw.ttsLang === 'zh' || raw.ttsLang === 'fr' ? raw.ttsLang : base.ttsLang;
  const ttsGender = raw.ttsGender === 'male' || raw.ttsGender === 'female' ? raw.ttsGender : base.ttsGender;
  return {
    ...base,
    ...raw,
    sound: typeof raw.sound === 'boolean' ? raw.sound : legacySound,
    ttsLang,
    ttsGender,
    ttsVolume: typeof raw.ttsVolume === 'number' ? Math.max(0, Math.min(1, raw.ttsVolume)) : base.ttsVolume,
    sfxVolume: typeof raw.sfxVolume === 'number' ? Math.max(0, Math.min(1, raw.sfxVolume)) : base.sfxVolume,
  };
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      followSystemTheme: false,
      sound: true,
      haptics: true,
      showTrails: true,
      autoStream: true,
      simulator: false,

      vibration: DEFAULT_VIBRATION_PREFS,
      map: DEFAULT_MAP_PREFS,
      audio: DEFAULT_AUDIO_PREFS,
      recentEmojis: [],

      setPref(key, value) {
        if (key === 'theme') {
          get().setTheme(value as Theme);
          return;
        }
        if (key === 'sound') {
          get().setAudioPref('sound', Boolean(value));
          return;
        }
        if (key === 'haptics') {
          get().setVibrationMaster(Boolean(value));
          return;
        }
        if (key === 'showTrails') {
          get().setMapPref('showTrails', Boolean(value));
          return;
        }
        set({ [key]: value } as Partial<PrefsState>);
      },

      setTheme(theme) {
        const valid: Theme = theme === 'light' || theme === 'dark' || theme === 'night' ? theme : 'dark';
        const curMap = get().map;
        const nextTileStyle = tileStyleForTheme(valid, curMap.tileStyle, curMap.autoFollowTheme);
        applyThemeToDocument(valid);
        set({
          theme: valid,
          followSystemTheme: false,
          map: nextTileStyle !== curMap.tileStyle ? { ...curMap, tileStyle: nextTileStyle } : curMap,
        });
      },

      toggleTheme() {
        const cur = get().theme;
        const next: Theme = cur === 'light' ? 'dark' : 'light';
        get().setTheme(next);
      },

      cycleTheme() {
        const cur = get().theme;
        const next: Theme = cur === 'dark' ? 'light' : 'dark';
        get().setTheme(next);
      },

      setFollowSystemTheme(follow) {
        if (follow) {
          const sys = resolveSystemTheme();
          const curMap = get().map;
          const nextTileStyle = tileStyleForTheme(sys, curMap.tileStyle, curMap.autoFollowTheme);
          applyThemeToDocument(sys);
          set({
            followSystemTheme: true,
            theme: sys,
            map: nextTileStyle !== curMap.tileStyle ? { ...curMap, tileStyle: nextTileStyle } : curMap,
          });
        } else {
          set({ followSystemTheme: false });
        }
      },

      setVibrationMaster(enabled) {
        const cur = get().vibration;
        set({
          haptics: enabled,
          vibration: {
            ...cur,
            master: enabled,
            intensity: enabled && cur.intensity === 'off' ? 'medium' : cur.intensity,
          },
        });
      },

      setVibrationIntensity(intensity) {
        const cur = get().vibration;
        const enabled = intensity !== 'off';
        set({
          haptics: enabled ? cur.master || true : false,
          vibration: {
            ...cur,
            master: enabled ? true : false,
            intensity,
          },
        });
      },

      setVibrationEvent(eventKey, patch) {
        const cur = get().vibration;
        const prev = cur.events[eventKey] || DEFAULT_VIBRATION_EVENTS[eventKey];
        let customPatternMs = patch.customPatternMs !== undefined ? patch.customPatternMs : prev.customPatternMs;
        if (Array.isArray(customPatternMs)) {
          customPatternMs = customPatternMs
            .slice(0, 8)
            .map((n) => Math.max(10, Math.min(1000, Math.round(Number(n) || 40))));
        }
        set({
          vibration: {
            ...cur,
            events: {
              ...cur.events,
              [eventKey]: {
                ...prev,
                ...patch,
                ...(customPatternMs !== undefined ? { customPatternMs } : {}),
              },
            },
          },
        });
      },

      resetVibrations() {
        set({
          haptics: true,
          vibration: {
            ...DEFAULT_VIBRATION_PREFS,
            events: { ...DEFAULT_VIBRATION_EVENTS },
          },
        });
      },

      setMapPref(key, value) {
        const cur = get().map;
        const next: MapPrefs = { ...cur, [key]: value };
        if (key === 'autoFollowTheme' && value === true) {
          next.tileStyle = tileStyleForTheme(get().theme, next.tileStyle, true);
        }
        set({
          map: next,
          ...(key === 'showTrails' ? { showTrails: Boolean(value) } : {}),
        });
      },

      setMapTileStyle(style) {
        const cur = get().map;
        set({
          map: {
            ...cur,
            tileStyle: style,
          },
        });
      },

      cycleMapStyle() {
        const cur = get().map;
        const nextStyle = cycleMapTileStyle(cur.tileStyle);
        set({
          map: {
            ...cur,
            tileStyle: nextStyle,
          },
        });
      },

      cycleLabelMode() {
        const cur = get().map;
        const order: MapLabelMode[] = ['smart', 'all', 'compact'];
        const idx = order.indexOf(cur.labelMode);
        const next = order[(idx + 1) % order.length];
        set({ map: { ...cur, labelMode: next } });
      },

      setAudioPref(key, value) {
        const cur = get().audio;
        let nextVal = value;
        if (key === 'ttsVolume' || key === 'sfxVolume') {
          nextVal = Math.max(0, Math.min(1, Number(value) || 0)) as AudioPrefs[typeof key];
        }
        set({
          audio: { ...cur, [key]: nextVal },
          ...(key === 'sound' ? { sound: Boolean(nextVal) } : {}),
        });
      },

      pushRecentEmoji(code) {
        const cur = get().recentEmojis;
        const next = [code, ...cur.filter((c) => c !== code)].slice(0, 6);
        set({ recentEmojis: next });
      },
    }),
    {
      name: 'mh-prefs',
      version: 2,
      migrate(persisted: any) {
        if (!persisted || typeof persisted !== 'object') return persisted;
        const rawTheme: Theme = persisted.theme === 'light' || persisted.theme === 'night' || persisted.theme === 'dark'
          ? persisted.theme
          : 'dark';
        const legacySound = typeof persisted.sound === 'boolean' ? persisted.sound : true;
        const legacyHaptics = typeof persisted.haptics === 'boolean' ? persisted.haptics : true;
        const legacyTrails = typeof persisted.showTrails === 'boolean' ? persisted.showTrails : true;

        return {
          ...persisted,
          theme: rawTheme,
          followSystemTheme: Boolean(persisted.followSystemTheme),
          sound: legacySound,
          haptics: legacyHaptics,
          showTrails: legacyTrails,
          vibration: mergeVibrationPrefs(persisted.vibration, legacyHaptics),
          map: mergeMapPrefs(persisted.map, rawTheme, legacyTrails),
          audio: mergeAudioPrefs(persisted.audio, legacySound),
          recentEmojis: Array.isArray(persisted.recentEmojis) ? persisted.recentEmojis.slice(0, 6) : [],
        };
      },
      merge(persistedState, currentState) {
        const p = (persistedState || {}) as Partial<PrefsState>;
        const theme: Theme = p.theme === 'light' || p.theme === 'night' || p.theme === 'dark' ? p.theme : currentState.theme;
        const legacySound = typeof p.sound === 'boolean' ? p.sound : currentState.sound;
        const legacyHaptics = typeof p.haptics === 'boolean' ? p.haptics : currentState.haptics;
        const legacyTrails = typeof p.showTrails === 'boolean' ? p.showTrails : currentState.showTrails;
        const vibration = mergeVibrationPrefs(p.vibration, legacyHaptics);
        const map = mergeMapPrefs(p.map, theme, legacyTrails);
        const audio = mergeAudioPrefs(p.audio, legacySound);
        return {
          ...currentState,
          ...p,
          theme,
          sound: audio.sound,
          haptics: vibration.master && vibration.intensity !== 'off',
          showTrails: map.showTrails,
          vibration,
          map,
          audio,
          recentEmojis: Array.isArray(p.recentEmojis) ? p.recentEmojis.slice(0, 6) : [],
        };
      },
      onRehydrateStorage() {
        return (state) => {
          if (!state) return;
          const activeTheme = state.followSystemTheme ? resolveSystemTheme() : state.theme;
          applyThemeToDocument(activeTheme);
          if (state.followSystemTheme && activeTheme !== state.theme) {
            state.setFollowSystemTheme(true);
          }
        };
      },
    },
  ),
);

// React to OS color-scheme changes when followSystemTheme is enabled.
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const onChange = () => {
    const st = usePrefs.getState();
    if (st.followSystemTheme) st.setFollowSystemTheme(true);
  };
  mq.addEventListener?.('change', onChange);
  applyThemeToDocument(usePrefs.getState().theme);
}
