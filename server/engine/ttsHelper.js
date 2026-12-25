import { now as clock, uuid } from '../utils.js';

const FALLBACK_CUES = {
  countdown_start: {
    fr: 'Attention agents ! Départ imminent.',
    en: 'Attention agents! Match starting soon.',
    zh: '全体注意！比赛即将开始。',
  },
  countdown_3: { fr: 'Trois.', en: 'Three.', zh: '三。' },
  countdown_2: { fr: 'Deux.', en: 'Two.', zh: '二。' },
  countdown_1: { fr: 'Un.', en: 'One.', zh: '一。' },
  headstart_start: {
    fr: 'Cacheurs, dispersez-vous ! Les chasseurs patientent au hub.',
    en: 'Hiders, scatter! Seekers wait at the hub.',
    zh: '躲藏者立即分散！猎手请在起点等待。',
  },
  headstart_warning_30: {
    fr: 'Plus que trente secondes de cachette !',
    en: 'Thirty seconds left to hide!',
    zh: '躲藏时间还剩三十秒！',
  },
  hunt_start: {
    fr: 'La chasse est ouverte ! Chasseurs, déployez-vous !',
    en: 'The hunt begins! Seekers, move out!',
    zh: '追捕正式开始！猎手们，出动！',
  },
  zone_warning: {
    fr: 'Alerte zone ! Le périmètre va rétrécir.',
    en: 'Zone alert! The perimeter is about to shrink.',
    zh: '区域警报！安全区即将缩小。',
  },
  zone_shrinking: {
    fr: 'La zone rétrécit ! Rejoignez le cercle de sécurité.',
    en: 'Zone shrinking! Move inside the safe circle.',
    zh: '安全区正在缩小！请尽快进入安全圈内。',
  },
  zone_final: {
    fr: 'Zone finale atteinte ! Dernier affrontement.',
    en: 'Final zone reached! Final showdown.',
    zh: '已到达最终区域！决战时刻来临。',
  },
  player_captured: {
    fr: 'Capture confirmée ! Un cacheur rejoint les chasseurs.',
    en: 'Capture confirmed! A hider has been caught.',
    zh: '确认抓捕！一名躲藏者已被捕获。',
  },
  player_revived: {
    fr: 'Un joueur est de retour parmi les cacheurs !',
    en: 'A player has been revived as a hider!',
    zh: '一名玩家已被复活，重新回到躲藏者阵营！',
  },
  boost_ghost: {
    fr: 'Fantôme activé. Vous êtes invisible au radar.',
    en: 'Ghost activated. You are invisible to radar.',
    zh: '幽灵模式已启动。雷达与心跳信号已隐藏。',
  },
  boost_shield: {
    fr: 'Bouclier actif. Prochaine capture bloquée.',
    en: 'Shield active. Next capture blocked.',
    zh: '护盾已激活。可抵挡下一次抓捕。',
  },
  boost_shield_break: {
    fr: 'Bouclier brisé ! Capture bloquée !',
    en: 'Shield shattered! Capture blocked!',
    zh: '护盾破碎！抓捕已被抵挡！',
  },
  boost_decoy: {
    fr: 'Leurre déployé sur la carte.',
    en: 'Decoy beacon deployed.',
    zh: '诱饵信标已部署。',
  },
  boost_tracker: {
    fr: 'Traqueur verrouillé sur une cible !',
    en: 'Tracker locked onto a target!',
    zh: '追踪器已锁定目标！',
  },
  boost_sonar: {
    fr: 'Impulsion sonar ! Tous les cacheurs scannés.',
    en: 'Sonar pulse! All hiders scanned.',
    zh: '声呐脉冲已释放！已扫描所有躲藏者。',
  },
  boost_jammer: {
    fr: 'Brouillage radar détecté !',
    en: 'Radar jammer detected!',
    zh: '检测到电磁干扰！雷达信号受扰。',
  },
  boost_smoke: {
    fr: 'Voile fumigène déployé.',
    en: 'Smoke veil deployed.',
    zh: '烟幕已释放，定位精度下降。',
  },
  boost_surge: {
    fr: 'Ruée vers l’or activée ! Gains doublés.',
    en: 'Coin surge active! Double coins.',
    zh: '金币狂潮已启动！所有金币收益翻倍。',
  },
  chest_spawn: {
    fr: 'Un coffre de ravitaillement vient d’apparaître dans la zone !',
    en: 'A supply chest has appeared in the zone!',
    zh: '地图上出现了一个补给宝箱！',
  },
  chest_opened: {
    fr: 'Coffre ouvert ! Pièces récupérées.',
    en: 'Chest opened! Coins collected.',
    zh: '宝箱已开启！战利品已获取。',
  },
  squad_separation_warning: {
    fr: 'Attention ! Votre escouade est séparée. Regroupez-vous !',
    en: 'Warning! Your squad is separated. Regroup!',
    zh: '警告！你们的小队已分散，请立即集合！',
  },
  squad_separation_penalty: {
    fr: 'Pénalité de séparation activée !',
    en: 'Squad separation penalty active!',
    zh: '小队分散惩罚已生效！',
  },
  squad_reunited: {
    fr: 'Escouade regroupée !',
    en: 'Squad reunited!',
    zh: '小队已重新集合，惩罚解除。',
  },
  danger_alert: {
    fr: 'Alerte urgence ! Partie mise en pause. Rejoignez le point de rassemblement.',
    en: 'Emergency alert! Game paused. Head to the rally point.',
    zh: '紧急警报！比赛已暂停，请立即前往集合点。',
  },
  game_paused: {
    fr: 'Partie mise en pause par le Game Master.',
    en: 'Game paused by the Game Master.',
    zh: '游戏管理员已暂停比赛。',
  },
  game_resumed: {
    fr: 'Reprise de la partie ! La traque continue.',
    en: 'Game resumed! The hunt continues.',
    zh: '比赛恢复！追捕继续！',
  },
  victory_seekers: {
    fr: 'Victoire des chasseurs ! Tous les cacheurs ont été capturés.',
    en: 'Seekers win! All hiders captured.',
    zh: '猎手获胜！所有躲藏者已被捕获。',
  },
  victory_hiders: {
    fr: 'Victoire des cacheurs ! Ils ont survécu jusqu’à la fin.',
    en: 'Hiders win! They survived to the end.',
    zh: '躲藏者获胜！他们成功存活到最后。',
  },
  victory_draw: {
    fr: 'Fin de la partie ! Égalité.',
    en: 'Match ended in a draw.',
    zh: '比赛结束，双方平局。',
  },
  gm_custom: {
    fr: 'Annonce du Game Master.',
    en: 'Game Master announcement.',
    zh: '游戏管理员广播。',
  },
};

export function normalizeTtsLang(lang) {
  const raw = String(lang || '').toLowerCase();
  if (raw.startsWith('en')) return 'en';
  if (raw.startsWith('zh')) return 'zh';
  return 'fr';
}

export function normalizeTtsGender(gender) {
  return String(gender || '').toLowerCase() === 'male' ? 'male' : 'female';
}

function resolveCueText(tts, cueId, lang, customText) {
  if (customText && typeof customText === 'string') return customText;
  if (tts?.getCueText && (lang !== 'zh' || tts?.cues?.[cueId]?.zh)) {
    const t = tts.getCueText(cueId, lang);
    if (t) return t;
  }
  const entry = FALLBACK_CUES[cueId] || FALLBACK_CUES.gm_custom;
  return entry[lang] || entry.fr;
}

function buildPayload(tts, {
  cueId, text, lang, gender, audioUrl, priority = 'normal', audience = 'all', interrupt = false,
}) {
  if (tts?.buildPlayEvent) {
    const ev = tts.buildPlayEvent({ cueId, text, lang, gender, audioUrl, priority, audience, interrupt });
    return {
      ...ev,
      lang,
      gender: ev.gender || gender,
    };
  }
  return {
    id: uuid(),
    cueId,
    text,
    lang,
    gender,
    audioUrl: audioUrl ?? null,
    priority,
    audience,
    interrupt: Boolean(interrupt),
    createdAt: clock(),
  };
}

function emitToAudience(manager, game, audience, payload, { userIds = null, squadId = null } = {}) {
  if (!manager.io) return;
  if (Array.isArray(userIds)) {
    for (const uid of userIds) manager.sendToUser(game.id, uid, 'tts:play', payload);
    return;
  }
  if (audience === 'all') {
    manager.emitToGame(game.id, 'tts:play', payload);
    return;
  }
  for (const [memberId, sockets] of game.sockets || []) {
    if (!sockets || sockets.size === 0) continue;
    const member = game.players[memberId];
    if (!member) continue;
    if (audience === 'hiders' && member.role === 'hider') manager.sendToUser(game.id, memberId, 'tts:play', payload);
    else if (audience === 'seekers' && member.role === 'seeker') manager.sendToUser(game.id, memberId, 'tts:play', payload);
    else if (audience === 'gm' && manager.canManage(game, memberId)) manager.sendToUser(game.id, memberId, 'tts:play', payload);
    else if (audience === 'squad' && squadId && member.squadId === squadId) manager.sendToUser(game.id, memberId, 'tts:play', payload);
  }
}

/**
 * Emits a catalog TTS cue immediately (zero blocking HTTP latency).
 */
export function emitTtsCue(manager, game, {
  cueId,
  text = null,
  priority = 'normal',
  audience = 'all',
  interrupt = false,
  lang = undefined,
  gender = undefined,
  userIds = null,
  squadId = null,
}) {
  if (!game?.settings?.ttsAnnouncementsEnabled) return null;
  const resolvedLang = normalizeTtsLang(lang ?? game.settings.ttsLang);
  const resolvedGender = normalizeTtsGender(gender ?? game.settings.ttsVoiceGender);
  const tts = manager.tts;
  const resolvedText = resolveCueText(tts, cueId, resolvedLang, text);

  let audioUrl = null;
  if (!text && tts?.getCueUrl) {
    audioUrl = tts.getCueUrl(cueId, resolvedLang, resolvedGender);
    if (audioUrl && !audioUrl.includes('gender=')) {
      audioUrl += `${audioUrl.includes('?') ? '&' : '?'}gender=${resolvedGender}`;
    }
  }

  const payload = buildPayload(tts, {
    cueId,
    text: resolvedText,
    lang: resolvedLang,
    gender: resolvedGender,
    audioUrl,
    priority,
    audience,
    interrupt,
  });
  emitToAudience(manager, game, audience, payload, { userIds, squadId });
  return payload;
}

/**
 * Synthesizes dynamic text in the background (non-blocking) and emits `tts:play` once audio is cached
 * (or falls back immediately to browser_tts when Speechify is disabled/unavailable).
 */
export function emitDynamicTts(manager, game, {
  cueId = 'gm_custom',
  text,
  priority = 'high',
  audience = 'all',
  interrupt = true,
  lang = undefined,
  gender = undefined,
  voiceId = undefined,
  userIds = null,
  squadId = null,
}) {
  if (!game?.settings?.ttsAnnouncementsEnabled || !text) return;
  const resolvedLang = normalizeTtsLang(lang ?? game.settings.ttsLang);
  const resolvedGender = normalizeTtsGender(gender ?? game.settings.ttsVoiceGender);
  const tts = manager.tts;

  const canLiveSynthesize = tts?.liveEnabled !== undefined ? Boolean(tts.liveEnabled) : Boolean(tts?.enabled);
  if (!canLiveSynthesize || typeof tts?.prewarmDynamic !== 'function') {
    const payload = buildPayload(tts, {
      cueId,
      text,
      lang: resolvedLang,
      gender: resolvedGender,
      audioUrl: null,
      priority,
      audience,
      interrupt,
    });
    emitToAudience(manager, game, audience, payload, { userIds, squadId });
    return;
  }

  // Non-blocking prewarm so game tick / socket ack never stalls.
  Promise.resolve()
    .then(() => tts.prewarmDynamic({ text, lang: resolvedLang, gender: resolvedGender, voiceId }))
    .then((res) => {
      const audioUrl = res?.audioUrl || null;
      const payload = buildPayload(tts, {
        cueId,
        text,
        lang: resolvedLang,
        gender: resolvedGender,
        audioUrl,
        priority,
        audience,
        interrupt,
      });
      emitToAudience(manager, game, audience, payload, { userIds, squadId });
    })
    .catch(() => {
      const payload = buildPayload(tts, {
        cueId,
        text,
        lang: resolvedLang,
        gender: resolvedGender,
        audioUrl: null,
        priority,
        audience,
        interrupt,
      });
      emitToAudience(manager, game, audience, payload, { userIds, squadId });
    });
}
