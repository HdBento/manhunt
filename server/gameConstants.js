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

export const TAUNT_EMOJIS = ['😂', '👋', '🔥', '🫣', '🤫', '😱', '🎯', '💨', '🐔', '👀'];

export const CHANNELS = ['global', 'seekers', 'hiders', 'gm'];

export const CHANNEL_LABELS = {
  global: 'Général',
  seekers: 'Chasseurs',
  hiders: 'Cacheurs',
  gm: 'GM',
};

export const BOOST_COLLECT_RADIUS_METERS = 12;
export const STRIDE_METERS = 200;

export class GameError extends Error {
  constructor(message, code = 'GAME_ERROR') {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}
