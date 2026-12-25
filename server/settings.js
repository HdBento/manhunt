import { clamp, isFiniteNumber, round7, cleanText } from './utils.js';
import { SHOP_BOOST_KINDS, GAME_PRESET_MAP } from './gameConstants.js';

export const DEFAULT_CENTER = { lat: 48.8566, lng: 2.3522 };

// Note: Raw DEFAULT_SETTINGS preserves v1.0.1 test invariants (countdownSec: 0, heartbeatMeters: 35,
// heartbeatThresholds: null, shrinkingZoneEnabled: false, no-split: false). UI CreateGameModal
// applies the 'tactical_shop' preset (countdownSec: 5, economy+chests+shop on).
export const DEFAULT_SETTINGS = Object.freeze({
  presetId: 'custom',

  pingMode: 'imprecise',
  pingIntervalSec: 45,
  pingRadiusMeters: 80,
  countdownSec: 0,
  hideDurationSec: 120,
  seekerHubWarningMeters: 30,
  playArea: { centerLat: DEFAULT_CENTER.lat, centerLng: DEFAULT_CENTER.lng, radiusMeters: 750 },
  hub: { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, label: 'Hub de départ' },
  meetingPoint: { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, label: 'Point de rassemblement' },

  // Shrinking zone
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

  // Roles & permissions
  allowHiderGm: true,
  hostOmniscience: false,
  spectatorFullVision: false,
  captureMode: 'convert_seeker',

  // Squads & no-separation
  maxSquadSize: 6,
  hunterGroupNoSplit: false,
  hiderGroupNoSplit: false,
  groupMaxSeparationMeters: 35,
  groupSeparationGraceSec: 20,
  groupSeparationPenalty: 'ping_reveal',

  // Anti-cheat & tagging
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
  timeLimitMin: 0,
  emergencyVideo: true,
  seekerTaggingEnabled: true,

  // Multi-level heartbeat
  heartbeatEnabled: true,
  heartbeatMeters: 35,
  heartbeatThresholds: null,

  // Legacy map boosts
  boostsEnabled: true,
  boostIntervalSec: 45,
  boostTtlSec: 180,
  maxBoosts: 6,

  // Economy, chests & boost shop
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

  // Speechify TTS
  ttsAnnouncementsEnabled: true,
  ttsLang: 'fr',
  ttsVoiceGender: 'female',
});

const NUM_BOUNDS = {
  pingIntervalSec: [3, 600, true],
  pingRadiusMeters: [10, 1000, true],
  countdownSec: [0, 60, true],
  hideDurationSec: [0, 1800, true],
  seekerHubWarningMeters: [0, 300, true],
  zoneInitialRadiusMeters: [0, 50000, true],
  zoneFinalRadiusMeters: [25, 25000, true],
  zoneShrinkStartDelaySec: [0, 3600, true],
  zoneShrinkDurationSec: [30, 7200, true],
  zoneShrinkStages: [1, 10, true],
  zoneStageHoldSec: [0, 600, true],
  zoneOutsideGraceSec: [0, 120, true],
  maxSquadSize: [2, 12, true],
  groupMaxSeparationMeters: [10, 300, true],
  groupSeparationGraceSec: [5, 180, true],
  campingRadiusMeters: [5, 100, true],
  campingSeconds: [10, 1800, true],
  loopWindowSec: [10, 600, true],
  loopRadiusMeters: [10, 150, true],
  maxHeightMeters: [0, 100, false],
  referenceAltitudeMeters: [-500, 9000, false],
  tagRadiusMeters: [3, 50, false],
  contestWindowSec: [3, 300, true],
  heartbeatMeters: [10, 300, true],
  boostIntervalSec: [3, 300, true],
  boostTtlSec: [6, 900, true],
  maxBoosts: [1, 20, true],
  timeLimitMin: [0, 600, true],
  startingCoins: [0, 10000, true],
  passiveCoinsAmount: [0, 1000, true],
  seekerPassiveCoinsAmount: [0, 1000, true],
  passiveCoinsIntervalSec: [10, 600, true],
  captureRewardCoins: [0, 5000, true],
  squadCaptureBonusCoins: [0, 2000, true],
  chestSpawnIntervalSec: [10, 600, true],
  maxChests: [0, 30, true],
  chestTtlSec: [20, 1800, true],
  chestMinCoins: [5, 5000, true],
  chestMaxCoins: [5, 5000, true],
  chestCollectRadiusMeters: [5, 60, true],
  chestBoostDropChance: [0, 1, false],
  shopPriceMultiplier: [0.25, 4, false],
  maxInventorySlots: [1, 10, true],
};

const BOOLEANS = [
  'allowHiderGm', 'hostOmniscience', 'spectatorFullVision',
  'shrinkingZoneEnabled', 'zoneDriftCenter',
  'hunterGroupNoSplit', 'hiderGroupNoSplit',
  'noCamping', 'loopShrink', 'heightLimitEnabled', 'boostsEnabled', 'emergencyVideo', 'seekerTaggingEnabled',
  'heartbeatEnabled', 'economyEnabled', 'shopEnabled', 'shopOpen', 'passiveCoinsEnabled', 'chestsEnabled',
  'ttsAnnouncementsEnabled',
];

const ENUMS = {
  pingMode: ['precise', 'imprecise'],
  zoneOutsidePenalty: ['warning', 'ping_reveal', 'auto_capture'],
  captureMode: ['convert_seeker', 'eliminate_spectator'],
  groupSeparationPenalty: ['warning', 'ping_reveal', 'capture_lock'],
  ttsLang: ['fr', 'en', 'zh'],
  ttsVoiceGender: ['male', 'female'],
  presetId: ['classic', 'tactical_shop', 'battle_royale', 'squad_hunt', 'custom'],
};

function normPoint(input, base) {
  if (!input || typeof input !== 'object') return { ...base };
  const lat = isFiniteNumber(input.lat) && input.lat >= -90 && input.lat <= 90 ? round7(input.lat) : base.lat;
  const lng = isFiniteNumber(input.lng) && input.lng >= -180 && input.lng <= 180 ? round7(input.lng) : base.lng;
  const label = typeof input.label === 'string' ? cleanText(input.label, 50) || base.label : base.label;
  return { lat, lng, label };
}

export function deriveHeartbeatThresholds(settings) {
  if (Array.isArray(settings?.heartbeatThresholds) && settings.heartbeatThresholds.length === 4) {
    return settings.heartbeatThresholds;
  }
  const maxM = Math.max(10, Number(settings?.heartbeatMeters) || 35);
  const t1 = Math.round(maxM);
  const t2 = Math.max(4, Math.min(t1 - 1, Math.round(maxM * 0.65)));
  const t3 = Math.max(3, Math.min(t2 - 1, Math.round(maxM * 0.35)));
  const t4 = Math.max(2, Math.min(t3 - 1, Math.round(maxM * 0.17)));
  return [t1, t2, t3, t4];
}

export function normalizeSettings(input = {}, base = DEFAULT_SETTINGS) {
  const out = structuredClone(base);
  if (!input || typeof input !== 'object') return out;

  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (key in input && allowed.includes(input[key])) out[key] = input[key];
  }

  for (const [key, [min, max, isInt]] of Object.entries(NUM_BOUNDS)) {
    if (key in input && isFiniteNumber(input[key])) {
      let v = clamp(input[key], min, max);
      if (isInt) v = Math.round(v);
      out[key] = v;
    }
  }

  for (const key of BOOLEANS) {
    if (key in input && typeof input[key] === 'boolean') out[key] = input[key];
  }

  if (input.playArea && typeof input.playArea === 'object') {
    const pa = input.playArea;
    const centerLat = isFiniteNumber(pa.centerLat) && pa.centerLat >= -90 && pa.centerLat <= 90
      ? round7(pa.centerLat) : out.playArea.centerLat;
    const centerLng = isFiniteNumber(pa.centerLng) && pa.centerLng >= -180 && pa.centerLng <= 180
      ? round7(pa.centerLng) : out.playArea.centerLng;
    const radiusMeters = isFiniteNumber(pa.radiusMeters)
      ? Math.round(clamp(pa.radiusMeters, 50, 50000)) : out.playArea.radiusMeters;
    out.playArea = { centerLat, centerLng, radiusMeters };
  }

  if (input.hub && typeof input.hub === 'object') {
    out.hub = normPoint({ ...input.hub, label: input.hub.label ?? 'Hub de départ' }, out.hub);
  }

  if (input.meetingPoint !== undefined) {
    if (input.meetingPoint === null) {
      out.meetingPoint = null;
    } else if (typeof input.meetingPoint === 'object') {
      out.meetingPoint = normPoint(input.meetingPoint, out.meetingPoint || out.hub);
    }
  }

  if ('heartbeatThresholds' in input) {
    if (input.heartbeatThresholds === null) {
      out.heartbeatThresholds = null;
    } else if (Array.isArray(input.heartbeatThresholds) && input.heartbeatThresholds.length === 4
      && input.heartbeatThresholds.every(isFiniteNumber)) {
      const sorted = input.heartbeatThresholds
        .map((n) => Math.round(clamp(n, 4, 500)))
        .sort((a, b) => b - a);
      // Enforce strictly descending thresholds (min step 1m)
      for (let i = 1; i < 4; i++) {
        if (sorted[i] >= sorted[i - 1]) sorted[i] = Math.max(1, sorted[i - 1] - 1);
      }
      out.heartbeatThresholds = sorted;
      out.heartbeatMeters = clamp(sorted[0], 10, 300);
    }
  } else if ('heartbeatMeters' in input && out.heartbeatThresholds) {
    // If caller changed heartbeatMeters explicitly without passing thresholds, keep max synced.
    const nextMax = out.heartbeatMeters;
    const prevMax = out.heartbeatThresholds[0] || 35;
    if (nextMax !== prevMax) {
      out.heartbeatThresholds = null;
    }
  }

  if (input.boostPrices && typeof input.boostPrices === 'object') {
    const bp = { ...(out.boostPrices || {}) };
    for (const kind of SHOP_BOOST_KINDS) {
      if (kind in input.boostPrices) {
        const val = input.boostPrices[kind];
        if (val === null || val === undefined) delete bp[kind];
        else if (isFiniteNumber(val)) bp[kind] = Math.round(clamp(val, 0, 10000));
      }
    }
    out.boostPrices = bp;
  }

  if (input.shopConfig !== undefined) {
    if (input.shopConfig === null) {
      out.shopConfig = {};
    } else if (typeof input.shopConfig === 'object') {
      const sc = structuredClone(out.shopConfig && typeof out.shopConfig === 'object' ? out.shopConfig : {});
      for (const kind of SHOP_BOOST_KINDS) {
        if (!(kind in input.shopConfig)) continue;
        const raw = input.shopConfig[kind];
        if (raw === null) {
          delete sc[kind];
          continue;
        }
        if (!raw || typeof raw !== 'object') continue;
        const entry = { ...(sc[kind] || {}) };
        if ('enabled' in raw) {
          if (raw.enabled === null) delete entry.enabled;
          else if (typeof raw.enabled === 'boolean') entry.enabled = raw.enabled;
        }
        if ('price' in raw) {
          if (raw.price === null || raw.price === undefined) delete entry.price;
          else if (isFiniteNumber(raw.price)) entry.price = Math.round(clamp(raw.price, 0, 10000));
        }
        if ('durationSec' in raw) {
          if (raw.durationSec === null || raw.durationSec === undefined) delete entry.durationSec;
          else if (isFiniteNumber(raw.durationSec)) entry.durationSec = Math.round(clamp(raw.durationSec, 0, 600));
        }
        if ('cooldownSec' in raw) {
          if (raw.cooldownSec === null || raw.cooldownSec === undefined) delete entry.cooldownSec;
          else if (isFiniteNumber(raw.cooldownSec)) entry.cooldownSec = Math.round(clamp(raw.cooldownSec, 0, 600));
        }
        if ('allowedRoles' in raw) {
          if (raw.allowedRoles === null || raw.allowedRoles === undefined) delete entry.allowedRoles;
          else if (Array.isArray(raw.allowedRoles)) {
            entry.allowedRoles = [...new Set(raw.allowedRoles.filter((r) => r === 'hider' || r === 'seeker'))];
          }
        }
        if ('maxPerPlayer' in raw) {
          if (raw.maxPerPlayer === null || raw.maxPerPlayer === undefined) entry.maxPerPlayer = null;
          else if (isFiniteNumber(raw.maxPerPlayer)) entry.maxPerPlayer = Math.round(clamp(raw.maxPerPlayer, 0, 100));
        }
        if ('globalStock' in raw) {
          if (raw.globalStock === null || raw.globalStock === undefined) entry.globalStock = null;
          else if (isFiniteNumber(raw.globalStock)) entry.globalStock = Math.round(clamp(raw.globalStock, 0, 1000));
        }
        if (Object.keys(entry).length === 0) delete sc[kind];
        else sc[kind] = entry;
      }
      out.shopConfig = sc;
    }
  }
  if (!out.shopConfig || typeof out.shopConfig !== 'object') out.shopConfig = {};

  // Cross-field clamps
  if (out.chestMaxCoins < out.chestMinCoins) out.chestMaxCoins = out.chestMinCoins;
  const effectiveInitial = out.zoneInitialRadiusMeters > 0 ? out.zoneInitialRadiusMeters : out.playArea.radiusMeters;
  const maxFinal = Math.max(25, effectiveInitial - 25);
  if (out.zoneFinalRadiusMeters > maxFinal) out.zoneFinalRadiusMeters = maxFinal;

  // If individual settings were modified without specifying presetId, flip to 'custom'.
  const keysChanged = Object.keys(input).filter((k) => k !== 'presetId' && k !== 'playArea' && k !== 'hub' && k !== 'meetingPoint' && k !== 'referenceAltitudeMeters');
  if (!('presetId' in input) && keysChanged.length > 0 && out.presetId !== 'custom') {
    out.presetId = 'custom';
  }

  return out;
}

export function applyPresetToSettings(presetId, currentSettings) {
  const preset = GAME_PRESET_MAP[presetId];
  if (!preset) return null;
  const patch = { ...preset.settings };
  const preservedPlayArea = { ...currentSettings.playArea };
  if (typeof patch.playAreaRadiusMeters === 'number') {
    preservedPlayArea.radiusMeters = patch.playAreaRadiusMeters;
    delete patch.playAreaRadiusMeters;
  }
  return normalizeSettings(
    {
      ...patch,
      playArea: preservedPlayArea,
      hub: currentSettings.hub,
      meetingPoint: currentSettings.meetingPoint,
      referenceAltitudeMeters: currentSettings.referenceAltitudeMeters,
      presetId: preset.id,
    },
    DEFAULT_SETTINGS,
  );
}

export function settingsSummary(settings) {
  return {
    presetId: settings.presetId || 'custom',
    pingMode: settings.pingMode,
    pingIntervalSec: settings.pingIntervalSec,
    pingRadiusMeters: settings.pingRadiusMeters,
    playAreaRadiusMeters: settings.playArea.radiusMeters,
    countdownSec: settings.countdownSec || 0,
    hideDurationSec: settings.hideDurationSec,
    tagRadiusMeters: settings.tagRadiusMeters,
    noCamping: settings.noCamping,
    loopShrink: settings.loopShrink,
    heightLimitEnabled: settings.heightLimitEnabled,
    maxHeightMeters: settings.maxHeightMeters,
    boostsEnabled: settings.boostsEnabled,
    economyEnabled: !!settings.economyEnabled,
    shopEnabled: !!settings.shopEnabled,
    shopOpen: settings.shopOpen !== false,
    chestsEnabled: !!settings.chestsEnabled,
    shrinkingZoneEnabled: !!settings.shrinkingZoneEnabled,
    hunterGroupNoSplit: !!settings.hunterGroupNoSplit,
    hiderGroupNoSplit: !!settings.hiderGroupNoSplit,
    captureMode: settings.captureMode || 'convert_seeker',
    timeLimitMin: settings.timeLimitMin,
  };
}
