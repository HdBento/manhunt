export const CUSTOM_EMOJI_SHORTCODES = [
  ':hunter:', ':hider:', ':crown:', ':squad:', ':caught:', ':skull:',
  ':ghost:', ':shield:', ':decoy:', ':tracker:', ':chest:', ':coin:',
  ':radar:', ':heartbeat:', ':zone:', ':eye:', ':siren:', ':sos:',
  ':run:', ':stealth:', ':smoke:', ':boom:', ':trophy:', ':gg:',
] as const;

export type CustomEmojiShortcode = (typeof CUSTOM_EMOJI_SHORTCODES)[number];

export type CustomEmojiCategory = 'roles' | 'boosts' | 'signals' | 'actions';

export type EmojiSoundProfile = 'ping' | 'alert' | 'taunt' | 'coin' | 'stealth' | 'victory';

export interface CustomEmojiDef {
  shortcode: CustomEmojiShortcode;
  label: string;
  category: CustomEmojiCategory;
  fallbackUnicode: string;
  soundProfile: EmojiSoundProfile;
}

export const EMOJI_CATEGORIES: { id: CustomEmojiCategory; label: string; icon: CustomEmojiShortcode }[] = [
  { id: 'roles', label: 'Rôles', icon: ':hunter:' },
  { id: 'boosts', label: 'Boosts & Loot', icon: ':ghost:' },
  { id: 'signals', label: 'Signaux', icon: ':radar:' },
  { id: 'actions', label: 'Actions', icon: ':boom:' },
];

export const CUSTOM_EMOJIS: CustomEmojiDef[] = [
  // Rôles (6)
  { shortcode: ':hunter:', label: 'Chasseur', category: 'roles', fallbackUnicode: '🎯', soundProfile: 'alert' },
  { shortcode: ':hider:', label: 'Cacheur', category: 'roles', fallbackUnicode: '🥷', soundProfile: 'stealth' },
  { shortcode: ':crown:', label: 'Game Master', category: 'roles', fallbackUnicode: '👑', soundProfile: 'victory' },
  { shortcode: ':squad:', label: 'Escouade', category: 'roles', fallbackUnicode: '🛡️', soundProfile: 'ping' },
  { shortcode: ':caught:', label: 'Capturé', category: 'roles', fallbackUnicode: '🏷️', soundProfile: 'alert' },
  { shortcode: ':skull:', label: 'Éliminé', category: 'roles', fallbackUnicode: '💀', soundProfile: 'alert' },

  // Boosts & Loot (6)
  { shortcode: ':ghost:', label: 'Fantôme', category: 'boosts', fallbackUnicode: '👻', soundProfile: 'stealth' },
  { shortcode: ':shield:', label: 'Bouclier', category: 'boosts', fallbackUnicode: '🛡️', soundProfile: 'ping' },
  { shortcode: ':decoy:', label: 'Leurre', category: 'boosts', fallbackUnicode: '🎭', soundProfile: 'stealth' },
  { shortcode: ':tracker:', label: 'Traqueur', category: 'boosts', fallbackUnicode: '📡', soundProfile: 'ping' },
  { shortcode: ':chest:', label: 'Coffre', category: 'boosts', fallbackUnicode: '📦', soundProfile: 'coin' },
  { shortcode: ':coin:', label: 'Pièce', category: 'boosts', fallbackUnicode: '🪙', soundProfile: 'coin' },

  // Terrain & Signaux (6)
  { shortcode: ':radar:', label: 'Radar', category: 'signals', fallbackUnicode: '📡', soundProfile: 'ping' },
  { shortcode: ':heartbeat:', label: 'Pouls', category: 'signals', fallbackUnicode: '💓', soundProfile: 'alert' },
  { shortcode: ':zone:', label: 'Zone', category: 'signals', fallbackUnicode: '🌀', soundProfile: 'alert' },
  { shortcode: ':eye:', label: 'Surveillance', category: 'signals', fallbackUnicode: '👀', soundProfile: 'ping' },
  { shortcode: ':siren:', label: 'Alerte', category: 'signals', fallbackUnicode: '🚨', soundProfile: 'alert' },
  { shortcode: ':sos:', label: 'SOS', category: 'signals', fallbackUnicode: '🆘', soundProfile: 'alert' },

  // Actions & Taunts (6)
  { shortcode: ':run:', label: 'Fuite', category: 'actions', fallbackUnicode: '💨', soundProfile: 'taunt' },
  { shortcode: ':stealth:', label: 'Furtif', category: 'actions', fallbackUnicode: '🤫', soundProfile: 'stealth' },
  { shortcode: ':smoke:', label: 'Fumigène', category: 'actions', fallbackUnicode: '🌫️', soundProfile: 'stealth' },
  { shortcode: ':boom:', label: 'Explosion', category: 'actions', fallbackUnicode: '💥', soundProfile: 'taunt' },
  { shortcode: ':trophy:', label: 'Victoire', category: 'actions', fallbackUnicode: '🏆', soundProfile: 'victory' },
  { shortcode: ':gg:', label: 'GG', category: 'actions', fallbackUnicode: '🔥', soundProfile: 'victory' },
];

export const CUSTOM_EMOJI_MAP: Record<CustomEmojiShortcode, CustomEmojiDef> = CUSTOM_EMOJIS.reduce(
  (acc, item) => {
    acc[item.shortcode] = item;
    return acc;
  },
  {} as Record<CustomEmojiShortcode, CustomEmojiDef>,
);

export const QUICK_REACTION_EMOJIS: CustomEmojiShortcode[] = [
  ':run:', ':stealth:', ':hunter:', ':boom:', ':eye:', ':gg:',
];

const SHORTCODE_SET = new Set<string>(CUSTOM_EMOJI_SHORTCODES);
const TOKEN_REGEX = /(:[a-z0-9_]+:)/g;

export function isCustomEmojiShortcode(value: string): value is CustomEmojiShortcode {
  return SHORTCODE_SET.has(value);
}

export interface EmojiToken {
  type: 'text' | 'emoji';
  value: string;
}

/** Safely splits text into plain text segments and recognized custom emoji shortcodes. */
export function parseEmojiTokens(text: string): EmojiToken[] {
  if (!text) return [];
  const parts = text.split(TOKEN_REGEX);
  const tokens: EmojiToken[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (SHORTCODE_SET.has(part)) {
      tokens.push({ type: 'emoji', value: part });
    } else {
      const prev = tokens[tokens.length - 1];
      if (prev && prev.type === 'text') prev.value += part;
      else tokens.push({ type: 'text', value: part });
    }
  }
  return tokens;
}

/** True when a chat message contains only 1–3 custom emojis (and optional whitespace) for jumbo rendering. */
export function isJumboEmojiMessage(text: string): boolean {
  const tokens = parseEmojiTokens(text.trim());
  if (!tokens.length) return false;
  let emojiCount = 0;
  for (const tok of tokens) {
    if (tok.type === 'emoji') emojiCount += 1;
    else if (tok.value.trim().length > 0) return false;
  }
  return emojiCount >= 1 && emojiCount <= 3;
}

/** Replaces custom shortcodes with Unicode fallbacks for plain-text notifications/share/TTS. */
export function replaceShortcodesWithUnicode(text: string): string {
  return parseEmojiTokens(text)
    .map((tok) => (tok.type === 'emoji' ? CUSTOM_EMOJI_MAP[tok.value as CustomEmojiShortcode].fallbackUnicode : tok.value))
    .join('');
}
