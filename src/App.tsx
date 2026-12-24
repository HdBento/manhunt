import { useCallback, useEffect, useState } from 'react';
import { ToastHost } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen, ServerSetupScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import GameScreen from './screens/GameScreen';
import { hasServerUrl, isNativeApp } from './lib/api';
import type { GameState } from './lib/types';
import { useAuth } from './store/auth';
import { usePrefs } from './store/prefs';

function readInviteFromUrl(): string | null {
  try {
    const url = new URL(window.location.href);
    const raw = (url.searchParams.get('join') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return raw.length >= 4 && raw.length <= 8 ? raw : null;
  } catch { return null; }
}

function clearInviteFromUrl() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('join');
    window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
  } catch { /* ignore */ }
}

export default function App() {
  const token = useAuth((s) => s.token);
  const user = useAuth((s) => s.user);
  const loadMe = useAuth((s) => s.loadMe);
  const theme = usePrefs((s) => s.theme);
  const native = isNativeApp();
  const [serverReady, setServerReady] = useState(() => hasServerUrl());
  const [inviteCode, setInviteCode] = useState<string | null>(() => readInviteFromUrl());
  const [active, setActive] = useState<{ gameId: string; initialState: GameState | null } | null>(null);

  // Native: dismiss the launch splash as soon as the web app is mounted (more reliable than the plugin timer on slow devices).
  useEffect(() => {
    if (!isNativeApp()) return;
    import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 220 })).catch(() => {});
  }, []);

  // Apply theme tokens.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'night' ? '#050303' : '#090b0f');
  }, [theme]);

  // Refresh profile + stats when authenticated.
  useEffect(() => {
    if (token) loadMe();
  }, [token, loadMe]);

  // Restore active game for this user (refresh or reopening the PWA).
  useEffect(() => {
    if (!user) { setActive(null); return; }
    try {
      const saved = localStorage.getItem(`mh_active_game_${user.id}`);
      if (saved && saved !== 'null') {
        const parsed = JSON.parse(saved);
        if (parsed?.gameId) setActive({ gameId: parsed.gameId, initialState: null });
      }
    } catch { /* ignore */ }
  }, [user?.id]);

  // Handle native server setup completion.
  useEffect(() => {
    setServerReady(hasServerUrl());
  }, [native]);

  const enterGame = useCallback((gameId: string, state: GameState) => {
    const uid = useAuth.getState().user?.id;
    if (uid) { try { localStorage.setItem(`mh_active_game_${uid}`, JSON.stringify({ gameId })); } catch { /* ignore */ } }
    setActive({ gameId, initialState: state });
    setInviteCode(null);
  }, []);

  const exitGame = useCallback(() => {
    const uid = useAuth.getState().user?.id;
    if (uid) { try { localStorage.removeItem(`mh_active_game_${uid}`); } catch { /* ignore */ } }
    setActive(null);
  }, []);

  const consumeInvite = useCallback(() => {
    setInviteCode(null);
    clearInviteFromUrl();
  }, []);

  // When the user logs out, drop any active game and re-read invite state cleanly.
  useEffect(() => {
    if (!user) {
      setActive(null);
      setInviteCode(readInviteFromUrl());
    }
  }, [user]);

  let content: React.ReactNode;
  if (native && !serverReady) {
    content = <ServerSetupScreen onDone={() => setServerReady(true)} />;
  } else if (token && !user) {
    content = <div className="loading-screen"><span className="spinner lg" /><span>Chargement de ton profil…</span></div>;
  } else if (!token || !user) {
    content = <AuthScreen inviteCode={inviteCode} />;
  } else if (active) {
    content = <GameScreen key={active.gameId} gameId={active.gameId} initialState={active.initialState} onExit={exitGame} />;
  } else {
    content = <HomeScreen inviteCode={inviteCode} onInviteConsumed={consumeInvite} onEnterGame={enterGame} />;
  }

  return (
    <>
      <ErrorBoundary>{content}</ErrorBoundary>
      <ToastHost />
    </>
  );
}
