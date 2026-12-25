import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Sparkles, X } from 'lucide-react';
import { ToastHost } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StartupSplash } from './components/StartupSplash';
import { AuthScreen, ServerSetupScreen } from './screens/AuthScreen';
import { HomeScreen } from './screens/HomeScreen';
import GameScreen from './screens/GameScreen';
import { hasServerUrl, isNativeApp } from './lib/api';
import {
  CLIENT_VERSION,
  setUpgradeRequired,
  subscribeServerWelcome,
  subscribeUpgradeRequired,
  type ServerWelcomePayload,
  type UpgradeRequiredInfo,
} from './lib/protocol';
import { getSocket, socketAck } from './lib/socket';
import { unlockAudio } from './lib/sound';
import { unlockTtsAudio } from './lib/ttsClient';
import type { GameInvite, GameState } from './lib/types';
import { useAuth } from './store/auth';
import { applyThemeToDocument, resolveSystemTheme, usePrefs } from './store/prefs';
import { toast } from './store/toast';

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
  const followSystemTheme = usePrefs((s) => s.followSystemTheme);
  const setFollowSystemTheme = usePrefs((s) => s.setFollowSystemTheme);
  const native = isNativeApp();
  const [serverReady, setServerReady] = useState(() => hasServerUrl());
  const [inviteCode, setInviteCode] = useState<string | null>(() => readInviteFromUrl());
  const [groupInvite, setGroupInvite] = useState<GameInvite | null>(null);
  const [active, setActive] = useState<{ gameId: string; initialState: GameState | null } | null>(null);
  const [serverWelcome, setServerWelcome] = useState<ServerWelcomePayload | null>(null);
  const [upgradeRequired, setUpgradeState] = useState<UpgradeRequiredInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useEffect(() => subscribeServerWelcome(setServerWelcome), []);
  useEffect(() => subscribeUpgradeRequired(setUpgradeState), []);

  // Sync theme, <meta name="theme-color">, and Capacitor StatusBar.
  useEffect(() => {
    const resolved = followSystemTheme ? resolveSystemTheme() : theme;
    applyThemeToDocument(resolved);
  }, [theme, followSystemTheme]);

  useEffect(() => {
    if (!followSystemTheme || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setFollowSystemTheme(true);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [followSystemTheme, setFollowSystemTheme]);

  // Global first-gesture audio + Speechify TTS unlock (required on iOS Safari / WebKit).
  useEffect(() => {
    const unlock = () => {
      unlockAudio();
      unlockTtsAudio();
    };
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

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

  // Global socket listener for squad / friend-group game invitations on HomeScreen.
  useEffect(() => {
    if (!token || !user || !serverReady) return;
    let s;
    try { s = getSocket(); } catch { return; }
    const onInvite = (inv: GameInvite) => {
      if (!inv?.code) return;
      setGroupInvite(inv);
      toast(`📨 ${inv.fromName} invite « ${inv.groupName} » dans ${inv.gameName} (${inv.code})`, 'info', 6000);
    };
    s.on('game:invite', onInvite);
    return () => { s.off('game:invite', onInvite); };
  }, [token, user?.id, serverReady]);

  // Handle native server setup completion.
  useEffect(() => {
    setServerReady(hasServerUrl());
  }, [native]);

  const enterGame = useCallback((gameId: string, state: GameState) => {
    const uid = useAuth.getState().user?.id;
    if (uid) { try { localStorage.setItem(`mh_active_game_${uid}`, JSON.stringify({ gameId })); } catch { /* ignore */ } }
    setActive({ gameId, initialState: state });
    setInviteCode(null);
    setGroupInvite(null);
  }, []);

  const acceptGroupInvite = useCallback(async (inv: GameInvite) => {
    try {
      const ack = await socketAck<{ gameId: string; state: GameState }>('game:join', { code: inv.code, role: 'hider' });
      toast(`Tu as rejoint ${inv.gameName} !`, 'success');
      enterGame(ack.gameId, ack.state);
    } catch (err: any) {
      toast(err?.message || 'Impossible de rejoindre la partie invitée.', 'danger');
    }
  }, [enterGame]);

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
      setGroupInvite(null);
      setInviteCode(readInviteFromUrl());
    }
  }, [user]);

  const profileLoading = Boolean(token && !user && (!native || serverReady));

  let content: React.ReactNode;
  if (native && !serverReady) {
    content = <ServerSetupScreen onDone={() => setServerReady(true)} />;
  } else if (profileLoading) {
    content = <div className="loading-screen"><span className="spinner lg" /><span>Chargement de ton profil…</span></div>;
  } else if (!token || !user) {
    content = <AuthScreen inviteCode={inviteCode} />;
  } else if (active) {
    content = <GameScreen key={active.gameId} gameId={active.gameId} initialState={active.initialState} onExit={exitGame} />;
  } else {
    content = (
      <HomeScreen
        inviteCode={inviteCode}
        onInviteConsumed={consumeInvite}
        pendingGroupInvite={groupInvite}
        onAcceptGroupInvite={acceptGroupInvite}
        onDismissGroupInvite={() => setGroupInvite(null)}
        onEnterGame={enterGame}
      />
    );
  }

  return (
    <>
      {upgradeRequired && (
        <div className="protocol-banner upgrade" role="alert" data-testid="upgrade-required-banner">
          <AlertTriangle size={16} style={{ flex: 'none' }} />
          <div className="grow" style={{ minWidth: 0 }}>
            <strong>Mise à jour requise</strong>
            <span className="small"> — {upgradeRequired.error}</span>
            {upgradeRequired.minClientVersion && (
              <span className="tiny mono muted"> (min v{upgradeRequired.minClientVersion})</span>
            )}
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => window.location.reload()}>
            <RefreshCw size={13} /> Actualiser
          </button>
          <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setUpgradeRequired(null)} aria-label="Fermer l’alerte">
            <X size={14} />
          </button>
        </div>
      )}
      {!upgradeRequired && serverWelcome?.updateRecommended && !updateDismissed && (
        <div className="protocol-banner notice" role="status" data-testid="update-recommended-banner">
          <Sparkles size={15} style={{ flex: 'none', color: 'var(--hider-text)' }} />
          <div className="grow small" style={{ minWidth: 0 }}>
            Nouvelle version Manhunt <strong className="mono">v{serverWelcome.serverVersion}</strong> disponible
            <span className="muted"> (installée : v{CLIENT_VERSION}).</span>
          </div>
          <button type="button" className="btn btn-sm btn-surface" onClick={() => window.location.reload()}>
            <RefreshCw size={12} /> Mettre à jour
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => setUpdateDismissed(true)}
            aria-label="Ignorer la mise à jour"
            data-testid="dismiss-update-banner"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <ErrorBoundary>{content}</ErrorBoundary>
      <StartupSplash loading={profileLoading} />
      <ToastHost />
    </>
  );
}
