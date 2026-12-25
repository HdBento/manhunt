import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Socket } from 'socket.io-client';
import {
  AlertTriangle, Check, ChevronLeft, ChevronRight, Clock, Compass as CompassIcon, Crown, Download, FastForward, Flag, Gamepad2,
  Layers, LogOut, MessageCircle, Mic, MicOff, Moon, Navigation, Pause, Play, Plus, Radio, ScrollText, Settings2,
  ShieldAlert, ShoppingBag, Smile, Sun, Tag as TagIcon, Trash2, Users, Volume2, WifiOff, X,
} from 'lucide-react';
import MapView, { type MapReactionPin, type PickMode } from '../components/MapView';
import { GameBottomSheet, type SheetSnap } from '../components/GameBottomSheet';
import { CustomEmoji, hasCustomEmoji } from '../components/CustomEmoji';
import { EmojiPicker } from '../components/EmojiPicker';
import { CopyButton, Modal, RoleBadge, Spinner } from '../components/ui';
import {
  GameProvider,
  useGame,
  useGameV2Runtime,
  type GameBaseContextValue,
  type GameTab,
  type StreamChunk,
} from '../game/context';
import { LobbyPanel } from '../game/LobbyPanel';
import { ActionPanel } from '../game/ActionPanel';
import { ShopPanel } from '../game/ShopPanel';
import { ChatPanel } from '../game/ChatPanel';
import { EndedSummary, JournalPanel, PlayersPanel } from '../game/InfoPanels';
import { GmPanel } from '../game/GmPanel';
import { SettingsForm } from '../game/SettingsForm';
import { DangerModal, PingDetailModal, TagContestModal, VideoRecorderModal, VoiceModal } from '../game/Modals';
import { CountdownOverlay } from '../game/CountdownOverlay';
import { HeartbeatMeter, HeartbeatVignette } from '../game/HeartbeatHud';
import { ZoneHud } from '../game/ZoneHud';
import { useVoiceChat } from '../game/useVoice';
import { acquireCameraStream, cameraErrorMessage, newStreamId, startChunkedStream, stopStreamTracks, type ChunkStreamer } from '../lib/camera';
import { formatClock, formatCoins, formatDuration, phaseLabel } from '../lib/format';
import { haversineMeters, useCompass, useGeolocation } from '../lib/geo';
import { getMapVisualMode } from '../lib/mapTiles';
import {
  clearOfflineTiles,
  downloadOfflineArea,
  estimateOfflineAreaTiles,
  getOfflineCacheStats,
  type OfflineCacheStats,
  type OfflineDownloadProgress,
} from '../lib/offlineMap';
import { getSocket, socketAck } from '../lib/socket';
import { playDangerSound, playTagSound, playTauntSound, vibrate } from '../lib/sound';
import type {
  GameState,
  GeoFix,
  HeartbeatLevel,
  IncomingStream,
  LootChest,
  Ping,
  Player,
  StreamKind,
  Taunt,
  VoiceChannel,
} from '../lib/types';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';

interface GameScreenProps {
  gameId: string;
  initialState?: GameState | null;
  onExit: () => void;
}

interface TauntFloat extends Taunt { left: number; delay: number }

const CACHE_PREFIX = 'mh_game_cache_';
const TABS_ICON: Record<GameTab, React.ReactNode> = {
  partie: <Gamepad2 size={17} />,
  boutique: <ShoppingBag size={17} />,
  chat: <MessageCircle size={17} />,
  joueurs: <Users size={17} />,
  journal: <ScrollText size={17} />,
  gm: <Crown size={17} />,
  reglages: <Settings2 size={17} />,
};
const TABS_LABEL: Record<GameTab, string> = {
  partie: 'Partie',
  boutique: 'Boutique',
  chat: 'Chat',
  joueurs: 'Joueurs',
  journal: 'Journal',
  gm: 'GM',
  reglages: 'Réglages',
};

const VOICE_CHANNEL_DOT: Record<VoiceChannel, string> = {
  global: '#4ade80',
  hiders: 'var(--hider)',
  seekers: 'var(--hunter)',
  squad: 'var(--squad)',
  gm: 'var(--gm)',
};

const PICK_HINTS: Record<Exclude<PickMode, null>, string> = {
  hub: 'Touche la carte pour placer le hub de départ',
  center: 'Touche la carte pour déplacer le centre de la zone',
  meeting: 'Touche la carte pour placer le point de rassemblement',
  zone: 'Touche la carte pour déplacer le centre de la zone active',
  chest: 'Touche la carte pour faire apparaître un coffre',
  decoy: 'Touche la carte (≤ 300 m) pour déployer ton leurre',
  marker: 'Touche la carte pour poser la balise tactique GM',
  sim: 'GPS simulé : touche la carte pour te déplacer',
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
  } catch { /* ignore */ }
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
    <div className="compass-widget" title={compass.needsPermission ? 'Activer la boussole' : 'Boussole'}>
      <div className={`compass-dial ${compass.needsPermission ? 'needs-perm' : ''}`}>
        <div className="compass-rose" style={{ transform: `rotate(${-heading}deg)` }}>
          <span className="c-n">N</span><span className="c-e">E</span><span className="c-s">S</span><span className="c-o">O</span>
          <i className="c-tick t1" /><i className="c-tick t2" /><i className="c-tick t3" /><i className="c-tick t4" />
        </div>
        <span className="compass-arrow" />
        {compass.needsPermission ? (
          <button type="button" className="compass-perm" onClick={() => compass.requestPermission()} aria-label="Activer la boussole">
            <CompassIcon size={13} />
            <span>Activer</span>
          </button>
        ) : (
          <span className="compass-deg mono">{hasHeading ? `${Math.round(heading)}°` : '--°'}</span>
        )}
      </div>
      <button type="button" className="compass-close" onClick={onHide} aria-label="Masquer la boussole"><X size={11} /></button>
    </div>
  );
}

function SettingsTab() {
  const { state, updateSettings, applyPreset, pickMode, setPickMode, myFix } = useGame();
  return (
    <div className="settings-tab">
      <div className="eyebrow accent">// Réglages en direct</div>
      <p className="tiny muted mt-4 mb-12">Les modifications s’appliquent immédiatement à la manche en cours.</p>
      <SettingsForm
        settings={state.settings}
        onChange={(patch) => { updateSettings(patch).catch((err) => toast(err.message, 'danger')); }}
        onApplyPreset={(presetId) => { applyPreset(presetId).catch((err) => toast(err.message, 'danger')); }}
        myFix={myFix}
        pickMode={pickMode}
        setPickMode={setPickMode}
        myId={state.me.id}
      />
    </div>
  );
}

export default function GameScreen({ gameId, initialState, onExit }: GameScreenProps) {
  const user = useAuth((s) => s.user);
  const prefs = usePrefs();
  const isMobile = useMediaQuery('(max-width: 1024px)');
  const isLandscape = useMediaQuery('(max-width: 1024px) and (max-height: 500px)');

  const [state, setState] = useState<GameState | null>(() => initialState ?? loadCache(gameId));
  const [socket, setSocket] = useState<Socket | null>(null);
  const [online, setOnline] = useState<boolean>(() => { try { return getSocket().connected; } catch { return false; } });
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [heartbeat, setHeartbeat] = useState<{ meters: number | null; intensity: number; level?: HeartbeatLevel; suppressedByGhost?: boolean }>({ meters: null, intensity: 0 });
  const [mobileTab, setMobileTab] = useState<GameTab>('partie');
  const [rightTab, setRightTab] = useState<GameTab>('chat');
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const [sheetVisibleH, setSheetVisibleH] = useState<number>(320);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [pickMode, setPickMode] = useState<PickMode>(null);
  const [compassVisible, setCompassVisible] = useState(() => { try { return localStorage.getItem('mh_compass_on') !== '0'; } catch { return true; } });
  const [focusSignal, setFocusSignal] = useState(0);
  const [focusSelfSignal, setFocusSelfSignal] = useState(0);
  const [recenterToggle, setRecenterToggle] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [dangerModal, setDangerModal] = useState<'danger' | 'injury' | null>(null);
  const [pingDetail, setPingDetail] = useState<Ping | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [tauntTrayOpen, setTauntTrayOpen] = useState(false);
  const [fullEmojiPickerOpen, setFullEmojiPickerOpen] = useState(false);
  const [taunts, setTaunts] = useState<TauntFloat[]>([]);
  const [mapReactions, setMapReactions] = useState<MapReactionPin[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [walletBump, setWalletBump] = useState(false);
  const [streams, setStreams] = useState<Record<string, IncomingStream>>({});
  const [streamTick, setStreamTick] = useState(0);
  const [mediaShareState, setMediaShareState] = useState<{ status: 'idle' | 'starting' | 'sharing' | 'error'; kind: StreamKind | null; error: string | null; previewStream: MediaStream | null }>({ status: 'idle', kind: null, error: null, previewStream: null });
  const [simLoc, setSimLoc] = useState<GeoFix | null>(null);
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const [offlineStats, setOfflineStats] = useState<OfflineCacheStats | null>(null);
  const [offlineProgress, setOfflineProgress] = useState<OfflineDownloadProgress | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);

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
  const voiceHoldTimerRef = useRef<number | null>(null);
  const voiceLongPressedRef = useRef(false);
  const activeTabRef = useRef<GameTab>(isMobile ? mobileTab : rightTab);
  activeTabRef.current = isMobile ? mobileTab : rightTab;

  // Tick every 500ms for clocks & effect countdown rings.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  const serverNow = now + clockOffsetRef.current;

  const act = useCallback(async <T = any,>(event: string, payload: unknown = {}): Promise<T> => {
    return socketAck<T>(event, payload);
  }, []);

  // Multi-room private WebRTC voice chat.
  const voice = useVoiceChat(
    socket,
    user?.id || '',
    state?.voiceMembers || [],
    !!state && state.phase !== 'ended',
    state?.voiceRooms,
    state?.availableVoiceChannels || state?.me?.voiceChannels || ['global'],
    Boolean(state?.me?.voiceMuted),
  );

  // V2 runtime: TTS queue, coin deltas, multi-level heartbeat audio/haptics cadence, GM/Shop/Squad actions.
  const v2 = useGameV2Runtime({
    socket,
    state,
    act,
    legacyHeartbeat: heartbeat,
    autoHeartbeatLoop: true,
  });

  // Trigger wallet bump when coin deltas arrive.
  useEffect(() => {
    if (!v2.coinDeltas.length) return;
    setWalletBump(true);
    const t = window.setTimeout(() => setWalletBump(false), 400);
    return () => window.clearTimeout(t);
  }, [v2.coinDeltas.length]);

  // Geolocation (real or simulated).
  const refAlt = state?.settings.referenceAltitudeMeters ?? 0;
  const { fix: gpsFix, error: geoError } = useGeolocation(true, prefs.simulator, null);
  useEffect(() => {
    if (!prefs.simulator || simLoc) return;
    try {
      const saved = JSON.parse(localStorage.getItem('mh_sim_loc') || 'null');
      if (saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
        setSimLoc({ ...saved, accuracy: 6, altitude: saved.altitude ?? refAlt + 2, heading: 0, speed: null, ts: Date.now(), source: 'sim' });
        return;
      }
    } catch { /* ignore */ }
    const center = stateRef.current?.settings.hub || { lat: 48.8566, lng: 2.3522 };
    setSimLoc({ lat: center.lat + 0.0002, lng: center.lng + 0.0002, accuracy: 6, altitude: (stateRef.current?.settings.referenceAltitudeMeters ?? 0) + 2, heading: 0, speed: null, ts: Date.now(), source: 'sim' });
  }, [prefs.simulator, simLoc, refAlt]);

  const myFix: GeoFix | null = useMemo(() => {
    if (prefs.simulator) return simLoc ? { ...simLoc, source: 'sim' } : null;
    return gpsFix;
  }, [prefs.simulator, simLoc, gpsFix]);
  myFixRef.current = myFix;

  useEffect(() => {
    if (simLoc && prefs.simulator) {
      try { localStorage.setItem('mh_sim_loc', JSON.stringify({ lat: simLoc.lat, lng: simLoc.lng, altitude: simLoc.altitude })); } catch { /* ignore */ }
    }
  }, [simLoc, prefs.simulator]);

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

  // Reset scroll & clear unread when viewing chat.
  useEffect(() => {
    leftRef.current?.scrollTo({ top: 0 });
    rightRef.current?.scrollTo({ top: 0 });
    mobilePanelRef.current?.scrollTo({ top: 0 });
  }, [state?.phase]);
  useEffect(() => {
    mobilePanelRef.current?.scrollTo({ top: 0 });
    if (mobileTab === 'chat') setUnreadChat(0);
  }, [mobileTab]);
  useEffect(() => {
    rightRef.current?.scrollTo({ top: 0 });
    if (rightTab === 'chat') setUnreadChat(0);
  }, [rightTab]);

  // Clear transient state on phase change.
  useEffect(() => {
    const phase = state?.phase;
    if (phase && prevPhaseRef.current !== phase) {
      const prev = prevPhaseRef.current;
      prevPhaseRef.current = phase;
      setHeartbeat({ meters: null, intensity: 0 });
      if (phase === 'ended') { setMobileTab('partie'); setSheetSnap('peek'); }
      if (phase === 'countdown') { setSheetSnap('collapsed'); }
      if (phase === 'active' || phase === 'hiding') {
        if (prev === 'lobby' || prev === 'ended' || prev === 'countdown') {
          setMobileTab('partie');
          setSheetSnap('peek');
          setRightTab(stateRef.current?.me.canManage ? 'gm' : 'chat');
        }
        if (prev !== 'countdown') playTagSound();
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

  useEffect(() => () => { stopShare(); }, [stopShare]);

  useEffect(() => () => {
    offlineAbortRef.current?.abort();
  }, []);

  const refreshOfflineStats = useCallback(() => {
    getOfflineCacheStats().then(setOfflineStats).catch(() => {});
  }, []);

  useEffect(() => {
    if (offlineModalOpen) refreshOfflineStats();
  }, [offlineModalOpen, refreshOfflineStats]);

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
    if (shareRef.current) return;
    if (emergencyAttemptedRef.current === danger.id) return;
    emergencyAttemptedRef.current = danger.id;
    startShare('emergency');
  }, [state?.danger?.id, state?.phase, state?.me.role, state?.settings.emergencyVideo, prefs.autoStream, startShare, stopShare]);

  // Socket lifecycle and core listeners.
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
    const onConnectError = () => { if (cancelled) return; setOnline(false); };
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
    // Note: Heartbeat audio/haptics loop is driven cleanly by useGameV2Runtime (NO playHeartbeat here to avoid double thumps!).
    const onProximity = (p: { meters: number | null; intensity: number; level?: HeartbeatLevel; suppressedByGhost?: boolean }) => {
      if (cancelled) return;
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'active' || cur.me.role !== 'hider') return;
      setHeartbeat({
        meters: p.meters,
        intensity: p.intensity || 0,
        level: p.level,
        suppressedByGhost: p.suppressedByGhost,
      });
    };
    const onChatNew = (msg: { gameId?: string; userId?: string }) => {
      if (cancelled || !msg || msg.gameId !== gameId) return;
      if (msg.userId === user?.id) return;
      if (activeTabRef.current !== 'chat') setUnreadChat((c) => c + 1);
    };
    const onTaunt = (t: Taunt) => {
      if (cancelled || !t?.id) return;
      const item: TauntFloat = { ...t, left: 16 + Math.random() * 64, delay: Math.random() * 140 };
      setTaunts((prev) => [...prev.slice(-5), item]);
      const sender = stateRef.current?.players.find((p) => p.id === t.userId);
      const pin: MapReactionPin = {
        id: t.id,
        userId: t.userId,
        lat: sender?.lat ?? null,
        lng: sender?.lng ?? null,
        emoji: t.emoji,
        createdAt: t.createdAt || Date.now(),
      };
      setMapReactions((prev) => [...prev.slice(-8), pin]);
      playTauntSound(t.emoji);
      window.setTimeout(() => {
        if (cancelled) return;
        setTaunts((prev) => prev.filter((x) => x.id !== item.id));
        setMapReactions((prev) => prev.filter((x) => x.id !== pin.id));
      }, 2800);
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
    const onDangerVideo = () => { playDangerSound(); vibrate([120, 60, 120]); };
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
    s.on('chat:new', onChatNew);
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
      s.off('chat:new', onChatNew);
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

  useEffect(() => {
    if (!state) return;
    clockOffsetRef.current = state.serverNow - Date.now();
    saveCache(state);
  }, [state]);

  useEffect(() => {
    if (state && (state.phase !== 'active' || state.me.role !== 'hider')) setHeartbeat({ meters: null, intensity: 0 });
  }, [state?.phase, state?.me.role]);

  // Tab visibility list.
  const canManage = !!state?.me.canManage;
  const isLobby = state?.phase === 'lobby';
  const shopVisible = Boolean(state?.settings.economyEnabled && state?.settings.shopEnabled && !isLobby);
  const tabList: GameTab[] = useMemo(() => {
    if (isLobby) return ['partie', 'chat', 'joueurs', 'journal'];
    const list: GameTab[] = ['partie'];
    if (shopVisible) list.push('boutique');
    list.push('chat', 'joueurs', 'journal');
    if (canManage) list.push('gm', 'reglages');
    return list;
  }, [isLobby, shopVisible, canManage]);

  useEffect(() => {
    if (!rightTabTouchedRef.current && canManage && rightTab === 'chat' && !isLobby) setRightTab('gm');
  }, [canManage, rightTab, isLobby]);
  useEffect(() => {
    if (!tabList.includes(rightTab) || rightTab === 'partie') {
      setRightTab(canManage && !isLobby ? 'gm' : 'chat');
    }
    if (!tabList.includes(mobileTab)) setMobileTab('partie');
  }, [tabList, rightTab, mobileTab, canManage, isLobby]);

  // Send GPS updates to server.
  useEffect(() => {
    const s = socketRef.current;
    if (!s || !s.connected || !joinedRef.current || !myFix) return;
    s.emit('location:update', { lat: myFix.lat, lng: myFix.lng, accuracy: myFix.accuracy, altitude: myFix.altitude, heading: myFix.heading, speed: myFix.speed });
  }, [myFix?.lat, myFix?.lng, myFix?.ts, online, joinedRef.current]);

  const updateSettings = useCallback(async (patch: Record<string, unknown>) => {
    await socketAck('lobby:updateSettings', { settings: patch });
  }, []);

  const openTab = useCallback((tab: GameTab) => {
    if (tab === 'gm' || tab === 'reglages' || tab === 'boutique') rightTabTouchedRef.current = true;
    setMobileTab(tab);
    if (isMobile) setSheetSnap((cur) => (cur === 'collapsed' ? 'peek' : cur));
    if (tab !== 'partie') {
      setRightTab(tab);
      setRightCollapsed(false);
      rightTabTouchedRef.current = true;
    } else {
      setLeftCollapsed(false);
    }
    if (tab === 'chat') setUnreadChat(0);
  }, [isMobile]);

  const openRecorder = useCallback(() => {
    if (shareRef.current) stopShare();
    setRecorderOpen(true);
  }, [stopShare]);

  const openDangerModal = useCallback((kind: 'danger' | 'injury') => setDangerModal(kind), []);

  const handleMapPick = useCallback((lat: number, lng: number) => {
    const cur = stateRef.current;
    if (!cur) return;
    if (pickMode === 'hub') {
      updateSettings({ hub: { lat, lng, label: cur.settings.hub.label || 'Hub de départ' } })
        .then(() => { setPickMode(null); toast('Hub déplacé.', 'success'); })
        .catch((err) => toast(err.message, 'danger'));
    } else if (pickMode === 'center') {
      updateSettings({ playArea: { ...cur.settings.playArea, centerLat: lat, centerLng: lng } })
        .then(() => { setPickMode(null); toast('Centre de zone déplacé.', 'success'); })
        .catch((err) => toast(err.message, 'danger'));
    } else if (pickMode === 'meeting') {
      updateSettings({ meetingPoint: { lat, lng, label: 'Point de rassemblement' } })
        .then(() => { setPickMode(null); toast('Point de rassemblement déplacé.', 'success'); })
        .catch((err) => toast(err.message, 'danger'));
    } else if (pickMode === 'zone') {
      v2.gm.moveZone(lat, lng)
        .then(() => { setPickMode(null); toast('Zone repositionnée.', 'success'); })
        .catch((err: any) => toast(err?.message || 'Déplacement refusé.', 'danger'));
    } else if (pickMode === 'chest') {
      v2.gm.spawnChest({ lat, lng })
        .then(() => { setPickMode(null); toast('📦 Coffre placé sur la carte !', 'success'); })
        .catch((err: any) => toast(err?.message || 'Impossible de placer le coffre.', 'danger'));
    } else if (pickMode === 'decoy') {
      const hasInvDecoy = cur.me.economy?.inventory?.some((i) => i.kind === 'decoy');
      const promise = hasInvDecoy
        ? v2.shop.activateBoost({ kind: 'decoy', lat, lng })
        : v2.shop.buyBoost('decoy', { activateNow: true, lat, lng });
      promise
        .then(() => { setPickMode(null); toast('🎭 Leurre déployé à cet endroit !', 'success'); })
        .catch((err: any) => toast(err?.message || 'Déploiement du leurre impossible.', 'danger'));
    } else if (pickMode === 'marker') {
      v2.gm.placeMarker({
        lat,
        lng,
        label: v2.markerDraft.label.trim() || undefined,
        kind: v2.markerDraft.kind,
        audience: v2.markerDraft.audience,
        ttlSec: v2.markerDraft.ttlSec,
      })
        .then(() => { setPickMode(null); toast('📍 Balise tactique posée sur la carte !', 'success'); })
        .catch((err: any) => toast(err?.message || 'Impossible de poser la balise.', 'danger'));
    } else if (pickMode === 'sim' && prefsRef.current.simulator) {
      setSimLoc({ lat, lng, accuracy: 6, altitude: (cur.settings.referenceAltitudeMeters ?? 0) + 2, heading: null, speed: null, ts: Date.now(), source: 'sim' });
    }
  }, [pickMode, updateSettings, v2.gm, v2.shop, v2.markerDraft]);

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

  const handleRecenter = useCallback(() => {
    if (myFix && !recenterToggle) {
      setFocusSelfSignal((v) => v + 1);
      setRecenterToggle(true);
    } else {
      setFocusSignal((v) => v + 1);
      setRecenterToggle(false);
    }
  }, [myFix, recenterToggle]);

  const handleQuickTaunt = useCallback((code: string) => {
    v2.sendTaunt(code, true)
      .then(() => {
        if (hasCustomEmoji(code)) prefs.pushRecentEmoji(code as any);
        setTauntTrayOpen(false);
        setFullEmojiPickerOpen(false);
      })
      .catch((err: any) => toast(err?.message || 'Taunt en recharge.', 'warning'));
  }, [v2, prefs]);

  const handleChestClick = useCallback((chest: LootChest) => {
    v2.shop.collectChest(chest.id).catch((err: any) => {
      toast(err?.message || 'Rapproche-toi du coffre pour l’ouvrir.', 'warning');
    });
  }, [v2.shop]);

  const handleTagPlayer = useCallback((p: Player) => {
    act('tag:attempt', { targetUserId: p.id })
      .then(() => toast(`🏷️ Tag envoyé sur ${p.displayName}.`, 'success'))
      .catch((err: any) => toast(err?.message || 'Tag impossible.', 'danger'));
  }, [act]);

  const handleForcePingPlayer = useCallback((p: Player) => {
    act('ping:force', { targetUserId: p.id })
      .then(() => toast(`📡 Ping forcé sur ${p.displayName}.`, 'success'))
      .catch((err: any) => toast(err?.message || 'Ping forcé impossible.', 'danger'));
  }, [act]);

  const handleRevivePlayer = useCallback((p: Player) => {
    v2.gm.revive(p.id, 10)
      .then(() => toast(`❤️ ${p.displayName} réanimé !`, 'success'))
      .catch((err: any) => toast(err?.message || 'Réanimation impossible.', 'danger'));
  }, [v2.gm]);

  // Voice thumb button: short tap opens VoiceModal, long press toggles mute directly!
  const onVoiceBtnDown = () => {
    voiceLongPressedRef.current = false;
    if (!voice.joined) return;
    voiceHoldTimerRef.current = window.setTimeout(() => {
      voiceLongPressedRef.current = true;
      voice.toggleMute();
      toast(voice.muted ? '🎙️ Micro réactivé.' : '🔇 Micro coupé.', 'info', 1600);
    }, 420);
  };
  const onVoiceBtnUp = () => {
    if (voiceHoldTimerRef.current) {
      window.clearTimeout(voiceHoldTimerRef.current);
      voiceHoldTimerRef.current = null;
    }
    if (!voiceLongPressedRef.current) setVoiceOpen(true);
  };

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
  const hidersCount = state.players.filter((p) => p.role === 'hider').length;
  const seekersCount = state.players.filter((p) => p.role === 'seeker').length;
  const elapsed = phase === 'ended'
    ? (state.elapsedMs || 0)
    : state.startedAt
      ? Math.max(0, (phase === 'paused_danger' && state.pauseStartedAt ? state.pauseStartedAt : serverNow) - state.startedAt - state.totalPausedMs)
      : 0;
  const topLabel = phaseLabel(phase);
  const topClock = phase === 'lobby'
    ? null
    : phase === 'countdown' && state.countdownEndsAt
      ? formatClock(Math.max(0, state.countdownEndsAt - serverNow))
      : phase === 'hiding' && state.hideEndsAt
        ? formatClock(Math.max(0, state.hideEndsAt - serverNow))
        : phase === 'ended'
          ? formatDuration(elapsed)
          : formatClock(elapsed);
  const remainingMs = phase === 'active'
    ? (state.matchEndsAt
      ? Math.max(0, state.matchEndsAt - serverNow)
      : state.settings.timeLimitMin > 0 && state.startedAt
        ? Math.max(0, (state.settings.hideDurationSec + state.settings.timeLimitMin * 60) * 1000 - elapsed)
        : null)
    : null;
  const showSOS = phase === 'active' || phase === 'hiding' || phase === 'countdown';
  const connected = online && !fatalError;
  const coins = me.economy?.coins ?? 0;
  const invCount = me.economy?.inventory?.length ?? 0;
  const showWallet = state.settings.economyEnabled && (me.role === 'hider' || me.role === 'seeker');

  // Detect nearest collectable loot chest in range for golden 1-tap collect CTA.
  const myLat = myFix?.lat ?? me.lat ?? null;
  const myLng = myFix?.lng ?? me.lng ?? null;
  const collectRadius = state.settings.chestCollectRadiusMeters || 15;
  const nearChest: LootChest | null = useMemo(() => {
    if (phase !== 'active' || (me.role !== 'hider' && me.role !== 'seeker') || myLat == null || myLng == null) return null;
    let best: LootChest | null = null;
    let bestDist = Infinity;
    for (const c of state.chests || []) {
      const d = haversineMeters(myLat, myLng, c.lat, c.lng);
      if (d <= collectRadius + 8 && d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best;
  }, [phase, me.role, myLat, myLng, state.chests, collectRadius]);

  // Active boost countdown chips for ribbon.
  const activeEffectChips = useMemo(() => {
    const eff = me.activeEffects;
    const chips: { key: string; label: string; emoji: string; leftSec: number; cls: string }[] = [];
    const add = (key: string, label: string, emoji: string, until: number | null | undefined, cls: string) => {
      if (until && until > serverNow) chips.push({ key, label, emoji, leftSec: Math.ceil((until - serverNow) / 1000), cls });
    };
    if (eff) {
      add('ghost', 'Fantôme', ':ghost:', eff.ghostUntil, 'ghost');
      if (eff.shieldCharges > 0) add('shield', `Bouclier ×${eff.shieldCharges}`, ':shield:', eff.shieldUntil || serverNow + 60000, 'shield');
      add('tracker', 'Traqueur', ':tracker:', eff.trackerUntil, 'tracker');
      add('jammer', 'Brouilleur', ':siren:', eff.jammerUntil, 'jammer');
      add('smoke', 'Fumigène', ':smoke:', eff.smokeVeilUntil, '');
      add('reach', 'Portée+', ':hunter:', eff.tagReachUntil, 'tracker');
      add('surge', 'Pièces ×2', ':coin:', eff.coinSurgeUntil, '');
      add('immune', 'Immunité', ':shield:', eff.tagImmunityUntil, 'shield');
    }
    if (state.revealAllUntil && state.revealAllUntil > serverNow) {
      add('reveal', 'Révélation GM', ':eye:', state.revealAllUntil, 'jammer');
    }
    return chips;
  }, [me.activeEffects, state.revealAllUntil, serverNow]);

  const mapVisualMode = getMapVisualMode(prefs.map.tileStyle);
  const mapStyleShort = mapVisualMode === 'light' ? 'L' : mapVisualMode === 'night' ? 'N' : 'S';
  const labelShort = prefs.map.labelMode === 'smart' ? 'A' : prefs.map.labelMode === 'all' ? 'T' : 'I';
  const themeToggleLabel = prefs.theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair';

  const offlineCenterLat = state.zone?.current.centerLat ?? state.settings.playArea.centerLat;
  const offlineCenterLng = state.zone?.current.centerLng ?? state.settings.playArea.centerLng;
  const offlineRadiusMeters = state.zone?.current.radiusMeters ?? state.settings.playArea.radiusMeters;
  const offlineEstimate = useMemo(
    () => estimateOfflineAreaTiles({
      centerLat: offlineCenterLat,
      centerLng: offlineCenterLng,
      radiusMeters: offlineRadiusMeters,
      tileStyle: prefs.map.tileStyle,
    }),
    [offlineCenterLat, offlineCenterLng, offlineRadiusMeters, prefs.map.tileStyle],
  );
  const isDownloadingOffline = offlineProgress?.stage === 'resolving' || offlineProgress?.stage === 'downloading';

  const startOfflineDownload = useCallback(async () => {
    offlineAbortRef.current?.abort();
    const ctrl = new AbortController();
    offlineAbortRef.current = ctrl;
    try {
      const result = await downloadOfflineArea({
        centerLat: offlineCenterLat,
        centerLng: offlineCenterLng,
        radiusMeters: offlineRadiusMeters,
        tileStyle: prefs.map.tileStyle,
        label: state.name,
        signal: ctrl.signal,
        onProgress: setOfflineProgress,
      });
      refreshOfflineStats();
      if (result.cancelled) {
        toast('Téléchargement de la carte annulé.', 'info');
      } else {
        const mb = (result.bytes / (1024 * 1024)).toFixed(1);
        toast(`Carte hors-ligne prête (${result.done - result.failed} tuiles · ${mb} Mo) !`, 'success');
      }
    } catch (err: any) {
      toast(err?.message || 'Téléchargement hors-ligne impossible.', 'danger');
    } finally {
      if (offlineAbortRef.current === ctrl) offlineAbortRef.current = null;
      window.setTimeout(() => {
        setOfflineProgress((cur) => (cur?.stage === 'done' || cur?.stage === 'cancelled' ? null : cur));
      }, 2400);
    }
  }, [offlineCenterLat, offlineCenterLng, offlineRadiusMeters, prefs.map.tileStyle, state.name, refreshOfflineStats]);

  const handleClearOffline = useCallback(async () => {
    await clearOfflineTiles();
    refreshOfflineStats();
    toast('Cache de carte hors-ligne vidé.', 'info');
  }, [refreshOfflineStats]);

  const baseCtx: GameBaseContextValue = {
    state,
    now,
    serverNow,
    online,
    socket,
    myFix,
    pickMode,
    setPickMode,
    updateSettings,
    act,
    openRecorder,
    openDangerModal,
    openVoice: () => setVoiceOpen(true),
    openTab,
    heartbeat,
    voice,
    mediaShare: { ...mediaShareState, start: startShare, stop: stopShare },
    streams,
    streamTick,
    getChunks,
  };

  function renderPanel(tab: GameTab) {
    switch (tab) {
      case 'partie':
        return phase === 'lobby' ? <LobbyPanel /> : phase === 'ended' ? <EndedSummary /> : <ActionPanel />;
      case 'boutique':
        return <ShopPanel />;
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

  const headstartLeftMs = phase === 'hiding' && state.hideEndsAt ? Math.max(0, state.hideEndsAt - serverNow) : null;
  const headstartPct = headstartLeftMs != null && state.settings.hideDurationSec > 0
    ? Math.max(0, Math.min(100, (headstartLeftMs / (state.settings.hideDurationSec * 1000)) * 100))
    : null;

  const mapOverlays = (
    <>
      {/* Top-Left HUD Stack: Zone, Headstart, Separation, Active Boosts, GM Announcement */}
      <div className="map-hud-top-stack">
        <ZoneHud
          zone={state.zone}
          phase={phase}
          serverNow={serverNow}
          outsideArea={me.outsideArea}
          outsideSince={me.outsideSince}
          outsideGraceSec={state.settings.zoneOutsideGraceSec}
          outsidePenalty={state.settings.zoneOutsidePenalty}
          myFix={myFix}
          myLat={me.lat}
          myLng={me.lng}
        />

        {phase === 'hiding' && headstartLeftMs != null && (
          <div className="zone-hud-pill" style={{ flexDirection: 'column', alignItems: 'stretch', borderRadius: 12, gap: 4 }} data-testid="headstart-strip">
            <div className="row gap-6">
              <Clock size={13} className="cyan" />
              <span className="truncate">
                {me.role === 'seeker'
                  ? `Chasseurs retenus au Hub · ${formatClock(headstartLeftMs)}`
                  : `Avance cacheurs · ${formatClock(headstartLeftMs)}`}
              </span>
            </div>
            {headstartPct != null && (
              <div style={{ width: '100%', height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                <div style={{ width: `${headstartPct}%`, height: '100%', background: 'var(--hider)', transition: 'width 400ms linear' }} />
              </div>
            )}
          </div>
        )}

        {v2.separation?.violating && phase === 'active' && (
          <div className="out-of-zone-banner" data-testid="separation-hud-banner" role="alert">
            <AlertTriangle size={15} style={{ flex: 'none' }} />
            <span className="truncate">
              ESCOUADE SÉPARÉE ({Math.round(v2.separation.maxDistanceMeters)} m &gt; {state.settings.groupMaxSeparationMeters} m) —{' '}
              {v2.separation.penaltyActive
                ? (v2.separation.captureLocked ? 'Captures bloquées !' : 'Position révélée !')
                : `Regroupez-vous (${formatClock(v2.separation.graceRemainingMs)})`}
            </span>
          </div>
        )}

        {activeEffectChips.length > 0 && (
          <div className="effects-ribbon" data-testid="active-effects-ribbon">
            {activeEffectChips.map((chip) => (
              <span key={chip.key} className={`effect-chip ${chip.cls}`}>
                <CustomEmoji code={chip.emoji} size={15} />
                <span>{chip.label}</span>
                <span>{chip.leftSec}s</span>
              </span>
            ))}
          </div>
        )}

        {isDownloadingOffline && offlineProgress && (
          <div className="offline-map-progress" data-testid="offline-map-progress-pill" role="status">
            <Download size={13} className="cyan" />
            <span>Hors-ligne {offlineProgress.pct}%</span>
            <div className="offline-map-progress-bar">
              <div className="offline-map-progress-fill" style={{ width: `${offlineProgress.pct}%` }} />
            </div>
          </div>
        )}

        {v2.latestAnnouncement && (
          <div className="gm-announcement-banner" data-testid="gm-announcement-banner" role="status">
            <CustomEmoji code=":crown:" size={20} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="tiny muted mono">{v2.latestAnnouncement.byName}</div>
              <div className="small wrap-anywhere">{v2.latestAnnouncement.text}</div>
            </div>
            <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={v2.dismissAnnouncement} aria-label="Fermer l'annonce">
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Compact Compass (no overlap!) */}
      <div className="map-ui-topright">
        {compassVisible ? (
          <CompassWidget myHeading={myFix?.heading ?? null} enabled={compassVisible} onHide={toggleCompass} />
        ) : (
          <button type="button" className="map-ui-btn" onClick={toggleCompass} title="Afficher la boussole" aria-label="Afficher la boussole">
            <CompassIcon size={18} />
          </button>
        )}
      </div>

      {/* Right-Edge Thumb Map Utility Rail */}
      <div className="map-utility-rail" data-testid="map-utility-rail">
        <div className="map-rail-group">
          <button
            type="button"
            className={`map-ui-btn ${prefs.map.enable3D ? 'active' : ''}`}
            onClick={() => prefs.setMapPref('enable3D', !prefs.map.enable3D)}
            title={prefs.map.enable3D ? 'Vue 3D active (cliquer pour 2D)' : 'Vue 2D (cliquer pour 3D)'}
            aria-label={prefs.map.enable3D ? 'Passer en vue 2D' : 'Passer en vue 3D'}
            aria-pressed={prefs.map.enable3D}
            data-testid="map-3d-toggle"
          >
            <span className="mono" style={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.04em' }}>
              {prefs.map.enable3D ? '3D' : '2D'}
            </span>
          </button>
          <button
            type="button"
            className={`map-ui-btn ${isDownloadingOffline ? 'active' : ''}`}
            onClick={() => setOfflineModalOpen(true)}
            title="Carte hors-ligne (pré-charger la zone)"
            aria-label="Carte hors-ligne"
            data-testid="map-offline-btn"
          >
            <Download size={17} />
            {(offlineStats?.cachedTileCount ?? 0) > 0 && (
              <span className="map-style-badge" style={{ background: 'var(--hider)', color: 'var(--cyan-ink)' }}>
                <Check size={8} />
              </span>
            )}
          </button>
        </div>
        <div className="map-rail-group">
          <button
            type="button"
            className="map-ui-btn"
            onClick={() => prefs.cycleMapStyle()}
            title={`Style de carte (${mapVisualMode === 'light' ? 'Google Clair' : mapVisualMode === 'night' ? 'Google Nuit' : 'Satellite'})`}
            aria-label="Changer le style de carte"
            data-testid="map-style-cycle"
          >
            <Layers size={18} />
            <span className="map-style-badge">{mapStyleShort}</span>
          </button>
          <button
            type="button"
            className="map-ui-btn"
            onClick={() => prefs.cycleLabelMode()}
            title={`Étiquettes : ${prefs.map.labelMode === 'smart' ? 'Auto' : prefs.map.labelMode === 'all' ? 'Toutes' : 'Icônes'}`}
            aria-label="Changer la densité des étiquettes"
            data-testid="map-label-cycle"
          >
            <TagIcon size={17} />
            <span className="map-style-badge">{labelShort}</span>
          </button>
        </div>
        <button
          type="button"
          className="map-ui-btn"
          onClick={handleRecenter}
          title="Recentrer sur moi / la zone"
          aria-label="Recentrer la carte"
          data-testid="map-recenter"
        >
          <Navigation size={17} />
        </button>
      </div>

      {/* Golden Chest In-Range Collect Banner */}
      {nearChest && (
        <div className="chest-collect-banner" data-testid="chest-collect-banner">
          <CustomEmoji code=":chest:" size={22} />
          <span className="small strong">Coffre à portée !</span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => handleChestClick(nearChest)}
            data-testid="chest-collect-btn"
          >
            Ouvrir (+{nearChest.coinsRange[0]}–{nearChest.coinsRange[1]} 🪙)
          </button>
        </div>
      )}

      {/* Quick Emoji Reaction Tray / Full Picker Popover */}
      {tauntTrayOpen && (
        <div className="map-quick-taunt-popover">
          {fullEmojiPickerOpen ? (
            <EmojiPicker
              recentCodes={prefs.recentEmojis}
              onClose={() => { setFullEmojiPickerOpen(false); setTauntTrayOpen(false); }}
              onSelect={handleQuickTaunt}
            />
          ) : (
            <div className="row gap-6" style={{ alignItems: 'center' }}>
              <EmojiPicker compact recentCodes={prefs.recentEmojis} onSelect={handleQuickTaunt} />
              <button
                type="button"
                className="map-ui-btn sm"
                onClick={() => setFullEmojiPickerOpen(true)}
                aria-label="Tous les emojis Manhunt"
                data-testid="emoji-tray-expand"
              >
                <Plus size={16} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating Thumb Action Dock (mobile rides above bottom sheet; desktop bottom-center) */}
      <div className="map-thumb-dock" data-testid="map-thumb-dock">
        <div className="thumb-dock-actions">
          {shopVisible && (
            <button
              type="button"
              className={`thumb-dock-btn ${mobileTab === 'boutique' || rightTab === 'boutique' ? 'active' : ''}`}
              onClick={() => openTab('boutique')}
              title="Boutique & Boosts"
              aria-label="Ouvrir la boutique"
              data-testid="dock-shop-btn"
            >
              <CustomEmoji code=":coin:" size={22} />
              {invCount > 0 && <span className="thumb-dock-badge">{invCount}</span>}
            </button>
          )}
          <button
            type="button"
            className={`thumb-dock-btn ${voice.joined ? 'voice-live' : ''}`}
            onPointerDown={onVoiceBtnDown}
            onPointerUp={onVoiceBtnUp}
            onPointerCancel={() => { if (voiceHoldTimerRef.current) window.clearTimeout(voiceHoldTimerRef.current); }}
            title={voice.joined ? 'Vocal connecté (appui long = mute)' : 'Ouvrir le vocal'}
            aria-label="Vocal"
            data-testid="dock-voice-btn"
          >
            {voice.joined && voice.muted ? <MicOff size={19} /> : <Mic size={19} />}
            {voice.joined && voice.activeChannel && (
              <span
                style={{
                  position: 'absolute', top: 5, right: 5, width: 8, height: 8, borderRadius: '50%',
                  background: VOICE_CHANNEL_DOT[voice.activeChannel] || '#4ade80',
                  border: '1.5px solid var(--bg)',
                }}
              />
            )}
          </button>
          <button
            type="button"
            className={`thumb-dock-btn ${(isMobile ? mobileTab : rightTab) === 'chat' ? 'active' : ''}`}
            onClick={() => openTab('chat')}
            title="Chat d’équipe"
            aria-label="Ouvrir le chat"
            data-testid="dock-chat-btn"
          >
            <MessageCircle size={19} />
            {unreadChat > 0 && <span className="thumb-dock-badge">{unreadChat > 9 ? '9+' : unreadChat}</span>}
          </button>
          {phase !== 'ended' && phase !== 'paused_danger' && (
            <button
              type="button"
              className={`thumb-dock-btn ${tauntTrayOpen ? 'active' : ''}`}
              onClick={() => { setTauntTrayOpen((v) => !v); setFullEmojiPickerOpen(false); }}
              title="Réactions & emojis rapides"
              aria-label="Envoyer une réaction emoji"
              data-testid="dock-emoji-btn"
            >
              <Smile size={19} />
            </button>
          )}
        </div>

        {/* Role Primary Quick CTA (mobile collapsed mode) */}
        {isMobile && sheetSnap === 'collapsed' && (
          <button
            type="button"
            className={`btn btn-sm thumb-dock-cta ${me.role === 'hider' ? 'btn-cyan' : me.role === 'seeker' ? 'btn-primary' : 'btn-surface'}`}
            onClick={() => {
              if (me.canManage && phase !== 'lobby') openTab('gm');
              else openTab('partie');
            }}
            data-testid="dock-primary-cta"
          >
            {me.canManage && phase !== 'lobby' ? (
              <><Crown size={15} /> Contrôles</>
            ) : me.role === 'hider' ? (
              <><Radio size={15} /> Ping</>
            ) : me.role === 'seeker' ? (
              <><CustomEmoji code=":hunter:" size={16} /> Toucher</>
            ) : (
              <><Gamepad2 size={15} /> Partie</>
            )}
          </button>
        )}
      </div>

      {/* Pick-Mode Banner */}
      {pickMode && (
        <div className={`map-pick-hint ${pickMode === 'sim' ? 'sim' : ''}`}>
          {pickMode === 'sim' ? <Gamepad2 size={14} /> : <Flag size={14} />}
          <span>{PICK_HINTS[pickMode] || 'Touche la carte pour choisir un emplacement'}</span>
          {pickMode !== 'sim' && (
            <button type="button" className="btn btn-sm btn-ghost" style={{ padding: '2px 7px', minHeight: 24 }} onClick={() => setPickMode(null)}>
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {/* Geo Alert */}
      {!prefs.simulator && geoError && (
        <div className="map-alert"><ShieldAlert size={14} /><span>{geoError}</span></div>
      )}

      {/* Start Countdown Ring Overlay */}
      <CountdownOverlay
        phase={phase}
        countdownEndsAt={state.countdownEndsAt}
        countdownTotalSec={state.settings.countdownSec}
        serverNow={serverNow}
        role={me.role}
        canManage={me.canManage}
        activeTts={v2.activeTts}
        onSkip={() => { v2.gm.skipPhase().catch((e: any) => toast(e?.message || 'Action impossible.', 'danger')); }}
      />
    </>
  );

  const topbar = (
    <header className="game-topbar">
      <div className="game-topbar-left">
        <button type="button" className="icon-btn" onClick={() => setExitOpen(true)} aria-label="Quitter la partie" data-testid="exit-game-btn">
          <ChevronLeft size={21} />
        </button>
        {showWallet && (
          <button
            type="button"
            className={`wallet-pill ${walletBump ? 'bump' : ''}`}
            onClick={() => openTab('boutique')}
            title="Ouvrir la boutique de boosts"
            data-testid="topbar-wallet"
          >
            <CustomEmoji code=":coin:" size={16} />
            <span>{formatCoins(coins)}</span>
            {v2.coinDeltas.slice(-1).map((d) => (
              <span key={d.id} className={`coin-delta-float ${d.amount < 0 ? 'neg' : ''}`}>
                {formatCoins(d.amount, { signed: true })}
              </span>
            ))}
          </button>
        )}
        <div className="game-title-block">
          <span className="game-title truncate">{state.name}</span>
          <div className="row gap-6">
            <span className="pill mono" style={{ padding: '2px 7px' }} data-testid="game-code">{state.code}</span>
            {!isMobile && <CopyButton text={state.code} compact label="Copier le code" />}
            <button type="button" className="roster-count-pill hide-mobile" onClick={() => openTab('joueurs')} title="Voir la liste des joueurs">
              <span style={{ color: 'var(--hider)' }}>● {hidersCount}</span>
              <span style={{ color: 'var(--hunter)' }}>● {seekersCount}</span>
            </button>
          </div>
        </div>
      </div>

      <div className={`game-phase-chip phase-${phase}`}>
        {phase === 'paused_danger' && <ShieldAlert size={14} />}
        {phase === 'active' && <Radio size={14} />}
        <span className="phase-label">{topLabel}</span>
        {topClock && <span className="mono phase-clock" data-testid="phase-clock">{topClock}</span>}
        {remainingMs != null && remainingMs < 3600000 && <span className="tiny mono phase-remain">reste {formatClock(remainingMs)}</span>}
      </div>

      <div className="game-topbar-right">
        {v2.activeTts.speaking && (
          <button
            type="button"
            className="icon-btn"
            style={{ color: 'var(--hider)', borderColor: 'var(--hider)' }}
            onClick={v2.stopTts}
            title="Annonce vocale en cours (cliquer pour couper)"
            aria-label="Couper l'annonce vocale"
            data-testid="tts-speaking-pill"
          >
            <Volume2 size={17} />
          </button>
        )}
        {me.role === 'hider' && phase === 'active' && (
          <HeartbeatMeter
            level={v2.heartbeatLevel}
            meters={v2.heartbeatPayload?.meters ?? heartbeat.meters}
            suppressedByGhost={Boolean(v2.heartbeatPayload?.suppressedByGhost || heartbeat.suppressedByGhost)}
            compact
          />
        )}
        {isMobile && (
          <button
            type="button"
            className="roster-count-pill hide-desktop"
            onClick={() => openTab('joueurs')}
            title="Joueurs"
            aria-label={`${hidersCount} cacheurs, ${seekersCount} chasseurs`}
          >
            <span style={{ color: 'var(--hider)' }}>{hidersCount}</span>
            <span>/</span>
            <span style={{ color: 'var(--hunter)' }}>{seekersCount}</span>
          </button>
        )}
        <button
          type="button"
          className={`icon-btn voice-btn ${voice.joined ? 'on' : ''}`}
          onClick={() => setVoiceOpen(true)}
          title={voice.joined ? `Vocal connecté (${voice.activeChannel || 'global'})` : 'Voice chat'}
          aria-label="Ouvrir le voice chat"
          data-testid="voice-btn"
        >
          {voice.joined && voice.muted ? <MicOff size={18} /> : <Mic size={18} />}
          {voice.joined && <span className="voice-dot" />}
        </button>
        <RoleBadge role={me.role} />
        {showSOS && (
          <button type="button" className="icon-btn sos-btn" onClick={() => setDangerModal('danger')} title="Danger / pause" aria-label="Danger, mettre le jeu en pause" data-testid="sos-btn">
            <ShieldAlert size={18} />
          </button>
        )}
        <button type="button" className="icon-btn hide-mobile" onClick={() => prefs.toggleTheme()} title={themeToggleLabel} aria-label={themeToggleLabel}>
          {prefs.theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      </div>
    </header>
  );

  const overlays = (
    <>
      <HeartbeatVignette
        level={v2.heartbeatLevel}
        suppressedByGhost={Boolean(v2.heartbeatPayload?.suppressedByGhost || heartbeat.suppressedByGhost)}
      />
      <div className="taunt-layer" aria-hidden="true">
        {taunts.map((t) => (
          <span key={t.id} className="taunt-float" style={{ left: `${t.left}%`, animationDelay: `${t.delay}ms` }}>
            <span className="taunt-emoji">
              {hasCustomEmoji(t.emoji) ? <CustomEmoji code={t.emoji} size={52} /> : t.emoji}
            </span>
            <em>{t.name}</em>
          </span>
        ))}
      </div>
      <DangerModal kind={dangerModal} onClose={() => setDangerModal(null)} />
      <PingDetailModal ping={pingDetail} onClose={() => setPingDetail(null)} />
      <VideoRecorderModal open={recorderOpen} onClose={() => setRecorderOpen(false)} />
      <VoiceModal open={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <TagContestModal />
      <Modal
        open={offlineModalOpen}
        onClose={() => setOfflineModalOpen(false)}
        eyebrow="// Carte hors-ligne"
        title="Pré-charger la zone de jeu"
        size="narrow"
        footer={(
          <>
            {(offlineStats?.cachedTileCount ?? 0) > 0 && !isDownloadingOffline && (
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={handleClearOffline} data-testid="offline-clear-btn">
                <Trash2 size={14} /> Vider le cache
              </button>
            )}
            {isDownloadingOffline ? (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => offlineAbortRef.current?.abort()}>
                Annuler
              </button>
            ) : (
              <button type="button" className="btn btn-sm btn-cyan" onClick={startOfflineDownload} data-testid="offline-download-btn">
                <Download size={14} /> Télécharger (~{offlineEstimate.estimatedMb} Mo)
              </button>
            )}
          </>
        )}
      >
        <div className="col gap-12" data-testid="offline-map-modal">
          <p className="small muted">
            Enregistre les tuiles 3D vectorielles et satellites de la zone ({Math.round(offlineRadiusMeters)} m × 1,4) dans ton appareil pour jouer sans réseau.
          </p>
          <div className="zone-facts">
            <div>
              <span className="eyebrow">Estimation</span>
              <strong className="mono small">~{offlineEstimate.tileCount} tuiles ({offlineEstimate.estimatedMb} Mo)</strong>
            </div>
            <div>
              <span className="eyebrow">En cache</span>
              <strong className="mono small" data-testid="offline-cached-count">
                {offlineStats ? `${offlineStats.cachedTileCount} tuiles (${offlineStats.estimatedMb} Mo)` : '…'}
              </strong>
            </div>
          </div>

          {offlineProgress && (
            <div className="col gap-6" data-testid="offline-modal-progress">
              <div className="row between tiny mono">
                <span>
                  {offlineProgress.stage === 'resolving'
                    ? 'Résolution des tuiles…'
                    : offlineProgress.stage === 'done'
                      ? 'Téléchargement terminé !'
                      : offlineProgress.stage === 'cancelled'
                        ? 'Annulé'
                        : `${offlineProgress.done} / ${offlineProgress.total} tuiles`}
                </span>
                <span>{offlineProgress.pct}%</span>
              </div>
              <div className="offline-progress-track">
                <div className="offline-progress-fill" style={{ width: `${offlineProgress.pct}%` }} />
              </div>
            </div>
          )}

          {offlineStats && offlineStats.savedAreas.length > 0 && (
            <div className="col gap-4">
              <span className="tiny muted">Zones enregistrées ({offlineStats.savedAreas.length}) :</span>
              {offlineStats.savedAreas.slice(0, 3).map((a) => (
                <div key={a.id} className="gm-item-pill-row">
                  <span className="small truncate">{a.label || 'Zone de jeu'} ({Math.round(a.radiusMeters)} m)</span>
                  <span className="tiny muted mono">{a.tileCount} tuiles</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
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
          {phase === 'lobby'
            ? 'Tu seras retiré du salon. Le code restera valable pour les autres.'
            : phase === 'ended'
              ? 'La partie est archivée dans ton historique.'
              : 'Tu restes inscrit dans la partie mais tu ne recevras plus les pings tant que tu n’auras pas rejoint à nouveau avec le code.'}
        </p>
        {phase !== 'lobby' && phase !== 'ended' && (
          <p className="field-hint mt-8">Astuce : pour revenir, entre le code <strong className="mono">{state.code}</strong> depuis l’accueil.</p>
        )}
      </Modal>
    </>
  );

  // Collapsed 1-line summary bar for mobile bottom sheet.
  const collapsedSummary = (
    <div className="row between gap-8" style={{ minWidth: 0 }}>
      {me.canManage && phase !== 'lobby' && phase !== 'ended' ? (
        <div className="row gap-6 grow" style={{ minWidth: 0 }}>
          <span className="pill violet" style={{ padding: '2px 7px' }}><Crown size={11} /> GM</span>
          <button
            type="button"
            className="btn btn-sm btn-surface"
            style={{ padding: '4px 8px', minHeight: 28 }}
            onClick={(e) => {
              e.stopPropagation();
              (phase === 'paused_danger' ? v2.gm.resume() : v2.gm.pause()).catch((err: any) => toast(err?.message || 'Action refusée.', 'danger'));
            }}
          >
            {phase === 'paused_danger' ? <><Play size={12} /> Reprendre</> : <><Pause size={12} /> Pause</>}
          </button>
          {(phase === 'countdown' || phase === 'hiding') && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '4px 8px', minHeight: 28 }}
              onClick={(e) => { e.stopPropagation(); v2.gm.skipPhase().catch((err: any) => toast(err?.message, 'danger')); }}
            >
              <FastForward size={12} /> Passer
            </button>
          )}
        </div>
      ) : (
        <div className="row gap-8 grow" style={{ minWidth: 0 }}>
          <RoleBadge role={me.role} />
          <span className="small truncate">
            {phase === 'lobby'
              ? `Salon · ${state.players.length} joueur${state.players.length > 1 ? 's' : ''}`
              : phase === 'ended'
                ? 'Partie terminée — voir le résumé'
                : me.role === 'hider' && me.nextPingAt
                  ? `Prochain ping ${formatClock(Math.max(0, me.nextPingAt - serverNow))}`
                  : `${hidersCount} cacheur${hidersCount > 1 ? 's' : ''} · ${seekersCount} chasseur${seekersCount > 1 ? 's' : ''}`}
          </span>
        </div>
      )}
    </div>
  );

  const hbClass = v2.heartbeatLevel > 0 ? `heartbeat-lvl-${v2.heartbeatLevel}` : '';

  if (isMobile) {
    const mobileStyle = { '--sheet-offset': `${isLandscape ? 12 : sheetVisibleH}px` } as CSSProperties;
    return (
      <GameProvider value={baseCtx} runtime={v2}>
        <div
          className={`game-screen mobile-game ${sheetSnap === 'expanded' ? 'sheet-expanded' : ''} ${hbClass}`}
          data-testid="game-screen"
          style={mobileStyle}
        >
          {topbar}
          {!online && <div className="offline-banner"><WifiOff size={14} /> Hors-ligne — dernier état connu affiché. Reconnexion…</div>}

          <main className="mobile-map-stage">
            <MapView
              state={state}
              myFix={myFix}
              pickMode={pickMode}
              onPick={handleMapPick}
              onPingClick={setPingDetail}
              onChestClick={handleChestClick}
              onTagPlayer={handleTagPlayer}
              onForcePingPlayer={handleForcePingPlayer}
              onRevivePlayer={handleRevivePlayer}
              showTrails={prefs.map.showTrails}
              tileStyle={prefs.map.tileStyle}
              labelMode={prefs.map.labelMode}
              smoothZoomLod={prefs.map.smoothZoomLod}
              showZonePreview={prefs.map.showZonePreview}
              showChests={prefs.map.showChests}
              bottomInsetPx={isLandscape ? 72 : Math.min(sheetVisibleH + 68, 420)}
              topInsetPx={54}
              focusSignal={focusSignal}
              focusSelfSignal={focusSelfSignal}
              reactions={mapReactions}
              is3D={prefs.map.enable3D}
              onToggle3D={(next) => prefs.setMapPref('enable3D', next)}
              gmMarkers={state.gmMarkers}
              bounties={state.bounties}
            />
            {mapOverlays}
          </main>

          <GameBottomSheet
            snap={sheetSnap}
            onSnapChange={setSheetSnap}
            onVisibleHeightChange={setSheetVisibleH}
            collapsedSummary={collapsedSummary}
            landscape={isLandscape}
            scrollRef={mobilePanelRef}
            header={(
              <div className="sheet-tabs scroll-x" role="tablist" aria-label="Sections de la partie">
                {tabList.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={mobileTab === t}
                    className={`sheet-tab ${mobileTab === t ? 'active' : ''}`}
                    onClick={() => {
                      setMobileTab(t);
                      rightTabTouchedRef.current = true;
                      if (t === 'chat') setUnreadChat(0);
                    }}
                    data-testid={`gtab-${t}`}
                  >
                    {TABS_ICON[t]}
                    <span>{TABS_LABEL[t]}</span>
                    {t === 'chat' && unreadChat > 0 && <span className="thumb-dock-badge">{unreadChat > 9 ? '9+' : unreadChat}</span>}
                  </button>
                ))}
              </div>
            )}
          >
            {!connected && <div className="offline-inline"><WifiOff size={14} /> Mode hors-ligne : actions désactivées jusqu’à la reconnexion.</div>}
            <div data-testid={`gpanel-${mobileTab}`}>{renderPanel(mobileTab)}</div>
          </GameBottomSheet>

          {overlays}
        </div>
      </GameProvider>
    );
  }

  return (
    <GameProvider value={baseCtx} runtime={v2}>
      <div className={`game-screen desktop-game ${hbClass}`} data-testid="game-screen">
        {topbar}
        {!online && <div className="offline-banner"><WifiOff size={14} /> Hors-ligne — dernier état connu affiché. Reconnexion…</div>}
        <div className={`game-body ${leftCollapsed ? 'left-collapsed' : ''} ${rightCollapsed ? 'right-collapsed' : ''}`}>
          <aside ref={leftRef} className="game-left panel-scroll" data-testid="game-left" style={leftCollapsed ? { padding: 0, overflow: 'hidden', borderRight: 0 } : undefined}>
            {!leftCollapsed && (
              <>
                {!connected && <div className="offline-inline"><WifiOff size={14} /> Hors-ligne : actions désactivées.</div>}
                {renderPanel('partie')}
              </>
            )}
          </aside>

          <main className="game-map-wrap">
            <MapView
              state={state}
              myFix={myFix}
              pickMode={pickMode}
              onPick={handleMapPick}
              onPingClick={setPingDetail}
              onChestClick={handleChestClick}
              onTagPlayer={handleTagPlayer}
              onForcePingPlayer={handleForcePingPlayer}
              onRevivePlayer={handleRevivePlayer}
              showTrails={prefs.map.showTrails}
              tileStyle={prefs.map.tileStyle}
              labelMode={prefs.map.labelMode}
              smoothZoomLod={prefs.map.smoothZoomLod}
              showZonePreview={prefs.map.showZonePreview}
              showChests={prefs.map.showChests}
              bottomInsetPx={84}
              topInsetPx={24}
              focusSignal={focusSignal}
              focusSelfSignal={focusSelfSignal}
              reactions={mapReactions}
              is3D={prefs.map.enable3D}
              onToggle3D={(next) => prefs.setMapPref('enable3D', next)}
              gmMarkers={state.gmMarkers}
              bounties={state.bounties}
            />
            {mapOverlays}

            {/* Desktop sidebar collapse toggles */}
            <button
              type="button"
              className="map-ui-btn sm"
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', zIndex: 505 }}
              onClick={() => setLeftCollapsed((v) => !v)}
              title={leftCollapsed ? 'Afficher le panneau gauche' : 'Masquer le panneau gauche'}
              aria-label={leftCollapsed ? 'Afficher le panneau gauche' : 'Masquer le panneau gauche'}
            >
              {leftCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
            <button
              type="button"
              className="map-ui-btn sm"
              style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', zIndex: 505 }}
              onClick={() => setRightCollapsed((v) => !v)}
              title={rightCollapsed ? 'Afficher le panneau droit' : 'Masquer le panneau droit'}
              aria-label={rightCollapsed ? 'Afficher le panneau droit' : 'Masquer le panneau droit'}
            >
              {rightCollapsed ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
            </button>
          </main>

          <aside className="game-right" data-testid="game-right" style={rightCollapsed ? { overflow: 'hidden', borderLeft: 0 } : undefined}>
            {!rightCollapsed && (
              <>
                <div className="right-tabs scroll-x" role="tablist" aria-label="Panneaux de partie">
                  {tabList.filter((t) => t !== 'partie').map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={rightTab === t}
                      className={`right-tab ${rightTab === t ? 'active' : ''}`}
                      onClick={() => {
                        setRightTab(t);
                        rightTabTouchedRef.current = true;
                        if (t === 'chat') setUnreadChat(0);
                      }}
                      data-testid={`rtab-${t}`}
                    >
                      {TABS_ICON[t]}
                      <span>{TABS_LABEL[t]}</span>
                      {t === 'chat' && unreadChat > 0 && <span className="thumb-dock-badge">{unreadChat > 9 ? '9+' : unreadChat}</span>}
                    </button>
                  ))}
                </div>
                <div ref={rightRef} className="right-content panel-scroll" data-testid={`rpanel-${rightTab}`}>
                  {renderPanel(rightTab)}
                </div>
              </>
            )}
          </aside>
        </div>
        {overlays}
      </div>
    </GameProvider>
  );
}
