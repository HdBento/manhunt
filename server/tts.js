import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanText, now, uuid } from './utils.js';

export const DEFAULT_SPEECHIFY_API_URL = 'https://api.sws.speechify.com/v1/audio/speech';
export const DEFAULT_SPEECHIFY_VOICES_URL = 'https://api.sws.speechify.com/v1/voices';
export const DEFAULT_SPEECHIFY_MODEL = 'simba-3.5';

// Consistent flagship simba-3.5 voices verified across fr-FR, en-US, and zh-CN
export const DEFAULT_VOICE_MALE = 'wyatt_32';
export const DEFAULT_VOICE_FEMALE = 'geffen_32';
export const DEFAULT_TTS_GENDER = 'female';

// Backwards-compatible legacy per-language defaults (consistent female voice)
export const DEFAULT_VOICE_FR = DEFAULT_VOICE_FEMALE;
export const DEFAULT_VOICE_EN = DEFAULT_VOICE_FEMALE;
export const DEFAULT_VOICE_ZH = DEFAULT_VOICE_FEMALE;

export const TTS_LANGS = Object.freeze(['fr', 'en', 'zh']);
export const TTS_GENDERS = Object.freeze(['male', 'female']);
export const TTS_LOCALE_BY_LANG = Object.freeze({
  fr: 'fr-FR',
  en: 'en-US',
  zh: 'zh-CN',
});

export const DEFAULT_TTS_PACK_DIR = path.resolve(import.meta.dirname, 'assets', 'tts-pack');
export const TTS_HASH_RE = /^[a-f0-9]{24}$/;

const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const VALID_AUDIENCES = new Set(['all', 'hiders', 'seekers', 'gm', 'squad', 'self']);

const PREFERRED_VOICE_TAGS = [
  'narration', 'authoritative', 'dramatic', 'deep', 'crisp',
  'news', 'assertive', 'cinematic', 'confident', 'energetic',
  'gaming', 'movies', 'intriguing', 'sophisticated',
];

/**
 * Full trilingual (FR / EN / ZH) dramatic Manhunt announcer cue catalog (all 33 TtsCueIds).
 */
export const TTS_CUES = Object.freeze({
  countdown_start: Object.freeze({
    fr: 'Préparez-vous. La partie commence dans quelques secondes.',
    en: 'Get ready. The match begins in seconds.',
    zh: '准备就绪，游戏将在几秒后开始。',
  }),
  countdown_3: Object.freeze({
    fr: 'Trois.',
    en: 'Three.',
    zh: '三。',
  }),
  countdown_2: Object.freeze({
    fr: 'Deux.',
    en: 'Two.',
    zh: '二。',
  }),
  countdown_1: Object.freeze({
    fr: 'Un.',
    en: 'One.',
    zh: '一。',
  }),
  headstart_start: Object.freeze({
    fr: 'Top départ pour les cacheurs ! Dispersez-vous, les chasseurs attendent au hub.',
    en: 'Hiders, move out! Scatter now while seekers hold at the hub.',
    zh: '躲藏者出发！立刻分散隐蔽，猎手正在集合点待命。',
  }),
  headstart_warning_30: Object.freeze({
    fr: 'Trente secondes avant la libération des chasseurs.',
    en: 'Thirty seconds until the seekers are unleashed.',
    zh: '距离猎手出动还有三十秒。',
  }),
  hunt_start: Object.freeze({
    fr: 'La traque est ouverte ! Chasseurs, déployez-vous !',
    en: 'The hunt is live! Seekers, move out!',
    zh: '追捕行动正式开始！猎手们，全员出击！',
  }),
  zone_warning: Object.freeze({
    fr: 'Alerte zone ! La zone de jeu va bientôt rétrécir. Rejoignez le périmètre sûr.',
    en: 'Zone alert! The play zone is about to shrink. Move to the safe perimeter.',
    zh: '区域警报！游戏区域即将缩小，请立即前往安全区。',
  }),
  zone_shrinking: Object.freeze({
    fr: "Rétrécissement de la zone en cours. Restez à l'intérieur du cercle.",
    en: 'The play zone is shrinking now. Stay inside the circle.',
    zh: '安全区正在收缩，请保持在安全圈内。',
  }),
  zone_final: Object.freeze({
    fr: 'Zone finale atteinte ! Confrontation imminente.',
    en: 'Final zone reached! Showdown imminent.',
    zh: '最终区域已锁定！终极对决一触即发。',
  }),
  player_captured: Object.freeze({
    fr: "Cible capturée ! Un cacheur vient d'être éliminé.",
    en: 'Target captured! A hider has been caught.',
    zh: '目标已被抓获！一名躲藏者出局。',
  }),
  player_revived: Object.freeze({
    fr: "Un joueur vient d'être réanimé et retourne en fuite !",
    en: 'A player has been revived and is back on the run!',
    zh: '一名玩家已复活，重返逃亡行动！',
  }),
  boost_ghost: Object.freeze({
    fr: 'Mode fantôme activé. Signature radar et battement de cœur masqués.',
    en: 'Ghost mode engaged. Radar signature and heartbeat suppressed.',
    zh: '幽灵模式已启动，雷达信号与心跳监测已屏蔽。',
  }),
  boost_shield: Object.freeze({
    fr: 'Bouclier tactique déployé. Prochaine capture bloquée.',
    en: 'Tactical shield deployed. Next capture will be blocked.',
    zh: '战术护盾已展开，可抵挡下一次抓捕。',
  }),
  boost_shield_break: Object.freeze({
    fr: 'Bouclier brisé ! Cible protégée, immunité temporaire activée.',
    en: 'Shield shattered! Target protected, temporary immunity engaged.',
    zh: '护盾已击破！目标受到保护，临时免疫已生效。',
  }),
  boost_decoy: Object.freeze({
    fr: "Balise leurre déployée. Faux signal en cours d'émission.",
    en: 'Decoy beacon deployed. False signal broadcasting.',
    zh: '诱饵信标已部署，正在发射虚假信号。',
  }),
  boost_tracker: Object.freeze({
    fr: 'Traqueur verrouillé ! Suivi en direct de la cible activé.',
    en: 'Tracker locked! Live target telemetry active.',
    zh: '追踪器已锁定！目标实时定位已开启。',
  }),
  boost_sonar: Object.freeze({
    fr: 'Impulsion sonar ! Balayage radar général déclenché.',
    en: 'Sonar pulse! Wide area radar sweep triggered.',
    zh: '声呐脉冲已发射！全区雷达扫描启动。',
  }),
  boost_jammer: Object.freeze({
    fr: 'Brouilleur électromagnétique activé ! Radars ennemis perturbés.',
    en: 'EMP jammer active! Enemy radars scrambled.',
    zh: '电磁干扰已启动！敌方雷达信号受阻。',
  }),
  boost_smoke: Object.freeze({
    fr: 'Écran de fumée déployé. Précision des pings réduite.',
    en: 'Smoke veil deployed. Ping accuracy degraded.',
    zh: '烟幕屏障已释放，定位精度大幅降低。',
  }),
  boost_surge: Object.freeze({
    fr: 'Surcharge de pièces activée ! Gains doublés.',
    en: 'Coin surge active! Double coin income engaged.',
    zh: '金币狂潮已激活！收益翻倍生效。',
  }),
  chest_spawn: Object.freeze({
    fr: "Un coffre de ravitaillement vient d'apparaître sur la carte.",
    en: 'A supply chest has just dropped onto the map.',
    zh: '地图上已空投一个补给宝箱。',
  }),
  chest_opened: Object.freeze({
    fr: 'Coffre ouvert ! Butin récupéré.',
    en: 'Supply chest opened! Loot secured.',
    zh: '补给宝箱已开启！战利品已收入囊中。',
  }),
  squad_separation_warning: Object.freeze({
    fr: 'Attention escouade ! Vous vous éloignez trop. Regroupez-vous immédiatement.',
    en: 'Squad warning! You are drifting apart. Regroup immediately.',
    zh: '小队警报！队员距离过远，请立即集结。',
  }),
  squad_separation_penalty: Object.freeze({
    fr: "Règle de cohésion enfreinte ! Pénalité d'escouade activée.",
    en: 'Cohesion rule violated! Squad separation penalty active.',
    zh: '违反小队集结规则！分散惩罚已生效。',
  }),
  squad_reunited: Object.freeze({
    fr: 'Escouade regroupée. Pénalité levée.',
    en: 'Squad reunited. Penalty cleared.',
    zh: '小队已重新集结，惩罚已解除。',
  }),
  danger_alert: Object.freeze({
    fr: "Alerte danger ! Partie mise en pause d'urgence. Vérifiez votre sécurité.",
    en: 'Danger alert! Emergency pause triggered. Check your surroundings.',
    zh: '危险警报！游戏已紧急暂停，请立即确认周围安全。',
  }),
  game_paused: Object.freeze({
    fr: 'Partie mise en pause par le maître du jeu. Maintenez vos positions.',
    en: 'Match paused by the Game Master. Hold your positions.',
    zh: '主持人已暂停游戏，请原地待命。',
  }),
  game_resumed: Object.freeze({
    fr: 'Reprise de la partie ! En action.',
    en: 'Match resumed! Back in action.',
    zh: '游戏恢复！立即重返行动。',
  }),
  victory_seekers: Object.freeze({
    fr: 'Victoire des chasseurs ! Tous les cacheurs ont été neutralisés.',
    en: 'Seekers victory! All hiders have been caught.',
    zh: '猎手获胜！所有躲藏者均已被抓获。',
  }),
  victory_hiders: Object.freeze({
    fr: "Victoire des cacheurs ! Le temps est écoulé, les survivants l'emportent.",
    en: 'Hiders victory! Time has expired, the survivors take the win.',
    zh: '躲藏者获胜！时间耗尽，幸存者赢得胜利。',
  }),
  victory_draw: Object.freeze({
    fr: 'Fin de partie. Match nul entre les équipes.',
    en: 'Match over. It ends in a draw.',
    zh: '比赛结束，双方平局。',
  }),
  gm_custom: Object.freeze({
    fr: 'Annonce du maître du jeu.',
    en: 'Game Master announcement.',
    zh: '主持人战术广播。',
  }),
});

export const TTS_CUE_IDS = Object.freeze(Object.keys(TTS_CUES));

export function normalizeLang(lang, fallback = 'fr') {
  const raw = String(lang || '').trim().toLowerCase();
  if (raw === 'zh' || raw.startsWith('zh-') || raw.startsWith('zh_') || raw === 'cn' || raw === 'cmn') {
    return 'zh';
  }
  if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_')) {
    return 'en';
  }
  if (raw === 'fr' || raw.startsWith('fr-') || raw.startsWith('fr_')) {
    return 'fr';
  }
  const fb = String(fallback || 'fr').trim().toLowerCase();
  if (fb === 'zh' || fb.startsWith('zh')) return 'zh';
  if (fb === 'en' || fb.startsWith('en')) return 'en';
  return 'fr';
}

export function normalizeGender(gender, fallback = DEFAULT_TTS_GENDER) {
  const raw = String(gender || '').trim().toLowerCase();
  if (raw === 'male' || raw === 'm' || raw === 'homme') return 'male';
  if (raw === 'female' || raw === 'f' || raw === 'femme') return 'female';
  const fb = String(fallback || DEFAULT_TTS_GENDER).trim().toLowerCase();
  return fb === 'male' ? 'male' : 'female';
}

export function isValidMp3Buffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
  // ID3v2 header ("ID3")
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // Raw MPEG audio frame sync (11 set bits: 0xFF 0xE0..0xFF)
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  return false;
}

export function extractVoicesList(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.voices)) return raw.voices;
    if (Array.isArray(raw.data)) return raw.data;
    if (Array.isArray(raw.items)) return raw.items;
  }
  return [];
}

function resolveModel(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'simba-multilingual') {
    return DEFAULT_SPEECHIFY_MODEL;
  }
  return trimmed;
}

function scoreVoiceCandidate(voice, { lang = null, gender = null, targetModel = DEFAULT_SPEECHIFY_MODEL } = {}) {
  if (!voice || typeof voice !== 'object') return -1;
  const id = String(voice.id || voice.voice_id || '').trim();
  if (!id) return -1;

  const voiceGender = String(voice.gender || '').toLowerCase();
  const tags = Array.isArray(voice.tags) ? voice.tags.map((t) => String(t).toLowerCase()) : [];

  if (gender) {
    const tagGender = tags.includes(`gender:${gender}`);
    if (voiceGender && voiceGender !== gender) return -1;
    if (!voiceGender && !tagGender) return -1;
  }

  let score = 0;

  let supportsTargetModel = false;
  const locales = new Set();
  const nativeLocale = String(voice.locale || voice.language || '').toLowerCase();
  if (nativeLocale) locales.add(nativeLocale);

  if (Array.isArray(voice.models)) {
    for (const m of voice.models) {
      const mName = String(m?.name || m?.id || '').toLowerCase();
      if (mName && targetModel && mName === targetModel.toLowerCase()) {
        supportsTargetModel = true;
      }
      if (Array.isArray(m?.languages)) {
        for (const l of m.languages) {
          const loc = String(l?.locale || l?.language || '').toLowerCase();
          if (loc) locales.add(loc);
        }
      }
    }
  }

  if (lang) {
    const prefix = lang === 'zh' ? 'zh' : (lang === 'en' ? 'en' : 'fr');
    const preferredLocale = (TTS_LOCALE_BY_LANG[lang] || 'fr-FR').toLowerCase();
    let localeMatched = false;

    if (nativeLocale.startsWith(prefix)) {
      localeMatched = true;
      score += 100;
      if (nativeLocale === preferredLocale) score += 25;
    } else {
      for (const loc of locales) {
        if (loc.startsWith(prefix)) {
          localeMatched = true;
          score += 35;
          if (loc === preferredLocale) score += 10;
          break;
        }
      }
    }

    // simba-3.5 supports cross-lingual synthesis; allow multilingual fallback if no native locale match
    if (!localeMatched && !supportsTargetModel) return -1;
    if (!localeMatched && supportsTargetModel) score += 15;
  }

  if (supportsTargetModel) score += 30;
  if (String(voice.type || '').toLowerCase() === 'shared') score += 10;
  if (tags.includes('label:new-voice') || /_32$/.test(id)) score += 20;

  if (Number.isFinite(Number(voice.staff_pick_rank)) && Number(voice.staff_pick_rank) > 0) {
    score += Math.max(0, 25 - Number(voice.staff_pick_rank) * 2);
  }

  const metaText = `${String(voice.display_name || voice.name || '')} ${tags.join(' ')}`.toLowerCase();
  let tagBonus = 0;
  for (const kw of PREFERRED_VOICE_TAGS) {
    if (metaText.includes(kw)) tagBonus += 12;
  }
  score += Math.min(tagBonus, 48);

  return score;
}

function pickBestVoice(list, { lang = null, gender = null, targetModel = DEFAULT_SPEECHIFY_MODEL, fallbackId = '' } = {}) {
  if (!Array.isArray(list) || list.length === 0) return fallbackId;
  // If our curated consistent voice is present in the live catalog, keep it for pack consistency
  if (fallbackId && gender && !lang) {
    const exactCurated = list.find((v) => String(v?.id || v?.voice_id || '').trim() === fallbackId);
    if (exactCurated) return fallbackId;
  }
  let bestId = fallbackId;
  let bestScore = -1;
  for (const voice of list) {
    const score = scoreVoiceCandidate(voice, { lang, gender, targetModel });
    if (score > bestScore) {
      bestScore = score;
      bestId = String(voice.id || voice.voice_id).trim();
    }
  }
  return bestId || fallbackId;
}

function formatCueWithVars(cueId, lang, baseText, vars) {
  if (!vars || typeof vars !== 'object') return baseText;

  if (cueId === 'gm_custom' && typeof vars.text === 'string' && vars.text.trim()) {
    return cleanText(vars.text, 280);
  }

  const name = typeof vars.name === 'string' ? cleanText(vars.name, 40) : '';
  const squad = typeof vars.squad === 'string' ? cleanText(vars.squad, 40) : '';
  const seconds = Number.isFinite(Number(vars.seconds)) ? Math.max(0, Math.round(Number(vars.seconds))) : null;
  const stage = Number.isFinite(Number(vars.stage)) ? Math.max(1, Math.round(Number(vars.stage))) : null;

  if (cueId === 'player_captured' && name) {
    if (lang === 'zh') return `目标已被抓获！${name} 已出局。`;
    if (lang === 'en') return `Target captured! ${name} has been caught.`;
    return `Cible capturée ! ${name} vient d'être éliminé.`;
  }
  if (cueId === 'player_revived' && name) {
    if (lang === 'zh') return `${name} 已复活，重返逃亡行动！`;
    if (lang === 'en') return `${name} has been revived and is back on the run!`;
    return `${name} vient d'être réanimé et retourne en fuite !`;
  }
  if (cueId === 'countdown_start' && seconds !== null && seconds > 0) {
    if (lang === 'zh') return `准备就绪，游戏将在 ${seconds} 秒后开始。`;
    if (lang === 'en') return `Get ready. The match begins in ${seconds} seconds.`;
    return `Préparez-vous. La partie commence dans ${seconds} secondes.`;
  }
  if (cueId === 'headstart_warning_30' && seconds !== null && seconds > 0) {
    if (lang === 'zh') return `距离猎手出动还有 ${seconds} 秒。`;
    if (lang === 'en') return `${seconds} seconds until the seekers are unleashed.`;
    return `${seconds} secondes avant la libération des chasseurs.`;
  }
  if (cueId === 'zone_warning' && stage !== null) {
    if (lang === 'zh') return `区域警报！第 ${stage} 阶段安全区即将缩小，请立即前往安全区。`;
    if (lang === 'en') return `Zone alert! Stage ${stage} shrink incoming. Move to the safe perimeter.`;
    return `Alerte zone ! Phase ${stage} de rétrécissement imminente. Rejoignez le périmètre sûr.`;
  }
  if (cueId === 'zone_shrinking' && stage !== null) {
    if (lang === 'zh') return `第 ${stage} 阶段安全区正在收缩，请保持在安全圈内。`;
    if (lang === 'en') return `Zone stage ${stage} is shrinking now. Stay inside the circle.`;
    return `Phase ${stage} de rétrécissement en cours. Restez dans le cercle.`;
  }
  if (cueId === 'squad_separation_warning' && squad) {
    if (lang === 'zh') return `${squad} 小队警报！队员距离过远，请立即集结。`;
    if (lang === 'en') return `Squad ${squad} warning! You are drifting apart. Regroup immediately.`;
    return `Attention escouade ${squad} ! Vous vous éloignez trop. Regroupez-vous immédiatement.`;
  }
  if (cueId === 'squad_separation_penalty' && squad) {
    if (lang === 'zh') return `${squad} 小队违反集结规则！分散惩罚已生效。`;
    if (lang === 'en') return `Cohesion rule violated by squad ${squad}! Separation penalty active.`;
    return `Règle de cohésion enfreinte par l'escouade ${squad} ! Pénalité activée.`;
  }
  if (cueId === 'squad_reunited' && squad) {
    if (lang === 'zh') return `${squad} 小队已重新集结，惩罚已解除。`;
    if (lang === 'en') return `Squad ${squad} reunited. Penalty cleared.`;
    return `Escouade ${squad} regroupée. Pénalité levée.`;
  }
  if (cueId === 'chest_opened' && name) {
    if (lang === 'zh') return `${name} 开启了一个补给宝箱！`;
    if (lang === 'en') return `${name} opened a supply chest!`;
    return `${name} vient d'ouvrir un coffre de ravitaillement !`;
  }

  return baseText.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => (
    vars[key] !== undefined && vars[key] !== null ? cleanText(String(vars[key]), 60) : match
  ));
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`TTS request timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createTtsService(config = {}, opts = {}) {
  const apiKey = (
    config.speechifyApiKey !== undefined
      ? String(config.speechifyApiKey)
      : String(process.env.SPEECHIFY_API_KEY || '')
  ).trim();

  const apiUrl = String(
    config.speechifyApiUrl || process.env.SPEECHIFY_API_URL || DEFAULT_SPEECHIFY_API_URL,
  ).trim();

  const voicesUrl = String(
    config.speechifyVoicesUrl || process.env.SPEECHIFY_VOICES_URL || DEFAULT_SPEECHIFY_VOICES_URL,
  ).trim();

  const model = resolveModel(
    config.speechifyModel !== undefined ? config.speechifyModel : process.env.SPEECHIFY_MODEL,
  );

  const defaultLang = normalizeLang(config.ttsDefaultLang || process.env.TTS_DEFAULT_LANG || 'fr');
  const defaultGender = normalizeGender(
    config.ttsDefaultGender !== undefined
      ? config.ttsDefaultGender
      : (config.speechifyDefaultGender !== undefined
          ? config.speechifyDefaultGender
          : process.env.SPEECHIFY_DEFAULT_GENDER),
    DEFAULT_TTS_GENDER,
  );

  const configuredVoiceMale = (
    config.speechifyVoiceMale !== undefined
      ? String(config.speechifyVoiceMale)
      : String(process.env.SPEECHIFY_VOICE_MALE || '')
  ).trim();

  const configuredVoiceFemale = (
    config.speechifyVoiceFemale !== undefined
      ? String(config.speechifyVoiceFemale)
      : String(process.env.SPEECHIFY_VOICE_FEMALE || '')
  ).trim();

  // Legacy per-language overrides (backwards compat)
  const configuredVoiceFr = (
    config.speechifyVoiceFr !== undefined
      ? String(config.speechifyVoiceFr)
      : String(process.env.SPEECHIFY_VOICE_FR || '')
  ).trim();

  const configuredVoiceEn = (
    config.speechifyVoiceEn !== undefined
      ? String(config.speechifyVoiceEn)
      : String(process.env.SPEECHIFY_VOICE_EN || '')
  ).trim();

  const configuredVoiceZh = (
    config.speechifyVoiceZh !== undefined
      ? String(config.speechifyVoiceZh)
      : String(process.env.SPEECHIFY_VOICE_ZH || '')
  ).trim();

  const cacheDir = config.ttsCacheDir
    || (config.dataDir ? path.join(config.dataDir, 'tts-cache') : null);

  if (cacheDir) {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
    } catch (err) {
      console.warn('[tts] could not create cache directory:', err.message);
    }
  }

  let packDir = null;
  if (opts.ttsPackDir === null || opts.ttsPackDir === false || config.ttsPackDir === null || config.ttsPackDir === false) {
    packDir = null;
  } else {
    packDir = path.resolve(opts.ttsPackDir || config.ttsPackDir || process.env.TTS_PACK_DIR || DEFAULT_TTS_PACK_DIR);
  }

  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(opts.timeoutMs)
    ? opts.timeoutMs
    : (Number.isFinite(config.ttsTimeoutMs) ? config.ttsTimeoutMs : 5000);
  const maxMemoryEntries = Number.isFinite(opts.maxMemoryEntries) && opts.maxMemoryEntries > 0
    ? Math.floor(opts.maxMemoryEntries)
    : 120;

  let cachedManifest = null;
  let cachedManifestMtimeMs = -1;

  function loadPackManifest() {
    if (!packDir) return null;
    const manifestPath = path.join(packDir, 'manifest.json');
    try {
      const st = fs.statSync(manifestPath);
      if (cachedManifest && st.mtimeMs === cachedManifestMtimeMs) {
        return cachedManifest;
      }
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        cachedManifest = parsed;
        cachedManifestMtimeMs = st.mtimeMs;
        return cachedManifest;
      }
    } catch {
      // No manifest.json yet — fall back to direct file inspection
    }
    return null;
  }

  function packFilePath(cueId, lang, gender) {
    if (!packDir) return null;
    if (!hasCue(cueId)) return null;
    if (!TTS_LANGS.includes(lang) || !TTS_GENDERS.includes(gender)) return null;
    return path.join(packDir, lang, gender, `${cueId}.mp3`);
  }

  function hasPackCue(cueId, lang = defaultLang, gender = defaultGender) {
    const resolvedLang = normalizeLang(lang, defaultLang);
    const resolvedGender = normalizeGender(gender, defaultGender);
    const fp = packFilePath(cueId, resolvedLang, resolvedGender);
    if (!fp) return false;
    try {
      const st = fs.statSync(fp);
      return st.isFile() && st.size > 0;
    } catch {
      return false;
    }
  }

  function detectPackAvailable() {
    if (!packDir) return false;
    const manifest = loadPackManifest();
    if (manifest && Number(manifest.totalFiles) > 0) return true;
    // Check if at least one standard cue exists on disk
    for (const lang of TTS_LANGS) {
      for (const gender of TTS_GENDERS) {
        if (hasPackCue('hunt_start', lang, gender) || hasPackCue('countdown_3', lang, gender)) {
          return true;
        }
      }
    }
    return false;
  }

  const liveEnabled = Boolean(apiKey);
  const packAvailable = detectPackAvailable();
  const enabled = Boolean(liveEnabled || packAvailable);

  const initialManifest = loadPackManifest();
  const packVoiceMale = String(initialManifest?.voices?.male || DEFAULT_VOICE_MALE).trim();
  const packVoiceFemale = String(initialManifest?.voices?.female || DEFAULT_VOICE_FEMALE).trim();

  const resolvedDefaultMale = configuredVoiceMale || packVoiceMale || DEFAULT_VOICE_MALE;
  const resolvedDefaultFemale = configuredVoiceFemale || packVoiceFemale || DEFAULT_VOICE_FEMALE;
  const defaultGenderVoice = defaultGender === 'male' ? resolvedDefaultMale : resolvedDefaultFemale;

  const voices = {
    male: resolvedDefaultMale,
    female: resolvedDefaultFemale,
    fr: configuredVoiceFr || defaultGenderVoice,
    en: configuredVoiceEn || defaultGenderVoice,
    zh: configuredVoiceZh || defaultGenderVoice,
  };

  // Auto-discover from /v1/voices only when explicitly requested or when no pack AND no voices are configured
  const hasExplicitVoiceConfig = Boolean(
    (configuredVoiceMale && configuredVoiceFemale) || (configuredVoiceFr && configuredVoiceEn),
  );
  let voicesDiscovered = opts.discoverVoices === true
    ? false
    : (opts.discoverVoices === false || hasExplicitVoiceConfig || packAvailable);
  let voiceDiscoveryPromise = null;

  // LRU memory cache (Map preserves insertion order; most-recently-used at the end)
  const memCache = new Map();
  // In-flight deduplication map: hash -> Promise<SynthesizeResult>
  const inFlight = new Map();

  function lruGet(hash) {
    if (!memCache.has(hash)) return null;
    const buf = memCache.get(hash);
    memCache.delete(hash);
    memCache.set(hash, buf);
    return buf;
  }

  function lruSet(hash, buf) {
    if (memCache.has(hash)) memCache.delete(hash);
    memCache.set(hash, buf);
    while (memCache.size > maxMemoryEntries) {
      const oldestKey = memCache.keys().next().value;
      memCache.delete(oldestKey);
    }
  }

  function diskFilePath(hash) {
    if (!cacheDir || typeof hash !== 'string' || !TTS_HASH_RE.test(hash)) return null;
    return path.join(cacheDir, `${path.basename(hash)}.mp3`);
  }

  function readFromDisk(hash) {
    const fp = diskFilePath(hash);
    if (!fp) return null;
    try {
      if (!fs.existsSync(fp)) return null;
      const buf = fs.readFileSync(fp);
      return buf.length > 0 ? buf : null;
    } catch {
      return null;
    }
  }

  function writeToDisk(hash, buf) {
    const fp = diskFilePath(hash);
    if (!fp || !Buffer.isBuffer(buf) || buf.length === 0) return;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, buf, { mode: 0o644 });
      fs.renameSync(tmp, fp);
    } catch (err) {
      console.warn('[tts] cache write failed:', err.message);
    }
  }

  function readPackAudio(cueId, lang = defaultLang, gender = defaultGender) {
    const resolvedLang = normalizeLang(lang, defaultLang);
    const resolvedGender = normalizeGender(gender, defaultGender);
    const fp = packFilePath(cueId, resolvedLang, resolvedGender);
    if (!fp) return null;
    try {
      if (!fs.existsSync(fp)) return null;
      const buf = fs.readFileSync(fp);
      return buf.length > 0 ? buf : null;
    } catch {
      return null;
    }
  }

  function computeHash({ text, voiceId, lang, gender }) {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify({ text, voiceId, model, lang, gender: gender || defaultGender, format: 'mp3' }))
      .digest('hex')
      .slice(0, 24);
  }

  async function ensureVoicesDiscovered(force = false) {
    if (!liveEnabled || (voicesDiscovered && !force) || typeof fetchImpl !== 'function') return voices;
    if (voiceDiscoveryPromise) return voiceDiscoveryPromise;

    voiceDiscoveryPromise = (async () => {
      try {
        const collected = [];
        let cursor = null;
        const maxPages = 10;

        for (let page = 0; page < maxPages; page++) {
          let reqUrl = voicesUrl;
          if (cursor) {
            const u = new URL(voicesUrl);
            u.searchParams.set('cursor', cursor);
            u.searchParams.set('limit', '200');
            reqUrl = u.toString();
          }

          const res = await fetchWithTimeout(
            fetchImpl,
            reqUrl,
            {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                Accept: 'application/json',
              },
            },
            timeoutMs,
          );
          if (!res || !res.ok) break;
          const raw = await res.json();
          const batch = extractVoicesList(raw);
          collected.push(...batch);

          if (!raw || Array.isArray(raw) || !raw.has_more || !raw.next_cursor) {
            break;
          }
          cursor = String(raw.next_cursor);
        }

        if (collected.length > 0) {
          if (!configuredVoiceMale) {
            voices.male = pickBestVoice(collected, {
              gender: 'male',
              targetModel: model,
              fallbackId: DEFAULT_VOICE_MALE,
            });
          }
          if (!configuredVoiceFemale) {
            voices.female = pickBestVoice(collected, {
              gender: 'female',
              targetModel: model,
              fallbackId: DEFAULT_VOICE_FEMALE,
            });
          }
          if (!configuredVoiceFr) {
            voices.fr = pickBestVoice(collected, {
              lang: 'fr',
              targetModel: model,
              fallbackId: voices[defaultGender],
            });
          }
          if (!configuredVoiceEn) {
            voices.en = pickBestVoice(collected, {
              lang: 'en',
              targetModel: model,
              fallbackId: voices[defaultGender],
            });
          }
          if (!configuredVoiceZh) {
            voices.zh = pickBestVoice(collected, {
              lang: 'zh',
              targetModel: model,
              fallbackId: voices[defaultGender],
            });
          }
        }
      } catch {
        // Keep curated defaults (wyatt_32 / geffen_32) silently on discovery failure.
      } finally {
        voicesDiscovered = true;
        voiceDiscoveryPromise = null;
      }
      return voices;
    })();

    return voiceDiscoveryPromise;
  }

  function hasCue(cueId) {
    return typeof cueId === 'string' && Object.prototype.hasOwnProperty.call(TTS_CUES, cueId);
  }

  function getCueText(cueId, lang = defaultLang, vars = null) {
    const resolvedLang = normalizeLang(lang || defaultLang, defaultLang);
    if (!hasCue(cueId)) {
      if (vars && typeof vars.text === 'string') return cleanText(vars.text, 280);
      return '';
    }
    const base = TTS_CUES[cueId][resolvedLang] || TTS_CUES[cueId].fr;
    return cleanText(formatCueWithVars(cueId, resolvedLang, base, vars), 280);
  }

  function getCueUrl(cueId, lang = defaultLang, gender = undefined) {
    if (!hasCue(cueId)) return null;
    const resolvedLang = normalizeLang(lang || defaultLang, defaultLang);
    const hasExplicitGender = gender !== undefined && gender !== null && String(gender).trim() !== '';
    const resolvedGender = normalizeGender(gender, defaultGender);
    if (!liveEnabled && !hasPackCue(cueId, resolvedLang, resolvedGender)) return null;
    if (hasExplicitGender) {
      return `/api/tts/cue/${encodeURIComponent(cueId)}?lang=${resolvedLang}&gender=${resolvedGender}`;
    }
    return `/api/tts/cue/${encodeURIComponent(cueId)}?lang=${resolvedLang}`;
  }

  function readCachedAudio(hash) {
    if (typeof hash !== 'string' || !TTS_HASH_RE.test(hash)) return null;
    const mem = lruGet(hash);
    if (mem) return mem;
    const disk = readFromDisk(hash);
    if (disk) {
      lruSet(hash, disk);
      return disk;
    }
    return null;
  }

  function resolveVoiceId({ lang, gender, hasExplicitGender, explicitVoice }) {
    if (explicitVoice) return explicitVoice;
    if (hasExplicitGender) {
      return voices[gender] || (gender === 'male' ? DEFAULT_VOICE_MALE : DEFAULT_VOICE_FEMALE);
    }
    // Legacy v2.0.0 path (gender omitted): honor explicit per-lang overrides if set, otherwise consistent default gender voice
    if (lang === 'fr' && configuredVoiceFr) return configuredVoiceFr;
    if (lang === 'en' && configuredVoiceEn) return configuredVoiceEn;
    if (lang === 'zh' && configuredVoiceZh) return configuredVoiceZh;
    if (voices[lang] && !packAvailable && voicesDiscovered) return voices[lang];
    return voices[gender] || voices[defaultGender] || DEFAULT_VOICE_FEMALE;
  }

  function shouldBypassPack({ hasExplicitGender, resolvedLang, resolvedGender, explicitVoice }) {
    if (explicitVoice) {
      const packVoice = resolvedGender === 'male' ? packVoiceMale : packVoiceFemale;
      if (explicitVoice !== packVoice) return true;
    }
    if (liveEnabled) {
      if (resolvedGender === 'male' && configuredVoiceMale && configuredVoiceMale !== packVoiceMale) {
        return true;
      }
      if (resolvedGender === 'female' && configuredVoiceFemale && configuredVoiceFemale !== packVoiceFemale) {
        return true;
      }
      if (!hasExplicitGender) {
        const legacyOverride = resolvedLang === 'fr'
          ? configuredVoiceFr
          : (resolvedLang === 'en' ? configuredVoiceEn : configuredVoiceZh);
        const packVoice = resolvedGender === 'male' ? packVoiceMale : packVoiceFemale;
        if (legacyOverride && legacyOverride !== packVoice) return true;
      }
    }
    return false;
  }

  async function synthesize({ text, cueId, lang, gender, voiceId, vars } = {}) {
    const resolvedLang = normalizeLang(lang || defaultLang, defaultLang);
    const hasExplicitGender = gender !== undefined && gender !== null && String(gender).trim() !== '';
    const resolvedGender = normalizeGender(gender, defaultGender);
    const cleanedCustom = typeof text === 'string' ? cleanText(text, 280) : '';
    const resolvedText = cleanedCustom || (hasCue(cueId) ? getCueText(cueId, resolvedLang, vars) : '');

    if (!resolvedText) {
      return {
        ok: false,
        fallback: 'browser_tts',
        error: 'Texte TTS vide ou réplique inconnue.',
        text: '',
        lang: resolvedLang,
        gender: resolvedGender,
      };
    }

    const explicitVoice = typeof voiceId === 'string' ? voiceId.trim() : '';
    const isPureCue = !cleanedCustom && !vars && hasCue(cueId);

    // 1. Pre-generated static pack FIRST (0ms latency, 0 API quota, works offline / without Speechify key!)
    if (isPureCue && !shouldBypassPack({ hasExplicitGender, resolvedLang, resolvedGender, explicitVoice })) {
      const packBuf = readPackAudio(cueId, resolvedLang, resolvedGender);
      if (packBuf) {
        const packVoiceId = resolvedGender === 'male' ? packVoiceMale : packVoiceFemale;
        const hash = computeHash({
          text: resolvedText,
          voiceId: packVoiceId,
          lang: resolvedLang,
          gender: resolvedGender,
        });
        lruSet(hash, packBuf);
        return {
          ok: true,
          id: hash,
          hash,
          url: `/api/tts/audio/${hash}`,
          cueUrl: getCueUrl(cueId, resolvedLang, resolvedGender),
          mime: 'audio/mpeg',
          cached: true,
          source: 'pack',
          text: resolvedText,
          lang: resolvedLang,
          gender: resolvedGender,
          voiceId: packVoiceId,
          buffer: packBuf,
        };
      }
    }

    if (!liveEnabled) {
      return {
        ok: false,
        fallback: 'browser_tts',
        error: 'Service Speechify TTS non configuré (SPEECHIFY_API_KEY absente).',
        text: resolvedText,
        lang: resolvedLang,
        gender: resolvedGender,
      };
    }

    if (typeof fetchImpl !== 'function') {
      return {
        ok: false,
        fallback: 'browser_tts',
        error: 'Client HTTP fetch indisponible.',
        text: resolvedText,
        lang: resolvedLang,
        gender: resolvedGender,
      };
    }

    if (!explicitVoice) {
      await ensureVoicesDiscovered();
    }
    const resolvedVoiceId = resolveVoiceId({
      lang: resolvedLang,
      gender: resolvedGender,
      hasExplicitGender,
      explicitVoice,
    });
    const hash = computeHash({
      text: resolvedText,
      voiceId: resolvedVoiceId,
      lang: resolvedLang,
      gender: resolvedGender,
    });
    const url = `/api/tts/audio/${hash}`;

    // 2. Memory LRU cache
    const memHit = lruGet(hash);
    if (memHit) {
      return {
        ok: true,
        id: hash,
        hash,
        url,
        mime: 'audio/mpeg',
        cached: true,
        source: 'memory',
        text: resolvedText,
        lang: resolvedLang,
        gender: resolvedGender,
        voiceId: resolvedVoiceId,
        buffer: memHit,
      };
    }

    // 3. Disk cache
    const diskHit = readFromDisk(hash);
    if (diskHit) {
      lruSet(hash, diskHit);
      return {
        ok: true,
        id: hash,
        hash,
        url,
        mime: 'audio/mpeg',
        cached: true,
        source: 'disk',
        text: resolvedText,
        lang: resolvedLang,
        gender: resolvedGender,
        voiceId: resolvedVoiceId,
        buffer: diskHit,
      };
    }

    // 4. In-flight deduplication
    if (inFlight.has(hash)) {
      const shared = await inFlight.get(hash);
      return shared.ok ? { ...shared, deduplicated: true } : { ...shared };
    }

    // 5. Live Speechify API synthesis
    const job = (async () => {
      try {
        const res = await fetchWithTimeout(
          fetchImpl,
          apiUrl,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: 'application/json, audio/mpeg',
            },
            body: JSON.stringify({
              input: resolvedText,
              voice_id: resolvedVoiceId,
              model,
              language: TTS_LOCALE_BY_LANG[resolvedLang] || 'fr-FR',
              audio_format: 'mp3',
            }),
          },
          timeoutMs,
        );

        if (!res || !res.ok) {
          const status = res?.status ?? 'network';
          return {
            ok: false,
            fallback: 'browser_tts',
            error: `Speechify API erreur HTTP ${status}.`,
            text: resolvedText,
            lang: resolvedLang,
            gender: resolvedGender,
            hash,
          };
        }

        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
        let buffer = null;

        if (contentType.includes('application/json')) {
          const payload = await res.json();
          const b64 = typeof payload?.audio_data === 'string' ? payload.audio_data.trim() : '';
          if (!b64) {
            return {
              ok: false,
              fallback: 'browser_tts',
              error: 'Réponse Speechify JSON sans audio_data.',
              text: resolvedText,
              lang: resolvedLang,
              gender: resolvedGender,
              hash,
            };
          }
          buffer = Buffer.from(b64, 'base64');
        } else if (contentType.startsWith('audio/') || contentType.includes('octet-stream')) {
          buffer = Buffer.from(await res.arrayBuffer());
        } else {
          // Attempt JSON fallback if upstream omitted content-type header
          const rawBuf = Buffer.from(await res.arrayBuffer());
          const trimmed = rawBuf.toString('utf8').trim();
          if (trimmed.startsWith('{')) {
            const payload = JSON.parse(trimmed);
            if (typeof payload?.audio_data === 'string' && payload.audio_data.trim()) {
              buffer = Buffer.from(payload.audio_data.trim(), 'base64');
            }
          } else if (rawBuf.length > 0) {
            buffer = rawBuf;
          }
        }

        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          return {
            ok: false,
            fallback: 'browser_tts',
            error: 'Flux audio Speechify vide.',
            text: resolvedText,
            lang: resolvedLang,
            gender: resolvedGender,
            hash,
          };
        }

        lruSet(hash, buffer);
        writeToDisk(hash, buffer);

        return {
          ok: true,
          id: hash,
          hash,
          url,
          mime: 'audio/mpeg',
          cached: false,
          source: 'speechify',
          text: resolvedText,
          lang: resolvedLang,
          gender: resolvedGender,
          voiceId: resolvedVoiceId,
          buffer,
        };
      } catch (err) {
        const isTimeout = err?.name === 'AbortError' || /timed out/i.test(String(err?.message || ''));
        return {
          ok: false,
          fallback: 'browser_tts',
          error: isTimeout ? 'Délai dépassé pour Speechify TTS.' : `Erreur Speechify TTS: ${err?.message || 'inconnue'}`,
          text: resolvedText,
          lang: resolvedLang,
          gender: resolvedGender,
          hash,
        };
      }
    })();

    inFlight.set(hash, job);
    try {
      return await job;
    } finally {
      inFlight.delete(hash);
    }
  }

  async function prewarmDynamic(input = {}) {
    const params = typeof input === 'string' ? { text: input } : (input || {});
    try {
      const res = await synthesize(params);
      return {
        ok: Boolean(res.ok),
        audioUrl: res.ok ? res.url : null,
        text: res.text || '',
        lang: res.lang || normalizeLang(params.lang, defaultLang),
        gender: res.gender || normalizeGender(params.gender, defaultGender),
        hash: res.ok ? res.hash : null,
        cached: Boolean(res.cached),
        source: res.source || null,
        fallback: res.ok ? null : 'browser_tts',
        ...(res.ok ? {} : { error: res.error }),
      };
    } catch (err) {
      return {
        ok: false,
        audioUrl: null,
        text: typeof params.text === 'string' ? cleanText(params.text, 280) : '',
        lang: normalizeLang(params.lang, defaultLang),
        gender: normalizeGender(params.gender, defaultGender),
        hash: null,
        cached: false,
        source: null,
        fallback: 'browser_tts',
        error: err?.message || 'TTS prewarm failed',
      };
    }
  }

  function buildPlayEvent({
    cueId = 'gm_custom',
    text,
    lang,
    gender,
    audioUrl,
    priority = 'normal',
    audience = 'all',
    interrupt = false,
    vars = null,
  } = {}) {
    const resolvedLang = normalizeLang(lang || defaultLang, defaultLang);
    const hasExplicitGender = gender !== undefined && gender !== null && String(gender).trim() !== '';
    const resolvedGender = normalizeGender(gender, defaultGender);
    const resolvedCueId = hasCue(cueId) ? cueId : 'gm_custom';
    const hasCustomText = typeof text === 'string' && cleanText(text, 280).length > 0;
    const resolvedText = hasCustomText
      ? cleanText(text, 280)
      : getCueText(resolvedCueId, resolvedLang, vars);

    let resolvedAudioUrl = null;
    if (audioUrl !== undefined) {
      resolvedAudioUrl = audioUrl;
    } else if (enabled && !hasCustomText && !vars && resolvedCueId !== 'gm_custom') {
      resolvedAudioUrl = hasExplicitGender
        ? getCueUrl(resolvedCueId, resolvedLang, resolvedGender)
        : getCueUrl(resolvedCueId, resolvedLang);
    }

    return {
      id: uuid(),
      cueId: resolvedCueId,
      text: resolvedText,
      lang: resolvedLang,
      gender: resolvedGender,
      audioUrl: resolvedAudioUrl,
      priority: VALID_PRIORITIES.has(priority) ? priority : 'normal',
      audience: VALID_AUDIENCES.has(audience) ? audience : 'all',
      interrupt: Boolean(interrupt),
      createdAt: now(),
    };
  }

  function getPackManifest() {
    if (!packDir) return null;
    const manifest = loadPackManifest();
    if (manifest) return manifest;

    // Synthesize live manifest summary if MP3s exist without manifest.json
    const cues = {};
    let totalFiles = 0;
    let totalBytes = 0;
    for (const cueId of TTS_CUE_IDS) {
      for (const lang of TTS_LANGS) {
        for (const gender of TTS_GENDERS) {
          const fp = packFilePath(cueId, lang, gender);
          if (!fp) continue;
          try {
            const st = fs.statSync(fp);
            if (!st.isFile() || st.size === 0) continue;
            if (!cues[cueId]) cues[cueId] = {};
            if (!cues[cueId][lang]) cues[cueId][lang] = {};
            cues[cueId][lang][gender] = {
              path: `${lang}/${gender}/${cueId}.mp3`,
              bytes: st.size,
            };
            totalFiles += 1;
            totalBytes += st.size;
          } catch { /* missing */ }
        }
      }
    }
    if (totalFiles === 0) return null;
    return {
      version: 1,
      model,
      generatedAt: null,
      langs: [...TTS_LANGS],
      genders: [...TTS_GENDERS],
      voices: { male: packVoiceMale, female: packVoiceFemale },
      cueCount: TTS_CUE_IDS.length,
      totalExpected: TTS_CUE_IDS.length * TTS_LANGS.length * TTS_GENDERS.length,
      totalFiles,
      totalBytes,
      cues,
    };
  }

  return {
    enabled,
    liveEnabled,
    packAvailable,
    packDir,
    defaultLang,
    defaultGender,
    langs: TTS_LANGS,
    genders: TTS_GENDERS,
    model,
    voices,
    cues: TTS_CUES,
    hasCue,
    hasPackCue,
    getCueText,
    getCueUrl,
    getPackManifest,
    readPackAudio,
    discoverVoices: (force = false) => ensureVoicesDiscovered(force),
    synthesize,
    prewarmDynamic,
    prewarm: prewarmDynamic,
    readCachedAudio,
    buildPlayEvent,
  };
}
