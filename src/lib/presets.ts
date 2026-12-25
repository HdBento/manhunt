import type { CustomEmojiShortcode } from './emojis';
import { DEFAULT_SETTINGS, type GameSettings, type PresetId, type ShopBoostDef, type ShopBoostKind } from './types';

export interface GamePreset {
  id: PresetId;
  label: string;
  subtitle: string;
  emoji: CustomEmojiShortcode;
  accent: 'cyan' | 'amber' | 'orange' | 'lime';
  chips: string[];
  settings: Partial<GameSettings>;
}

export const DEFAULT_UI_PRESET_ID: PresetId = 'tactical_shop';

export const GAME_PRESETS: GamePreset[] = [
  {
    id: 'classic',
    label: 'Classique Urbain',
    subtitle: 'Les règles historiques Manhunt : pings imprécis, anti-camping et boosts de terrain.',
    emoji: ':radar:',
    accent: 'cyan',
    chips: ['Décompte 5s', 'Pings 45s', 'Boosts carte'],
    settings: {
      presetId: 'classic',
      countdownSec: 5,
      hideDurationSec: 120,
      pingMode: 'imprecise',
      pingIntervalSec: 45,
      pingRadiusMeters: 80,
      timeLimitMin: 30,
      economyEnabled: false,
      shopEnabled: false,
      chestsEnabled: false,
      boostsEnabled: true,
      shrinkingZoneEnabled: false,
      hunterGroupNoSplit: false,
      hiderGroupNoSplit: false,
      noCamping: true,
      loopShrink: true,
      heartbeatEnabled: true,
      heartbeatMeters: 60,
      heartbeatThresholds: [60, 40, 20, 10],
    },
  },
  {
    id: 'tactical_shop',
    label: 'Boutique Tactique',
    subtitle: 'Économie complète : pièces de survie, coffres au sol et boutique de 9 boosts tactiques.',
    emoji: ':coin:',
    accent: 'amber',
    chips: ['Boutique + Coffres', '100 🪙 départ', 'Décompte 5s'],
    settings: {
      presetId: 'tactical_shop',
      countdownSec: 5,
      hideDurationSec: 120,
      pingMode: 'imprecise',
      pingIntervalSec: 45,
      pingRadiusMeters: 85,
      timeLimitMin: 40,
      economyEnabled: true,
      shopEnabled: true,
      startingCoins: 100,
      passiveCoinsEnabled: true,
      passiveCoinsAmount: 15,
      seekerPassiveCoinsAmount: 10,
      passiveCoinsIntervalSec: 60,
      captureRewardCoins: 80,
      chestsEnabled: true,
      chestSpawnIntervalSec: 55,
      maxChests: 6,
      chestMinCoins: 30,
      chestMaxCoins: 90,
      boostsEnabled: false,
      shrinkingZoneEnabled: false,
      hunterGroupNoSplit: false,
      hiderGroupNoSplit: false,
      heartbeatEnabled: true,
      heartbeatMeters: 80,
      heartbeatThresholds: [80, 50, 25, 12],
    },
  },
  {
    id: 'battle_royale',
    label: 'Zone Rétrécissante',
    subtitle: 'Le périmètre se referme en 4 paliers avec coffres et boutique pour un final tendu.',
    emoji: ':zone:',
    accent: 'orange',
    chips: ['Zone 4 paliers', 'Coffres ×8', 'Décompte 10s'],
    settings: {
      presetId: 'battle_royale',
      countdownSec: 10,
      hideDurationSec: 90,
      pingMode: 'imprecise',
      pingIntervalSec: 40,
      pingRadiusMeters: 75,
      timeLimitMin: 25,
      playArea: { centerLat: DEFAULT_SETTINGS.playArea.centerLat, centerLng: DEFAULT_SETTINGS.playArea.centerLng, radiusMeters: 900 },
      shrinkingZoneEnabled: true,
      zoneInitialRadiusMeters: 0,
      zoneFinalRadiusMeters: 80,
      zoneShrinkStartDelaySec: 120,
      zoneShrinkDurationSec: 720,
      zoneShrinkStages: 4,
      zoneStageHoldSec: 40,
      zoneDriftCenter: true,
      zoneOutsideGraceSec: 15,
      zoneOutsidePenalty: 'ping_reveal',
      economyEnabled: true,
      shopEnabled: true,
      startingCoins: 80,
      chestsEnabled: true,
      chestSpawnIntervalSec: 45,
      maxChests: 8,
      boostsEnabled: false,
      hunterGroupNoSplit: false,
      hiderGroupNoSplit: false,
      heartbeatEnabled: true,
      heartbeatMeters: 90,
      heartbeatThresholds: [90, 55, 28, 12],
    },
  },
  {
    id: 'squad_hunt',
    label: 'Traque en Escouades',
    subtitle: 'Équipes solidaires avec règle anti-séparation, primes d’escouade et réduction de zone.',
    emoji: ':squad:',
    accent: 'lime',
    chips: ['Anti-séparation 35m', 'Primes escouade', 'Zone 3 paliers'],
    settings: {
      presetId: 'squad_hunt',
      countdownSec: 10,
      hideDurationSec: 150,
      pingMode: 'imprecise',
      pingIntervalSec: 50,
      pingRadiusMeters: 90,
      timeLimitMin: 45,
      maxSquadSize: 4,
      hunterGroupNoSplit: true,
      hiderGroupNoSplit: true,
      groupMaxSeparationMeters: 35,
      groupSeparationGraceSec: 20,
      groupSeparationPenalty: 'capture_lock',
      economyEnabled: true,
      shopEnabled: true,
      startingCoins: 120,
      squadCaptureBonusCoins: 30,
      chestsEnabled: true,
      shrinkingZoneEnabled: true,
      zoneShrinkStages: 3,
      zoneFinalRadiusMeters: 150,
      boostsEnabled: false,
      heartbeatEnabled: true,
      heartbeatMeters: 80,
      heartbeatThresholds: [80, 50, 25, 12],
    },
  },
];

export const GAME_PRESET_MAP: Record<PresetId, GamePreset> = GAME_PRESETS.reduce(
  (acc, p) => {
    acc[p.id] = p;
    return acc;
  },
  {} as Record<PresetId, GamePreset>,
);

export function getPresetById(id: string | null | undefined): GamePreset | null {
  if (!id || !(id in GAME_PRESET_MAP)) return null;
  return GAME_PRESET_MAP[id as PresetId];
}

/**
 * Builds a settings patch for a preset while preserving the caller's map center,
 * hub, meeting point, and reference altitude.
 */
export function buildSettingsForPreset(id: PresetId, current: GameSettings = DEFAULT_SETTINGS): Partial<GameSettings> {
  const preset = GAME_PRESET_MAP[id];
  if (!preset) return {};
  const delta = { ...preset.settings };
  if (delta.playArea) {
    delta.playArea = {
      centerLat: current.playArea.centerLat,
      centerLng: current.playArea.centerLng,
      radiusMeters: delta.playArea.radiusMeters,
    };
  }
  return delta;
}

export const SHOP_BOOST_DEFAULTS: ShopBoostDef[] = [
  {
    kind: 'ghost',
    label: 'Fantôme',
    shortDesc: 'Invisible au radar/pings/traqueur et coupe le battement de cœur.',
    emojiShortcode: ':ghost:',
    fallbackIcon: '👻',
    allowedRoles: ['hider'],
    basePrice: 80,
    price: 80,
    durationSec: 45,
    cooldownSec: 90,
  },
  {
    kind: 'shield',
    label: 'Bouclier',
    shortDesc: 'Bloque 1 capture et donne 5 s d’immunité après rupture.',
    emojiShortcode: ':shield:',
    fallbackIcon: '🛡️',
    allowedRoles: ['hider'],
    basePrice: 90,
    price: 90,
    durationSec: 60,
    cooldownSec: 120,
  },
  {
    kind: 'decoy',
    label: 'Leurre',
    shortDesc: 'Déploie une fausse balise cacheur qui trompe le sonar et les traqueurs.',
    emojiShortcode: ':decoy:',
    fallbackIcon: '🎭',
    allowedRoles: ['hider'],
    basePrice: 60,
    price: 60,
    durationSec: 60,
    cooldownSec: 60,
    needsLocation: true,
  },
  {
    kind: 'jammer',
    label: 'Brouilleur EMP',
    shortDesc: 'Brouille les radars chasseurs dans un rayon de 250 m et casse les verrous.',
    emojiShortcode: ':siren:',
    fallbackIcon: '⚡',
    allowedRoles: ['hider'],
    basePrice: 85,
    price: 85,
    durationSec: 25,
    cooldownSec: 120,
  },
  {
    kind: 'smoke_veil',
    label: 'Fumigène',
    shortDesc: 'Double le rayon de tes pings et empêche les pings précis.',
    emojiShortcode: ':smoke:',
    fallbackIcon: '🌫️',
    allowedRoles: ['hider'],
    basePrice: 50,
    price: 50,
    durationSec: 40,
    cooldownSec: 75,
  },
  {
    kind: 'tracker',
    label: 'Traqueur',
    shortDesc: 'Verrouille un cacheur avec cap boussole, distance et trace en direct.',
    emojiShortcode: ':tracker:',
    fallbackIcon: '🎯',
    allowedRoles: ['seeker'],
    basePrice: 90,
    price: 90,
    durationSec: 30,
    cooldownSec: 90,
    needsOptionalTarget: true,
  },
  {
    kind: 'sonar_pulse',
    label: 'Impulsion Sonar',
    shortDesc: 'Scan immédiat de tous les cacheurs non-fantômes sur la carte.',
    emojiShortcode: ':radar:',
    fallbackIcon: '📡',
    allowedRoles: ['seeker'],
    basePrice: 65,
    price: 65,
    durationSec: 0,
    cooldownSec: 60,
  },
  {
    kind: 'tag_reach',
    label: 'Portée de Tag',
    shortDesc: 'Augmente ta portée de capture de +50 % (jusqu’à +8 m).',
    emojiShortcode: ':hunter:',
    fallbackIcon: '🧲',
    allowedRoles: ['seeker'],
    basePrice: 70,
    price: 70,
    durationSec: 30,
    cooldownSec: 90,
  },
  {
    kind: 'coin_surge',
    label: 'Ruée vers l’Or',
    shortDesc: 'Double (×2) tous tes gains de pièces : survie, coffres et captures.',
    emojiShortcode: ':coin:',
    fallbackIcon: '🪙',
    allowedRoles: ['hider', 'seeker'],
    basePrice: 45,
    price: 45,
    durationSec: 90,
    cooldownSec: 120,
  },
];

export const SHOP_BOOST_MAP: Record<ShopBoostKind, ShopBoostDef> = SHOP_BOOST_DEFAULTS.reduce(
  (acc, item) => {
    acc[item.kind] = item;
    return acc;
  },
  {} as Record<ShopBoostKind, ShopBoostDef>,
);

export function resolveShopCatalog(settings?: Partial<GameSettings> | null): ShopBoostDef[] {
  const mult = typeof settings?.shopPriceMultiplier === 'number' && Number.isFinite(settings.shopPriceMultiplier)
    ? settings.shopPriceMultiplier
    : 1;
  const overrides = settings?.boostPrices || {};
  return SHOP_BOOST_DEFAULTS.map((item) => {
    const custom = overrides[item.kind];
    const price = typeof custom === 'number' && Number.isFinite(custom) && custom >= 0
      ? Math.round(custom)
      : Math.max(5, Math.round((item.basePrice * mult) / 5) * 5);
    return { ...item, price };
  });
}
