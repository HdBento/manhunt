export type Role = 'gm' | 'hider' | 'seeker';
export type Phase = 'lobby' | 'hiding' | 'active' | 'paused_danger' | 'ended';
export type Channel = 'global' | 'seekers' | 'hiders' | 'gm';
export type PingKind = 'precise' | 'imprecise';
export type BoostKind = 'radar' | 'lock' | 'ghost' | 'decoy';
export type TauntEmoji = '😂' | '👋' | '🔥' | '🫣' | '🤫' | '😱' | '🎯' | '💨' | '🐔' | '👀';
export type Theme = 'dark' | 'night';

export interface User {
  id: string;
  username: string;
  displayName: string;
  emoji: string;
  color: string;
  createdAt?: number;
  online?: boolean;
  email?: string | null;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
}

export interface FriendEntry extends User {
  online: boolean;
  since?: number;
  relationship?: Relationship;
}

export type Relationship = 'none' | 'friends' | 'incoming' | 'outgoing';

export interface FriendsData {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

export interface GroupMember extends User {
  online: boolean;
  isOwner?: boolean;
  joined_at?: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  userId: string;
  displayName: string;
  emoji: string;
  color?: string;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
  text: string;
  createdAt: number;
}

export interface Group {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  createdAt: number;
  isOwner: boolean;
  members: GroupMember[];
  lastMessage: GroupMessage | null;
}

export interface GameSettings {
  pingMode: PingKind;
  pingIntervalSec: number;
  pingRadiusMeters: number;
  hideDurationSec: number;
  playArea: { centerLat: number; centerLng: number; radiusMeters: number };
  hub: { lat: number; lng: number; label: string };
  meetingPoint: { lat: number; lng: number; label: string } | null;
  allowHiderGm: boolean;
  noCamping: boolean;
  campingRadiusMeters: number;
  campingSeconds: number;
  loopShrink: boolean;
  loopWindowSec: number;
  loopRadiusMeters: number;
  heightLimitEnabled: boolean;
  maxHeightMeters: number;
  referenceAltitudeMeters: number;
  tagRadiusMeters: number;
  contestWindowSec: number;
  heartbeatMeters: number;
  boostsEnabled: boolean;
  boostIntervalSec: number;
  boostTtlSec: number;
  maxBoosts: number;
  timeLimitMin: number;
  emergencyVideo: boolean;
  seekerTaggingEnabled: boolean;
}

export interface PlayerStats {
  distanceMeters: number;
  pingsSent: number;
  boostsCollected: number;
  tagsMade: number;
}

export interface Player {
  id: string;
  username: string;
  displayName: string;
  emoji: string;
  color: string;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
  role: Role;
  startingRole: Role;
  connected: boolean;
  isHost: boolean;
  isManager: boolean;
  joinedAt: number;
  stats: PlayerStats;
  lat?: number | null;
  lng?: number | null;
  accuracy?: number | null;
  altitude?: number | null;
  heading?: number | null;
  speed?: number | null;
  updatedAt?: number | null;
  outsideArea?: boolean;
  heightViolation?: boolean;
  pingShrinkFactor?: number;
  effectivePingRadiusMeters?: number | null;
  nextPingAt?: number | null;
  effects?: { ghostPings: number; decoyNext: boolean };
  camping?: { since: number | null; flagged: boolean; flaggedCount: number };
}

export interface DuoFusion {
  active: boolean;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  distanceMeters: number | null;
  partnerId: string;
  updatedAt: number;
}

export interface Me extends Player {
  canManage: boolean;
  channels: Channel[];
  pingRadiusNow: number | null;
  activeTagId: string | null;
  fused?: DuoFusion | null;
  duoPartner?: { id: string; displayName: string; emoji: string } | null;
}

export interface Ping {
  id: string;
  playerId: string;
  playerName: string;
  kind: PingKind;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdAt: number;
  reason: string;
  note: string | null;
  photoMediaId: string | null;
}

export interface Boost {
  id: string;
  kind: BoostKind;
  label: string;
  icon: string;
  targetRole: 'hider' | 'seeker';
  lat: number;
  lng: number;
  spawnedAt: number;
  expiresAt: number;
}

export type TagStatus = 'pending' | 'confirmed' | 'contested' | 'upheld' | 'rejected';

export interface Tag {
  id: string;
  seekerId: string;
  seekerName: string;
  targetId: string;
  targetName: string;
  lat: number;
  lng: number;
  distance: number;
  createdAt: number;
  status: TagStatus;
  expiresAt?: number | null;
  contestReason: string | null;
  contestedAt: number | null;
  resolveAt: number | null;
  resolvedAt: number | null;
  resolvedBy: string | null;
}

export interface GameEvent {
  id: string;
  type: string;
  message: string;
  audience: 'all' | 'gm' | 'seekers' | 'hiders';
  createdAt: number;
  data?: Record<string, unknown>;
}

export interface Danger {
  id: string;
  type: 'danger' | 'injury' | 'gm_pause';
  message: string;
  byUserId: string;
  byName: string;
  createdAt: number;
  lat: number | null;
  lng: number | null;
  rendezvous: { lat: number; lng: number };
  active: boolean;
  videoRequested: boolean;
}

export interface TrailPoint { lat: number; lng: number; t: number }

export interface GameState {
  id: string;
  code: string;
  name: string;
  hostUserId: string;
  phase: Phase;
  prevPhase: Phase | null;
  createdAt: number;
  startedAt: number | null;
  phaseStartedAt: number | null;
  hideEndsAt: number | null;
  activeStartedAt: number | null;
  totalPausedMs: number;
  pauseStartedAt: number | null;
  serverNow: number;
  settings: GameSettings;
  me: Me;
  players: Player[];
  pings: Ping[];
  boosts: Boost[];
  trails: Record<string, TrailPoint[]>;
  tags: Tag[];
  events: GameEvent[];
  danger: Danger | null;
  meetingPoint: { lat: number; lng: number; label?: string };
  voiceMembers: { id: string; displayName: string; emoji: string; color: string; role: Role }[];
  availableChannels: Channel[];
  winner: 'seekers' | 'hiders' | 'draw' | null;
  endReason: string | null;
  endMessage: string | null;
  endedAt: number | null;
  elapsedMs: number;
}

export interface ChatMessage {
  id: string;
  gameId?: string;
  channel: Channel;
  userId: string;
  displayName: string;
  emoji?: string;
  color?: string;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
  role: Role;
  text: string;
  createdAt: number;
}

export interface MediaMeta {
  id: string;
  gameId: string;
  userId: string;
  kind: 'photo' | 'video' | 'emergency';
  pingId: string | null;
  mime: string;
  size: number;
  durationMs: number | null;
  encrypted: boolean;
  createdAt: number;
}

export interface HistoryPlayer {
  id: string;
  displayName: string;
  username: string;
  emoji: string;
  color: string;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
  role: Role;
  startingRole: Role;
  trail: TrailPoint[];
  trailDistanceMeters: number;
  stats: { pingsSent: number; tagsMade: number; boostsCollected: number };
}

export interface HistoryGame {
  id: string;
  code: string;
  name: string;
  createdAt: number;
  endedAt: number;
  durationMs: number;
  winner: 'seekers' | 'hiders' | 'draw' | null;
  endReason: string | null;
  endMessage: string | null;
  settings: Record<string, unknown>;
  playerCount: number;
  me: { role: Role; startingRole: Role; stats: { pingsSent: number; tagsMade: number; boostsCollected: number } } | null;
  players: HistoryPlayer[];
  pings: Ping[];
  tags: Tag[];
  events: GameEvent[];
  route: {
    hub: { lat: number; lng: number; label?: string };
    playArea: { centerLat: number; centerLng: number; radiusMeters: number };
    meetingPoint: { lat: number; lng: number; label?: string } | null;
  };
  pingsCount: number;
}

export interface GeoTarget {
  lat: number;
  lng: number;
}

export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  speed: number | null;
  ts: number;
  source?: 'gps' | 'sim';
}

export interface IceConfig {
  iceServers: RTCIceServer[];
  maxUploadMb: number;
  maxHttpBufferMb: number;
  version: string;
}

export const ROLE_LABELS: Record<Role, string> = {
  gm: 'Game Master',
  hider: 'Cacheur',
  seeker: 'Chasseur',
};

export const ROLE_SHORT: Record<Role, string> = {
  gm: 'GM',
  hider: 'Cacheur',
  seeker: 'Chasseur',
};

export const CHANNEL_LABELS: Record<Channel, string> = {
  global: 'Général',
  seekers: 'Chasseurs',
  hiders: 'Cacheurs',
  gm: 'GM',
};

export const PING_REASON_LABELS: Record<string, string> = {
  auto: 'Ping automatique',
  manual: 'Ping manuel',
  photo: 'Ping photo',
  camping: 'Anti-camping',
  loop: 'Boucle détectée',
  height: 'Limite de hauteur',
  forced: 'Ping forcé par le GM',
  radar: 'Boost Radar',
  lock: 'Boost Verrou',
};

export const TAUNT_EMOJIS: TauntEmoji[] = ['😂', '👋', '🔥', '🫣', '🤫', '😱', '🎯', '💨', '🐔', '👀'];

export const AVATAR_EMOJIS = ['🎯', '🦊', '🐺', '👻', '🥷', '🦉', '🐍', '🔥', '🌙', '⚡', '🕵️', '🐙', '🦇', '🎭', '🧭', '💀'];
export const AVATAR_COLORS = ['#ff5a1f', '#35e0ff', '#b7f34a', '#ffca3a', '#ff5d8f', '#a78bfa', '#4ade80', '#fb923c'];

export const DEFAULT_SETTINGS: GameSettings = {
  pingMode: 'imprecise',
  pingIntervalSec: 45,
  pingRadiusMeters: 80,
  hideDurationSec: 120,
  playArea: { centerLat: 48.8566, centerLng: 2.3522, radiusMeters: 750 },
  hub: { lat: 48.8566, lng: 2.3522, label: 'Hub de départ' },
  meetingPoint: { lat: 48.8566, lng: 2.3522, label: 'Point de rassemblement' },
  allowHiderGm: true,
  noCamping: true,
  campingRadiusMeters: 15,
  campingSeconds: 180,
  loopShrink: true,
  loopWindowSec: 60,
  loopRadiusMeters: 25,
  heightLimitEnabled: true,
  maxHeightMeters: 6,
  referenceAltitudeMeters: 0,
  tagRadiusMeters: 12,
  contestWindowSec: 20,
  heartbeatMeters: 35,
  boostsEnabled: true,
  boostIntervalSec: 45,
  boostTtlSec: 180,
  maxBoosts: 6,
  timeLimitMin: 0,
  emergencyVideo: true,
  seekerTaggingEnabled: true,
};

export type StreamKind = 'live' | 'emergency';

export interface IncomingStream {
  fromUserId: string;
  fromName: string;
  fromEmoji: string;
  fromColor: string;
  fromAvatarUrl?: string | null;
  fromGravatarHash?: string | null;
  streamId: string;
  kind: StreamKind;
  mime: string;
  lastSeq: number;
  lastAt: number;
  active: boolean;
}

export interface Taunt {
  id: string;
  userId: string;
  name: string;
  role: Role;
  emoji: string;
  createdAt: number;
}

export interface Notice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  createdAt: number;
}
