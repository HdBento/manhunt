import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  ChevronLeft, Compass as CompassIcon, Copy, Crown, Expand, Flag, Gamepad2, Heart, LogOut, MessageCircle, Mic, MicOff, Minimize2,
  Moon, Navigation, Radio, ScrollText, Settings2, ShieldAlert, Sun, Users, WifiOff, X,
} from 'lucide-react';
import MapView, { type PickMode } from '../components/MapView';
import { CopyButton, Modal, RoleBadge, Spinner } from '../components/ui';
import { GameContext, useGame, type GameContextValue, type GameTab, type StreamChunk } from '../game/context';
import { LobbyPanel } from '../game/LobbyPanel';
import { ActionPanel } from '../game/ActionPanel';
import { ChatPanel } from '../game/ChatPanel';
import { EndedSummary, JournalPanel, PlayersPanel } from '../game/InfoPanels';
import { GmPanel } from '../game/GmPanel';
import { SettingsForm } from '../game/SettingsForm';
import { DangerModal, PingDetailModal, TagContestModal, VideoRecorderModal, VoiceModal } from '../game/Modals';
import { useVoiceChat } from '../game/useVoice';
import { acquireCameraStream, cameraErrorMessage, newStreamId, startChunkedStream, stopStreamTracks, type ChunkStreamer } from '../lib/camera';
import { api, getApiToken, getServerUrl } from '../lib/api';
import { getSocket, socketAck } from '../lib/socket';
import { useGeolocation, useCompass } from '../lib/geo';
import { formatClock, formatDuration, useTick } from '../lib/format';
import { playDangerSound, playHeartbeat, playTauntSound, playTagSound, vibrate } from '../lib/sound';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';
import { useAuth } from '../store/auth';
import type { GameState, GeoFix, IncomingStream, Ping, StreamKind, Taunt } from '../lib/types';

interface GameScreenProps {
  gameId: string;
  initialState?: GameState | null;
  onExit: () => void;
}

interface TauntFloat extends Taunt { left: number; delay: number }

const CACHE_PREFIX = 'mh_game_cache_';
const TABS_ICON: Record<GameTab, React.ReactNode> = {
  partie: <Gamepad2 size={18} />, chat: <MessageCircle size={18} />, joueurs: <Users size={18} />,
  journal: <ScrollText size={18} />, gm: <Crown size={18} />, reglages: <Settings2 size={18} />,
};
const TABS_LABEL: Record<GameTab, string> = {
  partie: 'Partie', chat: 'Chat', joueurs: 'Joueurs', journal: 'Journal', gm: 'GM', reglages: 'Réglages',
};

function loadCache(gameId: string): GameState | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + gameId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.id === gameId ? parsed as GameState : null;
  } catch { return null; }
}

function saveCache(state: GameState) {
  try {
    const trimmed: GameState = {
      ...state,
      trails: state.phase === 'ended' ? state.trails : (state.trails[state.me.id] ? { [state.me.id]: state.trails[state.me.id] } : {}),
      pings: state.pings.slice(-25),
      events: state.events.slice(-30),
      boosts: state.boosts.slice(-12),
      players: state.players,
    };
    localStorage.setItem(CACHE_PREFIX + state.id, JSON.stringify(trimmed));
  } catch { /* quota exceeded or private mode: ignore */ }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = () => setMatches(mq.matches);
    handler();
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);
  return matches;
}

function CompassWidget({ myHeading, enabled, onHide }: { myHeading: number | null; enabled: boolean; onHide: () => void }) {
  const compass = useCompass(enabled);
  const heading = compass.heading ?? myHeading ?? 0;
  const hasHeading = compass.heading != null || myHeading != null;
  if (!enabled) return null;
  return (
    <div className="compass-widget" title={compass.needsPermission ? 'Active la boussole' : 'Boussole'}>
      <div className="compass-dial">
        <div className="compass-rose" style={{ transform: `rotate(${-heading}deg)` }}>
          <span className="c-n">N</span><span className="c-e">E</span><span className="c-s">S</span><span className="c-o">O</span>
          <i className="c-tick t1" /><i className="c-tick t2" /><i className="c-tick t3" /><i className="c-tick t4" />
        </div>
        <span className="compass-arrow" />
        {compass.needsPermission ? (
          <button type="button" className="compass-perm" onClick={() => compass.requestPermission()}>Activer</button>
        ) : (
          <span className="compass-deg mono">{hasHeading ? `${Math.round(heading)}°` : '--°'}</span>
        )}
      </div>
      <button type="button" className="compass-close" onClick={onHide} aria-label="Masquer la boussole"><X size={11} /></button>
    </div>
  );
}

function SettingsTab() {
  const ctx = useGame();
  const { state, updateSettings, pickMode, setPickMode, myFix } = ctx;
  return (
    <div className="settings-tab">
      <div className="eyebrow accent">// Réglages en direct</div>
      <p className="tiny muted mt-4 mb-12">Les modifications s’appliquent immédiatement à la manche en cours. Les timers de ping et de boosts sont ajustés automatiquement.</p>
      <SettingsForm settings={state.settings} onChange={(patch) => { updateSettings(patch).catch((err) => toast(err.message, 'danger')); }} myFix={myFix} pickMode={pickMode} setPickMode={setPickMode} myId={state.me.id} />
    </div>
  );
}


export default function GameScreen({ gameId, initialState, onExit }: GameScreenProps) {
  const user = useAuth((s) => s.user);
  const theme = usePrefs((s) => s.theme);
  const toggleTheme = usePrefs((s) => s.toggleTheme);
  const prefs = usePrefs();
  const isMobile = useMediaQuery('(max-width: 1024px)');
  const isNarrow = useMediaQuery('(max-width: 420px)');

  const [state, setState] = useState<GameState | null>(() => initialState ?? loadCache(gameId));
  const [socket, setSocket] = useState<Socket | null>(null);
  const [online, setOnline] = useState<boolean>(() => { try { return getSocket().connected; } catch { return false; } });
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [heartbeat, setHeartbeat] = useState<{ meters: number | null; intensity: number }>({ meters: null, intensity: 0 });
  const [mobileTab, setMobileTab] = useState<GameTab>('partie');
  const [rightTab, setRightTab] = useState<GameTab>('chat');
  const [pickMode, setPickMode] = useState<PickMode>(null);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [compassVisible, setCompassVisible] = useState(() => { try { return localStorage.getItem('mh_compass_on') !== '0'; } catch { return true; } });
  const [focusSignal, setFocusSignal] = useState(0);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [dangerModal, setDangerModal] = useState<'danger' | 'injury' | null>(null);
  const [pingDetail, setPingDetail] = useState<Ping | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [taunts, setTaunts] = useState<TauntFloat[]>([]);
  const [streams, setStreams] = useState<Record<string, IncomingStream>>({});
  const [streamTick, setStreamTick] = useState(0);
  const [mediaShareState, setMediaShareState] = useState<{ status: 'idle' | 'starting' | 'sharing' | 'error'; kind: StreamKind | null; error: string | null; previewStream: MediaStream | null }>({ status: 'idle', kind: null, error: null, previewStream: null });
  const [simLoc, setSimLoc] = useState<GeoFix | null>(null);

  const stateRef = useRef<GameState | null>(state);
  stateRef.current = state;
  const socketRef = useRef<Socket | null>(null);
  const joinedRef = useRef(false);
  const joiningRef = useRef(false);
  const clockOffsetRef = useRef(0);
  const chunksRef = useRef<Map<string, StreamChunk[]>>(new Map());
  const shareRef = useRef<{ stream: MediaStream; streamer: ChunkStreamer; streamId: string; kind: StreamKind } | null>(null);
  const emergencyAttemptedRef = useRef<string | null>(null);
  const rightTabTouchedRef = useRef(false);
  const prevPhaseRef = useRef(state?.phase);
  const myFixRef = useRef<GeoFix | null>(null);
  const leftRef = useRef<HTMLElement | null>(null);
  const rightRef = useRef<HTMLDivElement | null>(null);
  const mobilePanelRef = useRef<HTMLDivElement | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Tick every 500ms for timers.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  const serverNow = now + clockOffsetRef.current;
  const voice = useVoiceChat(socket, user?.id || '', state?.voiceMembers || [], !!state && state.phase !== 'ended');

  // Geolocation (real or simulated).
  const refAlt = state?.settings.referenceAltitudeMeters ?? 0;
  const { fix: gpsFix, status: geoStatus, error: geoError } = useGeolocation(true, prefs.simulator, null);
  useEffect(() => {
    if (!prefs.simulator || simLoc) return;
    try {
      const saved = JSON.parse(localStorage.getItem('mh_sim_loc') || 'null');
      if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) { setSimLoc({ ...saved, accuracy: 6, altitude: saved.altitude ?? refAlt + 2, heading: 0, speed: null, ts: Date.now(), source: 'sim' }); return; }
    } catch { /* ignore */ }
    const center = stateRef.current?.settings.hub || { lat: 48.8566, lng: 2.3522 };
    setSimLoc({ lat: center.lat + 0.0002, lng: center.lng + 0.0002, accuracy: 6, altitude: (stateRef.current?.settings.referenceAltitudeMeters ?? 0) + 2, heading: 0, speed: null, ts: Date.now(), source: 'sim' });
  }, [prefs.simulator, simLoc, refAlt]);

  const myFix: GeoFix | null = useMemo(() => {
    if (prefs.simulator) return simLoc ? { ...simLoc, source: 'sim' } : null;
    return gpsFix;
  }, [prefs.simulator, simLoc, gpsFix]);
  myFixRef.current = myFix;

  // Persist simulator position.
  useEffect(() => {
    if (simLoc && prefs.simulator) {
      try { localStorage.setItem('mh_sim_loc', JSON.stringify({ lat: simLoc.lat, lng: simLoc.lng, altitude: simLoc.altitude })); } catch { /* ignore */ }
    }
  }, [simLoc, prefs.simulator]);

  // Sim Mode pick handling.
  useEffect(() => {
    const phase = state?.phase;
    if (!phase) return;
    if (phase === 'lobby') {
      setPickMode((prev) => (prev === 'sim' ? null : prev));
    } else if (prefs.simulator && phase !== 'ended') {
      setPickMode((prev) => prev ?? 'sim');
    } else if (!prefs.simulator) {
      setPickMode((prev) => (prev === 'sim' ? null : prev));
    }
  }, [prefs.simulator, state?.phase]);

  // Reset scroll positions when switching phase or tab so summaries/banners are always visible.
  useEffect(() => {
    leftRef.current?.scrollTo({ top: 0 });
    rightRef.current?.scrollTo({ top: 0 });
    mobilePanelRef.current?.scrollTo({ top: 0 });
  }, [state?.phase]);
  useEffect(() => { mobilePanelRef.current?.scrollTo({ top: 0 }); }, [mobileTab]);
  useEffect(() => { rightRef.current?.scrollTo({ top: 0 }); }, [rightTab]);

  // Clear transient state on phase change.
  useEffect(() => {
    const phase = state?.phase;
    if (phase && prevPhaseRef.current !== phase) {
      const prev = prevPhaseRef.current;
      prevPhaseRef.current = phase;
      setHeartbeat({ meters: null, intensity: 0 });
      if (phase === 'ended') { setMobileTab('partie'); setMapExpanded(false); }
      if (phase === 'active' || phase === 'hiding') {
        if (prev === 'lobby' || prev === 'ended') {
          setMobileTab('partie');
          setRightTab(stateRef.current?.me.canManage ? 'gm' : 'chat');
        }
        playTagSound();
      }
      if (phase === 'lobby') { setPickMode(null); setRightTab('chat'); rightTabTouchedRef.current = false; }
    }
  }, [state?.phase]);

  // Media share (live or emergency camera stream to GM).
  const stopShare = useCallback(() => {
    const sh = shareRef.current;
    if (!sh) return;
    shareRef.current = null;
    try { sh.streamer.stop(); } catch { /* ignore */ }
    const s = socketRef.current;
    if (s?.connected) { try { s.emit('stream:end', { streamId: sh.streamId, kind: sh.kind }); } catch { /* ignore */ } }
    stopStreamTracks(sh.stream);
    setMediaShareState({ status: 'idle', kind: null, error: null, previewStream: null });
  }, []);

  const startShare = useCallback(async (kind: StreamKind) => {
    if (shareRef.current) {
      if (shareRef.current.kind === kind) return;
      stopShare();
    }
    setMediaShareState({ status: 'starting', kind, error: null, previewStream: null });
    try {
      const stream = await acquireCameraStream({ width: 480, height: 360 });
      const s = socketRef.current;
      if (!s || !s.connected) { stopStreamTracks(stream); throw new Error('Hors-ligne : impossible de diffuser la caméra.'); }
      if (kind === 'emergency' && stateRef.current?.danger == null) { stopStreamTracks(stream); setMediaShareState({ status: 'idle', kind: null, error: null, previewStream: null }); return; }
      const streamId = newStreamId();
      let seq = 0;
      const streamer = startChunkedStream(stream, (blob) => {
        blob.arrayBuffer().then((buf) => {
          const sock = socketRef.current;
          if (sock?.connected) sock.emit('stream:chunk', { streamId, kind, seq: seq++, mime: blob.type.split(';')[0] || 'video/webm', data: buf });
        }).catch(() => {});
      }, 2200);
      shareRef.current = { stream, streamer, streamId, kind };
      setMediaShareState({ status: 'sharing', kind, error: null, previewStream: stream });
      toast(kind === 'emergency' ? 'Caméra d’urgence active — flux envoyé au GM.' : 'Flux GM en direct activé.', 'success');
    } catch (err: any) {
      const msg = err?.message?.startsWith('Hors-ligne') ? err.message : cameraErrorMessage(err);
      setMediaShareState({ status: 'error', kind: null, error: msg, previewStream: null });
      toast(msg, 'danger');
    }
  }, [stopShare]);

  // Cleanup camera on unmount.
  useEffect(() => () => { stopShare(); }, [stopShare]);

  // Auto emergency camera + stop when emergency ends or game ends.
  useEffect(() => {
    const danger = state?.danger;
    if (!state) return;
    if (shareRef.current?.kind === 'emergency' && (!danger || state.phase !== 'paused_danger')) {
      stopShare();
    }
    if (state.phase === 'ended' && shareRef.current) stopShare();
    if (!danger || !danger.videoRequested || state.phase !== 'paused_danger' || !state.settings.emergencyVideo) return;
    if (state.me.role === 'gm') return;
    if (!prefs.autoStream) return;
    if (shareRef.current) return; // already streaming (live or emergency)
    if (emergencyAttemptedRef.current === danger.id) return;
    emergencyAttemptedRef.current = danger.id;
    startShare('emergency');
  }, [state?.danger?.id, state?.phase, state?.me.role, state?.settings.emergencyVideo, prefs.autoStream, startShare, stopShare]);

  // Socket lifecycle and listeners.
  useEffect(() => {
    let s: Socket;
    try { s = getSocket(); } catch (err: any) { setFatalError(err?.message || 'Connexion impossible.'); return; }
    socketRef.current = s;
    setSocket(s);
    let cancelled = false;
    setOnline(s.connected);

    async function joinNow() {
      if (joiningRef.current || cancelled) return;
      joiningRef.current = true;
      try {
        const ack = await socketAck<{ state: GameState }>('game:join', { gameId });
        if (cancelled) return;
        joinedRef.current = true;
        setState(ack.state);
        setFatalError(null);
        const fix = myFixRef.current;
        if (fix) s.emit('location:update', { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, altitude: fix.altitude, heading: fix.heading, speed: fix.speed });
        const mgr = ack.state.me.canManage;
        if (!rightTabTouchedRef.current && ack.state.phase !== 'lobby') setRightTab(mgr ? 'gm' : 'chat');
      } catch (err: any) {
        if (cancelled) return;
        const msg = err?.message || 'Impossible de rejoindre la partie.';
        if (!stateRef.current) setFatalError(msg);
        else toast(msg, 'warning');
      } finally { joiningRef.current = false; }
    }

    const onConnect = () => { if (cancelled) return; setOnline(true); joinNow(); };
    const onDisconnect = () => { if (cancelled) return; setOnline(false); joinedRef.current = false; };
    const onConnectError = (err: Error) => { if (cancelled) return; setOnline(false); if (!joinedRef.current && !stateRef.current) { /* token issues handled below */ } };
    const onState = (next: GameState) => {
      if (cancelled || !next || next.id !== gameId) return;
      joinedRef.current = true;
      setState(next);
      setFatalError(null);
    };
    const onNotice = (n: { message: string; tone?: string }) => {
      if (cancelled || !n?.message) return;
      const tone = ['info', 'success', 'warning', 'danger'].includes(n.tone || '') ? n.tone as any : 'info';
      toast(n.message, tone);
      if (tone === 'warning' || tone === 'danger') vibrate([50, 40, 50]);
    };
    const onProximity = (p: { meters: number | null; intensity: number }) => {
      if (cancelled) return;
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'active' || cur.me.role !== 'hider') return;
      setHeartbeat({ meters: p.meters, intensity: p.intensity || 0 });
      if ((p.intensity || 0) > 0) playHeartbeat(p.intensity);
    };
    const onTaunt = (t: Taunt) => {
      if (cancelled || !t?.id) return;
      const item: TauntFloat = { ...t, left: 18 + Math.random() * 62, delay: Math.random() * 180 };
      setTaunts((prev) => [...prev.slice(-5), item]);
      playTauntSound(t.emoji);
      window.setTimeout(() => { if (!cancelled) setTaunts((prev) => prev.filter((x) => x.id !== item.id)); }, 2800);
    };
    const onKicked = (p: { reason?: string }) => {
      if (cancelled) return;
      toast(p?.reason || 'Tu as été retiré du salon.', 'warning');
      try { s.emit('game:leave', {}); } catch { /* ignore */ }
      onExit();
    };
    const onStreamChunk = (p: any) => {
      if (cancelled || !p || !p.streamId) return;
      const key = `${p.fromUserId}:${p.streamId}`;
      const seq = Number(p.seq) || 0;
      const existing = chunksRef.current.get(key) || [];
      if (!existing.some((c) => c.seq === seq)) {
        try {
          const blob = new Blob([p.data], { type: p.mime || 'video/webm' });
          existing.push({ seq, blob, ts: p.ts || Date.now() });
          if (existing.length > 8) existing.splice(0, existing.length - 8);
          chunksRef.current.set(key, existing);
        } catch { /* ignore */ }
      }
      setStreams((prev) => {
        const next: Record<string, IncomingStream> = { ...prev };
        for (const [k, v] of Object.entries(next)) {
          if (v.fromUserId === p.fromUserId && v.streamId !== p.streamId && (v.active || v.lastAt > 0)) next[k] = { ...v, active: false, lastAt: 0 };
        }
        next[key] = {
          fromUserId: p.fromUserId, fromName: p.fromName || 'Joueur', fromEmoji: p.fromEmoji || '🎥', fromColor: p.fromColor || '#ff5a1f',
          fromAvatarUrl: p.fromAvatarUrl || null, fromGravatarHash: p.fromGravatarHash || null,
          streamId: p.streamId, kind: p.kind === 'emergency' ? 'emergency' : 'live', mime: p.mime || 'video/webm',
          lastSeq: seq, lastAt: p.ts || Date.now(), active: true,
        };
        return next;
      });
      setStreamTick((v) => v + 1);
    };
    const onStreamEnd = (p: any) => {
      if (cancelled || !p?.streamId) return;
      const key = `${p.fromUserId}:${p.streamId}`;
      setStreams((prev) => prev[key] ? { ...prev, [key]: { ...prev[key], active: false } } : prev);
    };
    const onDangerVideo = () => { /* state.danger drives auto camera; play alert sound */ playDangerSound(); vibrate([120, 60, 120]); };
    const onVideoRequested = (p: { targetUserId?: string | null }) => {
      if (cancelled) return;
      if (p?.targetUserId && p.targetUserId !== user?.id) return;
      const cur = stateRef.current;
      if (!cur || cur.me.role === 'gm') return;
      if (shareRef.current) return;
      if (prefsRef.current.autoStream) startShare('live');
    };
    const onEmergencyEnd = () => { if (shareRef.current?.kind === 'emergency') stopShare(); };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onConnectError);
    s.on('game:state', onState);
    s.on('notice', onNotice);
    s.on('proximity', onProximity);
    s.on('taunt:new', onTaunt);
    s.on('game:kicked', onKicked);
    s.on('stream:chunk', onStreamChunk);
    s.on('stream:end', onStreamEnd);
    s.on('emergency:video-request', onDangerVideo);
    s.on('emergency:end', onEmergencyEnd);
    s.on('video:requested', onVideoRequested);

    if (s.connected) joinNow();

    return () => {
      cancelled = true;
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onConnectError);
      s.off('game:state', onState);
      s.off('notice', onNotice);
      s.off('proximity', onProximity);
      s.off('taunt:new', onTaunt);
      s.off('game:kicked', onKicked);
      s.off('stream:chunk', onStreamChunk);
      s.off('stream:end', onStreamEnd);
      s.off('emergency:video-request', onDangerVideo);
      s.off('emergency:end', onEmergencyEnd);
      s.off('video:requested', onVideoRequested);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  // Keep clock offset and offline cache in sync with server state.
  useEffect(() => {
    if (!state) return;
    clockOffsetRef.current = state.serverNow - Date.now();
    saveCache(state);
  }, [state]);

  // Reset heartbeat if not relevant.
  useEffect(() => {
    if (state && (state.phase !== 'active' || state.me.role !== 'hider')) setHeartbeat({ meters: null, intensity: 0 });
  }, [state?.phase, state?.me.role]);

  // Ensure right/mobile tab stays valid for current permissions.
  const canManage = !!state?.me.canManage;
  const isLobby = state?.phase === 'lobby';
  const tabList: GameTab[] = useMemo(() => {
    if (isLobby) return ['partie', 'chat', 'joueurs', 'journal'];
    return canManage ? ['partie', 'chat', 'joueurs', 'journal', 'gm', 'reglages'] : ['partie', 'chat', 'joueurs', 'journal'];
  }, [isLobby, canManage]);
  useEffect(() => {
    if (!rightTabTouchedRef.current && canManage && rightTab === 'chat') setRightTab('gm');
  }, [canManage, rightTab]);
  useEffect(() => {
    if (!tabList.includes(rightTab)) setRightTab('chat');
    if (!tabList.includes(mobileTab)) setMobileTab('partie');
  }, [tabList, rightTab, mobileTab]);

  // Send GPS updates to server when joined.
  useEffect(() => {
    const s = socketRef.current;
    if (!s || !s.connected || !joinedRef.current || !myFix) return;
    s.emit('location:update', { lat: myFix.lat, lng: myFix.lng, accuracy: myFix.accuracy, altitude: myFix.altitude, heading: myFix.heading, speed: myFix.speed });
  }, [myFix?.lat, myFix?.lng, myFix?.ts, online, joinedRef.current]);

  // Actions.
  const act = useCallback(async <T = any,>(event: string, payload: unknown = {}): Promise<T> => {
    return socketAck<T>(event, payload);
  }, []);

  const updateSettings = useCallback(async (patch: Record<string, unknown>) => {
    await socketAck('lobby:updateSettings', { settings: patch });
  }, []);

  const openTab = useCallback((tab: GameTab) => {
    if (tab === 'gm' || tab === 'reglages') rightTabTouchedRef.current = true;
    setMobileTab(tab);
    if (tab !== 'partie') { setRightTab(tab); rightTabTouchedRef.current = true; }
    setMapExpanded(false);
  }, []);

  const openRecorder = useCallback(() => {
    if (shareRef.current) stopShare();
    setRecorderOpen(true);
  }, [stopShare]);

  const openDangerModal = useCallback((kind: 'danger' | 'injury') => setDangerModal(kind), []);

  const handleMapPick = useCallback((lat: number, lng: number) => {
    const cur = stateRef.current;
    if (!cur) return;
    if (pickMode === 'hub') {
      updateSettings({ hub: { lat, lng, label: cur.settings.hub.label || 'Hub de départ' } }).then(() => { setPickMode(null); toast('Hub déplacé.', 'success'); }).catch((err) => toast(err.message, 'danger'));
    } else if (pickMode === 'meeting') {
      updateSettings({ meetingPoint: { lat, lng, label: 'Point de rassemblement' } }).then(() => { setPickMode(null); toast('Point de rassemblement déplacé.', 'success'); }).catch((err) => toast(err.message, 'danger'));
    } else if (pickMode === 'sim' && prefsRef.current.simulator) {
      setSimLoc({ lat, lng, accuracy: 6, altitude: (cur.settings.referenceAltitudeMeters ?? 0) + 2, heading: null, speed: null, ts: Date.now(), source: 'sim' });
    }
  }, [pickMode, updateSettings]);

  const handleExit = useCallback(async () => {
    try {
      if (socketRef.current?.connected) await socketAck('game:leave', {}).catch(() => {});
    } catch { /* ignore */ }
    stopShare();
    onExit();
  }, [onExit, stopShare]);

  const toggleCompass = useCallback(() => {
    setCompassVisible((v) => { const n = !v; try { localStorage.setItem('mh_compass_on', n ? '1' : '0'); } catch { /* ignore */ } return n; });
  }, []);

  const getChunks = useCallback((key: string) => chunksRef.current.get(key) || [], []);

  // Fatal / loading states.
  if (!state) {
    return (
      <div className="game-fatal">
        {fatalError ? (
          <div className="card cut center">
            <div className="eyebrow accent">// Partie inaccessible</div>
            <h2 className="mt-8">Impossible de rejoindre</h2>
            <p className="muted small mt-8">{fatalError}</p>
            <button type="button" className="btn btn-primary mt-16" onClick={onExit}><ChevronLeft size={17} /> Retour à l’accueil</button>
          </div>
        ) : (
          <div className="center col gap-12"><Spinner large /><span className="muted">Connexion à la partie…</span><button type="button" className="btn btn-ghost btn-sm" onClick={onExit}>Annuler</button></div>
        )}
      </div>
    );
  }

  const me = state.me;
  const phase = state.phase;
  const elapsed = phase === 'ended'
    ? (state.elapsedMs || 0)
    : state.startedAt
      ? Math.max(0, (phase === 'paused_danger' && state.pauseStartedAt ? state.pauseStartedAt : serverNow) - state.startedAt - state.totalPausedMs)
      : 0;
  const topLabel = phase === 'lobby' ? 'Salon' : phase === 'hiding' ? 'Cachette' : phase === 'active' ? 'Chasse' : phase === 'paused_danger' ? 'Pause' : 'Terminé';
  const topClock = phase === 'lobby' ? null : phase === 'hiding' && state.hideEndsAt ? formatClock(Math.max(0, state.hideEndsAt - serverNow)) : phase === 'ended' ? formatDuration(elapsed) : formatClock(elapsed);
  const remainingMs = phase === 'active' && state.settings.timeLimitMin > 0 && state.startedAt
    ? (state.settings.hideDurationSec + state.settings.timeLimitMin * 60) * 1000 - elapsed : null;
  const showSOS = phase === 'active' || phase === 'hiding';
  const connected = online && !fatalError;
  const heartbeatActive = heartbeat.intensity > 0 && phase === 'active' && me.role === 'hider';
  const mapUi = (
    <>
      <div className="map-ui-topright">
        {compassVisible ? <CompassWidget myHeading={myFix?.heading ?? null} enabled={compassVisible} onHide={toggleCompass} /> : (
          <button type="button" className="map-ui-btn" onClick={toggleCompass} title="Afficher la boussole" aria-label="Afficher la boussole"><CompassIcon size={18} /></button>
        )}
        <div className="row gap-6">
          <button type="button" className="map-ui-btn" onClick={() => setFocusSignal((v) => v + 1)} title="Recentrer sur la zone de jeu" aria-label="Recentrer la carte"><Navigation size={17} /></button>
          {isMobile && (
            <button type="button" className="map-ui-btn" onClick={() => setMapExpanded((v) => !v)} title={mapExpanded ? 'Réduire la carte' : 'Agrandir la carte'} aria-label={mapExpanded ? 'Réduire la carte' : 'Agrandir la carte'}>
              {mapExpanded ? <Minimize2 size={17} /> : <Expand size={17} />}
            </button>
          )}
        </div>
      </div>
      {pickMode && pickMode !== 'sim' && (
        <div className="map-pick-hint"><Flag size={14} /> {pickMode === 'hub' ? 'Clique sur la carte pour placer le hub' : 'Clique sur la carte pour placer le rassemblement'}</div>
      )}
      {pickMode === 'sim' && isMobile && <div className="map-pick-hint sim"><Gamepad2 size={14} /> GPS simulé : touche la carte pour te déplacer</div>}
      {!prefs.simulator && geoError && (
        <div className="map-alert"><ShieldAlert size={14} /><span>{geoError}</span></div>
      )}
      {prefs.simulator && <div className="map-alert sim"><Gamepad2 size={14} /><span>GPS simulé — clique sur la carte pour bouger.</span></div>}
    </>
  );

  function renderPanel(tab: GameTab) {
    switch (tab) {
      case 'partie':
        return phase === 'lobby' ? <LobbyPanel /> : phase === 'ended' ? <EndedSummary /> : <ActionPanel />;
      case 'chat':
        return <ChatPanel gameId={state!.id} channels={state!.availableChannels} socket={socket} myId={me.id} online={online} />;
      case 'joueurs':
        return <PlayersPanel />;
      case 'journal':
        return <JournalPanel />;
      case 'gm':
        return <GmPanel />;
      case 'reglages':
        return me.canManage ? <SettingsTab /> : <div className="small muted">Réservé au GM.</div>;
      default:
        return null;
    }
  }

  const ctxValue: GameContextValue = {
    state, now, serverNow, online, socket, myFix, pickMode, setPickMode, updateSettings, act, openRecorder, openDangerModal,
    openTab, heartbeat, openVoice: () => setVoiceOpen(true), voice, mediaShare: { ...mediaShareState, start: startShare, stop: stopShare }, streams, streamTick, getChunks,
  };

  const topbar = (
    <header className="game-topbar">
      <div className="game-topbar-left">
        <button type="button" className="icon-btn" onClick={() => setExitOpen(true)} aria-label="Quitter la partie" data-testid="exit-game-btn"><ChevronLeft size={21} /></button>
        <div className="game-title-block">
          <span className="game-title truncate">{state.name}</span>
          <div className="row gap-6">
            <span className="pill mono" style={{ padding: '2px 7px' }} data-testid="game-code">{state.code}</span>
            {!isMobile && <CopyButton text={state.code} compact label="Copier le code" />}
            <span className="tiny muted hide-mobile">· {state.players.length} joueurs</span>
          </div>
        </div>
      </div>
      <div className={`game-phase-chip phase-${phase}`}>
        {phase === 'paused_danger' && <ShieldAlert size={15} />}
        {phase === 'active' && <Radio size={15} />}
        <span className="phase-label">{topLabel}</span>
        {topClock && <span className="mono phase-clock" data-testid="phase-clock">{topClock}</span>}
        {remainingMs != null && remainingMs >= 0 && remainingMs < 3600000 && <span className="tiny mono phase-remain">reste {formatClock(remainingMs)}</span>}
      </div>
      <div className="game-topbar-right">
        {heartbeatActive && (
          <span className="heartbeat-top" data-testid="heartbeat-top" style={{ animationDuration: `${Math.max(0.45, 1.1 - heartbeat.intensity * 0.6)}s` }}>
            <Heart size={16} fill="currentColor" /><span className="mono hide-mobile">{heartbeat.meters != null ? `~${heartbeat.meters} m` : ''}</span>
          </span>
        )}
        <button type="button" className={`icon-btn voice-btn ${voice.joined ? 'on' : ''}`} onClick={() => setVoiceOpen(true)} title={voice.joined ? 'Voice chat (connecté)' : 'Voice chat'} aria-label="Ouvrir le voice chat" data-testid="voice-btn">
          {voice.joined && voice.muted ? <MicOff size={18} /> : <Mic size={18} />}{voice.joined && <span className="voice-dot" />}
        </button>
        <RoleBadge role={me.role} />
        {showSOS && (
          <button type="button" className="icon-btn sos-btn" onClick={() => setDangerModal('danger')} title="Danger / pause" aria-label="Danger, mettre le jeu en pause" data-testid="sos-btn"><ShieldAlert size={19} /></button>
        )}
        <button type="button" className="icon-btn hide-mobile" onClick={toggleTheme} title="Mode nuit" aria-label="Basculer le mode nuit">
          {theme === 'night' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </header>
  );

  const overlays = (
    <>
      <div className="taunt-layer" aria-hidden="true">
        {taunts.map((t) => (
          <span key={t.id} className="taunt-float" style={{ left: `${t.left}%`, animationDelay: `${t.delay}ms` }}>
            <span className="taunt-emoji">{t.emoji}</span><em>{t.name}</em>
          </span>
        ))}
      </div>
      <DangerModal kind={dangerModal} onClose={() => setDangerModal(null)} />
      <PingDetailModal ping={pingDetail} onClose={() => setPingDetail(null)} />
      <VideoRecorderModal open={recorderOpen} onClose={() => setRecorderOpen(false)} />
      <VoiceModal open={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <TagContestModal />
      <Modal
        open={exitOpen}
        onClose={() => setExitOpen(false)}
        eyebrow="// Quitter"
        title={phase === 'lobby' ? 'Quitter le salon ?' : phase === 'ended' ? 'Retour à l’accueil' : 'Quitter la partie en cours ?'}
        size="narrow"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setExitOpen(false)}>Rester</button>
            <button type="button" className={`btn ${phase === 'lobby' || phase === 'ended' ? 'btn-primary' : 'btn-danger'}`} onClick={handleExit} data-testid="exit-confirm">
              <LogOut size={16} /> {phase === 'lobby' ? 'Quitter le salon' : phase === 'ended' ? 'Retour à l’accueil' : 'Quitter (déconnexion)'}
            </button>
          </>
        )}
      >
        <p className="small">
          {phase === 'lobby' ? 'Tu seras retiré du salon. Le code restera valable pour les autres.' : phase === 'ended' ? 'La partie est archivée dans ton historique.' : 'Tu restes inscrit dans la partie mais tu ne recevras plus les pings tant que tu n’auras pas rejoint à nouveau avec le code. Les autres joueurs te verront déconnecté.'}
        </p>
        {phase !== 'lobby' && phase !== 'ended' && <p className="field-hint mt-8">Astuce : pour revenir, entre le code <strong className="mono">{state.code}</strong> depuis l’accueil (même compte).</p>}
      </Modal>
    </>
  );

  if (isMobile) {
    const visibleTabs = tabList;
    return (
      <GameContext.Provider value={ctxValue}>
        <div className={`game-screen mobile-game ${mapExpanded ? 'map-expanded' : ''}`} data-testid="game-screen">
          {topbar}
          {!online && <div className="offline-banner"><WifiOff size={14} /> Hors-ligne — dernier état connu affiché. Reconnexion automatique…</div>}
          <div className="mobile-map">
            <MapView state={state} myFix={myFix} pickMode={pickMode} onPick={handleMapPick} onPingClick={setPingDetail} showTrails={prefs.showTrails} focusSignal={focusSignal} />
            {mapUi}
          </div>
          <div className="mobile-panel">
            <div className="mobile-tabs scroll-x" role="tablist" aria-label="Sections de la partie">
              {visibleTabs.map((t) => (
                <button key={t} type="button" role="tab" aria-selected={mobileTab === t} className={`mobile-tab ${mobileTab === t ? 'active' : ''}`} onClick={() => { setMobileTab(t); rightTabTouchedRef.current = true; }} data-testid={`gtab-${t}`}>
                  {TABS_ICON[t]}<span>{TABS_LABEL[t]}</span>
                </button>
              ))}
            </div>
            <div ref={mobilePanelRef} className="mobile-panel-content panel-scroll" data-testid={`gpanel-${mobileTab}`}>
              {!connected && <div className="offline-inline"><WifiOff size={14} /> Mode hors-ligne : actions désactivées jusqu’à la reconnexion.</div>}
              {renderPanel(mobileTab)}
            </div>
          </div>
          {overlays}
        </div>
      </GameContext.Provider>
    );
  }

  return (
    <GameContext.Provider value={ctxValue}>
      <div className={`game-screen desktop-game ${heartbeatActive ? 'heartbeat-on' : ''}`} data-testid="game-screen">
        {topbar}
        {!online && <div className="offline-banner"><WifiOff size={14} /> Hors-ligne — dernier état connu affiché. Reconnexion automatique…</div>}
        <div className="game-body">
          <aside ref={leftRef} className="game-left panel-scroll" data-testid="game-left">
            {!connected && <div className="offline-inline"><WifiOff size={14} /> Hors-ligne : actions désactivées.</div>}
            {renderPanel('partie')}
          </aside>
          <main className="game-map-wrap">
            <MapView state={state} myFix={myFix} pickMode={pickMode} onPick={handleMapPick} onPingClick={setPingDetail} showTrails={prefs.showTrails} focusSignal={focusSignal} />
            {mapUi}
          </main>
          <aside className="game-right" data-testid="game-right">
            <div className="right-tabs scroll-x" role="tablist" aria-label="Panneaux de partie">
              {tabList.filter((t) => t !== 'partie').map((t) => (
                <button key={t} type="button" role="tab" aria-selected={rightTab === t} className={`right-tab ${rightTab === t ? 'active' : ''}`} onClick={() => { setRightTab(t); rightTabTouchedRef.current = true; }} data-testid={`rtab-${t}`}>
                  {TABS_ICON[t]}<span>{TABS_LABEL[t]}</span>
                </button>
              ))}
            </div>
            <div ref={rightRef} className="right-content panel-scroll" data-testid={`rpanel-${rightTab}`}>
              {renderPanel(rightTab)}
            </div>
          </aside>
        </div>
        {overlays}
      </div>
    </GameContext.Provider>
  );
}
