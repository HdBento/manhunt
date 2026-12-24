import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme } from '../lib/types';

interface PrefsState {
  theme: Theme;
  sound: boolean;
  haptics: boolean;
  showTrails: boolean;
  autoStream: boolean;
  simulator: boolean;
  setPref: <K extends 'theme' | 'sound' | 'haptics' | 'showTrails' | 'autoStream' | 'simulator'>(key: K, value: PrefsState[K]) => void;
  toggleTheme: () => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      sound: true,
      haptics: true,
      showTrails: true,
      autoStream: true,
      simulator: false,
      setPref(key, value) { set({ [key]: value } as Partial<PrefsState>); },
      toggleTheme() { set({ theme: get().theme === 'dark' ? 'night' : 'dark' }); },
    }),
    { name: 'mh-prefs' },
  ),
);
