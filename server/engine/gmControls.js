import { now as clock, uuid, cleanText, isFiniteNumber, isLat, isLng, round7, clamp } from '../utils.js';
import {
  GameError, ROLES, PLAYABLE_ROLES, ROLE_LABELS, SHOP_BOOST_MAP, SHOP_PRESET_MAP,
  GM_MARKER_KINDS, LIVE_RULE_KEYS, resolveShopCatalog,
} from '../gameConstants.js';
import { normalizeSettings } from '../settings.js';
import { evictInvalidVoiceRoom, evictAllInvalidVoiceRooms, voiceLeave } from './voice.js';
import { detachPlayerFromSquad, attachPlayerToSquad, serializeSquad, evaluateSquadSeparations, ensureSquadsMap } from './squads.js';
import {
  ensurePlayerV2State, createDefaultActiveEffects, applyBoostEffect, spawnLootChest, serializeChest,
} from './economy.js';
import { gmMoveZone, gmZoneControl } from './zone.js';
import { emitTtsCue, emitDynamicTts, normalizeTtsLang, normalizeTtsGender } from './ttsHelper.js';

function isRevealAll(game, now = clock()) {
  return game.phase === 'ended'
    || (game.phase === 'paused_danger' && game.danger?.revealAll !== false)
    || (game.revealAllUntil != null && game.revealAllUntil > now);
}

export function gmPause(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (!['countdown', 'hiding', 'active'].includes(game.phase)) {
    throw new GameError('Impossible de mettre la partie en pause dans cette phase.');
  }
  const actor = manager.requirePlayer(game, actorId);
  const message = cleanText(payload.reason || payload.message || 'Pause décidée par le GM', 240);

  game.prevPhase = game.phase;
  game.pausedFromPhase = game.phase;
  game.phase = 'paused_danger';
  game.phaseStartedAt = now;
  game.pauseStartedAt = now;

  const rendezvous = game.settings.meetingPoint || game.settings.hub;
  const danger = {
    id: uuid(),
    type: 'gm_pause',
    message,
    byUserId: actor.id,
    byName: actor.displayName,
    createdAt: now,
    lat: actor.lat ?? null,
    lng: actor.lng ?? null,
    rendezvous: { lat: rendezvous.lat, lng: rendezvous.lng },
    active: true,
    videoRequested: false,
    revealAll: payload.revealAll === true,
  };
  game.danger = danger;
  manager.addEvent(game, {
    type: 'danger_gm_pause',
    message: `⏸️ ${actor.displayName} met la partie en pause${message ? ` : ${message}` : ''}.`,
    audience: 'all',
  });
  emitTtsCue(manager, game, { cueId: 'game_paused', priority: 'urgent', audience: 'all', interrupt: true });
  manager.persist(game);
  manager.broadcastNow(game);
  return { danger };
}

export function gmResume(manager, game, actorId, now = clock()) {
  manager.resumeDanger(game, actorId, now);
  return {};
}

export function gmAdjustTimer(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  const target = payload.target;
  const deltaSec = Number(payload.deltaSec);
  if (!['countdown', 'hide', 'match'].includes(target)) throw new GameError('Cible de chrono invalide.');
  if (!isFiniteNumber(deltaSec) || deltaSec === 0) throw new GameError('Ajustement de temps invalide.');
  const deltaMs = Math.round(clamp(deltaSec, -3600, 3600)) * 1000;

  if (target === 'countdown') {
    if (game.phase !== 'countdown' || game.countdownEndsAt == null) {
      throw new GameError('Aucun compte à rebours en cours.');
    }
    game.countdownEndsAt = Math.max(now, game.countdownEndsAt + deltaMs);
    if (game.countdownEndsAt <= now) {
      manager.finishCountdown(game, now);
    }
  } else if (target === 'hide') {
    if (game.phase !== 'hiding' || game.hideEndsAt == null) {
      throw new GameError('Aucune phase de cachette en cours.');
    }
    game.hideEndsAt = Math.max(now, game.hideEndsAt + deltaMs);
    if (game.hideEndsAt <= now) {
      manager.beginActive(game, now);
    } else {
      manager.schedulePings(game, game.hideEndsAt);
    }
  } else if (target === 'match') {
    if (!['hiding', 'active', 'paused_danger'].includes(game.phase)) {
      throw new GameError('La manche doit être en cours pour ajuster sa durée.');
    }
    if (game.matchEndsAt == null) {
      // Enable a timer starting from now + delta if previously unlimited.
      if (deltaMs <= 0) throw new GameError('La partie est en durée illimitée.');
      game.matchEndsAt = now + deltaMs;
      game.settings.timeLimitMin = Math.max(1, Math.round(deltaMs / 60000));
    } else {
      game.matchEndsAt = Math.max(now + 5000, game.matchEndsAt + deltaMs);
    }
  }

  const sign = deltaSec > 0 ? '+' : '';
  manager.addEvent(game, {
    type: 'gm_timer',
    message: `⏱️ Le GM ajuste le chrono (${target}) : ${sign}${Math.round(deltaSec)} s.`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return {
    countdownEndsAt: game.countdownEndsAt ?? null,
    hideEndsAt: game.hideEndsAt ?? null,
    matchEndsAt: game.matchEndsAt ?? null,
  };
}

export function gmSkipPhase(manager, game, actorId, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'countdown') {
    manager.finishCountdown(game, now);
    return { phase: game.phase };
  }
  if (game.phase === 'hiding') {
    manager.addEvent(game, { type: 'gm_skip', message: '⏩ Le GM met fin à la phase de cachette !', audience: 'all' });
    manager.beginActive(game, now);
    return { phase: game.phase };
  }
  throw new GameError('Aucune phase de décompte ou de cachette à passer.');
}

export function gmSetPlayerRole(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  const target = manager.requirePlayer(game, String(payload.userId || ''));
  const role = payload.role;
  if (!ROLES.includes(role)) throw new GameError('Rôle invalide.');
  if (role === 'gm') {
    const existingGm = manager.getGm(game);
    if (existingGm && existingGm.id !== target.id) {
      throw new GameError('Un Game Master est déjà désigné (utilise le transfert de GM).');
    }
    detachPlayerFromSquad(game, target.id);
  }
  const oldRole = target.role;
  if (oldRole === role) return { player: manager.serializePlayerFor(game, game.players[actorId], target, isRevealAll(game, now), now) };

  manager.applyRoleTransition(game, target, role, now, { updateStarting: game.phase === 'lobby' });
  if (role !== 'hider' && Array.isArray(game.bounties)) {
    game.bounties = game.bounties.filter((b) => b.targetUserId !== target.id);
  }
  if (role === 'gm' || oldRole === 'gm') {
    evictAllInvalidVoiceRooms(manager, game, 'Changement de Game Master.');
  }
  manager.addEvent(game, {
    type: 'gm_role',
    message: `👑 Le GM change le rôle de ${target.displayName} : ${ROLE_LABELS[oldRole]} → ${ROLE_LABELS[role]}.`,
    audience: 'all',
  });
  if (game.phase === 'active') manager.checkAutoEnd(game, now);
  manager.persist(game);
  manager.broadcastNow(game);
  return { player: manager.serializePlayerFor(game, game.players[actorId], target, isRevealAll(game, now), now) };
}

export function gmTransferGm(manager, game, actorId, payload = {}, now = clock()) {
  const actor = manager.requirePlayer(game, actorId);
  if (actor.role !== 'gm') throw new GameError('Seul le Game Master dédié peut transférer son siège.');
  const target = manager.requirePlayer(game, String(payload.targetUserId || ''));
  if (target.id === actorId) throw new GameError('Tu es déjà Game Master.');
  const myNewRole = PLAYABLE_ROLES.includes(payload.myNewRole) ? payload.myNewRole : 'spectator';

  detachPlayerFromSquad(game, target.id);
  manager.applyRoleTransition(game, actor, myNewRole, now, { updateStarting: game.phase === 'lobby' });
  manager.applyRoleTransition(game, target, 'gm', now, { updateStarting: game.phase === 'lobby' });
  evictAllInvalidVoiceRooms(manager, game, 'Transfert du rôle de Game Master.');

  manager.addEvent(game, {
    type: 'gm_transfer',
    message: `👑 ${actor.displayName} transfère le rôle de Game Master à ${target.displayName} !`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return {};
}

export function gmRevive(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase !== 'active') throw new GameError('La réanimation n’est possible que pendant la chasse.');
  const target = manager.requirePlayer(game, String(payload.userId || ''));
  if (target.role === 'gm') throw new GameError('Impossible de réanimer le Game Master.');
  if (target.role === 'hider') throw new GameError(`${target.displayName} est déjà cacheur.`);

  manager.applyRoleTransition(game, target, 'hider', now, { updateStarting: false });
  target.activeTagId = null;
  const shieldSec = isFiniteNumber(payload.shieldSec) ? clamp(payload.shieldSec, 0, 60) : 10;
  if (shieldSec > 0) {
    ensurePlayerV2State(target, game.settings);
    target.activeEffects.tagImmunityUntil = now + shieldSec * 1000;
  }
  manager.addEvent(game, {
    type: 'gm_revive',
    message: `💚 Le GM réanime ${target.displayName} qui redevient cacheur${shieldSec > 0 ? ` (${Math.round(shieldSec)} s d’immunité)` : ''} !`,
    audience: 'all',
  });
  manager.sendNotice(game, target.id, '💚 Tu as été réanimé par le GM : tu es de retour chez les cacheurs !', 'success');
  emitTtsCue(manager, game, { cueId: 'player_revived', priority: 'high', audience: 'all' });
  manager.persist(game);
  manager.broadcastNow(game);
  return { player: manager.serializePlayerFor(game, game.players[actorId], target, isRevealAll(game, now), now) };
}

export function gmCapture(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase !== 'active') throw new GameError('La capture forcée n’est possible que pendant la chasse.');
  const target = manager.requirePlayer(game, String(payload.userId || ''));
  if (target.role !== 'hider') throw new GameError(`${target.displayName} n’est pas un cacheur.`);
  const reason = cleanText(payload.reason || '', 160);
  manager.applyCaptureConversion(game, target, now, {
    reason: 'gm_capture',
    message: `🏷️ Le GM valide la capture de ${target.displayName}${reason ? ` (${reason})` : ''} !`,
  });
  if (Array.isArray(game.bounties)) {
    game.bounties = game.bounties.filter((b) => b.targetUserId !== target.id);
  }
  manager.checkAutoEnd(game, now);
  manager.persist(game);
  manager.broadcastNow(game);
  return { player: manager.serializePlayerFor(game, game.players[actorId], target, isRevealAll(game, now), now) };
}

export function gmKick(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  const targetId = String(payload.userId || '');
  if (actorId === targetId) throw new GameError('Tu ne peux pas t’expulser toi-même.');
  const target = game.players[targetId];
  if (!target) throw new GameError('Joueur introuvable.');
  const reason = cleanText(payload.reason || 'Tu as été retiré de la partie par le GM.', 200);

  manager.io?.to(`guser:${game.id}:${targetId}`).emit('game:kicked', { reason });
  manager.io?.in(`guser:${game.id}:${targetId}`).socketsLeave([`game:${game.id}`, `guser:${game.id}:${targetId}`]);
  voiceLeave(manager, game, targetId);
  detachPlayerFromSquad(game, targetId);
  manager.removeDuoLinks(game, targetId);
  if (Array.isArray(game.bounties)) {
    game.bounties = game.bounties.filter((b) => b.targetUserId !== targetId);
  }
  delete game.players[targetId];
  game.sockets?.delete(targetId);

  manager.addEvent(game, {
    type: 'kick',
    message: `🚫 ${target.displayName} a été expulsé de la partie par le GM.`,
    audience: 'all',
  });
  if (game.phase === 'active') manager.checkAutoEnd(game, now);
  manager.persist(game);
  manager.broadcastNow(game);
  return {};
}

export function gmMute(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  const target = manager.requirePlayer(game, String(payload.userId || ''));
  if (target.id === actorId) throw new GameError('Tu ne peux pas te rendre muet toi-même.');
  const actor = manager.requirePlayer(game, actorId);

  if (typeof payload.chatMuted === 'boolean') target.chatMuted = payload.chatMuted;
  if (typeof payload.voiceMuted === 'boolean') {
    target.voiceMuted = payload.voiceMuted;
    manager.sendToUser(game.id, target.id, 'voice:server-mute', {
      muted: target.voiceMuted,
      byName: actor.displayName,
    });
  }

  const states = [];
  if (target.chatMuted) states.push('chat muet');
  if (target.voiceMuted) states.push('vocal muet');
  manager.sendNotice(
    game,
    target.id,
    states.length ? `🔇 Le GM t’a rendu muet (${states.join(', ')}).` : '🔊 Le GM a levé ta mise en sourdine.',
    states.length ? 'warning' : 'success',
  );
  manager.addEvent(game, {
    type: 'gm_mute',
    message: `🔇 Modération GM sur ${target.displayName} : ${states.length ? states.join(', ') : 'rétabli'}.`,
    audience: 'gm',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  const now = clock();
  return { player: manager.serializePlayerFor(game, actor, target, isRevealAll(game, now), now) };
}

export function gmAssignSquad(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  const targetId = String(payload.userId || '');
  manager.requirePlayer(game, targetId);
  const squadId = payload.squadId ? String(payload.squadId) : null;
  let squad = null;
  if (!squadId) {
    detachPlayerFromSquad(game, targetId);
    evictInvalidVoiceRoom(manager, game, targetId, 'Retiré de ton escouade par le GM.');
  } else {
    squad = attachPlayerToSquad(manager, game, targetId, squadId);
  }
  manager.persist(game);
  manager.broadcastNow(game);
  const includeSep = squad
    ? (manager.hasOmniscience(game, actorId) || game.players[actorId]?.squadId === squad.id)
    : false;
  return { squad: squad ? serializeSquad(squad, includeSep) : null };
}

export function gmAdjustCoins(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  const delta = Number(payload.delta);
  if (!isFiniteNumber(delta) || delta === 0) throw new GameError('Montant de pièces invalide.');
  const rounded = Math.round(clamp(delta, -10000, 10000));
  const targetKey = String(payload.target || payload.userId || '');
  const reason = cleanText(payload.reason || '', 120);

  let recipients = [];
  if (targetKey === 'all') recipients = Object.values(game.players).filter((p) => ['hider', 'seeker'].includes(p.role));
  else if (targetKey === 'hiders') recipients = Object.values(game.players).filter((p) => p.role === 'hider');
  else if (targetKey === 'seekers') recipients = Object.values(game.players).filter((p) => p.role === 'seeker');
  else recipients = [manager.requirePlayer(game, targetKey)];

  if (!recipients.length) throw new GameError('Aucun joueur cible.');

  const updated = {};
  for (const p of recipients) {
    ensurePlayerV2State(p, game.settings);
    const next = Math.max(0, p.economy.coins + rounded);
    const actualDelta = next - p.economy.coins;
    p.economy.coins = next;
    if (actualDelta > 0) p.economy.totalCoinsEarned += actualDelta;
    updated[p.id] = p.economy.coins;
    manager.sendNotice(
      game,
      p.id,
      `🪙 Le GM ${rounded > 0 ? `t’accorde +${rounded}` : `retire ${Math.abs(rounded)}`} pièces${reason ? ` (${reason})` : ''}.`,
      rounded > 0 ? 'success' : 'warning',
    );
  }

  manager.addEvent(game, {
    type: 'gm_coins',
    message: `🪙 Le GM ajuste les pièces (${rounded > 0 ? `+${rounded}` : rounded} 🪙) pour ${recipients.length > 1 ? targetKey : recipients[0].displayName}.`,
    audience: 'gm',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { updated };
}

export function gmGrantBoost(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  const target = manager.requirePlayer(game, String(payload.userId || ''));
  const kind = String(payload.kind || payload.boostKind || '');
  const def = SHOP_BOOST_MAP[kind];
  if (!def) throw new GameError('Boost invalide.');
  ensurePlayerV2State(target, game.settings);

  if (payload.activateNow) {
    if (game.phase !== 'active') throw new GameError('L’activation immédiate requiert la phase active.');
    applyBoostEffect(manager, game, target, kind, { skipCooldown: true, lat: payload.lat, lng: payload.lng, targetUserId: payload.targetUserId }, now);
  } else {
    const count = Math.round(clamp(Number(payload.count || 1), 1, 5));
    for (let i = 0; i < count; i++) {
      target.economy.inventory.push({ id: uuid(), kind, acquiredAt: now, source: 'gm' });
    }
    manager.sendNotice(game, target.id, `🎁 Le GM t’offre ${count}× ${def.fallbackIcon} ${def.label} !`, 'success');
  }

  manager.addEvent(game, {
    type: 'gm_boost',
    message: `🎁 Le GM donne ${def.fallbackIcon} ${def.label} à ${target.displayName}.`,
    audience: 'gm',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { player: manager.serializePlayerFor(game, game.players[actorId], target, isRevealAll(game, now), now) };
}

export function gmClearBoosts(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  const targetKey = String(payload.target || payload.userId || 'all');
  const clearInv = payload.clearInventory !== false;
  const clearActive = payload.clearActive !== false;
  const targets = targetKey === 'all' ? Object.values(game.players) : [manager.requirePlayer(game, targetKey)];

  for (const p of targets) {
    ensurePlayerV2State(p, game.settings);
    if (clearActive) {
      p.activeEffects = createDefaultActiveEffects();
      p.effects = { ghostPings: 0, decoyNext: false };
    }
    if (clearInv) {
      p.economy.inventory = [];
      p.economy.cooldowns = {};
    }
  }
  if (clearActive && targetKey === 'all') game.decoys = [];
  else if (clearActive) game.decoys = (game.decoys || []).filter((d) => d.ownerId !== targetKey);

  manager.addEvent(game, {
    type: 'gm_clear_boosts',
    message: `🧹 Le GM réinitialise les boosts (${targetKey === 'all' ? 'tous les joueurs' : targets[0].displayName}).`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return {};
}

export function gmSpawnChest(manager, game, actorId, payload = {}, now = clock()) {
  const chest = spawnLootChest(manager, game, actorId, payload, now);
  return { chest: chest ? serializeChest(chest, manager.hasOmniscience(game, actorId)) : null };
}

export function gmRemoveChest(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  game.chests = Array.isArray(game.chests) ? game.chests : [];
  let removedCount = 0;
  if (payload.all) {
    removedCount = game.chests.filter((c) => !c.collectedBy).length;
    game.chests = [];
  } else {
    const cid = String(payload.chestId || '');
    const before = game.chests.filter((c) => !c.collectedBy).length;
    game.chests = game.chests.filter((c) => c.id !== cid);
    removedCount = before - game.chests.filter((c) => !c.collectedBy).length;
  }
  manager.persist(game);
  manager.broadcastNow(game);
  return { removedCount };
}

export function gmRevealAll(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase !== 'active') throw new GameError('La révélation globale est disponible pendant la chasse.');
  const durSec = payload.durationSec === 0 ? 0 : Math.round(clamp(Number(payload.durationSec ?? 15), 0, 120));
  game.revealAllUntil = durSec > 0 ? now + durSec * 1000 : null;
  manager.addEvent(game, {
    type: 'gm_reveal',
    message: durSec > 0
      ? `👁️ Le GM révèle toutes les positions pendant ${durSec} s !`
      : '👁️ Le GM met fin à la révélation globale.',
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { revealAllUntil: game.revealAllUntil };
}

export function gmAnnounce(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  const actor = manager.requirePlayer(game, actorId);
  const text = cleanText(payload.text || '', 280);
  if (!text) throw new GameError('Le message d’annonce ne peut pas être vide.');
  const audience = ['all', 'hiders', 'seekers'].includes(payload.audience) ? payload.audience : 'all';
  const tone = ['info', 'warning', 'danger', 'success'].includes(payload.tone) ? payload.tone : 'warning';
  const speak = payload.speak !== false;
  const lang = typeof payload.lang === 'string' && payload.lang.trim() ? normalizeTtsLang(payload.lang) : undefined;
  const gender = typeof payload.gender === 'string' && payload.gender.trim() ? normalizeTtsGender(payload.gender) : undefined;

  const announcement = {
    id: uuid(),
    text,
    byName: actor.displayName,
    tone,
    audience,
    ...(lang ? { lang } : {}),
    ...(gender ? { gender } : {}),
    createdAt: now,
  };
  game.latestAnnouncement = announcement;
  manager.addEvent(game, {
    type: 'gm_announce',
    message: `📢 Annonce GM (${actor.displayName}) : ${text}`,
    audience,
  });

  if (audience === 'all') {
    manager.emitToGame(game.id, 'gm:announcement', announcement);
  } else {
    for (const [uid, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0) continue;
      const p = game.players[uid];
      if (!p) continue;
      if ((audience === 'hiders' && p.role === 'hider') || (audience === 'seekers' && p.role === 'seeker') || manager.canManage(game, uid)) {
        manager.sendToUser(game.id, uid, 'gm:announcement', announcement);
      }
    }
  }

  if (speak) {
    emitDynamicTts(manager, game, {
      cueId: 'gm_custom',
      text,
      priority: 'urgent',
      audience,
      interrupt: true,
      lang,
      gender,
      voiceId: typeof payload.voiceId === 'string' ? payload.voiceId : undefined,
    });
  }

  manager.persist(game);
  manager.broadcastNow(game);
  return { announcement };
}

// ───────────────────────────── v2.1 GM Shop Customizer, Live Rules, Bounties, Markers & Bulk Actions ─────────────────────────────

export function serializeBounties(game, now = clock()) {
  const openTagTargets = new Set(
    (game.tags || [])
      .filter((t) => t.status === 'pending' || t.status === 'contested')
      .map((t) => t.targetId),
  );
  return (game.bounties || [])
    .filter((b) => {
      if (b.expiresAt != null && b.expiresAt <= now) return false;
      const target = game.players?.[b.targetUserId];
      if (!target) return false;
      return target.role === 'hider' || openTagTargets.has(target.id);
    })
    .map((b) => ({
      id: b.id,
      targetUserId: b.targetUserId,
      targetName: b.targetName,
      rewardCoins: b.rewardCoins,
      createdAt: b.createdAt,
      expiresAt: b.expiresAt ?? null,
      byName: b.byName,
    }));
}

export function serializeGmMarkersFor(game, viewer, managerFlag, omniscient, now = clock()) {
  return (game.gmMarkers || [])
    .filter((m) => (!m.expiresAt || m.expiresAt > now) && (
      m.audience === 'all'
      || omniscient
      || managerFlag
      || (m.audience === 'hiders' && viewer.role === 'hider')
      || (m.audience === 'seekers' && viewer.role === 'seeker')
    ))
    .map((m) => ({
      id: m.id,
      lat: m.lat,
      lng: m.lng,
      label: m.label,
      kind: m.kind,
      audience: m.audience,
      createdAt: m.createdAt,
      expiresAt: m.expiresAt ?? null,
      byName: m.byName,
    }));
}

export function gmUpdateShop(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');

  const prevOpen = game.settings.shopOpen !== false;
  const prevPresetId = game.settings.presetId;
  const workingBase = structuredClone(game.settings);
  const patch = {};
  let presetApplied = null;

  if (payload.shopPreset !== undefined && payload.shopPreset !== null && payload.shopPreset !== '') {
    const presetId = String(payload.shopPreset);
    const preset = SHOP_PRESET_MAP[presetId];
    if (!preset) throw new GameError('Préréglage boutique inconnu.');
    presetApplied = preset;
    if (preset.resetShopConfig) workingBase.shopConfig = {};
    if (preset.clearPriceOverrides) {
      workingBase.boostPrices = {};
      if (workingBase.shopConfig && typeof workingBase.shopConfig === 'object') {
        for (const k of Object.keys(workingBase.shopConfig)) {
          if (workingBase.shopConfig[k] && typeof workingBase.shopConfig[k] === 'object') {
            delete workingBase.shopConfig[k].price;
          }
        }
      }
    }
    if (typeof preset.shopOpen === 'boolean') patch.shopOpen = preset.shopOpen;
    if (typeof preset.shopPriceMultiplier === 'number') patch.shopPriceMultiplier = preset.shopPriceMultiplier;
    if (preset.shopConfig && Object.keys(preset.shopConfig).length > 0) {
      patch.shopConfig = structuredClone(preset.shopConfig);
    }
  }

  if (typeof payload.shopOpen === 'boolean') patch.shopOpen = payload.shopOpen;
  if (typeof payload.shopEnabled === 'boolean') patch.shopEnabled = payload.shopEnabled;
  if (isFiniteNumber(payload.shopPriceMultiplier)) patch.shopPriceMultiplier = payload.shopPriceMultiplier;
  if (payload.boostPrices && typeof payload.boostPrices === 'object') {
    patch.boostPrices = { ...payload.boostPrices };
  }
  if (payload.shopConfig !== undefined) {
    if (payload.shopConfig === null) {
      patch.shopConfig = null;
    } else if (typeof payload.shopConfig === 'object') {
      const merged = structuredClone(patch.shopConfig || {});
      for (const [kind, raw] of Object.entries(payload.shopConfig)) {
        if (raw === null) {
          merged[kind] = null;
          if (workingBase.boostPrices && kind in workingBase.boostPrices) delete workingBase.boostPrices[kind];
        } else if (raw && typeof raw === 'object') {
          merged[kind] = { ...(merged[kind] && typeof merged[kind] === 'object' ? merged[kind] : {}), ...raw };
          if ('price' in raw && raw.price === null && workingBase.boostPrices && kind in workingBase.boostPrices) {
            delete workingBase.boostPrices[kind];
          }
        }
      }
      patch.shopConfig = merged;
    }
  }

  const next = normalizeSettings(patch, workingBase);
  next.presetId = prevPresetId;
  game.settings = next;

  game.shopStockPurchased = game.shopStockPurchased && typeof game.shopStockPurchased === 'object'
    ? game.shopStockPurchased
    : {};
  if (payload.resetStock === true) {
    game.shopStockPurchased = {};
    for (const p of Object.values(game.players)) {
      ensurePlayerV2State(p, game.settings);
      p.economy.purchasesByKind = {};
    }
  }

  const nowOpen = game.settings.shopOpen !== false;
  let summaryMsg = '🛒 Le GM a mis à jour le catalogue de la boutique.';
  if (prevOpen !== nowOpen) {
    summaryMsg = nowOpen
      ? '🛒 Le GM rouvre la boutique !'
      : '🔒 Le GM ferme temporairement la boutique.';
  } else if (presetApplied) {
    summaryMsg = `🛒 Boutique GM : mode « ${presetApplied.label} » activé !`;
  } else if (payload.resetStock === true) {
    summaryMsg = '🛒 Boutique GM : stocks réinitialisés !';
  }

  manager.addEvent(game, {
    type: 'gm_shop',
    message: summaryMsg,
    audience: 'all',
  });

  const shouldNotifyAll = ['hiding', 'active'].includes(game.phase)
    && (prevOpen !== nowOpen || presetApplied?.id === 'flash_sale' || payload.resetStock === true);
  if (shouldNotifyAll) {
    const tone = !nowOpen ? 'warning' : 'success';
    for (const p of Object.values(game.players)) {
      manager.sendNotice(game, p.id, summaryMsg, tone);
    }
  }

  const customAnnounce = typeof payload.announceText === 'string' ? cleanText(payload.announceText, 240) : '';
  if (payload.announce === true || customAnnounce) {
    const lang = normalizeTtsLang(game.settings.ttsLang);
    const defaultTts = customAnnounce || (
      !nowOpen
        ? (lang === 'en' ? 'The boost shop has been closed by the Game Master.' : lang === 'zh' ? '游戏管理员已暂时关闭商店。' : 'La boutique de boosts vient d’être fermée par le Game Master.')
        : presetApplied?.id === 'flash_sale'
          ? (lang === 'en' ? 'Flash sale! Half price on all boosts in the shop!' : lang === 'zh' ? '限时特卖！商店所有道具半价！' : 'Vente flash ! Tous les boosts de la boutique sont à moitié prix !')
          : (lang === 'en' ? 'The boost shop catalog has been updated.' : lang === 'zh' ? '商店道具配置已更新。' : 'Le catalogue de la boutique vient d’être mis à jour.')
    );
    emitDynamicTts(manager, game, {
      cueId: 'gm_custom',
      text: defaultTts,
      priority: 'normal',
      audience: 'all',
      interrupt: false,
    });
  }

  manager.persist(game);
  manager.broadcastNow(game);
  return {
    settings: game.settings,
    shopOpen: nowOpen,
    shopCatalog: resolveShopCatalog(game.settings, game.shopStockPurchased),
  };
}

export function gmUpdateRules(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');

  const source = (payload.rules && typeof payload.rules === 'object')
    ? payload.rules
    : (payload.settings && typeof payload.settings === 'object' ? payload.settings : payload);

  const filtered = {};
  for (const key of LIVE_RULE_KEYS) {
    if (key in source) filtered[key] = source[key];
  }
  if (Object.keys(filtered).length === 0) {
    throw new GameError('Aucune règle modifiable fournie.');
  }

  const before = structuredClone(game.settings);
  const next = normalizeSettings(filtered, before);
  game.settings = next;

  const changedKeys = LIVE_RULE_KEYS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]));

  // Smoothly re-sync live timers for modified rules.
  if (before.pingIntervalSec !== next.pingIntervalSec) {
    if (game.phase === 'active') {
      const maxNext = now + next.pingIntervalSec * 1000;
      for (const p of Object.values(game.players)) {
        if (p.role !== 'hider') continue;
        p.nextPingAt = p.nextPingAt == null ? maxNext : Math.min(Math.max(p.nextPingAt, now + 1200), maxNext);
      }
    } else if (game.phase === 'hiding' && game.hideEndsAt) {
      manager.schedulePings(game, game.hideEndsAt);
    }
  }

  if (game.phase === 'active' && (before.passiveCoinsEnabled !== next.passiveCoinsEnabled || before.passiveCoinsIntervalSec !== next.passiveCoinsIntervalSec)) {
    const intervalMs = Math.max(10000, (next.passiveCoinsIntervalSec || 60) * 1000);
    for (const p of Object.values(game.players)) {
      if (p.role !== 'hider' && p.role !== 'seeker') continue;
      ensurePlayerV2State(p, next);
      if (next.economyEnabled && next.passiveCoinsEnabled) {
        const cap = now + intervalMs;
        p.economy.nextPassiveCoinAt = p.economy.nextPassiveCoinAt == null
          ? cap
          : Math.min(Math.max(p.economy.nextPassiveCoinAt, now + 1000), cap);
      } else {
        p.economy.nextPassiveCoinAt = null;
      }
    }
  }

  if (game.phase === 'active' && (before.chestsEnabled !== next.chestsEnabled || before.chestSpawnIntervalSec !== next.chestSpawnIntervalSec)) {
    if (next.economyEnabled && next.chestsEnabled) {
      const cap = now + Math.max(10, next.chestSpawnIntervalSec || 60) * 1000;
      game.nextChestAt = game.nextChestAt == null
        ? now + Math.min(next.chestSpawnIntervalSec || 60, 15) * 1000
        : Math.min(Math.max(game.nextChestAt, now + 1000), cap);
    } else {
      game.nextChestAt = null;
    }
  }

  const squadRuleKeys = [
    'hunterGroupNoSplit', 'hiderGroupNoSplit', 'groupMaxSeparationMeters',
    'groupSeparationGraceSec', 'groupSeparationPenalty',
  ];
  if (game.phase === 'active' && squadRuleKeys.some((k) => changedKeys.includes(k))) {
    evaluateSquadSeparations(manager, game, now);
  }

  manager.addEvent(game, {
    type: 'gm_rules',
    message: changedKeys.length
      ? `⚙️ Le GM modifie les règles en direct (${changedKeys.join(', ')}).`
      : '⚙️ Le GM vérifie les règles de la partie.',
    audience: 'all',
    data: { changedKeys },
  });

  manager.persist(game);
  manager.broadcastNow(game);
  return { settings: game.settings, changedKeys };
}

export function gmSetBounty(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (!['hiding', 'active'].includes(game.phase)) {
    throw new GameError('Les primes ne peuvent être gérées que pendant une partie en cours.');
  }
  const actor = manager.requirePlayer(game, actorId);
  game.bounties = Array.isArray(game.bounties)
    ? game.bounties.filter((b) => !b.expiresAt || b.expiresAt > now)
    : [];

  if (payload.clear === true) {
    const targetId = payload.targetUserId ? String(payload.targetUserId) : null;
    const before = game.bounties.length;
    game.bounties = targetId
      ? game.bounties.filter((b) => b.targetUserId !== targetId)
      : [];
    const removedCount = before - game.bounties.length;
    if (removedCount > 0) {
      const targetName = targetId ? game.players[targetId]?.displayName : null;
      manager.addEvent(game, {
        type: 'gm_bounty_clear',
        message: targetName
          ? `🎯 Le GM retire la prime sur ${targetName}.`
          : '🎯 Le GM retire toutes les primes actives.',
        audience: 'all',
      });
    }
    manager.persist(game);
    manager.broadcastNow(game);
    return { cleared: true, removedCount, bounties: serializeBounties(game, now) };
  }

  const target = manager.requirePlayer(game, String(payload.targetUserId || ''));
  if (target.role !== 'hider') {
    throw new GameError('Une prime ne peut être placée que sur un cacheur.');
  }

  const rewardCoins = isFiniteNumber(payload.rewardCoins)
    ? Math.round(clamp(payload.rewardCoins, 10, 5000))
    : 100;
  const durationSec = isFiniteNumber(payload.durationSec) && payload.durationSec > 0
    ? Math.round(clamp(payload.durationSec, 10, 3600))
    : null;
  const expiresAt = durationSec ? now + durationSec * 1000 : null;

  game.bounties = game.bounties.filter((b) => b.targetUserId !== target.id);
  const bounty = {
    id: uuid(),
    targetUserId: target.id,
    targetName: target.displayName,
    rewardCoins,
    createdAt: now,
    expiresAt,
    byUserId: actor.id,
    byName: actor.displayName,
  };
  game.bounties.push(bounty);

  manager.addEvent(game, {
    type: 'gm_bounty',
    message: `🎯 Prime mise sur ${target.displayName} : +${rewardCoins} 🪙 pour le chasseur qui le capture${durationSec ? ` (${durationSec} s)` : ''} !`,
    audience: 'all',
  });
  manager.sendNotice(game, target.id, `🎯 Le GM a placé une prime de +${rewardCoins} 🪙 sur ta tête !`, 'warning');

  const lang = normalizeTtsLang(game.settings.ttsLang);
  const ttsText = lang === 'en'
    ? `Bounty placed! ${rewardCoins} bonus coins for capturing ${target.displayName}!`
    : lang === 'zh'
      ? `悬赏已发布！抓捕 ${target.displayName} 可获得 ${rewardCoins} 额外金币！`
      : `Prime activée ! ${rewardCoins} pièces bonus pour la capture de ${target.displayName} !`;
  emitDynamicTts(manager, game, {
    cueId: 'gm_custom',
    text: ttsText,
    priority: 'high',
    audience: 'all',
    interrupt: false,
  });

  manager.persist(game);
  manager.broadcastNow(game);
  return { bounty, bounties: serializeBounties(game, now) };
}

const MARKER_DEFAULT_LABELS = {
  objective: 'Objectif',
  danger: 'Zone danger',
  safe: 'Zone sûre',
  bonus: 'Bonus',
  info: 'Point d’info',
};

export function gmPlaceMarker(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  if (!isLat(payload.lat) || !isLng(payload.lng)) {
    throw new GameError('Coordonnées du marqueur invalides.');
  }
  const actor = manager.requirePlayer(game, actorId);
  game.gmMarkers = Array.isArray(game.gmMarkers)
    ? game.gmMarkers.filter((m) => !m.expiresAt || m.expiresAt > now)
    : [];
  if (game.gmMarkers.length >= 30) {
    throw new GameError('Trop de marqueurs actifs sur la carte (30 max).');
  }

  const kind = GM_MARKER_KINDS.includes(payload.kind) ? payload.kind : 'info';
  const audience = ['all', 'hiders', 'seekers'].includes(payload.audience) ? payload.audience : 'all';
  const label = cleanText(payload.label || '', 60) || MARKER_DEFAULT_LABELS[kind];
  const ttlSec = isFiniteNumber(payload.ttlSec) && payload.ttlSec > 0
    ? Math.round(clamp(payload.ttlSec, 5, 7200))
    : null;

  const marker = {
    id: uuid(),
    lat: round7(payload.lat),
    lng: round7(payload.lng),
    label,
    kind,
    audience,
    createdAt: now,
    expiresAt: ttlSec ? now + ttlSec * 1000 : null,
    byUserId: actor.id,
    byName: actor.displayName,
  };
  game.gmMarkers.push(marker);

  manager.addEvent(game, {
    type: 'gm_marker',
    message: `📍 Marqueur GM posé : « ${label} » (${kind}).`,
    audience,
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { marker };
}

export function gmRemoveMarker(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  const markerId = String(payload.markerId || payload.id || '');
  game.gmMarkers = Array.isArray(game.gmMarkers) ? game.gmMarkers : [];
  const before = game.gmMarkers.length;
  game.gmMarkers = game.gmMarkers.filter((m) => m.id !== markerId);
  if (game.gmMarkers.length === before) throw new GameError('Marqueur introuvable.');
  manager.persist(game);
  manager.broadcastNow(game);
  return { removed: true, markerId };
}

export function gmClearMarkers(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  game.gmMarkers = Array.isArray(game.gmMarkers) ? game.gmMarkers : [];
  const audience = ['hiders', 'seekers'].includes(payload.audience) ? payload.audience : 'all';
  const before = game.gmMarkers.length;
  if (audience === 'all') {
    game.gmMarkers = [];
  } else {
    game.gmMarkers = game.gmMarkers.filter((m) => m.audience !== audience);
  }
  const removedCount = before - game.gmMarkers.length;
  if (removedCount > 0) {
    manager.addEvent(game, {
      type: 'gm_marker_clear',
      message: `🧹 Le GM efface ${removedCount} marqueur${removedCount > 1 ? 's' : ''} tactique${removedCount > 1 ? 's' : ''}.`,
      audience,
    });
  }
  manager.persist(game);
  manager.broadcastNow(game);
  return { removedCount };
}

export function gmBulkAction(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  const actor = manager.requirePlayer(game, actorId);
  const omniscient = manager.hasOmniscience(game, actorId);
  const action = String(payload.action || '');

  if (action === 'revive_all') {
    if (game.phase !== 'active') throw new GameError('La réanimation générale n’est disponible que pendant la chasse.');
    const captured = Object.values(game.players).filter(
      (p) => p.role !== 'gm' && p.role !== 'hider' && p.startingRole === 'hider',
    );
    if (captured.length === 0) throw new GameError('Aucun cacheur éliminé à réanimer.');
    const shieldSec = isFiniteNumber(payload.shieldSec) ? clamp(payload.shieldSec, 0, 60) : 10;
    const revivedUserIds = [];
    for (const p of captured) {
      manager.applyRoleTransition(game, p, 'hider', now, { updateStarting: false });
      p.activeTagId = null;
      if (shieldSec > 0) {
        ensurePlayerV2State(p, game.settings);
        p.activeEffects.tagImmunityUntil = now + shieldSec * 1000;
      }
      revivedUserIds.push(p.id);
      manager.sendNotice(game, p.id, '💚 Réanimation générale par le GM : tu es de retour chez les cacheurs !', 'success');
    }
    const revivedSet = new Set(revivedUserIds);
    for (const tag of game.tags || []) {
      if ((tag.status === 'pending' || tag.status === 'contested') && revivedSet.has(tag.targetId)) {
        tag.status = 'rejected';
        tag.resolvedAt = now;
        tag.resolvedBy = actorId;
      }
    }
    manager.addEvent(game, {
      type: 'gm_revive_all',
      message: `💚 Le GM réanime tous les cacheurs capturés (${revivedUserIds.length}) !`,
      audience: 'all',
    });
    emitTtsCue(manager, game, { cueId: 'player_revived', priority: 'high', audience: 'all' });
    manager.persist(game);
    manager.broadcastNow(game);
    return { action, revivedUserIds, count: revivedUserIds.length };
  }

  if (action === 'swap_teams') {
    const hiders = Object.values(game.players).filter((p) => p.role === 'hider');
    const seekers = Object.values(game.players).filter((p) => p.role === 'seeker');
    if (hiders.length === 0 && seekers.length === 0) throw new GameError('Aucun joueur à inverser.');
    const updateStarting = game.phase === 'lobby';
    for (const p of hiders) {
      manager.applyRoleTransition(game, p, 'seeker', now, { updateStarting });
      p.activeTagId = null;
    }
    for (const p of seekers) {
      manager.applyRoleTransition(game, p, 'hider', now, { updateStarting });
      p.activeTagId = null;
    }
    for (const tag of game.tags || []) {
      if (tag.status === 'pending' || tag.status === 'contested') {
        tag.status = 'rejected';
        tag.resolvedAt = now;
        tag.resolvedBy = actorId;
      }
    }
    for (const sq of Object.values(ensureSquadsMap(game))) {
      if (sq.assignedRole === 'hider') sq.assignedRole = 'seeker';
      else if (sq.assignedRole === 'seeker') sq.assignedRole = 'hider';
    }
    game.bounties = [];
    manager.addEvent(game, {
      type: 'gm_swap_teams',
      message: '🔄 Le GM inverse les équipes : les cacheurs deviennent chasseurs et inversement !',
      audience: 'all',
    });
    manager.persist(game);
    manager.broadcastNow(game);
    return {
      action,
      swappedToSeekers: hiders.map((p) => p.id),
      swappedToHiders: seekers.map((p) => p.id),
    };
  }

  if (action === 'ping_hiders') {
    if (game.phase !== 'active') throw new GameError('Les pings forcés ne sont disponibles que pendant la chasse.');
    const targets = Object.values(game.players).filter((p) => p.role === 'hider' && p.lat != null);
    const created = [];
    for (const p of targets) {
      const ping = manager.createPing(game, p, { reason: 'forced' });
      if (ping) created.push(ping);
    }
    if (!created.length) throw new GameError('Aucun cacheur localisé à pingler.');
    manager.addEvent(game, {
      type: 'force_ping',
      message: `📡 Le GM déclenche un ping général (${created.length} cacheur${created.length > 1 ? 's' : ''}).`,
      audience: 'all',
    });
    manager.persist(game);
    manager.broadcastNow(game);
    const seeAll = omniscient || actor.role === 'seeker';
    return {
      action,
      count: created.length,
      pings: created
        .filter((x) => seeAll || x.playerId === actorId)
        .map((x) => manager.publicPing(x, omniscient)),
    };
  }

  if (action === 'ping_player') {
    if (game.phase !== 'active') throw new GameError('Les pings forcés ne sont disponibles que pendant la chasse.');
    const target = manager.requirePlayer(game, String(payload.userId || ''));
    if (target.role !== 'hider') throw new GameError('La cible doit être un cacheur.');
    if (target.lat == null) throw new GameError(`Position de ${target.displayName} inconnue.`);
    const ping = manager.createPing(game, target, { reason: 'forced' });
    manager.addEvent(game, {
      type: 'force_ping',
      message: `📡 Le GM déclenche un ping sur ${target.displayName}.`,
      audience: 'all',
    });
    manager.persist(game);
    manager.broadcastNow(game);
    const canSeePing = omniscient || actor.role === 'seeker' || actor.id === target.id;
    return canSeePing
      ? { action, ping: manager.publicPing(ping, omniscient) }
      : { action, pingId: ping.id, playerId: target.id };
  }

  if (action === 'lock_shop_player') {
    const target = manager.requirePlayer(game, String(payload.userId || ''));
    const locked = typeof payload.locked === 'boolean' ? payload.locked : !target.shopLocked;
    target.shopLocked = locked;
    manager.sendNotice(
      game,
      target.id,
      locked ? '🔒 Le GM a verrouillé ton accès à la boutique.' : '🔓 Le GM a déverrouillé ton accès à la boutique.',
      locked ? 'warning' : 'success',
    );
    manager.addEvent(game, {
      type: 'gm_shop_lock',
      message: `🛒 Boutique ${locked ? 'verrouillée' : 'déverrouillée'} pour ${target.displayName}.`,
      audience: 'gm',
    });
    manager.persist(game);
    manager.broadcastNow(game);
    return {
      action,
      userId: target.id,
      shopLocked: target.shopLocked,
      player: manager.serializePlayerFor(game, actor, target, isRevealAll(game, now), now),
    };
  }

  throw new GameError('Action groupée GM invalide.');
}

export { gmMoveZone, gmZoneControl };
