import { now as clock, uuid, cleanText, haversine, centroid } from '../utils.js';
import { GameError, PLAYABLE_ROLES, ROLE_LABELS, SQUAD_COLORS, SQUAD_EMOJIS } from '../gameConstants.js';
import { evictInvalidVoiceRoom } from './voice.js';
import { emitTtsCue } from './ttsHelper.js';

export function ensureSquadsMap(game) {
  if (!game.squads || typeof game.squads !== 'object') game.squads = {};
  return game.squads;
}

export function detachPlayerFromSquad(game, userId) {
  const squads = ensureSquadsMap(game);
  const player = game.players[userId];
  const oldSquadId = player?.squadId || null;
  if (player) {
    player.squadId = null;
    player.captureLocked = false;
    player.actionsLocked = false;
  }
  if (!oldSquadId || !squads[oldSquadId]) return null;
  const sq = squads[oldSquadId];
  sq.memberIds = sq.memberIds.filter((id) => id !== userId && game.players[id]);
  if (sq.memberIds.length === 0) {
    delete squads[oldSquadId];
    return null;
  }
  if (sq.leaderId === userId) sq.leaderId = sq.memberIds[0];
  return sq;
}

export function attachPlayerToSquad(manager, game, userId, squadId) {
  const squads = ensureSquadsMap(game);
  const sq = squads[squadId];
  if (!sq) throw new GameError('Escouade introuvable.');
  const player = game.players[userId];
  if (!player) throw new GameError('Joueur introuvable.');
  if (player.role === 'gm') throw new GameError('Le Game Master ne peut pas rejoindre une escouade.');
  if (player.squadId === squadId && sq.memberIds.includes(userId)) return sq;
  const maxSize = game.settings.maxSquadSize || 6;
  if (sq.memberIds.length >= maxSize) throw new GameError(`Cette escouade est complète (${maxSize} membres max).`);
  detachPlayerFromSquad(game, userId);
  sq.memberIds.push(userId);
  player.squadId = squadId;
  if (game.phase === 'lobby' && sq.assignedRole && PLAYABLE_ROLES.includes(sq.assignedRole)) {
    player.role = sq.assignedRole;
    player.startingRole = sq.assignedRole;
  }
  evictInvalidVoiceRoom(manager, game, userId, 'Tu as changé d’escouade.');
  return sq;
}

export function createSquad(manager, game, actorId, payload = {}) {
  const actor = manager.requirePlayer(game, actorId);
  const isMgr = manager.canManage(game, actorId);
  if (game.phase !== 'lobby' && !isMgr) throw new GameError('Les escouades se créent dans le salon.');
  if (!isMgr && actor.role === 'gm') throw new GameError('Le Game Master ne peut pas rejoindre une escouade.');

  const name = cleanText(payload.name || '', 32);
  if (name.length < 2) throw new GameError('Nom d’escouade trop court (2 caractères min).');

  const squads = ensureSquadsMap(game);
  const idx = Object.keys(squads).length;
  const color = typeof payload.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.color)
    ? payload.color : SQUAD_COLORS[idx % SQUAD_COLORS.length];
  const emoji = typeof payload.emoji === 'string' && payload.emoji.trim()
    ? cleanText(payload.emoji, 16) : SQUAD_EMOJIS[idx % SQUAD_EMOJIS.length];

  const requestedMembers = Array.isArray(payload.memberIds) && isMgr
    ? [...new Set(payload.memberIds.filter((id) => typeof id === 'string' && game.players[id] && game.players[id].role !== 'gm'))]
    : (actor.role !== 'gm' ? [actorId] : []);

  const maxSize = game.settings.maxSquadSize || 6;
  const memberIds = requestedMembers.slice(0, maxSize);
  const id = uuid();
  const leaderId = memberIds[0] || actorId;

  const squad = {
    id,
    name,
    color,
    emoji,
    leaderId,
    sourceGroupId: typeof payload.sourceGroupId === 'string' ? payload.sourceGroupId : null,
    memberIds: [],
    assignedRole: PLAYABLE_ROLES.includes(payload.assignedRole) ? payload.assignedRole : null,
    createdAt: clock(),
    separation: null,
  };
  squads[id] = squad;

  for (const uid of memberIds) {
    attachPlayerToSquad(manager, game, uid, id);
  }
  if (!squad.memberIds.length && !isMgr) {
    delete squads[id];
    throw new GameError('Impossible de créer une escouade vide.');
  }
  if (squad.memberIds.length > 0 && !squad.memberIds.includes(squad.leaderId)) {
    squad.leaderId = squad.memberIds[0];
  }

  manager.addEvent(game, {
    type: 'squad_create',
    message: `${squad.emoji} Escouade « ${squad.name} » créée (${squad.memberIds.length} membre${squad.memberIds.length > 1 ? 's' : ''}).`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return serializeSquad(squad, true);
}

export function importFriendGroupAsSquad(manager, game, actorId, groupId) {
  const actor = manager.requirePlayer(game, actorId);
  if (game.phase !== 'lobby' && !manager.canManage(game, actorId)) {
    throw new GameError('L’import d’un groupe d’amis se fait dans le salon.');
  }
  const gid = String(groupId || '');
  const group = manager.db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
  if (!group) throw new GameError('Groupe d’amis introuvable.');
  const isMember = manager.db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(gid, actorId);
  if (!isMember) throw new GameError('Tu n’es pas membre de ce groupe d’amis.');

  const rows = manager.db.prepare('SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at ASC').all(gid);
  const inGameIds = rows
    .map((r) => r.user_id)
    .filter((uid) => game.players[uid] && game.players[uid].role !== 'gm');

  if (inGameIds.length === 0) throw new GameError('Aucun membre jouable de ce groupe n’est dans le salon.');

  const squads = ensureSquadsMap(game);
  let squad = Object.values(squads).find((s) => s.sourceGroupId === gid);
  const maxSize = game.settings.maxSquadSize || 6;

  if (!squad) {
    const idx = Object.keys(squads).length;
    squad = {
      id: uuid(),
      name: cleanText(group.name, 32) || 'Escouade',
      color: SQUAD_COLORS[idx % SQUAD_COLORS.length],
      emoji: SQUAD_EMOJIS[idx % SQUAD_EMOJIS.length],
      leaderId: inGameIds.includes(actorId) ? actorId : inGameIds[0],
      sourceGroupId: gid,
      memberIds: [],
      assignedRole: null,
      createdAt: clock(),
      separation: null,
    };
    squads[squad.id] = squad;
  }

  let joinedCount = 0;
  for (const uid of inGameIds) {
    if (squad.memberIds.length >= maxSize) break;
    if (game.players[uid].squadId !== squad.id) {
      attachPlayerToSquad(manager, game, uid, squad.id);
      joinedCount += 1;
    }
  }

  manager.addEvent(game, {
    type: 'squad_import',
    message: `${squad.emoji} Escouade « ${squad.name} » formée depuis le groupe d’amis (${squad.memberIds.length} membre${squad.memberIds.length > 1 ? 's' : ''}).`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { squad: serializeSquad(squad, true), joinedCount };
}

export function autoJoinSourceGroupSquad(manager, game, userId) {
  if (game.phase !== 'lobby') return null;
  const player = game.players[userId];
  if (!player || player.role === 'gm' || player.squadId) return null;
  const squads = ensureSquadsMap(game);
  for (const sq of Object.values(squads)) {
    if (!sq.sourceGroupId) continue;
    if (sq.memberIds.length >= (game.settings.maxSquadSize || 6)) continue;
    const isMember = manager.db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(sq.sourceGroupId, userId);
    if (isMember) {
      attachPlayerToSquad(manager, game, userId, sq.id);
      return sq;
    }
  }
  return null;
}

export function joinSquad(manager, game, userId, squadId) {
  manager.requirePlayer(game, userId);
  if (game.phase !== 'lobby') throw new GameError('On ne peut rejoindre une escouade que dans le salon.');
  const sq = attachPlayerToSquad(manager, game, userId, String(squadId || ''));
  const player = game.players[userId];
  manager.addEvent(game, {
    type: 'squad_join',
    message: `${sq.emoji} ${player.displayName} rejoint l’escouade « ${sq.name} ».`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return serializeSquad(sq, true);
}

export function leaveSquad(manager, game, userId) {
  const player = manager.requirePlayer(game, userId);
  if (game.phase !== 'lobby' && !manager.canManage(game, userId)) {
    throw new GameError('On ne peut quitter une escouade que dans le salon.');
  }
  const oldId = player.squadId;
  if (!oldId) return {};
  const oldName = game.squads?.[oldId]?.name || 'escouade';
  detachPlayerFromSquad(game, userId);
  evictInvalidVoiceRoom(manager, game, userId, 'Tu as quitté ton escouade.');
  manager.addEvent(game, {
    type: 'squad_leave',
    message: `${player.displayName} quitte l’escouade « ${oldName} ».`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return {};
}

export function renameSquad(manager, game, actorId, payload = {}) {
  manager.requirePlayer(game, actorId);
  const squads = ensureSquadsMap(game);
  const sq = squads[String(payload.squadId || '')];
  if (!sq) throw new GameError('Escouade introuvable.');
  if (sq.leaderId !== actorId && !manager.canManage(game, actorId)) {
    throw new GameError('Seul le chef d’escouade ou le GM peut la renommer.');
  }
  if (typeof payload.name === 'string') {
    const clean = cleanText(payload.name, 32);
    if (clean.length < 2) throw new GameError('Nom d’escouade trop court (2 caractères min).');
    sq.name = clean;
  }
  if (typeof payload.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.color)) sq.color = payload.color;
  if (typeof payload.emoji === 'string' && payload.emoji.trim()) sq.emoji = cleanText(payload.emoji, 16);
  manager.persist(game);
  manager.broadcastNow(game);
  return serializeSquad(sq, true);
}

export function deleteSquad(manager, game, actorId, squadId) {
  manager.requirePlayer(game, actorId);
  const squads = ensureSquadsMap(game);
  const sq = squads[String(squadId || '')];
  if (!sq) throw new GameError('Escouade introuvable.');
  const isMgr = manager.canManage(game, actorId);
  if (sq.leaderId !== actorId && !isMgr) throw new GameError('Seul le chef d’escouade ou le GM peut la dissoudre.');
  if (game.phase !== 'lobby' && !isMgr) throw new GameError('Impossible de dissoudre une escouade en cours de partie.');
  const name = sq.name;
  for (const uid of [...sq.memberIds]) {
    if (game.players[uid]) {
      game.players[uid].squadId = null;
      game.players[uid].captureLocked = false;
      game.players[uid].actionsLocked = false;
      evictInvalidVoiceRoom(manager, game, uid, `Escouade « ${name} » dissoute.`);
    }
  }
  delete squads[sq.id];
  manager.addEvent(game, { type: 'squad_delete', message: `Escouade « ${name} » dissoute.`, audience: 'all' });
  manager.persist(game);
  manager.broadcastNow(game);
  return {};
}

export function assignSquadRole(manager, game, actorId, squadId, role, now = clock()) {
  manager.requireManager(game, actorId);
  if (!PLAYABLE_ROLES.includes(role)) throw new GameError('Rôle cible invalide (hider, seeker ou spectator).');
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  const squads = ensureSquadsMap(game);
  const sq = squads[String(squadId || '')];
  if (!sq) throw new GameError('Escouade introuvable.');

  sq.assignedRole = role;
  const updatedUserIds = [];
  for (const uid of sq.memberIds) {
    const p = game.players[uid];
    if (!p || p.role === 'gm') continue;
    manager.applyRoleTransition(game, p, role, now, { updateStarting: game.phase === 'lobby' });
    updatedUserIds.push(uid);
  }
  manager.addEvent(game, {
    type: 'squad_role',
    message: `${sq.emoji} Toute l’escouade « ${sq.name} » (${updatedUserIds.length} joueurs) passe en ${ROLE_LABELS[role]}.`,
    audience: 'all',
  });
  if (game.phase === 'active') manager.checkAutoEnd(game, now);
  manager.persist(game);
  manager.broadcastNow(game);
  return { squad: serializeSquad(sq, true), updatedUserIds };
}

export function autoAssignRoles(manager, game, actorId, payload = {}) {
  manager.requireManager(game, actorId);
  if (game.phase !== 'lobby') throw new GameError('La répartition automatique se fait dans le salon.');
  const keepSquads = payload.keepSquadsTogether !== false;
  const playable = Object.values(game.players).filter((p) => p.role !== 'gm' && p.role !== 'spectator');
  if (playable.length < 2) throw new GameError('Il faut au moins 2 joueurs (hors GM/spectateurs) pour répartir.');

  const ratio = typeof payload.seekerRatio === 'number' && Number.isFinite(payload.seekerRatio)
    ? Math.min(0.8, Math.max(0.1, payload.seekerRatio)) : 0.35;
  const targetSeekers = typeof payload.seekerCount === 'number' && Number.isFinite(payload.seekerCount)
    ? Math.max(1, Math.min(playable.length - 1, Math.round(payload.seekerCount)))
    : Math.max(1, Math.min(playable.length - 1, Math.round(playable.length * ratio)));

  // Build atomic units: squads (if keepSquads) + solo players.
  const units = [];
  const used = new Set();
  if (keepSquads) {
    for (const sq of Object.values(ensureSquadsMap(game))) {
      const members = sq.memberIds
        .map((id) => game.players[id])
        .filter((p) => p && p.role !== 'gm' && p.role !== 'spectator');
      if (members.length > 0) {
        units.push({ squad: sq, members });
        members.forEach((m) => used.add(m.id));
      }
    }
  }
  for (const p of playable) {
    if (!used.has(p.id)) units.push({ squad: null, members: [p] });
  }

  if (units.length < 2) {
    throw new GameError('Impossible de garder les escouades intactes : tous les joueurs sont dans la même escouade.');
  }

  // Shuffle units, then sort largest squads first for balanced packing.
  for (let i = units.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [units[i], units[j]] = [units[j], units[i]];
  }
  units.sort((a, b) => b.members.length - a.members.length);

  // Pick units for seekers minimizing |seekerCount - targetSeekers| while leaving >=1 hider and >=1 seeker.
  const seekerUnits = [];
  const hiderUnits = [];
  let seekerTotal = 0;

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const remainingAfter = units.slice(i + 1).reduce((s, x) => s + x.members.length, 0);
    const mustBeHider = hiderUnits.length === 0 && remainingAfter === 0;
    const mustBeSeeker = seekerUnits.length === 0 && remainingAfter === 0;
    if (mustBeSeeker) {
      seekerUnits.push(u);
      seekerTotal += u.members.length;
    } else if (mustBeHider) {
      hiderUnits.push(u);
    } else if (seekerTotal < targetSeekers && (seekerTotal + u.members.length <= targetSeekers || seekerUnits.length === 0) && (hiderUnits.length > 0 || remainingAfter > 0)) {
      seekerUnits.push(u);
      seekerTotal += u.members.length;
    } else {
      hiderUnits.push(u);
    }
  }

  const assignments = {};
  for (const u of seekerUnits) {
    if (u.squad) u.squad.assignedRole = 'seeker';
    for (const p of u.members) {
      p.role = 'seeker';
      p.startingRole = 'seeker';
      assignments[p.id] = 'seeker';
      evictInvalidVoiceRoom(manager, game, p.id, 'Répartition automatique des équipes.');
    }
  }
  for (const u of hiderUnits) {
    if (u.squad) u.squad.assignedRole = 'hider';
    for (const p of u.members) {
      p.role = 'hider';
      p.startingRole = 'hider';
      assignments[p.id] = 'hider';
      evictInvalidVoiceRoom(manager, game, p.id, 'Répartition automatique des équipes.');
    }
  }

  manager.addEvent(game, {
    type: 'auto_assign',
    message: `🎲 Équipes réparties automatiquement (${seekerTotal} chasseur${seekerTotal > 1 ? 's' : ''}, ${playable.length - seekerTotal} cacheur${playable.length - seekerTotal > 1 ? 's' : ''}${keepSquads ? ', escouades conservées' : ''}).`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return { assignments };
}

export function inviteFriendGroupToGame(manager, game, actorId, groupId) {
  const actor = manager.requirePlayer(game, actorId);
  const gid = String(groupId || '');
  const group = manager.db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
  if (!group) throw new GameError('Groupe d’amis introuvable.');
  const isMember = manager.db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(gid, actorId);
  if (!isMember) throw new GameError('Tu n’es pas membre de ce groupe d’amis.');

  const rows = manager.db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(gid);
  const invitedUserIds = [];
  for (const r of rows) {
    if (r.user_id === actorId || game.players[r.user_id]) continue;
    manager.io?.to(`user:${r.user_id}`).emit('game:invite', {
      gameId: game.id,
      code: game.code,
      gameName: game.name,
      fromName: actor.displayName,
      groupId: group.id,
      groupName: group.name,
    });
    invitedUserIds.push(r.user_id);
  }
  return { invitedUserIds };
}

// ───────────────────────────── No-Separation Rule ─────────────────────────────

export function evaluateSquadSeparations(manager, game, now = clock()) {
  const s = game.settings;
  const squads = ensureSquadsMap(game);
  const maxSep = Math.max(10, s.groupMaxSeparationMeters || 35);
  const graceMs = Math.max(5000, (s.groupSeparationGraceSec || 20) * 1000);
  const penaltyMode = s.groupSeparationPenalty || 'ping_reveal';

  // Reset locks for solo players.
  for (const p of Object.values(game.players)) {
    if (!p.squadId) {
      p.captureLocked = false;
      p.actionsLocked = false;
    }
  }

  let dirty = false;

  for (const sq of Object.values(squads)) {
    const members = sq.memberIds.map((id) => game.players[id]).filter(Boolean);
    const activeHiders = members.filter((p) => p.role === 'hider' && p.lat != null && p.lng != null);
    const activeSeekers = members.filter((p) => p.role === 'seeker' && p.lat != null && p.lng != null);

    // Independently check both role sub-groups so mixed-role squads (e.g. after partial captures)
    // still enforce no-split on remaining hiders AND captured seekers simultaneously.
    const roleGroups = [];
    if (game.phase === 'active' && s.hunterGroupNoSplit && activeSeekers.length >= 2) {
      roleGroups.push({ role: 'seeker', tracked: activeSeekers });
    }
    if (game.phase === 'active' && s.hiderGroupNoSplit && activeHiders.length >= 2) {
      roleGroups.push({ role: 'hider', tracked: activeHiders });
    }

    if (!sq._sepByRole || typeof sq._sepByRole !== 'object') sq._sepByRole = {};
    const activeRoles = new Set(roleGroups.map((g) => g.role));

    // Clear stale locks/separation state for roles no longer subject to no-split.
    for (const p of members) {
      if (p.role === 'seeker' && !activeRoles.has('seeker')) p.captureLocked = false;
      if (p.role === 'hider' && !activeRoles.has('hider')) p.actionsLocked = false;
      if (p.role !== 'seeker' && p.role !== 'hider') { p.captureLocked = false; p.actionsLocked = false; }
    }
    for (const r of ['seeker', 'hider']) {
      if (!activeRoles.has(r) && sq._sepByRole[r]) {
        if (sq._sepByRole[r].violating || sq._sepByRole[r].penaltyActive) dirty = true;
        delete sq._sepByRole[r];
      }
    }

    if (roleGroups.length === 0) {
      if (sq.separation?.violating || sq.separation?.penaltyActive) dirty = true;
      sq.separation = null;
      continue;
    }

    for (const { role: trackedRole, tracked } of roleGroups) {
      const trackedIds = tracked.map((p) => p.id);
      let maxDist = 0;
      for (let i = 0; i < tracked.length; i++) {
        for (let j = i + 1; j < tracked.length; j++) {
          const d = haversine(tracked[i].lat, tracked[i].lng, tracked[j].lat, tracked[j].lng);
          if (d > maxDist) maxDist = d;
        }
      }
      const maxDistRounded = Math.round(maxDist);
      const c = centroid(tracked.map((p) => ({ lat: p.lat, lng: p.lng })));
      const outlierIds = c
        ? tracked.filter((p) => haversine(c.lat, c.lng, p.lat, p.lng) > maxSep / 2).map((p) => p.id)
        : [];

      const prev = sq._sepByRole[trackedRole] || {
        violating: false,
        maxDistanceMeters: 0,
        violatingSince: null,
        graceRemainingMs: graceMs,
        penaltyActive: false,
        captureLocked: false,
        actionsLocked: false,
        outlierIds: [],
        lastPenaltyAt: 0,
      };

      if (maxDist > maxSep) {
        const justStarted = !prev.violating;
        const violatingSince = prev.violatingSince ?? now;
        const elapsed = Math.max(0, now - violatingSince);
        const graceRemainingMs = Math.max(0, graceMs - elapsed);
        const penaltyActive = graceRemainingMs === 0;
        const justPenalized = penaltyActive && !prev.penaltyActive;
        const captureLocked = penaltyActive && penaltyMode === 'capture_lock' && trackedRole === 'seeker';
        const actionsLocked = penaltyActive && penaltyMode === 'capture_lock' && trackedRole === 'hider';

        const state = {
          violating: true,
          maxDistanceMeters: maxDistRounded,
          violatingSince,
          graceRemainingMs,
          penaltyActive,
          captureLocked,
          actionsLocked,
          outlierIds,
          lastPenaltyAt: prev.lastPenaltyAt || 0,
        };
        sq._sepByRole[trackedRole] = state;

        for (const p of tracked) {
          if (trackedRole === 'seeker') p.captureLocked = captureLocked;
          if (trackedRole === 'hider') p.actionsLocked = actionsLocked;
        }

        if (justStarted) {
          for (const p of tracked) {
            manager.sendNotice(game, p.id, `⚠️ Escouade « ${sq.name} » séparée (${maxDistRounded} m > ${maxSep} m) ! Regroupez-vous sous ${Math.round(graceMs / 1000)} s.`, 'warning');
          }
          emitTtsCue(manager, game, { cueId: 'squad_separation_warning', priority: 'high', audience: 'squad', userIds: trackedIds });
          emitSeparationEvent(manager, game, sq, state, trackedIds);
          dirty = true;
        }

        if (penaltyActive) {
          if (justPenalized) {
            manager.addEvent(game, {
              type: 'squad_separation',
              message: `🚨 Escouade « ${sq.name} » séparée (${maxDistRounded} m) — pénalité active (${penaltyMode}) !`,
              audience: 'all',
            });
            emitTtsCue(manager, game, { cueId: 'squad_separation_penalty', priority: 'high', audience: 'squad', userIds: trackedIds, interrupt: true });
            dirty = true;
          }
          const intervalMs = penaltyMode === 'warning' ? 20000 : 15000;
          if (justPenalized || now - (state.lastPenaltyAt || 0) >= intervalMs) {
            state.lastPenaltyAt = now;
            if (penaltyMode === 'warning') {
              for (const p of tracked) {
                manager.sendNotice(game, p.id, `🚨 Regroupez-vous ! Écart actuel : ${maxDistRounded} m (max ${maxSep} m).`, 'danger');
              }
            } else if (penaltyMode === 'ping_reveal') {
              if (trackedRole === 'hider') {
                for (const p of tracked) {
                  manager.createPing(game, p, { kind: 'precise', radiusMeters: 0, reason: 'separation', forcePrecise: true });
                }
              } else {
                for (const p of tracked) {
                  p.activeEffects.revealedUntil = Math.max(p.activeEffects.revealedUntil || 0, now + 15000);
                }
              }
            } else if (penaltyMode === 'capture_lock') {
              if (trackedRole === 'hider') {
                for (const p of tracked) {
                  manager.createPing(game, p, { kind: 'precise', radiusMeters: 0, reason: 'separation', forcePrecise: true });
                }
              } else {
                for (const p of tracked) {
                  manager.sendNotice(game, p.id, `🔒 Capture verrouillée ! Regroupez-vous à moins de ${maxSep} m.`, 'danger');
                }
              }
            }
            emitSeparationEvent(manager, game, sq, state, trackedIds);
            dirty = true;
          }
        }
      } else if (prev.violating || prev.penaltyActive) {
        const state = {
          violating: false,
          maxDistanceMeters: maxDistRounded,
          violatingSince: null,
          graceRemainingMs: graceMs,
          penaltyActive: false,
          captureLocked: false,
          actionsLocked: false,
          outlierIds: [],
          lastPenaltyAt: 0,
        };
        sq._sepByRole[trackedRole] = state;
        for (const p of tracked) {
          if (trackedRole === 'seeker') p.captureLocked = false;
          if (trackedRole === 'hider') p.actionsLocked = false;
          manager.sendNotice(game, p.id, `✅ Escouade « ${sq.name} » regroupée !`, 'success');
        }
        emitTtsCue(manager, game, { cueId: 'squad_reunited', priority: 'normal', audience: 'squad', userIds: trackedIds });
        emitSeparationEvent(manager, game, sq, state, trackedIds);
        dirty = true;
      } else {
        sq._sepByRole[trackedRole] = {
          violating: false,
          maxDistanceMeters: maxDistRounded,
          violatingSince: null,
          graceRemainingMs: graceMs,
          penaltyActive: false,
          captureLocked: false,
          actionsLocked: false,
          outlierIds: [],
          lastPenaltyAt: 0,
        };
      }
    }

    // Surface highest-severity role separation on sq.separation (violating/penalty first, else highest distance).
    const allStates = Object.values(sq._sepByRole);
    allStates.sort((a, b) => (Number(b.penaltyActive) - Number(a.penaltyActive))
      || (Number(b.violating) - Number(a.violating))
      || ((b.maxDistanceMeters || 0) - (a.maxDistanceMeters || 0)));
    sq.separation = allStates[0] || null;
  }

  if (dirty) {
    game._dirty = true;
    manager.scheduleBroadcast(game);
  }
}

export function shiftSquadTimers(game, pauseDuration) {
  for (const sq of Object.values(ensureSquadsMap(game))) {
    if (sq._sepByRole && typeof sq._sepByRole === 'object') {
      for (const st of Object.values(sq._sepByRole)) {
        if (st?.violatingSince != null) st.violatingSince += pauseDuration;
        if (st?.lastPenaltyAt) st.lastPenaltyAt += pauseDuration;
      }
    } else if (sq.separation) {
      if (sq.separation.violatingSince != null) sq.separation.violatingSince += pauseDuration;
      if (sq.separation.lastPenaltyAt) sq.separation.lastPenaltyAt += pauseDuration;
    }
  }
}

function emitSeparationEvent(manager, game, sq, sepState, targetUserIds) {
  const pub = publicSeparation(sepState);
  for (const uid of targetUserIds) {
    manager.sendToUser(game.id, uid, 'squad:separation', { squadId: sq.id, state: pub });
  }
  for (const p of Object.values(game.players)) {
    if (manager.hasOmniscience(game, p.id) && !targetUserIds.includes(p.id)) {
      manager.sendToUser(game.id, p.id, 'squad:separation', { squadId: sq.id, state: pub });
    }
  }
}

export function separationForViewer(sq, viewerRole) {
  if (!sq) return null;
  if (viewerRole && sq._sepByRole?.[viewerRole]) return publicSeparation(sq._sepByRole[viewerRole]);
  return publicSeparation(sq.separation);
}

export function publicSeparation(sep) {
  if (!sep) return null;
  return {
    violating: !!sep.violating,
    maxDistanceMeters: sep.maxDistanceMeters || 0,
    violatingSince: sep.violatingSince ?? null,
    graceRemainingMs: sep.graceRemainingMs ?? 0,
    penaltyActive: !!sep.penaltyActive,
    captureLocked: !!sep.captureLocked,
    actionsLocked: !!sep.actionsLocked,
    outlierIds: Array.isArray(sep.outlierIds) ? [...sep.outlierIds] : [],
  };
}

export function serializeSquad(sq, includeSeparation = false) {
  return {
    id: sq.id,
    name: sq.name,
    color: sq.color,
    emoji: sq.emoji,
    leaderId: sq.leaderId,
    sourceGroupId: sq.sourceGroupId || null,
    memberIds: [...sq.memberIds],
    assignedRole: sq.assignedRole || null,
    createdAt: sq.createdAt,
    separation: includeSeparation ? publicSeparation(sq.separation) : null,
  };
}
