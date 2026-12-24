import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api, setApiToken } from '../lib/api';
import { resetSocket } from '../lib/socket';
import type { User } from '../lib/types';

interface AuthState {
  token: string | null;
  user: User | null;
  stats: { gamesPlayed: number } | null;
  busy: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, displayName: string, password: string, email?: string) => Promise<void>;
  loadMe: () => Promise<void>;
  updateProfile: (patch: { displayName?: string; emoji?: string; color?: string; email?: string }) => Promise<void>;
  setUser: (user: User) => void;
  logout: () => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      stats: null,
      busy: false,
      async login(username, password) {
        set({ busy: true });
        try {
          const data = await api<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body: { username, password }, token: null });
          setApiToken(data.token);
          resetSocket();
          set({ token: data.token, user: data.user, busy: false });
        } catch (err) {
          set({ busy: false });
          throw err;
        }
      },
      async register(username, displayName, password, email) {
        set({ busy: true });
        try {
          const data = await api<{ token: string; user: User }>('/api/auth/register', { method: 'POST', body: { username, displayName, password, email: email || undefined }, token: null });
          setApiToken(data.token);
          resetSocket();
          set({ token: data.token, user: data.user, busy: false });
        } catch (err) {
          set({ busy: false });
          throw err;
        }
      },
      async loadMe() {
        if (!get().token) return;
        try {
          const data = await api<{ user: User; stats: { gamesPlayed: number } }>('/api/auth/me');
          set({ user: data.user, stats: data.stats });
        } catch (err: any) {
          if (err?.status === 401) get().logout();
        }
      },
      async updateProfile(patch) {
        const data = await api<{ user: User }>('/api/auth/me', { method: 'PATCH', body: patch });
        set({ user: data.user });
      },
      setUser(user) { set({ user }); },
      logout() {
        resetSocket();
        setApiToken(null);
        set({ token: null, user: null, stats: null, busy: false });
      },
    }),
    {
      name: 'mh-auth',
      partialize: (s) => ({ token: s.token, user: s.user }) as Partial<AuthState>,
      onRehydrateStorage: () => (state) => {
        setApiToken(state?.token ?? null);
      },
    },
  ),
);

// Ensure the API layer always has the rehydrated token.
setApiToken(useAuth.getState().token);
