import type { CustomEmojiShortcode } from './emojis';

export type { CustomEmojiShortcode, CustomEmojiCategory, CustomEmojiDef } from './emojis';
export { CUSTOM_EMOJI_SHORTCODES } from './emojis';

export type Role = 'gm' | 'hider' | 'seeker' | 'spectator';
export type PlayableRole = 'hider' | 'seeker' | 'spectator';
export type Phase = 'lobby' | 'countdown' | 'hiding' | 'active' | 'paused_danger' | 'ended';
export type Channel = 'global' | 'seekers' | 'hiders' | 'squad' | 'gm';
export type VoiceChannel = 'global' | 'seekers' | 'hiders' | 'squad' | 'gm';
export type PingKind = 'precise' | 'imprecise';
export type LegacyBoostKind = 'radar' | 'lock' | 'ghost' | 'decoy';
export type ShopBoostKind =
  | 'ghost'
  | 'shield'
  | 'decoy'
  | 'jammer'
  | 'smoke_veil'
  | 'tracker'
  | 'sonar_pulse'
  | 'tag_reach'
  | 'coin_surge';
export type BoostKind = LegacyBoostKind | ShopBoostKind;
export type TauntEmoji = '😂' | '👋' | '🔥' | '🫣' | '🤫' | '😱' | '🎯' | '💨' | '🐔' | '👀' | CustomEmojiShortcode;
export type PresetId = 'classic' | 'tactical_shop' | 'battle_royale' | 'squad_hunt';
export type SeparationPenaltyMode = 'warning' | 'ping_reveal' | 'capture_lock';
export type ZoneOutsidePenaltyMode = 'warning' | 'ping_reveal' | 'auto_capture';
export type CaptureMode = 'convert_seeker' | 'eliminate_spectator';
export type HeartbeatLevel = 0 | 1 | 2 | 3 | 4;
export type Theme = 'light' | 'dark' | 'night';
export type MapTileStyle = 'google_light' | 'google_night' | 'google_satellite' | 'google_hybrid' | 'esri_dark' | 'esri_light';
export type MapLabelMode = 'smart' | 'all' | 'compact';
export type PickMode = 'hub' | 'center' | 'meeting' | 'chest' | 'zone' | 'decoy' | 'marker' | 'sim' | null;
export type TtsLang = 'fr' | 'en' | 'zh';
export type TtsVoiceGender = 'male' | 'female';
export type ShopPresetId = 'full' | 'stealth_only' | 'no_tracker' | 'flash_sale' | 'hardcore';
export type GmMarkerKind = 'objective' | 'danger' | 'safe' | 'bonus' | 'info';

export interface ShopBoostOverride {
  enabled?: boolean;
  price?: number | null;
  durationSec?: number | null;
  cooldownSec?: number | null;
  allowedRoles?: ('hider' | 'seeker')[];
  maxPerPlayer?: number | null;
  globalStock?: number | null;
}

export interface Bounty {
  id: string;
  targetUserId: string;
  targetName?: string;
  rewardCoins: number;
  createdAt: number;
  expiresAt?: number | null;
  byName?: string;
  reason?: string | null;
}

export interface GmMarker {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: GmMarkerKind;
  audience: 'all' | 'hiders' | 'seekers';
  createdAt: number;
  expiresAt?: number | null;
  byName?: string;
  createdByName?: string;
}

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
  // Preset tracking
  presetId: PresetId | 'custom';

  // Core pings & timers
  pingMode: PingKind;
  pingIntervalSec: number;
  pingRadiusMeters: number;
  countdownSec: number;
  hideDurationSec: number;
  seekerHubWarningMeters: number;
  timeLimitMin: number;

  // Play area & points
  playArea: { centerLat: number; centerLng: number; radiusMeters: number };
  hub: { lat: number; lng: number; label: string };
  meetingPoint: { lat: number; lng: number; label: string } | null;

  // Shrinking play zone
  shrinkingZoneEnabled: boolean;
  zoneInitialRadiusMeters: number;
  zoneFinalRadiusMeters: number;
  zoneShrinkStartDelaySec: number;
  zoneShrinkDurationSec: number;
  zoneShrinkStages: number;
  zoneStageHoldSec: number;
  zoneDriftCenter: boolean;
  zoneOutsideGraceSec: number;
  zoneOutsidePenalty: ZoneOutsidePenaltyMode;

  // Roles, GM & spectators
  allowHiderGm: boolean;
  hostOmniscience: boolean;
  spectatorFullVision: boolean;
  captureMode: CaptureMode;

  // Squads & no-separation rule
  maxSquadSize: number;
  hunterGroupNoSplit: boolean;
  hiderGroupNoSplit: boolean;
  groupMaxSeparationMeters: number;
  groupSeparationGraceSec: number;
  groupSeparationPenalty: SeparationPenaltyMode;

  // Anti-cheat & tagging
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
  seekerTaggingEnabled: boolean;
  emergencyVideo: boolean;

  // Multi-level proximity heartbeat
  heartbeatEnabled: boolean;
  heartbeatMeters: number;
  heartbeatThresholds: [number, number, number, number] | null;

  // Legacy map boosts
  boostsEnabled: boolean;
  boostIntervalSec: number;
  boostTtlSec: number;
  maxBoosts: number;

  // Economy, loot chests & boost shop
  economyEnabled: boolean;
  shopEnabled: boolean;
  shopOpen: boolean;
  startingCoins: number;
  passiveCoinsEnabled: boolean;
  passiveCoinsAmount: number;
  seekerPassiveCoinsAmount: number;
  passiveCoinsIntervalSec: number;
  captureRewardCoins: number;
  squadCaptureBonusCoins: number;
  chestsEnabled: boolean;
  chestSpawnIntervalSec: number;
  maxChests: number;
  chestTtlSec: number;
  chestMinCoins: number;
  chestMaxCoins: number;
  chestCollectRadiusMeters: number;
  chestBoostDropChance: number;
  shopPriceMultiplier: number;
  maxInventorySlots: number;
  boostPrices: Partial<Record<ShopBoostKind, number>>;
  shopConfig: Partial<Record<ShopBoostKind, ShopBoostOverride>>;

  // Speechify TTS announcements
  ttsAnnouncementsEnabled: boolean;
  ttsLang: TtsLang;
  ttsVoiceGender: TtsVoiceGender;
}

export interface PlayerStats {
  distanceMeters: number;
  pingsSent: number;
  boostsCollected: number;
  tagsMade: number;
  chestsOpened?: number;
  coinsEarned?: number;
}

export interface SquadSeparationState {
  violating: boolean;
  maxDistanceMeters: number;
  violatingSince: number | null;
  graceRemainingMs: number;
  penaltyActive: boolean;
  captureLocked: boolean;
  actionsLocked: boolean;
  outlierIds: string[];
}

export interface Squad {
  id: string;
  name: string;
  color: string;
  emoji: string;
  leaderId: string;
  sourceGroupId: string | null;
  memberIds: string[];
  assignedRole: PlayableRole | null;
  createdAt: number;
  separation?: SquadSeparationState | null;
}

export type ZoneStatus = 'static' | 'waiting' | 'warning' | 'shrinking' | 'final' | 'paused';

export interface ZoneCircle {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
}

export interface ZoneState {
  enabled: boolean;
  status: ZoneStatus;
  stage: number;
  totalStages: number;
  current: ZoneCircle;
  stageStart: ZoneCircle;
  next: ZoneCircle | null;
  shrinkStartedAt: number | null;
  shrinkEndsAt: number | null;
  nextChangeAt: number | null;
  pausedByGm: boolean;
}

export type ChestTier = 'common' | 'rare' | 'epic';

export interface LootChest {
  id: string;
  tier: ChestTier;
  lat: number;
  lng: number;
  coinsRange: [number, number];
  coinsReward?: number;
  hasBonusBoost?: boolean;
  spawnedAt: number;
  expiresAt: number;
  spawnedByGm?: boolean;
}

export interface DecoyBeacon {
  id: string;
  ownerId: string;
  ownerName: string;
  lat: number;
  lng: number;
  createdAt: number;
  expiresAt: number;
}

export interface InventoryItem {
  id: string;
  kind: ShopBoostKind;
  acquiredAt: number;
  source: 'shop' | 'chest' | 'gm';
}

export interface PlayerEconomy {
  coins: number;
  totalCoinsEarned: number;
  totalCoinsSpent: number;
  chestsOpened: number;
  nextPassiveCoinAt: number | null;
  inventory: InventoryItem[];
  cooldowns: Partial<Record<ShopBoostKind, number>>;
  purchasesByKind?: Partial<Record<ShopBoostKind, number>>;
}

export interface PlayerActiveEffects {
  ghostPings: number;
  decoyNext: boolean;
  ghostUntil: number | null;
  shieldCharges: number;
  shieldUntil: number | null;
  tagImmunityUntil: number | null;
  jammerUntil: number | null;
  smokeVeilUntil: number | null;
  coinSurgeUntil: number | null;
  tagReachUntil: number | null;
  trackerUntil: number | null;
  trackerTargetId: string | null;
  trackerTargetIsDecoy: boolean;
  revealedUntil: number | null;
  tagStunUntil: number | null;
}

export interface TrackerLockView {
  targetId: string;
  targetName: string;
  isDecoy?: boolean;
  lat: number;
  lng: number;
  distanceMeters: number;
  bearingDeg: number;
  trail: TrailPoint[];
  expiresAt: number;
  updatedAt: number;
}

export interface ShopBoostDef {
  kind: ShopBoostKind;
  label: string;
  shortDesc: string;
  emojiShortcode: CustomEmojiShortcode;
  fallbackIcon: string;
  allowedRoles: ('hider' | 'seeker')[];
  basePrice: number;
  price: number;
  durationSec: number;
  cooldownSec: number;
  enabled?: boolean;
  maxPerPlayer?: number | null;
  globalStock?: number | null;
  remainingGlobalStock?: number | null;
  needsLocation?: boolean;
  needsOptionalTarget?: boolean;
}

export interface VoiceMember {
  id: string;
  displayName: string;
  emoji: string;
  color: string;
  role: Role;
  squadId?: string | null;
  channel?: VoiceChannel;
  serverMuted?: boolean;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
}

export interface ProximityPayload {
  meters: number | null;
  max: number;
  intensity: number;
  level: HeartbeatLevel;
  bpm: number;
  thresholds: [number, number, number, number];
  nearestSeekerCount: number;
  suppressedByGhost: boolean;
  createdAt: number;
}

export interface GmAnnouncement {
  id: string;
  text: string;
  byName: string;
  tone: 'info' | 'warning' | 'danger' | 'success';
  audience: 'all' | 'hiders' | 'seekers';
  createdAt: number;
}

export type TtsCueId =
  | 'countdown_start' | 'countdown_3' | 'countdown_2' | 'countdown_1'
  | 'headstart_start' | 'headstart_warning_30' | 'hunt_start'
  | 'zone_warning' | 'zone_shrinking' | 'zone_final'
  | 'player_captured' | 'player_revived'
  | 'boost_ghost' | 'boost_shield' | 'boost_shield_break' | 'boost_decoy'
  | 'boost_tracker' | 'boost_sonar' | 'boost_jammer' | 'boost_smoke' | 'boost_surge'
  | 'chest_spawn' | 'chest_opened'
  | 'squad_separation_warning' | 'squad_separation_penalty' | 'squad_reunited'
  | 'danger_alert' | 'game_paused' | 'game_resumed'
  | 'victory_seekers' | 'victory_hiders' | 'victory_draw'
  | 'gm_custom';

export interface TtsPlayEvent {
  id: string;
  cueId: TtsCueId;
  text: string;
  lang: TtsLang;
  gender?: TtsVoiceGender;
  audioUrl: string | null;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  audience: 'all' | 'hiders' | 'seekers' | 'gm' | 'squad' | 'self';
  interrupt?: boolean;
  createdAt: number;
}

export interface TtsCuesResponse {
  enabled: boolean;
  liveEnabled?: boolean;
  packAvailable?: boolean;
  model?: string;
  defaultLang: TtsLang;
  defaultGender?: TtsVoiceGender;
  langs?: TtsLang[];
  genders?: TtsVoiceGender[];
  voices: { fr: string; en: string; zh?: string; male?: string; female?: string };
  cues: Record<TtsCueId, { fr: string; en: string; zh?: string }>;
}

export interface TtsSpeakResponse {
  id: string;
  url: string;
  mime: string;
  cached: boolean;
  source?: string;
  text: string;
  lang?: TtsLang;
  gender?: TtsVoiceGender;
  voiceId?: string | null;
}

export interface ChestOpenedEvent {
  chestId: string;
  userId: string;
  userName: string;
  tier: ChestTier;
  coinsGained: number;
  bonusBoostKind?: ShopBoostKind | null;
  lat: number;
  lng: number;
}

export interface TagBlockedEvent {
  seekerId: string;
  seekerName: string;
  targetId: string;
  targetName: string;
  reason: 'shield' | 'immunity';
  createdAt: number;
}

export interface GameInvite {
  gameId: string;
  code: string;
  gameName: string;
  fromName: string;
  groupId: string;
  groupName: string;
}

export interface CoinDelta {
  id: string;
  amount: number;
  reason?: string;
  createdAt: number;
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
  outsideSince?: number | null;
  heightViolation?: boolean;
  pingShrinkFactor?: number;
  effectivePingRadiusMeters?: number | null;
  nextPingAt?: number | null;
  effects?: { ghostPings: number; decoyNext: boolean };
  activeEffects?: PlayerActiveEffects;
  economy?: PlayerEconomy;
  camping?: { since: number | null; flagged: boolean; flaggedCount: number };
  squadId?: string | null;
  chatMuted?: boolean;
  voiceMuted?: boolean;
  shopLocked?: boolean;
  captureLocked?: boolean;
  actionsLocked?: boolean;
  fused?: DuoFusion | null;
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
  hasOmniscience?: boolean;
  channels: Channel[];
  voiceChannels?: VoiceChannel[];
  currentVoiceChannel?: VoiceChannel | null;
  pingRadiusNow: number | null;
  activeTagId: string | null;
  fused?: DuoFusion | null;
  duoPartner?: { id: string; displayName: string; emoji: string } | null;
  economy?: PlayerEconomy;
  activeEffects?: PlayerActiveEffects;
  trackerLock?: TrackerLockView | null;
  jammedUntil?: number | null;
  separation?: SquadSeparationState | null;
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
  audience: 'all' | 'gm' | 'seekers' | 'hiders' | 'squad';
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
  countdownEndsAt?: number | null;
  hideEndsAt: number | null;
  activeStartedAt: number | null;
  matchEndsAt?: number | null;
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
  voiceMembers: VoiceMember[];
  voiceRooms?: Partial<Record<VoiceChannel, VoiceMember[]>>;
  availableChannels: Channel[];
  availableVoiceChannels?: VoiceChannel[];
  zone?: ZoneState;
  squads?: Squad[];
  chests?: LootChest[];
  decoys?: DecoyBeacon[];
  shopCatalog?: ShopBoostDef[];
  bounties?: Bounty[];
  gmMarkers?: GmMarker[];
  latestAnnouncement?: GmAnnouncement | null;
  revealAllUntil?: number | null;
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
  stats: { pingsSent: number; tagsMade: number; boostsCollected: number; chestsOpened?: number; coinsEarned?: number };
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
  me: { role: Role; startingRole: Role; stats: { pingsSent: number; tagsMade: number; boostsCollected: number; chestsOpened?: number; coinsEarned?: number } } | null;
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

export interface ConfigResponse extends IceConfig {
  serverVersion?: string;
  protocolVersion?: number;
  minClientProtocol?: number;
  minClientVersion?: string;
  supportedProtocols?: number[];
  capabilities?: string[];
  ttsEnabled?: boolean;
  ttsLiveEnabled?: boolean;
  ttsPackAvailable?: boolean;
  ttsDefaultLang?: TtsLang;
  ttsDefaultGender?: TtsVoiceGender;
  ttsLangs?: TtsLang[];
  ttsGenders?: TtsVoiceGender[];
  presets?: { id: PresetId; label: string; settings: Partial<GameSettings> }[];
  shopCatalog?: ShopBoostDef[];
  customEmojis?: CustomEmojiShortcode[];
}

// ───────────────────────── Preferences Schemas ─────────────────────────

export type VibrationIntensity = 'off' | 'light' | 'medium' | 'strong';
export type VibrationPreset = 'pulse' | 'double' | 'triple' | 'heartbeat' | 'alarm' | 'sos' | 'custom';
export type VibrationEventKey =
  | 'heartbeat'
  | 'ping'
  | 'capture'
  | 'boost'
  | 'chest'
  | 'zone'
  | 'separation'
  | 'chat'
  | 'countdown'
  | 'danger';

export interface VibrationEventPref {
  enabled: boolean;
  preset: VibrationPreset;
  customPatternMs?: number[];
}

export interface VibrationPrefs {
  master: boolean;
  intensity: VibrationIntensity;
  events: Record<VibrationEventKey, VibrationEventPref>;
}

export interface MapPrefs {
  tileStyle: MapTileStyle;
  autoFollowTheme: boolean;
  labelMode: MapLabelMode;
  showTrails: boolean;
  showZonePreview: boolean;
  showChests: boolean;
  smoothZoomLod: boolean;
  enable3D: boolean;
}

export interface AudioPrefs {
  sound: boolean;
  ttsEnabled: boolean;
  ttsVolume: number;
  ttsLang: TtsLang;
  ttsGender: TtsVoiceGender;
  sfxVolume: number;
  heartbeatSound: boolean;
}

// ───────────────────────── Labels & Defaults ─────────────────────────

export const ROLE_LABELS: Record<Role, string> = {
  gm: 'Game Master',
  hider: 'Cacheur',
  seeker: 'Chasseur',
  spectator: 'Spectateur',
};

export const ROLE_SHORT: Record<Role, string> = {
  gm: 'GM',
  hider: 'Cacheur',
  seeker: 'Chasseur',
  spectator: 'Spec',
};

export const CHANNEL_LABELS: Record<Channel, string> = {
  global: 'Général',
  seekers: 'Chasseurs',
  hiders: 'Cacheurs',
  squad: 'Escouade',
  gm: 'GM',
};

export const VOICE_CHANNEL_LABELS: Record<VoiceChannel, string> = {
  global: 'Général',
  seekers: 'Chasseurs',
  hiders: 'Cacheurs',
  squad: 'Escouade',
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
  sonar: 'Impulsion Sonar',
  separation: 'Séparation d’escouade',
  out_of_zone: 'Hors de la zone',
  reveal: 'Révélation GM',
};

export const TAUNT_EMOJIS: TauntEmoji[] = ['😂', '👋', '🔥', '🫣', '🤫', '😱', '🎯', '💨', '🐔', '👀'];

export const AVATAR_EMOJIS = ['🎯', '🦊', '🐺', '👻', '🥷', '🦉', '🐍', '🔥', '🌙', '⚡', '🕵️', '🐙', '🦇', '🎭', '🧭', '💀'];
export const AVATAR_COLORS = ['#ff5a1f', '#35e0ff', '#b7f34a', '#ffca3a', '#ff5d8f', '#a78bfa', '#4ade80', '#fb923c'];

export const DEFAULT_SETTINGS: GameSettings = {
  presetId: 'custom',
  pingMode: 'imprecise',
  pingIntervalSec: 45,
  pingRadiusMeters: 80,
  countdownSec: 0,
  hideDurationSec: 120,
  seekerHubWarningMeters: 30,
  playArea: { centerLat: 48.8566, centerLng: 2.3522, radiusMeters: 750 },
  hub: { lat: 48.8566, lng: 2.3522, label: 'Hub de départ' },
  meetingPoint: { lat: 48.8566, lng: 2.3522, label: 'Point de rassemblement' },
  shrinkingZoneEnabled: false,
  zoneInitialRadiusMeters: 0,
  zoneFinalRadiusMeters: 100,
  zoneShrinkStartDelaySec: 180,
  zoneShrinkDurationSec: 600,
  zoneShrinkStages: 4,
  zoneStageHoldSec: 45,
  zoneDriftCenter: true,
  zoneOutsideGraceSec: 15,
  zoneOutsidePenalty: 'ping_reveal',
  allowHiderGm: true,
  hostOmniscience: false,
  spectatorFullVision: false,
  captureMode: 'convert_seeker',
  maxSquadSize: 6,
  hunterGroupNoSplit: false,
  hiderGroupNoSplit: false,
  groupMaxSeparationMeters: 35,
  groupSeparationGraceSec: 20,
  groupSeparationPenalty: 'ping_reveal',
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
  heartbeatEnabled: true,
  heartbeatMeters: 35,
  heartbeatThresholds: null,
  boostsEnabled: true,
  boostIntervalSec: 45,
  boostTtlSec: 180,
  maxBoosts: 6,
  economyEnabled: true,
  shopEnabled: true,
  shopOpen: true,
  startingCoins: 100,
  passiveCoinsEnabled: true,
  passiveCoinsAmount: 15,
  seekerPassiveCoinsAmount: 10,
  passiveCoinsIntervalSec: 60,
  captureRewardCoins: 75,
  squadCaptureBonusCoins: 25,
  chestsEnabled: true,
  chestSpawnIntervalSec: 60,
  maxChests: 5,
  chestTtlSec: 240,
  chestMinCoins: 25,
  chestMaxCoins: 80,
  chestCollectRadiusMeters: 15,
  chestBoostDropChance: 0.25,
  shopPriceMultiplier: 1,
  maxInventorySlots: 4,
  boostPrices: {},
  shopConfig: {},
  ttsAnnouncementsEnabled: true,
  ttsLang: 'fr',
  ttsVoiceGender: 'female',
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
  mapPin?: boolean;
  createdAt: number;
}

export interface Notice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  createdAt: number;
}
