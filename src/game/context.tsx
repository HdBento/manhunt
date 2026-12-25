import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Socket } from 'socket.io-client';
import { triggerVibration } from '../lib/haptics';
import { resolveShopCatalog } from '../lib/presets';
import {
  playAnnouncementSound,
  playBoostActivateSound,
  playChestSound,
  playCoinSound,
  playHeartbeat,
  playSeparationAlertSound,
  playShieldBreakSound,
} from '../lib/sound';
import { getTtsState, playTtsEvent, stopTts, subscribeTtsState, type TtsPlaybackState } from '../lib/ttsClient';
import type {
  Bounty,
  ChestOpenedEvent,
  ChestTier,
  CoinDelta,
  GameInvite,
  GameSettings,
  GameState,
  GeoFix,
  GmAnnouncement,
  GmMarker,
  GmMarkerKind,
  HeartbeatLevel,
  IncomingStream,
  PickMode,
  PlayableRole,
  PresetId,
  ProximityPayload,
  Role,
  ShopBoostDef,
  ShopBoostKind,
  ShopBoostOverride,
  ShopPresetId,
  Squad,
  SquadSeparationState,
  StreamKind,
  TagBlockedEvent,
  TtsLang,
  TtsPlayEvent,
  TtsVoiceGender,
} from '../lib/types';
import { toast } from '../store/toast';
import type { VoiceChat } from './useVoice';

export type GameTab = 'partie' | 'boutique' | 'chat' | 'joueurs' | 'journal' | 'gm' | 'reglages';

export interface StreamChunk {
  seq: number;
  blob: Blob;
  ts: number;
}

export interface MediaShareState {
  status: 'idle' | 'starting' | 'sharing' | 'error';
  kind: StreamKind | null;
  error: string | null;
  previewStream: MediaStream | null;
  start: (kind: StreamKind) => Promise<void>;
  stop: () => void;
}

export interface SquadActions {
  create: (opts: { name: string; color?: string; emoji?: string; memberIds?: string[]; sourceGroupId?: string }) => Promise<{ squad: Squad }>;
  importGroup: (groupId: string) => Promise<{ squad: Squad; joinedCount: number }>;
  join: (squadId: string) => Promise<{ squad: Squad }>;
  leave: () => Promise<unknown>;
  rename: (squadId: string, name: string, extra?: { color?: string; emoji?: string }) => Promise<{ squad: Squad }>;
  delete: (squadId: string) => Promise<unknown>;
  assignRole: (squadId: string, role: PlayableRole) => Promise<{ squad: Squad; updatedUserIds: string[] }>;
  autoAssign: (opts?: { seekerRatio?: number; seekerCount?: number; keepSquadsTogether?: boolean }) => Promise<{ assignments: Record<string, Role> }>;
  inviteGroup: (groupId: string) => Promise<{ invitedUserIds: string[] }>;
}

export interface ShopActions {
  buyBoost: (kind: ShopBoostKind, opts?: { activateNow?: boolean; targetUserId?: string; lat?: number; lng?: number }) => Promise<{ coins: number; activated?: boolean }>;
  activateBoost: (opts: { itemId?: string; kind?: ShopBoostKind; targetUserId?: string; lat?: number; lng?: number }) => Promise<unknown>;
  collectChest: (chestId: string) => Promise<{ coinsGained: number; multiplier?: number; bonusBoost?: unknown }>;
}

export interface GmMarkerDraft {
  label: string;
  kind: GmMarkerKind;
  audience: 'all' | 'hiders' | 'seekers';
  ttlSec: number | null;
}

export interface GmActions {
  pause: (opts?: { reason?: string; revealAll?: boolean }) => Promise<unknown>;
  resume: () => Promise<unknown>;
  adjustTimer: (target: 'countdown' | 'hide' | 'match', deltaSec: number) => Promise<unknown>;
  skipPhase: () => Promise<unknown>;
  setPlayerRole: (userId: string, role: Role) => Promise<unknown>;
  transferGm: (targetUserId: string, myNewRole?: PlayableRole) => Promise<unknown>;
  revive: (userId: string, shieldSec?: number) => Promise<unknown>;
  capture: (userId: string, reason?: string) => Promise<unknown>;
  kick: (userId: string, reason?: string) => Promise<unknown>;
  mute: (userId: string, opts: { chatMuted?: boolean; voiceMuted?: boolean }) => Promise<unknown>;
  assignSquad: (userId: string, squadId: string | null) => Promise<unknown>;
  adjustCoins: (target: string | 'all' | 'hiders' | 'seekers', delta: number, reason?: string) => Promise<unknown>;
  grantBoost: (userId: string, kind: ShopBoostKind, opts?: { count?: number; activateNow?: boolean }) => Promise<unknown>;
  clearBoosts: (target: string | 'all', opts?: { clearInventory?: boolean; clearActive?: boolean }) => Promise<unknown>;
  moveZone: (centerLat: number, centerLng: number, opts?: { radiusMeters?: number; target?: 'current' | 'next' }) => Promise<unknown>;
  zoneControl: (action: 'pause_shrink' | 'resume_shrink' | 'trigger_next_stage' | 'reset_zone', opts?: { targetRadiusMeters?: number; durationSec?: number }) => Promise<unknown>;
  spawnChest: (opts?: { lat?: number; lng?: number; tier?: ChestTier; coinsReward?: number; bonusBoostKind?: ShopBoostKind | null }) => Promise<unknown>;
  removeChest: (opts?: { chestId?: string; all?: boolean }) => Promise<unknown>;
  revealAll: (durationSec?: number) => Promise<unknown>;
  announce: (text: string, opts?: {
    audience?: 'all' | 'hiders' | 'seekers';
    tone?: 'info' | 'warning' | 'danger' | 'success';
    speak?: boolean;
    lang?: TtsLang;
    gender?: TtsVoiceGender;
    voiceId?: string;
  }) => Promise<unknown>;
  updateShop: (opts: {
    shopOpen?: boolean;
    shopEnabled?: boolean;
    shopPriceMultiplier?: number;
    shopConfig?: Partial<Record<ShopBoostKind, ShopBoostOverride | null>> | null;
    shopPreset?: ShopPresetId;
    resetStock?: boolean;
    announce?: boolean;
    announceText?: string;
  }) => Promise<{ settings?: GameSettings; shopOpen?: boolean; shopCatalog?: ShopBoostDef[] }>;
  updateRules: (patch: Partial<GameSettings>) => Promise<{ settings?: GameSettings; changedKeys?: string[] }>;
  setBounty: (opts: {
    targetUserId?: string;
    rewardCoins?: number;
    durationSec?: number;
    clear?: boolean;
  }) => Promise<{ bounty?: Bounty; bounties?: Bounty[]; cleared?: boolean; removedCount?: number }>;
  placeMarker: (opts: {
    lat: number;
    lng: number;
    label?: string;
    kind?: GmMarkerKind;
    audience?: 'all' | 'hiders' | 'seekers';
    ttlSec?: number | null;
  }) => Promise<{ marker?: GmMarker }>;
  removeMarker: (markerId: string) => Promise<{ removed?: boolean; markerId?: string }>;
  clearMarkers: (audience?: 'all' | 'hiders' | 'seekers') => Promise<{ removedCount?: number }>;
  bulkAction: (opts: {
    action: 'revive_all' | 'swap_teams' | 'ping_hiders' | 'ping_player' | 'lock_shop_player';
    userId?: string;
    locked?: boolean;
    shieldSec?: number;
  }) => Promise<unknown>;
  applyPreset: (presetId: PresetId) => Promise<unknown>;
}

export interface GameBaseContextValue {
  state: GameState;
  now: number;
  serverNow: number;
  online: boolean;
  socket: Socket | null;
  myFix: GeoFix | null;
  pickMode: PickMode;
  setPickMode: (m: PickMode) => void;
  updateSettings: (patch: Record<string, unknown>) => Promise<void>;
  act: <T = any>(event: string, payload?: unknown) => Promise<T>;
  openRecorder: () => void;
  openDangerModal: (kind: 'danger' | 'injury') => void;
  openVoice: () => void;
  openTab: (tab: GameTab) => void;
  heartbeat: { meters: number | null; intensity: number; level?: HeartbeatLevel; suppressedByGhost?: boolean };
  voice: VoiceChat;
  mediaShare: MediaShareState;
  streams: Record<string, IncomingStream>;
  streamTick: number;
  getChunks: (key: string) => StreamChunk[];
}

export interface GameV2Runtime {
  heartbeatLevel: HeartbeatLevel;
  heartbeatPayload: ProximityPayload | null;
  latestAnnouncement: GmAnnouncement | null;
  dismissAnnouncement: () => void;
  coinDeltas: CoinDelta[];
  dismissCoinDelta: (id: string) => void;
  activeTts: TtsPlaybackState;
  stopTts: () => void;
  recentChestOpen: ChestOpenedEvent | null;
  lastTagBlocked: TagBlockedEvent | null;
  separation: SquadSeparationState | null;
  pendingInvite: GameInvite | null;
  dismissInvite: () => void;
  shopCatalog: ShopBoostDef[];
  squads: SquadActions;
  shop: ShopActions;
  gm: GmActions;
  markerDraft: GmMarkerDraft;
  setMarkerDraft: (draft: GmMarkerDraft) => void;
  applyPreset: (presetId: PresetId) => Promise<unknown>;
  sendTaunt: (emoji: string, mapPin?: boolean) => Promise<unknown>;
}

export interface GameContextValue extends GameBaseContextValue, GameV2Runtime {}

const HEARTBEAT_INTERVALS_MS: Record<Exclude<HeartbeatLevel, 0>, number> = {
  1: 1450,
  2: 1000,
  3: 660,
  4: 430,
};

function deriveLevelFromLegacyIntensity(intensity: number): HeartbeatLevel {
  if (!intensity || intensity <= 0) return 0;
  if (intensity >= 0.8) return 4;
  if (intensity >= 0.55) return 3;
  if (intensity >= 0.28) return 2;
  return 1;
}

export function createSquadActions(act: GameBaseContextValue['act']): SquadActions {
  return {
    create: (opts) => act('squad:create', opts),
    importGroup: (groupId) => act('squad:importGroup', { groupId }),
    join: (squadId) => act('squad:join', { squadId }),
    leave: () => act('squad:leave', {}),
    rename: (squadId, name, extra) => act('squad:rename', { squadId, name, ...extra }),
    delete: (squadId) => act('squad:delete', { squadId }),
    assignRole: (squadId, role) => act('squad:assignRole', { squadId, role }),
    autoAssign: (opts = {}) => act('lobby:autoAssign', { keepSquadsTogether: true, ...opts }),
    inviteGroup: (groupId) => act('game:inviteGroup', { groupId }),
  };
}

export function createShopActions(act: GameBaseContextValue['act']): ShopActions {
  return {
    buyBoost: async (kind, opts = {}) => {
      const res = await act('shop:buy', { kind, ...opts });
      if (opts.activateNow) {
        playBoostActivateSound(kind);
        triggerVibration('boost');
      } else {
        playCoinSound(false);
      }
      return res;
    },
    activateBoost: async (opts) => {
      const res = await act('boost:activate', opts);
      playBoostActivateSound(opts.kind);
      triggerVibration('boost');
      return res;
    },
    collectChest: async (chestId) => {
      const res = await act('chest:collect', { chestId });
      playChestSound();
      triggerVibration('chest');
      return res;
    },
  };
}

export function createGmActions(act: GameBaseContextValue['act']): GmActions {
  return {
    pause: (opts = {}) => act('gm:pause', opts),
    resume: () => act('gm:resume', {}),
    adjustTimer: (target, deltaSec) => act('gm:adjustTimer', { target, deltaSec }),
    skipPhase: () => act('gm:skipPhase', {}),
    setPlayerRole: (userId, role) => act('gm:setPlayerRole', { userId, role }),
    transferGm: (targetUserId, myNewRole = 'spectator') => act('gm:transferGm', { targetUserId, myNewRole }),
    revive: (userId, shieldSec) => act('gm:revive', { userId, shieldSec }),
    capture: (userId, reason) => act('gm:capture', { userId, reason }),
    kick: (userId, reason) => act('gm:kick', { userId, reason }),
    mute: (userId, opts) => act('gm:mute', { userId, ...opts }),
    assignSquad: (userId, squadId) => act('gm:assignSquad', { userId, squadId }),
    adjustCoins: (target, delta, reason) => act('gm:adjustCoins', { target, delta, reason }),
    grantBoost: (userId, kind, opts = {}) => act('gm:grantBoost', { userId, kind, ...opts }),
    clearBoosts: (target, opts = {}) => act('gm:clearBoosts', { target, ...opts }),
    moveZone: (centerLat, centerLng, opts = {}) => act('gm:moveZone', { centerLat, centerLng, ...opts }),
    zoneControl: (action, opts = {}) => act('gm:zoneControl', { action, ...opts }),
    spawnChest: (opts = {}) => act('gm:spawnChest', opts),
    removeChest: (opts = {}) => act('gm:removeChest', opts),
    revealAll: (durationSec = 15) => act('gm:revealAll', { durationSec }),
    announce: (text, opts = {}) => act('gm:announce', { text, speak: true, ...opts }),
    updateShop: (opts) => act('gm:updateShop', opts),
    updateRules: (patch) => act('gm:updateRules', { rules: patch }),
    setBounty: (opts) => act('gm:setBounty', opts),
    placeMarker: (opts) => act('gm:placeMarker', opts),
    removeMarker: (markerId) => act('gm:removeMarker', { markerId }),
    clearMarkers: (audience = 'all') => act('gm:clearMarkers', { audience }),
    bulkAction: (opts) => act('gm:bulkAction', opts),
    applyPreset: (presetId) => act('lobby:applyPreset', { presetId }),
  };
}

/**
 * Reusable v2 runtime hook wired into GameProvider (and directly usable by GameScreen).
 * Handles all v2 socket listeners, Speechify TTS queue, coin delta popups,
 * and a leak-free multi-level heartbeat audio/haptics cadence loop.
 */
export function useGameV2Runtime(params: {
  socket: Socket | null;
  state: GameState | null;
  act: GameBaseContextValue['act'];
  legacyHeartbeat?: { meters: number | null; intensity: number; level?: HeartbeatLevel; suppressedByGhost?: boolean };
  autoHeartbeatLoop?: boolean;
}): GameV2Runtime {
  const { socket, state, act, legacyHeartbeat, autoHeartbeatLoop = true } = params;
  const [heartbeatPayload, setHeartbeatPayload] = useState<ProximityPayload | null>(null);
  const [latestAnnouncement, setLatestAnnouncement] = useState<GmAnnouncement | null>(null);
  const [coinDeltas, setCoinDeltas] = useState<CoinDelta[]>([]);
  const [activeTts, setActiveTts] = useState<TtsPlaybackState>(() => getTtsState());
  const [recentChestOpen, setRecentChestOpen] = useState<ChestOpenedEvent | null>(null);
  const [lastTagBlocked, setLastTagBlocked] = useState<TagBlockedEvent | null>(null);
  const [liveSeparation, setLiveSeparation] = useState<SquadSeparationState | null>(null);
  const [pendingInvite, setPendingInvite] = useState<GameInvite | null>(null);
  const [markerDraft, setMarkerDraft] = useState<GmMarkerDraft>({
    label: '',
    kind: 'objective',
    audience: 'all',
    ttlSec: 300,
  });

  const prevCoinsRef = useRef<number | null>(null);
  const lastAnnIdRef = useRef<string | null>(null);
  const stateRef = useRef<GameState | null>(state);
  stateRef.current = state;

  // Subscribe to TTS playback state.
  useEffect(() => subscribeTtsState(setActiveTts), []);

  // Cleanup TTS audio on unmount.
  useEffect(() => () => { stopTts(); }, []);

  // Track coin balance deltas for floating "+15 🪙" / "-60 🪙" HUD popups.
  const currentCoins = state?.me?.economy?.coins;
  useEffect(() => {
    if (typeof currentCoins !== 'number') {
      prevCoinsRef.current = null;
      return;
    }
    if (prevCoinsRef.current === null) {
      prevCoinsRef.current = currentCoins;
      return;
    }
    const diff = currentCoins - prevCoinsRef.current;
    prevCoinsRef.current = currentCoins;
    if (diff === 0) return;

    const id = `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const entry: CoinDelta = { id, amount: diff, createdAt: Date.now() };
    setCoinDeltas((prev) => [...prev.slice(-4), entry]);
    if (diff > 0) playCoinSound(diff >= 50);

    const t = window.setTimeout(() => {
      setCoinDeltas((prev) => prev.filter((x) => x.id !== id));
    }, 2800);
    return () => window.clearTimeout(t);
  }, [currentCoins]);

  // Sync latestAnnouncement from server state snapshots as well as live socket events.
  const stateAnn = state?.latestAnnouncement || null;
  useEffect(() => {
    if (!stateAnn || stateAnn.id === lastAnnIdRef.current) return;
    if (Date.now() - stateAnn.createdAt > 12000) return;
    lastAnnIdRef.current = stateAnn.id;
    setLatestAnnouncement(stateAnn);
  }, [stateAnn?.id, stateAnn?.createdAt]);

  // Reset transient overlays on phase reset / lobby.
  useEffect(() => {
    if (!state || state.phase === 'lobby' || state.phase === 'ended') {
      setHeartbeatPayload(null);
      setLiveSeparation(null);
      if (state?.phase === 'lobby') prevCoinsRef.current = null;
    }
  }, [state?.phase]);

  // Wire all v2 socket listeners.
  useEffect(() => {
    if (!socket) return;

    const onProximity = (p: ProximityPayload) => {
      const cur = stateRef.current;
      if (!cur || cur.phase !== 'active' || cur.me.role !== 'hider') return;
      const level: HeartbeatLevel = p.suppressedByGhost
        ? 0
        : (typeof p.level === 'number' ? p.level : deriveLevelFromLegacyIntensity(p.intensity || 0));
      setHeartbeatPayload({
        ...p,
        level,
        bpm: p.bpm ?? (level === 4 ? 165 : level === 3 ? 125 : level === 2 ? 90 : level === 1 ? 65 : 0),
        thresholds: p.thresholds ?? [p.max || 35, Math.round((p.max || 35) * 0.65), Math.round((p.max || 35) * 0.35), Math.round((p.max || 35) * 0.17)],
        nearestSeekerCount: p.nearestSeekerCount ?? (level > 0 ? 1 : 0),
        suppressedByGhost: Boolean(p.suppressedByGhost),
      });
    };

    const onTtsPlay = (ev: TtsPlayEvent) => {
      playTtsEvent(ev);
    };

    const onAnnouncement = (ann: GmAnnouncement) => {
      if (!ann?.text) return;
      lastAnnIdRef.current = ann.id;
      setLatestAnnouncement(ann);
      playAnnouncementSound(ann.tone);
      if (ann.tone === 'danger') triggerVibration('danger');
      else if (ann.tone === 'warning') triggerVibration('zone');
      else triggerVibration('ping');
    };

    const onChestOpened = (ev: ChestOpenedEvent) => {
      if (!ev?.chestId) return;
      setRecentChestOpen(ev);
      const isMe = ev.userId === stateRef.current?.me?.id;
      if (isMe) {
        playChestSound();
        triggerVibration('chest');
        toast(
          `📦 Coffre ouvert ! +${ev.coinsGained} pièces${ev.bonusBoostKind ? ' + boost bonus !' : ''}`,
          'success',
        );
      }
      window.setTimeout(() => {
        setRecentChestOpen((cur) => (cur?.chestId === ev.chestId ? null : cur));
      }, 4000);
    };

    const onTagBlocked = (ev: TagBlockedEvent) => {
      if (!ev) return;
      setLastTagBlocked(ev);
      playShieldBreakSound();
      triggerVibration('capture');
      const meId = stateRef.current?.me?.id;
      if (ev.targetId === meId) {
        toast(`🛡️ Bouclier brisé ! Tu as bloqué la capture de ${ev.seekerName} (5 s d’immunité).`, 'success');
      } else if (ev.seekerId === meId) {
        toast(`🛡️ ${ev.targetName} avait un Bouclier ! Capture bloquée.`, 'warning');
      }
      window.setTimeout(() => {
        setLastTagBlocked((cur) => (cur?.createdAt === ev.createdAt ? null : cur));
      }, 4500);
    };

    const onSquadSeparation = (payload: { squadId?: string; state?: SquadSeparationState }) => {
      if (!payload?.state) return;
      const mySquadId = stateRef.current?.me?.squadId;
      if (mySquadId && payload.squadId && payload.squadId !== mySquadId) return;
      setLiveSeparation((prev) => {
        if (payload.state!.violating && !prev?.violating) {
          playSeparationAlertSound();
          triggerVibration('separation');
        }
        return payload.state!;
      });
    };

    const onGameInvite = (invite: GameInvite) => {
      if (!invite?.code) return;
      setPendingInvite(invite);
      toast(`📨 ${invite.fromName} invite « ${invite.groupName} » dans ${invite.gameName} (${invite.code})`, 'info');
    };

    socket.on('proximity', onProximity);
    socket.on('tts:play', onTtsPlay);
    socket.on('gm:announcement', onAnnouncement);
    socket.on('chest:opened', onChestOpened);
    socket.on('tag:blocked', onTagBlocked);
    socket.on('squad:separation', onSquadSeparation);
    socket.on('game:invite', onGameInvite);

    return () => {
      socket.off('proximity', onProximity);
      socket.off('tts:play', onTtsPlay);
      socket.off('gm:announcement', onAnnouncement);
      socket.off('chest:opened', onChestOpened);
      socket.off('tag:blocked', onTagBlocked);
      socket.off('squad:separation', onSquadSeparation);
      socket.off('game:invite', onGameInvite);
    };
  }, [socket]);

  // Compute effective heartbeat level (respecting Ghost active effect & phase).
  const isGhostActive = Boolean(
    state?.me?.activeEffects?.ghostUntil && state.me.activeEffects.ghostUntil > (state.serverNow || Date.now()),
  );
  const heartbeatLevel: HeartbeatLevel = useMemo(() => {
    if (!state || state.phase !== 'active' || state.me.role !== 'hider' || isGhostActive) return 0;
    if (heartbeatPayload) return heartbeatPayload.suppressedByGhost ? 0 : heartbeatPayload.level;
    if (legacyHeartbeat?.suppressedByGhost) return 0;
    if (typeof legacyHeartbeat?.level === 'number') return legacyHeartbeat.level;
    return deriveLevelFromLegacyIntensity(legacyHeartbeat?.intensity || 0);
  }, [state?.phase, state?.me.role, isGhostActive, heartbeatPayload, legacyHeartbeat?.intensity, legacyHeartbeat?.level, legacyHeartbeat?.suppressedByGhost]);

  // Leak-free multi-level heartbeat cadence loop (drives sound + haptics at the right BPM!).
  useEffect(() => {
    if (!autoHeartbeatLoop || heartbeatLevel <= 0) return;
    const intervalMs = HEARTBEAT_INTERVALS_MS[heartbeatLevel as Exclude<HeartbeatLevel, 0>];
    playHeartbeat(heartbeatLevel);
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      playHeartbeat(heartbeatLevel);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [autoHeartbeatLoop, heartbeatLevel]);

  const dismissAnnouncement = useCallback(() => setLatestAnnouncement(null), []);
  const dismissCoinDelta = useCallback((id: string) => {
    setCoinDeltas((prev) => prev.filter((c) => c.id !== id));
  }, []);
  const dismissInvite = useCallback(() => setPendingInvite(null), []);

  const squads = useMemo(() => createSquadActions(act), [act]);
  const shop = useMemo(() => createShopActions(act), [act]);
  const gm = useMemo(() => createGmActions(act), [act]);
  const applyPreset = useCallback((presetId: PresetId) => act('lobby:applyPreset', { presetId }), [act]);
  const sendTaunt = useCallback((emoji: string, mapPin = false) => act('taunt:send', { emoji, mapPin }), [act]);

  const shopCatalog = useMemo(
    () => (state?.shopCatalog?.length ? state.shopCatalog : resolveShopCatalog(state?.settings)),
    [state?.shopCatalog, state?.settings],
  );

  const separation = liveSeparation || state?.me?.separation || null;

  return {
    heartbeatLevel,
    heartbeatPayload,
    latestAnnouncement,
    dismissAnnouncement,
    coinDeltas,
    dismissCoinDelta,
    activeTts,
    stopTts,
    recentChestOpen,
    lastTagBlocked,
    separation,
    pendingInvite,
    dismissInvite,
    shopCatalog,
    squads,
    shop,
    gm,
    markerDraft,
    setMarkerDraft,
    applyPreset,
    sendTaunt,
  };
}

export const GameContext = createContext<GameContextValue | null>(null);

function GameProviderWithRuntime({
  value,
  autoHeartbeatLoop,
  children,
}: {
  value: GameBaseContextValue;
  autoHeartbeatLoop: boolean;
  children: ReactNode;
}) {
  const v2 = useGameV2Runtime({
    socket: value.socket,
    state: value.state,
    act: value.act,
    legacyHeartbeat: value.heartbeat,
    autoHeartbeatLoop,
  });
  return <GameProviderProvided value={value} runtime={v2}>{children}</GameProviderProvided>;
}

function GameProviderProvided({
  value,
  runtime,
  children,
}: {
  value: GameBaseContextValue;
  runtime: GameV2Runtime;
  children: ReactNode;
}) {
  const merged = useMemo<GameContextValue>(() => ({
    ...value,
    ...runtime,
    heartbeat: {
      meters: runtime.heartbeatPayload ? runtime.heartbeatPayload.meters : value.heartbeat.meters,
      intensity: runtime.heartbeatPayload ? runtime.heartbeatPayload.intensity : value.heartbeat.intensity,
      level: runtime.heartbeatLevel,
      suppressedByGhost: runtime.heartbeatPayload?.suppressedByGhost ?? value.heartbeat.suppressedByGhost,
    },
  }), [value, runtime]);

  return <GameContext.Provider value={merged}>{children}</GameContext.Provider>;
}

/**
 * Drop-in provider that enriches GameBaseContextValue with all v2 realtime listeners,
 * TTS queue, multi-level heartbeat cadence, and typed Squad / Shop / GM action helpers.
 * Pass `runtime` if the parent (e.g. GameScreen) already invoked `useGameV2Runtime()`.
 */
export function GameProvider({
  value,
  runtime,
  autoHeartbeatLoop = true,
  children,
}: {
  value: GameBaseContextValue;
  runtime?: GameV2Runtime;
  autoHeartbeatLoop?: boolean;
  children: ReactNode;
}) {
  if (runtime) {
    return <GameProviderProvided value={value} runtime={runtime}>{children}</GameProviderProvided>;
  }
  return <GameProviderWithRuntime value={value} autoHeartbeatLoop={autoHeartbeatLoop}>{children}</GameProviderWithRuntime>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used inside GameContext');
  return ctx;
}
