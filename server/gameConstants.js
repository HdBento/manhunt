// Legacy v1 map pickup boosts (kept for backwards compatibility)
export const BOOSTS = {
  radar: {
    role: 'seeker', label: 'Radar', icon: '📡',
    description: 'Scanne tous les cacheurs : ping imprécis immédiat.',
  },
  lock: {
    role: 'seeker', label: 'Verrou', icon: '🎯',
    description: 'Révèle précisément le cacheur le plus proche de toi.',
  },
  ghost: {
    role: 'hider', label: 'Fantôme', icon: '👻',
    description: 'Annule ton prochain ping automatique.',
  },
  decoy: {
    role: 'hider', label: 'Leurre', icon: '🎭',
    description: 'Ton prochain ping devient une fausse piste.',
  },
};

export const BOOSTS_BY_ROLE = {
  seeker: ['radar', 'lock'],
  hider: ['ghost', 'decoy'],
};

export const ROLES = ['gm', 'hider', 'seeker', 'spectator'];
export const PLAYABLE_ROLES = ['hider', 'seeker', 'spectator'];

export const ROLE_LABELS = {
  gm: 'Game Master',
  seeker: 'Chasseur',
  hider: 'Cacheur',
  spectator: 'Spectateur',
};

export const CHANNELS = ['global', 'seekers', 'hiders', 'squad', 'gm'];
export const VOICE_CHANNELS = ['global', 'seekers', 'hiders', 'squad', 'gm'];

export const CHANNEL_LABELS = {
  global: 'Général',
  seekers: 'Chasseurs',
  hiders: 'Cacheurs',
  squad: 'Escouade',
  gm: 'GM',
};

export const LEGACY_TAUNT_EMOJIS = ['😂', '👋', '🔥', '🫣', '🤫', '😱', '🎯', '💨', '🐔', '👀'];

export const CUSTOM_EMOJI_SHORTCODES = [
  ':hunter:', ':hider:', ':ghost:', ':shield:', ':decoy:', ':tracker:',
  ':radar:', ':heartbeat:', ':chest:', ':coin:', ':zone:', ':run:',
  ':stealth:', ':caught:', ':siren:', ':skull:', ':crown:', ':eye:',
  ':boom:', ':smoke:', ':squad:', ':sos:', ':trophy:', ':gg:',
];

export const TAUNT_EMOJIS = [...LEGACY_TAUNT_EMOJIS, ...CUSTOM_EMOJI_SHORTCODES];

export const SQUAD_COLORS = ['#35e0ff', '#ff5a1f', '#b7f34a', '#a78bfa', '#ffca3a', '#ff5d8f', '#4ade80', '#38bdf8'];
export const SQUAD_EMOJIS = ['🐺', '🦊', '🦅', '🐍', '⚡', '🔥', '🛡️', '🎯', '👻', '🧭', '🏴', '👑'];

export const HEARTBEAT_BPM = [0, 65, 90, 125, 165];

export const SHOP_BOOSTS = [
  {
    kind: 'ghost',
    label: 'Fantôme',
    shortDesc: 'Invisible au radar/pings/traqueur et coupe le battement de cœur pendant 45 s.',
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
    shortDesc: 'Bloque la prochaine capture et accorde 5 s d’immunité (dure 60 s).',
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
    shortDesc: 'Déploie une fausse balise cacheur émettant de faux pings pendant 60 s.',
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
    shortDesc: 'Brouille le radar et casse le Traqueur des chasseurs dans un rayon de 250 m (25 s).',
    emojiShortcode: ':boom:',
    fallbackIcon: '⚡',
    allowedRoles: ['hider'],
    basePrice: 85,
    price: 85,
    durationSec: 25,
    cooldownSec: 120,
  },
  {
    kind: 'smoke_veil',
    label: 'Voile Fumigène',
    shortDesc: 'Double le rayon de tes pings et empêche les pings précis pendant 40 s.',
    emojiShortcode: ':smoke:',
    fallbackIcon: '💨',
    allowedRoles: ['hider'],
    basePrice: 50,
    price: 50,
    durationSec: 40,
    cooldownSec: 75,
  },
  {
    kind: 'tracker',
    label: 'Traqueur',
    shortDesc: 'Verrouille le cacheur le plus proche (ou choisi) avec cap boussole et piste en direct (30 s).',
    emojiShortcode: ':tracker:',
    fallbackIcon: '🧭',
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
    shortDesc: 'Scan immédiat de tous les cacheurs non-Fantôme sur la carte.',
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
    label: 'Longue Portée',
    shortDesc: 'Augmente ta portée de capture de +50 % (max +8 m) pendant 30 s.',
    emojiShortcode: ':hunter:',
    fallbackIcon: '🎯',
    allowedRoles: ['seeker'],
    basePrice: 70,
    price: 70,
    durationSec: 30,
    cooldownSec: 90,
  },
  {
    kind: 'coin_surge',
    label: 'Ruée vers l’Or',
    shortDesc: 'Double tous tes gains de pièces (survie, coffres, captures) pendant 90 s.',
    emojiShortcode: ':coin:',
    fallbackIcon: '🪙',
    allowedRoles: ['hider', 'seeker'],
    basePrice: 45,
    price: 45,
    durationSec: 90,
    cooldownSec: 120,
  },
];

export const SHOP_BOOST_MAP = Object.freeze(
  Object.fromEntries(SHOP_BOOSTS.map((b) => [b.kind, Object.freeze(b)])),
);

export const SHOP_BOOST_KINDS = SHOP_BOOSTS.map((b) => b.kind);

export const GM_MARKER_KINDS = Object.freeze(['objective', 'danger', 'safe', 'bonus', 'info']);

export const LIVE_RULE_KEYS = Object.freeze([
  'pingMode',
  'pingIntervalSec',
  'pingRadiusMeters',
  'passiveCoinsEnabled',
  'passiveCoinsAmount',
  'seekerPassiveCoinsAmount',
  'passiveCoinsIntervalSec',
  'captureRewardCoins',
  'squadCaptureBonusCoins',
  'chestsEnabled',
  'chestSpawnIntervalSec',
  'maxChests',
  'chestMinCoins',
  'chestMaxCoins',
  'chestCollectRadiusMeters',
  'tagRadiusMeters',
  'heartbeatEnabled',
  'heartbeatMeters',
  'heartbeatThresholds',
  'hunterGroupNoSplit',
  'hiderGroupNoSplit',
  'groupMaxSeparationMeters',
  'groupSeparationGraceSec',
  'groupSeparationPenalty',
  'captureMode',
  'ttsAnnouncementsEnabled',
  'ttsLang',
  'ttsVoiceGender',
]);

export const SHOP_PRESETS = Object.freeze([
  {
    id: 'full',
    label: 'Boutique complète',
    description: 'Tous les 9 boosts activés aux prix et réglages par défaut, stocks illimités.',
    shopOpen: true,
    shopPriceMultiplier: 1,
    clearPriceOverrides: true,
    resetShopConfig: true,
    shopConfig: {},
  },
  {
    id: 'stealth_only',
    label: 'Furtivité uniquement',
    description: 'Uniquement Fantôme, Leurre, Voile Fumigène et Ruée vers l’Or — sans outils de traque.',
    shopOpen: true,
    shopPriceMultiplier: 1,
    resetShopConfig: true,
    shopConfig: {
      ghost: { enabled: true },
      decoy: { enabled: true },
      smoke_veil: { enabled: true },
      coin_surge: { enabled: true },
      shield: { enabled: false },
      jammer: { enabled: false },
      tracker: { enabled: false },
      sonar_pulse: { enabled: false },
      tag_reach: { enabled: false },
    },
  },
  {
    id: 'no_tracker',
    label: 'Sans Traqueur',
    description: 'Tous les boosts activés sauf le Traqueur en direct.',
    shopOpen: true,
    resetShopConfig: false,
    shopConfig: {
      ghost: { enabled: true },
      shield: { enabled: true },
      decoy: { enabled: true },
      jammer: { enabled: true },
      smoke_veil: { enabled: true },
      tracker: { enabled: false },
      sonar_pulse: { enabled: true },
      tag_reach: { enabled: true },
      coin_surge: { enabled: true },
    },
  },
  {
    id: 'flash_sale',
    label: 'Vente Flash −50 %',
    description: 'Boutique ouverte avec tous les boosts à moitié prix !',
    shopOpen: true,
    shopPriceMultiplier: 0.5,
    clearPriceOverrides: true,
    resetShopConfig: false,
    shopConfig: {},
  },
  {
    id: 'hardcore',
    label: 'Hardcore',
    description: 'Prix ×1,5, 1 achat max par joueur et stock global limité sur chaque boost.',
    shopOpen: true,
    shopPriceMultiplier: 1.5,
    clearPriceOverrides: true,
    resetShopConfig: true,
    shopConfig: {
      ghost: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
      shield: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
      decoy: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
      jammer: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
      smoke_veil: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
      tracker: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
      sonar_pulse: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
      tag_reach: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
      coin_surge: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
    },
  },
]);

export const SHOP_PRESET_MAP = Object.freeze(
  Object.fromEntries(SHOP_PRESETS.map((p) => [p.id, p])),
);

export function resolveBoostPrice(kind, settings) {
  const def = SHOP_BOOST_MAP[kind];
  if (!def) return 0;
  const shopOverride = settings?.shopConfig?.[kind]?.price;
  if (typeof shopOverride === 'number' && Number.isFinite(shopOverride) && shopOverride >= 0) {
    return Math.round(shopOverride);
  }
  const legacyOverride = settings?.boostPrices?.[kind];
  if (typeof legacyOverride === 'number' && Number.isFinite(legacyOverride) && legacyOverride >= 0) {
    return Math.round(legacyOverride);
  }
  const mult = typeof settings?.shopPriceMultiplier === 'number' && Number.isFinite(settings.shopPriceMultiplier)
    ? settings.shopPriceMultiplier : 1;
  return Math.max(5, Math.round((def.basePrice * mult) / 5) * 5);
}

export function resolveShopBoostDef(kind, settings, gameStockState = null) {
  const base = SHOP_BOOST_MAP[kind];
  if (!base) return null;
  const cfg = settings?.shopConfig?.[kind] && typeof settings.shopConfig[kind] === 'object'
    ? settings.shopConfig[kind]
    : {};
  const purchasedMap = (gameStockState && typeof gameStockState === 'object' && gameStockState.purchased)
    ? gameStockState.purchased
    : (gameStockState && typeof gameStockState === 'object' ? gameStockState : {});

  const enabled = cfg.enabled !== false;
  const price = resolveBoostPrice(kind, settings);
  const durationSec = typeof cfg.durationSec === 'number' && Number.isFinite(cfg.durationSec) && cfg.durationSec >= 0
    ? Math.round(cfg.durationSec)
    : base.durationSec;
  const cooldownSec = typeof cfg.cooldownSec === 'number' && Number.isFinite(cfg.cooldownSec) && cfg.cooldownSec >= 0
    ? Math.round(cfg.cooldownSec)
    : base.cooldownSec;
  const allowedRoles = Array.isArray(cfg.allowedRoles)
    ? [...new Set(cfg.allowedRoles.filter((r) => r === 'hider' || r === 'seeker'))]
    : [...base.allowedRoles];
  const maxPerPlayer = typeof cfg.maxPerPlayer === 'number' && Number.isFinite(cfg.maxPerPlayer)
    ? Math.max(0, Math.round(cfg.maxPerPlayer))
    : null;
  const globalStock = typeof cfg.globalStock === 'number' && Number.isFinite(cfg.globalStock)
    ? Math.max(0, Math.round(cfg.globalStock))
    : null;
  const boughtGlobally = Math.max(0, Math.round(Number(purchasedMap[kind] || 0)));
  const remainingGlobalStock = globalStock === null ? null : Math.max(0, globalStock - boughtGlobally);

  return {
    ...base,
    enabled,
    price,
    durationSec,
    cooldownSec,
    allowedRoles,
    maxPerPlayer,
    globalStock,
    remainingGlobalStock,
  };
}

export function resolveShopCatalog(settings, gameStockState = null) {
  return SHOP_BOOSTS.map((b) => resolveShopBoostDef(b.kind, settings, gameStockState));
}

export const GAME_PRESETS = [
  {
    id: 'classic',
    label: 'Classique Urbain',
    description: 'Les règles historiques de Manhunt : pings périodiques, boosts sur la carte, sans boutique ni rétrécissement.',
    emojiShortcode: ':radar:',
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
      heartbeatThresholds: [60, 40, 20, 10],
      noCamping: true,
      loopShrink: true,
    },
  },
  {
    id: 'tactical_shop',
    label: 'Boutique Tactique',
    description: 'Économie complète : pièces de survie, coffres sur la carte et 9 boosts achetables.',
    emojiShortcode: ':chest:',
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
      heartbeatThresholds: [80, 50, 25, 12],
    },
  },
  {
    id: 'battle_royale',
    label: 'Zone Rétrécissante',
    description: 'Le périmètre se resserre en 4 phases vers une zone finale tendue, avec coffres et boutique.',
    emojiShortcode: ':zone:',
    settings: {
      presetId: 'battle_royale',
      countdownSec: 10,
      hideDurationSec: 90,
      pingMode: 'imprecise',
      pingIntervalSec: 40,
      pingRadiusMeters: 75,
      timeLimitMin: 25,
      playAreaRadiusMeters: 900,
      shrinkingZoneEnabled: true,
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
      heartbeatThresholds: [90, 55, 28, 12],
    },
  },
  {
    id: 'squad_hunt',
    label: 'Traque en Escouades',
    description: 'Escouades soudées avec règle anti-séparation, prime de capture en équipe et zone dynamique.',
    emojiShortcode: ':squad:',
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
      heartbeatThresholds: [80, 50, 25, 12],
    },
  },
];

export const GAME_PRESET_MAP = Object.freeze(
  Object.fromEntries(GAME_PRESETS.map((p) => [p.id, p])),
);

export const BOOST_COLLECT_RADIUS_METERS = 12;
export const STRIDE_METERS = 200;

export class GameError extends Error {
  constructor(message, code = 'GAME_ERROR') {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}
