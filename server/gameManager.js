import {
  now as clock, uuid, randomCode, cleanText, isFiniteNumber, isLat, isLng,
  haversine, destination, clampToArea, randomPointInArea, jitterPoint, centroid, round7, round2, clamp,
} from './utils.js';
import { normalizeSettings, DEFAULT_SETTINGS, settingsSummary } from './settings.js';
import {
  GameError, BOOSTS, BOOSTS_BY_ROLE, BOOST_COLLECT_RADIUS_METERS, TAUNT_EMOJIS, CHANNELS,
} from './gameConstants.js';

const ROLE_LABELS = { gm: 'Game Master', seeker: 'Chasseur', hider: 'Cacheur' };
const STATUS_LABELS = { pending: 'en attente', confirmed: 'confirmé', contested: 'contesté', upheld: 'validé par le GM', rejected: 'refusé' };

function emptyCamping() {
  return { anchorLat: null, anchorLng: null, since: null, warned: false, flagged: false, flaggedCount: 0 };
}

function newTrailPlayerFields() {
  return {
    trail: [], trailDistanceMeters: 0, lastTrailAt: 0,
    pingShrinkFactor: 1, nextPingAt: null, lastPingAt: null, lastManualPingAt: 0, pingsSent: 0,
    camping: emptyCamping(), loop: { recent: [], cooldownUntil: 0 },
    effects: { ghostPings: 0, decoyNext: false },
    boostsCollected: 0, tagsMade: 0, activeTagId: null, lastTauntAt: 0,
    outsideArea: false, heightViolation: false, heightCooldownUntil: 0,
  };
}

export class GameManager {
  constructor({ db, config }) {
    this.db = db;
    this.config = config;
    this.games = new Map();
    this.io = null;
    this._lastCleanupAt = 0;
    this._stmtUpsert = db.prepare(`
      INSERT INTO games (id, code, name, host_user_id, state_json, created_at, updated_at, ended_at)
      VALUES (@id, @code, @name, @host_user_id, @state_json, @created_at, @updated_at, @ended_at)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, host_user_id = excluded.host_user_id, state_json = excluded.state_json,
        updated_at = excluded.updated_at, ended_at = excluded.ended_at
    `);
    this._stmtByCode = db.prepare('SELECT id FROM games WHERE code = ?');
    this._stmtGame = db.prepare('SELECT * FROM games WHERE id = ?');
    this._stmtDelete = db.prepare('DELETE FROM games WHERE id = ?');
    this._stmtEnded = db.prepare('SELECT * FROM games WHERE ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 200');
  }

  setIo(io) { this.io = io; }

  // ───────────────────────────── Persistence / lifecycle ─────────────────────────────

  loadActiveGames() {
    const rows = this.db.prepare('SELECT * FROM games WHERE ended_at IS NULL').all();
    for (const row of rows) {
      try {
        const game = JSON.parse(row.state_json);
        if (!game?.players || !game?.settings) continue;
        game.settings = normalizeSettings(game.settings, { ...DEFAULT_SETTINGS, ...game.settings });
        game.sockets = new Map();
        game.voiceMembers = new Set();
        game._dirty = false;
        game._broadcastTimer = null;
        game.voiceMembers = new Set(game.voiceMembersList || []);
        delete game.voiceMembersList;
        game.duoPairs = game.duoPairs && typeof game.duoPairs === 'object' ? game.duoPairs : {};
        game.duoInvites = game.duoInvites && typeof game.duoInvites === 'object' ? game.duoInvites : {};
        for (const p of Object.values(game.players)) {
          p.connected = false;
          Object.assign(p, { ...newTrailPlayerFields(), ...p });
          p.camping = { ...emptyCamping(), ...(p.camping || {}) };
          p.loop = { recent: [], cooldownUntil: 0, ...(p.loop || {}) };
          p.effects = { ghostPings: 0, decoyNext: false, ...(p.effects || {}) };
          p.trail = Array.isArray(p.trail) ? p.trail : [];
        }
        game.pings = Array.isArray(game.pings) ? game.pings : [];
        game.boosts = Array.isArray(game.boosts) ? game.boosts : [];
        game.tags = Array.isArray(game.tags) ? game.tags : [];
        game.events = Array.isArray(game.events) ? game.events : [];
        game._dirty = false;
        this.games.set(game.id, game);
      } catch (err) {
        console.error('[games] impossible de recharger une partie:', err.message);
      }
    }
  }

  persist(game) {
    try {
      const snapshot = {
        ...game,
        sockets: undefined,
        voiceMembers: undefined,
        voiceMembersList: game.voiceMembers ? [...game.voiceMembers] : [],
        _broadcastTimer: undefined,
        _dirty: undefined,
        serverNow: undefined,
        updatedAt: clock(),
      };
      this._stmtUpsert.run({
        id: game.id,
        code: game.code,
        name: game.name,
        host_user_id: game.hostUserId,
        state_json: JSON.stringify(snapshot),
        created_at: game.createdAt,
        updated_at: clock(),
        ended_at: game.endedAt ?? null,
      });
      game._dirty = false;
    } catch (err) {
      console.error('[games] persist error:', err.message);
    }
  }

  deleteGame(game) {
    if (game._broadcastTimer) clearTimeout(game._broadcastTimer);
    game._broadcastTimer = null;
    this.games.delete(game.id);
    try { this._stmtDelete.run(game.id); } catch { /* ignore */ }
  }

  generateUniqueCode() {
    for (let i = 0; i < 50; i++) {
      const code = randomCode(6);
      if (!this._stmtByCode.get(code) && ![...this.games.values()].some((g) => g.code === code)) return code;
    }
    return randomCode(7);
  }

  findGameByCode(code) {
    if (!code) return null;
    const clean = String(code).trim().toUpperCase();
    for (const game of this.games.values()) if (game.code === clean) return game;
    const row = this._stmtByCode.get(clean);
    return row ? this.games.get(row.id) || null : null;
  }

  getGame(gameId) { return this.games.get(gameId) || null; }

  getGameForMember(gameId, userId) {
    let game = this.games.get(gameId);
    if (!game) {
      const row = this._stmtGame.get(gameId);
      if (!row) return null;
      try { game = JSON.parse(row.state_json); } catch { return null; }
      game.sockets = new Map();
      game.voiceMembers = new Set();
    }
    if (!game?.players?.[userId]) return null;
    return game;
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  getGm(game) {
    return Object.values(game.players).find((p) => p.role === 'gm') || null;
  }

  canManage(game, userId) {
    const gm = this.getGm(game);
    if (gm) return gm.id === userId;
    return game.hostUserId === userId;
  }

  requireManager(game, userId) {
    if (!this.canManage(game, userId)) throw new GameError("Action réservée au Game Master (ou à l'hôte s'il n'y a pas de GM).");
  }

  requirePlayer(game, userId) {
    const player = game.players[userId];
    if (!player) throw new GameError("Tu n'es pas membre de cette partie.");
    return player;
  }

  accessChannels(game, player) {
    const channels = ['global'];
    if (player.role === 'seeker') channels.push('seekers');
    if (player.role === 'hider') channels.push('hiders');
    if (player.role === 'gm') channels.push('gm');
    return channels;
  }

  addEvent(game, event) {
    const entry = {
      id: uuid(),
      type: event.type || 'info',
      message: cleanText(event.message, 400),
      audience: event.audience || 'all',
      createdAt: clock(),
    };
    if (event.data && typeof event.data === 'object') entry.data = event.data;
    game.events.push(entry);
    if (game.events.length > 250) game.events.splice(0, game.events.length - 250);
    return entry;
  }

  sendNotice(game, userId, message, tone = 'info') {
    this.sendToUser(game.id, userId, 'notice', { id: uuid(), message, tone, createdAt: clock() });
  }

  makePlayer(user, role, now) {
    return {
      id: user.id,
      username: user.username,
      displayName: user.display_name ?? user.displayName ?? user.username,
      emoji: user.emoji || '🎯',
      color: user.color || '#ff5a1f',
      avatarUrl: user.avatar_file ? `/api/avatars/${user.id}?v=${user.avatar_updated_at || 0}` : null,
      gravatarHash: user.gravatar_hash || null,
      role,
      startingRole: role,
      joinedAt: now,
      connected: false,
      lat: null, lng: null, accuracy: null, altitude: null, heading: null, speed: null, updatedAt: null,
      ...newTrailPlayerFields(),
    };
  }

  addPlayer(game, user, role, now) {
    const player = this.makePlayer(user, role, now);
    game.players[user.id] = player;
    return player;
  }

  createGame({ hostUser, name, role = 'gm', settings }) {
    const now = clock();
    const validRole = ['gm', 'hider', 'seeker'].includes(role) ? role : 'gm';
    const id = uuid();
    const code = this.generateUniqueCode();
    const normalizedSettings = normalizeSettings(settings || {}, DEFAULT_SETTINGS);
    // When a custom play area is given without explicit hub/meeting point, default both to the area center.
    const provided = settings && typeof settings === 'object' ? settings : {};
    if (provided.playArea && !provided.hub) {
      normalizedSettings.hub = { lat: normalizedSettings.playArea.centerLat, lng: normalizedSettings.playArea.centerLng, label: 'Hub de départ' };
    }
    if (provided.playArea && !provided.meetingPoint) {
      normalizedSettings.meetingPoint = { lat: normalizedSettings.playArea.centerLat, lng: normalizedSettings.playArea.centerLng, label: 'Point de rassemblement' };
    }
    const game = {
      id, code,
      name: cleanText(name, 40) || `Manhunt de ${hostUser.display_name}`,
      hostUserId: hostUser.id,
      createdAt: now, updatedAt: now, endedAt: null,
      phase: 'lobby', prevPhase: null,
      settings: normalizedSettings,
      players: {},
      startedAt: null, phaseStartedAt: null, hideEndsAt: null, activeStartedAt: null,
      totalPausedMs: 0, pauseStartedAt: null, pausedFromPhase: null,
      pings: [], boosts: [], tags: [], events: [], danger: null,
      duoPairs: {}, duoInvites: {},
      nextBoostAt: null, boostSpawnCounter: 0,
      winner: null, endReason: null, endMessage: null,
      sockets: new Map(), voiceMembers: new Set(),
      _dirty: false, _broadcastTimer: null, lastBroadcastAt: 0,
    };
    // If the host starts as GM, keep the hub as the play-area center when no explicit center was provided.
    if (validRole === 'gm') {
      // no-op: settings already normalized
    }
    this.addPlayer(game, hostUser, validRole, now);
    this.games.set(id, game);
    this.addEvent(game, {
      type: 'game_created',
      message: `Partie créée par ${game.players[hostUser.id].displayName} (code ${code}).`,
      audience: 'all',
    });
    this.persist(game);
    return game;
  }

  attachSocket(game, userId, socketId) {
    if (!game.sockets) game.sockets = new Map();
    let set = game.sockets.get(userId);
    if (!set) { set = new Set(); game.sockets.set(userId, set); }
    set.add(socketId);
    const player = game.players[userId];
    if (player) player.connected = true;
  }

  detachSocketById(socketId, explicitLeave = false) {
    // Fallback used on disconnect when we don't know the game.
    for (const game of this.games.values()) {
      for (const [userId, set] of game.sockets) {
        if (set.has(socketId)) return { game, userId, remaining: this.detachSocket(game, userId, socketId, explicitLeave) };
      }
    }
    return null;
  }

  detachSocket(game, userId, socketId) {
    const set = game.sockets?.get(userId);
    if (set) {
      set.delete(socketId);
      if (set.size === 0) game.sockets.delete(userId);
    }
    const remaining = game.sockets?.get(userId)?.size || 0;
    const player = game.players[userId];
    if (player) player.connected = remaining > 0;
    return remaining;
  }

  joinGame({ game, user, socketId, role }) {
    const now = clock();
    let player = game.players[user.id];
    if (!player) {
      if (game.phase === 'ended') throw new GameError('Cette partie est terminée. Demande un nouveau code pour rejouer.');
      if (Object.keys(game.players).length >= 32) throw new GameError('Cette partie est complète (32 joueurs max).');
      const joinRole = ['hider', 'seeker'].includes(role) ? role : 'hider';
      player = this.addPlayer(game, user, joinRole, now);
      this.addEvent(game, {
        type: 'player_join',
        message: `${player.displayName} rejoint la partie en tant que ${ROLE_LABELS[joinRole]}.`,
        audience: 'all',
      });
    } else {
      // Refresh profile fields from DB user.
      player.username = user.username;
      player.displayName = user.display_name || user.displayName || player.displayName;
      player.emoji = user.emoji || player.emoji;
      player.color = user.color || player.color;
      player.avatarUrl = user.avatar_file ? `/api/avatars/${user.id}?v=${user.avatar_updated_at || 0}` : null;
      player.gravatarHash = user.gravatar_hash || null;
    }

    this.attachSocket(game, user.id, socketId);

    if (player.role === 'hider' && player.nextPingAt == null) {
      const interval = game.settings.pingIntervalSec * 1000;
      if (game.phase === 'active') player.nextPingAt = now + interval;
      else if (game.phase === 'hiding' && game.hideEndsAt) player.nextPingAt = game.hideEndsAt + interval;
    }
    if (game.phase === 'active' && player.role === 'hider' && player.camping.since == null && player.lat != null) {
      player.camping.anchorLat = player.lat;
      player.camping.anchorLng = player.lng;
      player.camping.since = now;
    }
    if (game.phase === 'active' && player.role === 'hider') this.syncBoundary(game, player);

    this.persist(game);
    this.broadcastNow(game);
    return player;
  }

  /** Explicit leave. In lobby the player is removed; during a game they only disconnect. */
  leaveGame({ game, userId, socketId }) {
    const now = clock();
    if (!game) return;
    if (game.phase === 'lobby') {
      const set = game.sockets?.get(userId);
      if (set) {
        set.delete(socketId);
        if (set.size === 0) game.sockets.delete(userId);
      }
      const hasOtherSockets = (game.sockets?.get(userId)?.size || 0) > 0;
      if (!hasOtherSockets) {
        const player = game.players[userId];
        this.removeDuoLinks(game, userId);
        delete game.players[userId];
        if (player) this.addEvent(game, { type: 'player_leave', message: `${player.displayName} quitte le salon.`, audience: 'all' });
        if (game.hostUserId === userId) {
          const remaining = Object.values(game.players).filter((p) => game.sockets?.has(p.id));
          const next = remaining[0] || Object.values(game.players)[0];
          if (next) {
            game.hostUserId = next.id;
            this.addEvent(game, { type: 'host_change', message: `${next.displayName} devient l'hôte du salon.`, audience: 'all' });
          }
        }
        if (Object.keys(game.players).length === 0) {
          this.deleteGame(game);
          return;
        }
        this.persist(game);
        this.broadcastNow(game);
      }
      return;
    }
    // Game in progress or ended: keep player state, just detach socket.
    const set = game.sockets?.get(userId);
    if (set) {
      set.delete(socketId);
      if (set.size === 0) game.sockets.delete(userId);
    }
    const player = game.players[userId];
    if (player) {
      player.connected = (game.sockets?.get(userId)?.size || 0) > 0;
    }
    this.scheduleBroadcast(game);
  }

  kickPlayer(game, actorId, targetId) {
    this.requireManager(game, actorId);
    if (game.phase !== 'lobby') throw new GameError('On ne peut expulser un joueur que dans le salon.');
    if (actorId === targetId) throw new GameError('Tu ne peux pas t’expulser toi-même.');
    const target = game.players[targetId];
    if (!target) throw new GameError('Joueur introuvable.');
    for (const socketId of [...(game.sockets.get(targetId) || [])]) {
      this.io?.to(`guser:${game.id}:${targetId}`).emit('game:kicked', { reason: 'Tu as été retiré du salon par le GM.' });
    }
    this.removeDuoLinks(game, targetId);
    delete game.players[targetId];
    game.sockets.delete(targetId);
    this.addEvent(game, { type: 'kick', message: `${target.displayName} a été retiré du salon.`, audience: 'all' });
    this.persist(game);
    this.broadcastNow(game);
  }

  removeDuoLinks(game, userId) {
    const partnerId = game.duoPairs?.[userId];
    if (partnerId) {
      delete game.duoPairs[userId];
      delete game.duoPairs[partnerId];
      const partner = game.players[partnerId];
      if (partner) this.updateFusion(game, partner);
    }
    for (const [code, inv] of Object.entries(game.duoInvites || {})) {
      if (inv.userId === userId) delete game.duoInvites[code];
    }
    const p = game.players[userId];
    if (p) p.fused = null;
  }

  updateFusion(game, player) {
    if (!player) return;
    const partnerId = game.duoPairs?.[player.id];
    const partner = partnerId ? game.players[partnerId] : null;
    if (!partner || game.duoPairs[partnerId] !== player.id) { player.fused = null; return; }
    const now = clock();
    if (player.lat == null || player.lng == null || partner.lat == null || partner.lng == null) {
      player.fused = { active: false, lat: null, lng: null, accuracy: player.accuracy ?? null, distanceMeters: null, partnerId, updatedAt: now };
      return;
    }
    const distance = haversine(player.lat, player.lng, partner.lat, partner.lng);
    const MAX_DUO_DISTANCE = 40;
    if (distance > MAX_DUO_DISTANCE) {
      player.fused = { active: false, lat: null, lng: null, accuracy: player.accuracy ?? null, distanceMeters: Math.round(distance), partnerId, updatedAt: now };
      return;
    }
    const a1 = Math.max(3, player.accuracy ?? 25);
    const a2 = Math.max(3, partner.accuracy ?? 25);
    const w1 = 1 / (a1 * a1);
    const w2 = 1 / (a2 * a2);
    const lat = round7((player.lat * w1 + partner.lat * w2) / (w1 + w2));
    const lng = round7((player.lng * w1 + partner.lng * w2) / (w1 + w2));
    const accuracy = Math.max(1.5, Math.sqrt(1 / (w1 + w2)));
    player.fused = { active: true, lat, lng, accuracy: round2(accuracy), distanceMeters: Math.round(distance), partnerId, updatedAt: now };
  }

  createDuoCode(game, userId) {
    const player = this.requirePlayer(game, userId);
    if (game.phase === 'ended') throw new GameError('La partie est terminée.');
    const now = clock();
    game.duoInvites = game.duoInvites || {};
    for (const [c, inv] of Object.entries(game.duoInvites)) if (inv.expiresAt <= now) delete game.duoInvites[c];
    let code = randomCode(4);
    for (let i = 0; i < 30 && game.duoInvites[code]; i++) code = randomCode(4);
    // Remove any previous code from this user.
    for (const [c, inv] of Object.entries(game.duoInvites)) if (inv.userId === userId) delete game.duoInvites[c];
    const expiresAt = now + 10 * 60 * 1000;
    game.duoInvites[code] = { userId, expiresAt };
    this.persist(game);
    return { code, expiresAt, playerName: player.displayName };
  }

  acceptDuo(game, userId, rawCode) {
    const player = this.requirePlayer(game, userId);
    if (game.phase === 'ended') throw new GameError('La partie est terminée.');
    const now = clock();
    const code = String(rawCode || '').trim().toUpperCase();
    const invite = game.duoInvites?.[code];
    if (!invite || invite.expiresAt <= now) throw new GameError('Code duo invalide ou expiré.');
    const inviter = game.players[invite.userId];
    if (!inviter) { delete game.duoInvites[code]; throw new GameError('Ce joueur n’est plus dans la partie.'); }
    if (inviter.id === userId) throw new GameError('Tu ne peux pas former un duo GPS avec toi-même.');
    if (game.duoPairs[userId] && game.duoPairs[userId] !== inviter.id) throw new GameError('Tu as déjà un duo GPS : séparez-vous d’abord.');
    if (game.duoPairs[inviter.id] && game.duoPairs[inviter.id] !== userId) throw new GameError(`${inviter.displayName} a déjà un duo GPS.`);
    delete game.duoInvites[code];
    game.duoPairs[userId] = inviter.id;
    game.duoPairs[inviter.id] = userId;
    this.updateFusion(game, player);
    this.updateFusion(game, inviter);
    this.addEvent(game, {
      type: 'duo',
      message: `📱 ${inviter.displayName} et ${player.displayName} forment un duo GPS : quand leurs téléphones sont à moins de 40 m, leurs positions sont fusionnées pour plus de précision.`,
      audience: 'all',
    });
    this.sendNotice(game, inviter.id, `📱 Duo GPS formé avec ${player.displayName}. Rapprochez vos téléphones pour fusionner vos positions.`, 'success');
    this.sendNotice(game, userId, `📱 Duo GPS formé avec ${inviter.displayName}.`, 'success');
    this.persist(game);
    this.broadcastNow(game);
    return { partner: { id: inviter.id, displayName: inviter.displayName, emoji: inviter.emoji } };
  }

  leaveDuo(game, userId) {
    const player = this.requirePlayer(game, userId);
    const partnerId = game.duoPairs?.[userId];
    if (!partnerId) { player.fused = null; return { ok: true }; }
    delete game.duoPairs[userId];
    delete game.duoPairs[partnerId];
    this.updateFusion(game, player);
    const partner = game.players[partnerId];
    if (partner) { this.updateFusion(game, partner); this.sendNotice(game, partnerId, `📱 ${player.displayName} a mis fin au duo GPS.`, 'info'); }
    this.addEvent(game, { type: 'duo', message: `📱 Duo GPS dissous (${player.displayName}${partner ? ` & ${partner.displayName}` : ''}).`, audience: 'gm' });
    this.persist(game);
    this.broadcastNow(game);
    return { ok: true };
  }

  refreshUserProfile(userRow) {
    for (const game of this.games.values()) {
      const p = game.players[userRow.id];
      if (!p) continue;
      p.displayName = userRow.display_name;
      p.emoji = userRow.emoji;
      p.color = userRow.color;
      p.avatarUrl = userRow.avatar_file ? `/api/avatars/${userRow.id}?v=${userRow.avatar_updated_at || 0}` : null;
      p.gravatarHash = userRow.gravatar_hash || null;
      this.scheduleBroadcast(game);
      game._dirty = true;
    }
  }

  // ───────────────────────────── Lobby / settings ─────────────────────────────

  setRole(game, userId, role) {
    if (game.phase !== 'lobby') throw new GameError('On ne peut changer de rôle que dans le salon.');
    if (!['hider', 'seeker'].includes(role)) throw new GameError('Rôle invalide.');
    const player = this.requirePlayer(game, userId);
    if (player.role === 'gm') throw new GameError('Le Game Master ne peut pas changer de rôle. Crée une autre partie pour jouer.');
    if (player.role === role) return player;
    const old = player.role;
    player.role = role;
    player.startingRole = role;
    this.addEvent(game, {
      type: 'role_change',
      message: `${player.displayName} passe de ${ROLE_LABELS[old]} à ${ROLE_LABELS[role]}.`,
      audience: 'all',
    });
    this.persist(game);
    this.broadcastNow(game);
    return player;
  }

  updateSettings(game, actorId, patch) {
    this.requireManager(game, actorId);
    if (game.phase === 'ended') throw new GameError('La partie est terminée : les réglages sont verrouillés.');
    const now = clock();
    const before = game.settings;
    const next = normalizeSettings(patch, before);
    game.settings = next;

    const intervalChanged = before.pingIntervalSec !== next.pingIntervalSec;
    if (intervalChanged) {
      if (game.phase === 'active') {
        for (const p of Object.values(game.players)) {
          if (p.role !== 'hider') continue;
          const maxNext = now + next.pingIntervalSec * 1000;
          p.nextPingAt = p.nextPingAt == null ? maxNext : Math.min(Math.max(p.nextPingAt, now + 1200), maxNext);
        }
      } else if (game.phase === 'hiding' && game.hideEndsAt) {
        this.schedulePings(game, game.hideEndsAt);
      }
    }

    // Recompute zone flags immediately.
    for (const p of Object.values(game.players)) {
      if (p.lat != null && game.phase !== 'lobby') this.syncBoundary(game, p);
    }

    if (next.boostsEnabled) {
      if (game.phase === 'active' && game.nextBoostAt == null) {
        game.nextBoostAt = now + Math.min(next.boostIntervalSec, 8) * 1000;
      }
    } else {
      game.nextBoostAt = null;
    }

    // Height rules toggled on while someone is too high: handled naturally on next location update.
    this.persist(game);
    this.broadcastNow(game);
    return game.settings;
  }

  syncBoundary(game, player) {
    if (player.lat == null) { player.outsideArea = false; return; }
    const area = game.settings.playArea;
    const wasOutside = player.outsideArea;
    player.outsideArea = haversine(area.centerLat, area.centerLng, player.lat, player.lng) > area.radiusMeters;
    if (player.outsideArea && !wasOutside && ['hiding', 'active'].includes(game.phase)) {
      this.addEvent(game, {
        type: 'outside_area',
        message: `${player.displayName} est sorti de la zone de jeu (${Math.round(haversine(area.centerLat, area.centerLng, player.lat, player.lng))} m du centre).`,
        audience: 'gm',
      });
    }
  }

  schedulePings(game, activeFrom) {
    const hiders = Object.values(game.players).filter((p) => p.role === 'hider');
    const intervalMs = game.settings.pingIntervalSec * 1000;
    const staggerMax = Math.min(intervalMs / Math.max(hiders.length, 1), 5000);
    hiders.forEach((p, i) => {
      p.nextPingAt = Math.round(activeFrom + intervalMs + i * staggerMax);
    });
  }

  resetPlayerForRun(player) {
    const fresh = newTrailPlayerFields();
    Object.assign(player, fresh);
    player.fused = null;
    player.startingRole = player.role;
    player.camping = emptyCamping();
    player.loop = { recent: [], cooldownUntil: 0 };
    player.effects = { ghostPings: 0, decoyNext: false };
    if (player.lat != null) {
      player.outsideArea = false;
      player.trail = [{ lat: player.lat, lng: player.lng, t: clock() }];
    } else {
      player.trail = [];
    }
  }

  startGame(game, actorId) {
    this.requireManager(game, actorId);
    if (game.phase !== 'lobby') throw new GameError('La partie a déjà commencé.');
    const now = clock();
    const players = Object.values(game.players);
    const hiders = players.filter((p) => p.role === 'hider');
    const seekers = players.filter((p) => p.role === 'seeker');
    if (hiders.length < 1) throw new GameError('Il faut au moins 1 cacheur pour lancer la partie.');
    if (seekers.length < 1) throw new GameError('Il faut au moins 1 chasseur pour lancer la partie.');

    game.settings.hub = game.settings.hub || { ...game.settings.playArea };
    if (!game.settings.meetingPoint) game.settings.meetingPoint = { ...game.settings.hub, label: 'Point de rassemblement' };

    for (const p of players) {
      this.resetPlayerForRun(p);
      p.connected = (game.sockets.get(p.id)?.size || 0) > 0;
    }
    game.pings = [];
    game.boosts = [];
    game.tags = [];
    game.events = [];
    game.danger = null;
    game.duoPairs = {};
    game.duoInvites = {};
    game.winner = null;
    game.endReason = null;
    game.endMessage = null;
    game.endedAt = null;
    game.startedAt = now;
    game.phaseStartedAt = now;
    game.totalPausedMs = 0;
    game.pauseStartedAt = null;
    game.pausedFromPhase = null;
    game.boostSpawnCounter = 0;
    game.phase = game.settings.hideDurationSec > 0 ? 'hiding' : 'active';
    game.prevPhase = null;

    if (game.phase === 'hiding') {
      game.hideEndsAt = now + game.settings.hideDurationSec * 1000;
      game.activeStartedAt = null;
      this.schedulePings(game, game.hideEndsAt);
      game.nextBoostAt = game.settings.boostsEnabled
        ? game.hideEndsAt + Math.min(game.settings.boostIntervalSec, 10) * 1000 : null;
      this.addEvent(game, {
        type: 'game_start',
        message: `La partie commence ! Les cacheurs ont ${Math.round(game.settings.hideDurationSec)} s pour se disperser.`,
        audience: 'all',
      });
    } else {
      game.hideEndsAt = null;
      game.activeStartedAt = now;
      this.schedulePings(game, now);
      game.nextBoostAt = game.settings.boostsEnabled
        ? now + Math.min(game.settings.boostIntervalSec, 10) * 1000 : null;
      if (game.settings.noCamping) {
        for (const p of hiders) {
          if (p.lat != null) { p.camping.anchorLat = p.lat; p.camping.anchorLng = p.lng; p.camping.since = now; }
        }
      }
      this.addEvent(game, {
        type: 'game_start',
        message: 'La chasse est ouverte ! Les chasseurs sont lâchés.',
        audience: 'all',
      });
    }
    this.persist(game);
    this.broadcastNow(game);
    return game;
  }

  beginActive(game, now) {
    game.phase = 'active';
    game.prevPhase = null;
    game.phaseStartedAt = now;
    game.hideEndsAt = null;
    game.activeStartedAt = now;
    this.schedulePings(game, now);
    game.nextBoostAt = game.settings.boostsEnabled ? now + Math.min(game.settings.boostIntervalSec, 10) * 1000 : null;
    if (game.settings.noCamping) {
      for (const p of Object.values(game.players)) {
        if (p.role !== 'hider') continue;
        p.camping = emptyCamping();
        if (p.lat != null) { p.camping.anchorLat = p.lat; p.camping.anchorLng = p.lng; p.camping.since = now; }
      }
    }
    this.addEvent(game, {
      type: 'phase_active',
      message: 'Les cacheurs se sont dispersés : la chasse est ouverte !',
      audience: 'all',
    });
    this.persist(game);
    this.broadcastNow(game);
  }

  claimGm(game, userId) {
    const player = this.requirePlayer(game, userId);
    if (game.phase === 'ended') throw new GameError('La partie est terminée.');
    if (!game.settings.allowHiderGm) throw new GameError("Le GM n'a pas autorisé un cacheur à devenir Game Master dans cette partie.");
    if (this.getGm(game)) throw new GameError('Un Game Master est déjà présent dans cette partie (1 seul GM max).');
    if (player.role !== 'hider') throw new GameError('Seul un cacheur peut devenir Game Master.');
    if (['active', 'hiding'].includes(game.phase)) {
      const hiders = Object.values(game.players).filter((p) => p.role === 'hider');
      if (hiders.length <= 1) throw new GameError('Impossible : tu es le dernier cacheur, la partie a besoin de toi.');
    }
    player.role = 'gm';
    player.startingRole = 'gm';
    player.nextPingAt = null;
    player.effects = { ghostPings: 0, decoyNext: false };
    player.camping = emptyCamping();
    player.heightViolation = false;
    this.addEvent(game, {
      type: 'gm_claim',
      message: `${player.displayName}, ancien cacheur, devient Game Master !`,
      audience: 'all',
    });
    this.persist(game);
    this.broadcastNow(game);
    return player;
  }

  resetToLobby(game, actorId) {
    this.requireManager(game, actorId);
    if (game.phase !== 'ended') throw new GameError('La partie est encore en cours.');
    const now = clock();
    game.phase = 'lobby';
    game.prevPhase = null;
    game.startedAt = null;
    game.phaseStartedAt = null;
    game.hideEndsAt = null;
    game.activeStartedAt = null;
    game.totalPausedMs = 0;
    game.pauseStartedAt = null;
    game.pausedFromPhase = null;
    game.pings = [];
    game.boosts = [];
    game.tags = [];
    game.events = [];
    game.danger = null;
    game.duoPairs = {};
    game.duoInvites = {};
    game.nextBoostAt = null;
    game.boostSpawnCounter = 0;
    game.winner = null;
    game.endReason = null;
    game.endMessage = null;
    game.endedAt = null;
    for (const p of Object.values(game.players)) {
      if (p.role !== 'gm') p.role = ['hider', 'seeker'].includes(p.startingRole) ? p.startingRole : 'hider';
      p.startingRole = p.role;
      this.resetPlayerForRun(p);
      p.connected = (game.sockets.get(p.id)?.size || 0) > 0;
    }
    this.addEvent(game, { type: 'rematch', message: 'Le salon est rouvert pour une revanche !', audience: 'all' });
    this.persist(game);
    this.broadcastNow(game);
    return game;
  }

  // ───────────────────────────── Ticking / timers ─────────────────────────────

  tick(now = clock()) {
    for (const game of [...this.games.values()]) {
      try {
        this.tickGame(game, now);
      } catch (err) {
        console.error(`[tick] game ${game.id}:`, err);
      }
    }
    if (now - this._lastCleanupAt > 60000) {
      this._lastCleanupAt = now;
      this.cleanup(now);
    }
  }

  cleanup(now) {
    for (const game of [...this.games.values()]) {
      const connected = [...game.sockets.values()].some((s) => s.size > 0);
      if (connected) continue;
      if (game.phase === 'ended' && game.endedAt && now - game.endedAt > 60 * 60 * 1000) this.deleteGame(game);
      else if (game.phase === 'lobby' && now - game.createdAt > 12 * 60 * 60 * 1000) this.deleteGame(game);
    }
  }

  tickGame(game, now) {
    if (game.phase === 'lobby') return;

    if (game.phase === 'hiding' && game.hideEndsAt && now >= game.hideEndsAt) {
      this.beginActive(game, now);
    }

    if (game.phase === 'active') {
      // Time limit (counts hiding + active, excluding pauses).
      if (game.settings.timeLimitMin > 0) {
        const elapsed = now - game.startedAt - game.totalPausedMs;
        const limitMs = (game.settings.hideDurationSec + game.settings.timeLimitMin * 60) * 1000;
        if (elapsed >= limitMs) {
          this.endGame(game, null, { winner: 'hiders', reason: 'timeout', message: 'Temps écoulé — les cacheurs gagnent !' });
          return;
        }
      }

      // Hiders: ping schedule + anti-camping.
      const intervalMs = game.settings.pingIntervalSec * 1000;
      for (const p of Object.values(game.players)) {
        if (p.role !== 'hider') continue;
        if (p.nextPingAt == null) p.nextPingAt = now + intervalMs;

        this.checkCamping(game, p, now, !!game.settings.noCamping);

        if (now >= p.nextPingAt) {
          this.emitScheduledPing(game, p, now);
          p.nextPingAt = now + intervalMs;
        }
      }

      // Boosts.
      this.tickBoosts(game, now);

      // Tags auto-confirmation / unresolved contests.
      for (const tag of game.tags) {
        if (tag.status === 'pending' && now >= tag.expiresAt) {
          this.confirmTag(game, tag, 'auto', now);
        } else if (tag.status === 'contested' && !this.getGm(game) && now >= tag.resolveAt) {
          this.rejectTag(game, tag, 'auto_no_gm', now);
        }
      }
      this.checkAutoEnd(game, now);

      // Heartbeat proximity.
      if (now >= (game.nextProximityAt || 0)) {
        this.emitProximity(game, now);
        game.nextProximityAt = now + 1500;
      }
    }

    if (game.phase === 'paused_danger') {
      // Nothing advances while the game is paused.
    }

    if (game._dirty && now - (game._lastPersistAt || 0) > 4000) {
      this.persist(game);
      game._lastPersistAt = now;
    }
  }

  checkCamping(game, p, now, enabled) {
    if (!enabled || p.lat == null) return;
    if (p.camping.anchorLat == null || p.camping.since == null) {
      p.camping.anchorLat = p.lat;
      p.camping.anchorLng = p.lng;
      p.camping.since = now;
      return;
    }
    const s = game.settings;
    const elapsed = now - p.camping.since;
    if (!p.camping.warned && elapsed >= s.campingSeconds * 1000 * 0.7) {
      p.camping.warned = true;
      this.sendNotice(game, p.id, `Anti-camping : bouge dans ${Math.max(1, Math.ceil((s.campingSeconds * 1000 - elapsed) / 1000))} s ou ta position sera révélée !`, 'warning');
      this.addEvent(game, { type: 'camping_warning', message: `⚠️ ${p.displayName} est immobile depuis ${Math.round(elapsed / 1000)} s.`, audience: 'gm' });
      game._dirty = true;
    }
    if (!p.camping.flagged && elapsed >= s.campingSeconds * 1000) {
      p.camping.flagged = true;
      p.camping.flaggedCount += 1;
      p.camping.warned = true;
      const ping = this.createPing(game, p, { kind: 'precise', radiusMeters: 0, reason: 'camping', forcePrecise: true });
      this.addEvent(game, {
        type: 'camping',
        message: `🥾 Anti-camping : ${p.displayName} est resté immobile ${Math.round(elapsed / 1000)} s — position révélée précisément !`,
        audience: 'all',
      });
      this.sendNotice(game, p.id, 'Tu as campé : ta position vient d’être révélée précisément !', 'danger');
      game._dirty = true;
      if (ping) this.scheduleBroadcast(game);
    }
  }

  // ───────────────────────────── Pings ─────────────────────────────

  effectivePingRadius(game, player) {
    if (game.settings.pingMode === 'precise') return 0;
    return Math.max(10, Math.round(game.settings.pingRadiusMeters * player.pingShrinkFactor));
  }

  createPing(game, player, opts = {}) {
    const s = game.settings;
    const forcePrecise = opts.forcePrecise === true || opts.kind === 'precise';
    const kind = forcePrecise || s.pingMode === 'precise' ? 'precise' : 'imprecise';
    const radius = kind === 'precise' ? 0 : (opts.radiusMeters ?? this.effectivePingRadius(game, player));
    const fusedPos = player.fused?.active && player.fused.lat != null && player.fused.lng != null ? player.fused : null;
    let lat = opts.lat ?? (fusedPos ? fusedPos.lat : player.lat);
    let lng = opts.lng ?? (fusedPos ? fusedPos.lng : player.lng);
    if (lat == null || lng == null) return null;
    if (kind === 'imprecise' && opts.jitter !== false) {
      const j = jitterPoint(lat, lng, radius * 0.35);
      lat = j.lat; lng = j.lng;
    }
    const ping = {
      id: uuid(),
      playerId: player.id,
      playerName: player.displayName,
      kind,
      lat: round7(lat),
      lng: round7(lng),
      radiusMeters: radius,
      createdAt: clock(),
      reason: opts.reason || 'auto',
      note: opts.note || null,
      photoMediaId: opts.photoMediaId || null,
    };
    if (opts.decoy) ping._decoy = true;
    if (opts.kind === 'imprecise' && kind === 'imprecise' && opts.radiusMeters != null) ping.radiusMeters = radius;
    game.pings.push(ping);
    if (game.pings.length > 400) game.pings.splice(0, game.pings.length - 400);
    player.pingsSent += 1;
    player.lastPingAt = ping.createdAt;
    return ping;
  }

  publicPing(ping) {
    return {
      id: ping.id, playerId: ping.playerId, playerName: ping.playerName,
      kind: ping.kind, lat: ping.lat, lng: ping.lng, radiusMeters: ping.radiusMeters,
      createdAt: ping.createdAt, reason: ping.reason, note: ping.note || null,
      photoMediaId: ping.photoMediaId || null,
    };
  }

  emitScheduledPing(game, player, now) {
    if (player.lat == null) return null;

    if (player.effects.ghostPings > 0) {
      player.effects.ghostPings -= 1;
      player.nextPingAt = Math.max(player.nextPingAt || now, now) + game.settings.pingIntervalSec * 1000;
      this.sendNotice(game, player.id, '👻 Boost Fantôme utilisé : ton ping automatique a été annulé.', 'success');
      this.addEvent(game, { type: 'boost_effect', message: `👻 Le boost Fantôme de ${player.displayName} a masqué son ping automatique.`, audience: 'gm' });
      game._dirty = true;
      this.scheduleBroadcast(game);
      return null;
    }

    if (player.effects.decoyNext) {
      player.effects.decoyNext = false;
      const area = game.settings.playArea;
      const decoyPos = clampToArea(
        randomPointInArea({
          centerLat: player.lat, centerLng: player.lng,
          radiusMeters: Math.min(Math.max(area.radiusMeters * 0.35, 80), 400),
        }, 1),
        area, 0.92,
      );
      // Make sure the decoy is far enough from the real position to be useful.
      let pos = decoyPos;
      if (haversine(player.lat, player.lng, pos.lat, pos.lng) < 60) {
        const alt = clampToArea(destination(player.lat, player.lng, Math.random() * 360, Math.min(180, area.radiusMeters * 0.4)), area, 0.92);
        pos = alt;
      }
      const ping = this.createPing(game, player, { kind: 'imprecise', lat: pos.lat, lng: pos.lng, reason: 'auto', jitter: false, decoy: true });
      // Decoys mimic the current ping mode (precise or imprecise) to stay believable.
      if (game.settings.pingMode === 'precise') {
        ping.kind = 'precise';
        ping.radiusMeters = 0;
      } else {
        ping.radiusMeters = this.effectivePingRadius(game, player);
        ping.kind = 'imprecise';
      }
      this.sendNotice(game, player.id, '🎭 Boost Leurre utilisé : ton prochain ping était une fausse piste.', 'success');
      this.addEvent(game, { type: 'boost_effect', message: `🎭 Leurre : le ping de ${player.displayName} était une fausse piste.`, audience: 'gm' });
      game._dirty = true;
      this.scheduleBroadcast(game);
      return ping;
    }

    const reason = player.pingShrinkFactor < 0.999 && game.settings.loopShrink ? 'loop' : 'auto';
    const ping = this.createPing(game, player, { reason });
    this.scheduleBroadcast(game);
    return ping;
  }

  manualPing(game, userId, payload = {}, now = clock()) {
    if (game.phase !== 'active') {
      if (game.phase === 'hiding') throw new GameError("Les pings commencent quand la chasse est ouverte.");
      if (game.phase === 'paused_danger') throw new GameError('Partie en pause : les pings sont suspendus.');
      throw new GameError("Les pings ne sont pas disponibles dans cette phase.");
    }
    const player = this.requirePlayer(game, userId);
    if (player.role !== 'hider') throw new GameError('Seuls les cacheurs envoient des pings.');
    if (now - (player.lastManualPingAt || 0) < 4000) {
      const wait = Math.ceil((4000 - (now - player.lastManualPingAt)) / 1000);
      throw new GameError(`Ping manuel en recharge : attends ${wait} s.`);
    }
    if (isLat(payload.lat) && isLng(payload.lng)) {
      this.updateLocationInternal(game, player, payload, now, { fromManualPing: true });
    }
    if (player.lat == null) throw new GameError('Position inconnue : active la localisation pour envoyer un ping.');

    let media = null;
    if (payload.photoMediaId) {
      media = this.db.prepare('SELECT * FROM media WHERE id = ? AND game_id = ? AND user_id = ?').get(String(payload.photoMediaId), game.id, userId);
      if (!media || media.kind !== 'photo') throw new GameError('Photo introuvable ou invalide.');
    }
    const note = cleanText(payload.note || '', 200) || null;
    if (!media && !note) throw new GameError('Ajoute une note ou une photo à ton ping.');

    player.lastManualPingAt = now;
    const ping = this.createPing(game, player, {
      reason: media ? 'photo' : 'manual',
      note,
      photoMediaId: media ? media.id : null,
    });
    if (media) {
      this.db.prepare('UPDATE media SET ping_id = ? WHERE id = ?').run(ping.id, media.id);
    }
    this.persist(game);
    this.broadcastNow(game);
    return this.publicPing(ping);
  }

  forcePing(game, actorId, targetUserId = null) {
    this.requireManager(game, actorId);
    if (game.phase !== 'active') throw new GameError('Les pings forcés ne sont disponibles que pendant la chasse.');
    const targets = targetUserId
      ? [this.requirePlayer(game, targetUserId)]
      : Object.values(game.players).filter((p) => p.role === 'hider');
    const done = [];
    for (const p of targets) {
      if (p.role !== 'hider') throw new GameError('La cible doit être un cacheur.');
      if (p.lat == null) continue;
      const ping = this.createPing(game, p, { reason: 'forced' });
      if (ping) done.push(this.publicPing(ping));
    }
    if (!done.length) throw new GameError('Aucun cacheur localisé à pingler.');
    this.addEvent(game, {
      type: 'force_ping',
      message: `📡 Le GM force un ping${done.length > 1 ? ' général' : ''}.`,
      audience: 'all',
    });
    this.persist(game);
    this.broadcastNow(game);
    return done;
  }

  // ───────────────────────────── Location ─────────────────────────────

  updateLocation(game, userId, loc = {}, now = clock()) {
    const player = this.requirePlayer(game, userId);
    return this.updateLocationInternal(game, player, loc, now, {});
  }

  updateLocationInternal(game, player, loc, now, { fromManualPing = false } = {}) {
    if (!isLat(loc.lat) || !isLng(loc.lng)) throw new GameError('Coordonnées GPS invalides.');
    const lat = round7(loc.lat);
    const lng = round7(loc.lng);
    const prev = player.lat != null ? { lat: player.lat, lng: player.lng } : null;
    player.lat = lat;
    player.lng = lng;
    player.accuracy = isFiniteNumber(loc.accuracy) ? round2(clamp(loc.accuracy, 0, 5000)) : null;
    player.altitude = isFiniteNumber(loc.altitude) ? round2(clamp(loc.altitude, -1000, 10000)) : null;
    player.heading = isFiniteNumber(loc.heading) ? round2(((loc.heading % 360) + 360) % 360) : null;
    player.speed = isFiniteNumber(loc.speed) ? round2(clamp(loc.speed, 0, 200)) : null;
    player.updatedAt = now;
    game._dirty = true;

    this.syncBoundary(game, player);
    this.updateFusion(game, player);
    const duoPartnerId = game.duoPairs?.[player.id];
    if (duoPartnerId && game.players[duoPartnerId]) this.updateFusion(game, game.players[duoPartnerId]);

    if (['hiding', 'active'].includes(game.phase) && !fromManualPing) {
      // Distance stat + trail sampling.
      if (prev) {
        const d = haversine(prev.lat, prev.lng, lat, lng);
        if (d > 0.5) player.trailDistanceMeters += d;
      }
      this.sampleTrail(game, player, now);
    }

    if (game.phase === 'active' && player.role === 'hider') {
      this.applyHeightRule(game, player, now);
      this.applyLoopRule(game, player, now, prev);
      this.applyCampingMovement(game, player, now);
      this.collectBoostsFor(game, player, now);
    } else if (game.phase === 'hiding' && player.role === 'hider') {
      this.applyHeightRule(game, player, now);
    } else if (game.phase === 'active' && player.role === 'seeker') {
      this.collectBoostsFor(game, player, now);
    }

    if (!fromManualPing) this.scheduleBroadcast(game);
    return player;
  }

  sampleTrail(game, player, now) {
    const last = player.trail[player.trail.length - 1];
    if (!last) {
      player.trail.push({ lat: player.lat, lng: player.lng, t: now });
      player.lastTrailAt = now;
      return;
    }
    const d = haversine(last.lat, last.lng, player.lat, player.lng);
    if (d >= 5 || now - player.lastTrailAt >= 5000) {
      // Avoid dense duplicates when stationary.
      if (d < 0.8 && player.trail.length > 1) return;
      player.trail.push({ lat: player.lat, lng: player.lng, t: now });
      player.lastTrailAt = now;
      if (player.trail.length > 4000) player.trail.splice(1, player.trail.length - 4000);
    }
  }

  applyHeightRule(game, player, now) {
    const s = game.settings;
    if (!s.heightLimitEnabled || player.altitude == null) {
      if (s.heightLimitEnabled === false) player.heightViolation = false;
      return;
    }
    const rel = player.altitude - s.referenceAltitudeMeters;
    const violating = rel > s.maxHeightMeters;
    if (!violating) {
      player.heightViolation = false;
      return;
    }
    const wasViolation = player.heightViolation;
    player.heightViolation = true;
    if (!wasViolation) {
      this.addEvent(game, {
        type: 'height',
        message: `🪜 ${player.displayName} dépasse la hauteur max (${Math.round(rel)} m > ${s.maxHeightMeters} m).`,
        audience: 'gm',
      });
      this.sendNotice(game, player.id, `Hauteur max dépassée (${Math.round(rel)} m > ${s.maxHeightMeters} m) : descends ou ta position sera révélée !`, 'warning');
    }
    if (game.phase === 'active' && now >= (player.heightCooldownUntil || 0)) {
      player.heightCooldownUntil = now + 15000;
      this.createPing(game, player, { kind: 'precise', radiusMeters: 0, reason: 'height', forcePrecise: true });
      this.addEvent(game, {
        type: 'height_ping',
        message: `🪜 ${player.displayName} ne respecte pas la limite de hauteur : position révélée précisément !`,
        audience: 'all',
      });
      this.scheduleBroadcast(game);
    }
  }

  applyLoopRule(game, player, now, prev) {
    const s = game.settings;
    if (!s.loopShrink) return;
    const loop = player.loop;
    if (prev && haversine(prev.lat, prev.lng, player.lat, player.lng) < 1.2) {
      // Still sample occasionally for the circular path length; tiny moves count too.
    }
    loop.recent.push({ lat: player.lat, lng: player.lng, t: now });
    const windowMs = s.loopWindowSec * 1000;
    while (loop.recent.length && now - loop.recent[0].t > windowMs) loop.recent.shift();
    if (loop.recent.length > 600) loop.recent.splice(0, loop.recent.length - 600);
    if (now < (loop.cooldownUntil || 0)) return;
    if (loop.recent.length < 8) return;
    const first = loop.recent[0];
    const last = loop.recent[loop.recent.length - 1];
    const span = last.t - first.t;
    if (span < windowMs * 0.6) return;
    let path = 0;
    for (let i = 1; i < loop.recent.length; i++) {
      path += haversine(loop.recent[i - 1].lat, loop.recent[i - 1].lng, loop.recent[i].lat, loop.recent[i].lng);
    }
    if (path < s.loopRadiusMeters * 5) return;
    const c = centroid(loop.recent);
    let maxFromCenter = 0;
    for (const pt of loop.recent) maxFromCenter = Math.max(maxFromCenter, haversine(c.lat, c.lng, pt.lat, pt.lng));
    const net = haversine(first.lat, first.lng, last.lat, last.lng);
    if (maxFromCenter > s.loopRadiusMeters) return;
    if (net > s.loopRadiusMeters * 0.75) return;

    const before = player.pingShrinkFactor;
    player.pingShrinkFactor = Math.max(0.15, Math.round(before * 0.65 * 1000) / 1000);
    loop.cooldownUntil = now + Math.max(15000, s.loopWindowSec * 500);
    loop.recent = [{ lat: player.lat, lng: player.lng, t: now }];
    const newRadius = Math.max(10, Math.round(s.pingRadiusMeters * player.pingShrinkFactor));
    this.addEvent(game, {
      type: 'loop',
      message: `🌀 Boucle détectée : ${player.displayName} tourne en rond, son ping se rétrécit (${newRadius} m${s.pingMode === 'precise' ? ', précis' : ''}).`,
      audience: 'all',
    });
    this.sendNotice(game, player.id, `🌀 Tu tournes en rond : ton prochain ping est plus précis (rayon ${newRadius} m).`, 'warning');
    game._dirty = true;
  }

  applyCampingMovement(game, player, now) {
    const s = game.settings;
    if (!s.noCamping) return;
    const c = player.camping;
    if (c.anchorLat == null) {
      c.anchorLat = player.lat; c.anchorLng = player.lng; c.since = now; c.warned = false; c.flagged = false;
      return;
    }
    const d = haversine(c.anchorLat, c.anchorLng, player.lat, player.lng);
    if (d > s.campingRadiusMeters) {
      c.anchorLat = player.lat; c.anchorLng = player.lng; c.since = now; c.warned = false; c.flagged = false;
    }
  }

  // ───────────────────────────── Boosts ─────────────────────────────

  tickBoosts(game, now) {
    const s = game.settings;
    if (s.boostsEnabled && game.nextBoostAt != null && now >= game.nextBoostAt) {
      this.spawnBoost(game, null, now);
      game.nextBoostAt = now + s.boostIntervalSec * 1000;
    }
    // Prune old boosts.
    game.boosts = game.boosts.filter((b) => {
      if (b.collectedBy) return now - (b.collectedAt || 0) < 15000;
      return now < b.expiresAt + 10000;
    });
  }

  spawnBoost(game, actorId, targetRole = null, forcedKind = null, now = clock()) {
    if (actorId) {
      this.requireManager(game, actorId);
      if (game.phase !== 'active') throw new GameError('Les boosts apparaissent pendant la chasse.');
    }
    if (game.phase !== 'active') throw new GameError('Les boosts ne peuvent apparaître que pendant la chasse.');
    const s = game.settings;
    let role = targetRole === 'hider' || targetRole === 'seeker' ? targetRole : null;
    if (!role) {
      role = game.boostSpawnCounter % 2 === 0 ? 'hider' : 'seeker';
      game.boostSpawnCounter += 1;
    }
    const allowed = BOOSTS_BY_ROLE[role];
    const kind = forcedKind && allowed.includes(forcedKind) ? forcedKind : allowed[Math.floor(Math.random() * allowed.length)];
    const activeCount = game.boosts.filter((b) => !b.collectedBy && b.expiresAt > now).length;
    if (!actorId && activeCount >= s.maxBoosts) return null;
    if (actorId && activeCount >= s.maxBoosts + 5) throw new GameError('Trop de boosts actifs sur la carte.');
    const pos = randomPointInArea(s.playArea, 0.9);
    const boost = {
      id: uuid(), kind, targetRole: role, lat: pos.lat, lng: pos.lng,
      spawnedAt: now, expiresAt: now + s.boostTtlSec * 1000, collectedBy: null, collectedAt: null,
    };
    game.boosts.push(boost);
    if (actorId) {
      this.addEvent(game, { type: 'boost_spawn', message: `🎁 Le GM a fait apparaître un boost ${BOOSTS[kind].label} (${ROLE_LABELS[role]}).`, audience: 'all' });
      this.persist(game);
      this.broadcastNow(game);
    } else {
      this.scheduleBroadcast(game);
    }
    return boost;
  }

  collectBoostsFor(game, player, now) {
    if (!['hider', 'seeker'].includes(player.role) || player.lat == null) return;
    const candidates = game.boosts.filter((b) => !b.collectedBy && b.expiresAt > now && b.targetRole === player.role);
    for (const boost of candidates) {
      if (haversine(player.lat, player.lng, boost.lat, boost.lng) > BOOST_COLLECT_RADIUS_METERS) continue;
      this.collectBoost(game, player, boost, now);
    }
  }

  collectBoost(game, player, boost, now) {
    boost.collectedBy = player.id;
    boost.collectedAt = now;
    player.boostsCollected += 1;
    const meta = BOOSTS[boost.kind];
    const audience = boost.targetRole === 'hider' ? 'hiders' : 'all';
    this.addEvent(game, {
      type: 'boost_collect',
      message: `🎁 ${player.displayName} (${ROLE_LABELS[player.role]}) a ramassé le boost ${meta.icon} ${meta.label}.`,
      audience,
    });

    if (boost.kind === 'radar') {
      const targets = Object.values(game.players).filter((p) => p.role === 'hider' && p.lat != null);
      for (const h of targets) {
        this.createPing(game, h, { kind: 'imprecise', radiusMeters: game.settings.pingRadiusMeters, reason: 'radar' });
      }
      this.addEvent(game, { type: 'boost_radar', message: `📡 Radar déclenché par ${player.displayName} : scan de tous les cacheurs !`, audience: 'all' });
      this.sendNotice(game, player.id, '📡 Radar : tous les cacheurs ont été scannés (pings imprécis).', 'success');
    } else if (boost.kind === 'lock') {
      let best = null; let bestD = Infinity;
      for (const h of Object.values(game.players)) {
        if (h.role !== 'hider' || h.lat == null) continue;
        const d = haversine(player.lat, player.lng, h.lat, h.lng);
        if (d < bestD) { bestD = d; best = h; }
      }
      if (best) {
        this.createPing(game, best, { kind: 'precise', radiusMeters: 0, reason: 'lock', forcePrecise: true });
        this.addEvent(game, { type: 'boost_lock', message: `🎯 Verrou utilisé par ${player.displayName} : un cacheur est révélé précisément !`, audience: 'all' });
        this.sendNotice(game, player.id, `🎯 Verrou : ${best.displayName} est révélé précisément.`, 'success');
      } else {
        this.sendNotice(game, player.id, '🎯 Verrou : aucun cacheur localisé.', 'info');
      }
    } else if (boost.kind === 'ghost') {
      player.effects.ghostPings += 1;
      this.sendNotice(game, player.id, '👻 Fantôme : ton prochain ping automatique sera annulé.', 'success');
    } else if (boost.kind === 'decoy') {
      player.effects.decoyNext = true;
      this.sendNotice(game, player.id, '🎭 Leurre : ton prochain ping automatique sera une fausse piste.', 'success');
    }
    game._dirty = true;
  }

  // ───────────────────────────── Tags ─────────────────────────────

  convertToSeeker(game, player, now) {
    player.role = 'seeker';
    player.nextPingAt = null;
    player.effects = { ghostPings: 0, decoyNext: false };
    player.camping = emptyCamping();
    player.loop = { recent: [], cooldownUntil: 0 };
    player.heightViolation = false;
    player.pingShrinkFactor = 1;
  }

  revertToHider(game, player, now) {
    player.role = 'hider';
    player.effects = { ghostPings: 0, decoyNext: false };
    player.camping = emptyCamping();
    player.loop = { recent: [], cooldownUntil: 0 };
    player.nextPingAt = now + game.settings.pingIntervalSec * 1000;
    if (player.lat != null) {
      player.camping.anchorLat = player.lat; player.camping.anchorLng = player.lng; player.camping.since = now;
    }
  }

  attemptTag(game, seekerId, targetId, now = clock()) {
    if (game.phase !== 'active') throw new GameError('On ne peut toucher un cacheur que pendant la chasse.');
    if (!game.settings.seekerTaggingEnabled) throw new GameError('Le tag est désactivé dans les réglages.');
    const seeker = this.requirePlayer(game, seekerId);
    if (seeker.role !== 'seeker') throw new GameError('Seul un chasseur peut toucher un cacheur.');
    const target = game.players[targetId];
    if (!target) throw new GameError('Cible introuvable.');
    if (target.role !== 'hider') throw new GameError(`${target.displayName} n'est pas (ou plus) un cacheur.`);
    if (seeker.lat == null) throw new GameError('Ta position est inconnue : active la localisation.');
    if (target.lat == null) throw new GameError(`La position de ${target.displayName} est inconnue pour le moment.`);
    if (now - (target.updatedAt || 0) > 120000) throw new GameError(`La position de ${target.displayName} n'est plus à jour.`);
    const distance = haversine(seeker.lat, seeker.lng, target.lat, target.lng);
    const maxDist = game.settings.tagRadiusMeters;
    if (distance > maxDist) {
      throw new GameError(`Trop loin pour toucher ${target.displayName} : ${Math.round(distance)} m (max ${maxDist} m).`);
    }

    const windowMs = game.settings.contestWindowSec * 1000;
    const tag = {
      id: uuid(), gameId: game.id,
      seekerId, seekerName: seeker.displayName,
      targetId, targetName: target.displayName,
      lat: target.lat, lng: target.lng, distance: Math.round(distance),
      createdAt: now, status: 'pending',
      expiresAt: now + windowMs, contestReason: null, contestedAt: null, resolveAt: null,
      resolvedAt: null, resolvedBy: null,
    };
    game.tags.push(tag);
    if (game.tags.length > 80) game.tags.splice(0, game.tags.length - 80);
    seeker.tagsMade += 1;
    target.activeTagId = tag.id;
    this.convertToSeeker(game, target, now);
    this.addEvent(game, {
      type: 'tag',
      message: `🏷️ ${seeker.displayName} a touché ${target.displayName} ! ${target.displayName} devient chasseur (contestation possible ${Math.round(windowMs / 1000)} s).`,
      audience: 'all',
    });
    this.sendNotice(game, targetId, `🏷️ ${seeker.displayName} pense t'avoir touché ! Tu es chasseur. Tu peux contester si c'est une erreur.`, 'warning');
    this.sendNotice(game, seekerId, `🏷️ Tag envoyé sur ${target.displayName}. Il/elle peut contester.`, 'success');
    this.persist(game);
    this.broadcastNow(game);
    return tag;
  }

  confirmTag(game, tag, mode, now) {
    if (tag.status !== 'pending') return;
    tag.status = 'confirmed';
    tag.resolvedAt = now;
    tag.resolvedBy = mode;
    const target = game.players[tag.targetId];
    if (target && target.activeTagId === tag.id) target.activeTagId = null;
    this.addEvent(game, {
      type: 'tag_confirmed',
      message: `✅ Tag confirmé : ${tag.targetName} reste chasseur.`,
      audience: 'all',
    });
    game._dirty = true;
    this.scheduleBroadcast(game);
  }

  acceptTag(game, userId, tagId, now = clock()) {
    const tag = game.tags.find((t) => t.id === tagId);
    if (!tag) throw new GameError('Tag introuvable.');
    if (tag.targetId !== userId) throw new GameError("Ce tag ne te concerne pas.");
    if (tag.status !== 'pending') throw new GameError('Ce tag a déjà été traité.');
    tag.status = 'confirmed';
    tag.resolvedAt = now;
    tag.resolvedBy = 'target';
    const target = game.players[userId];
    if (target && target.activeTagId === tagId) target.activeTagId = null;
    this.addEvent(game, { type: 'tag_accepted', message: `✅ ${tag.targetName} accepte le tag de ${tag.seekerName}.`, audience: 'all' });
    game._dirty = false;
    this.persist(game);
    this.broadcastNow(game);
    this.checkAutoEnd(game, now);
    return tag;
  }

  contestTag(game, userId, tagId, reason = '', now = clock()) {
    const tag = game.tags.find((t) => t.id === tagId);
    if (!tag) throw new GameError('Tag introuvable.');
    if (tag.targetId !== userId) throw new GameError("Ce tag ne te concerne pas.");
    if (tag.status !== 'pending') throw new GameError('Ce tag a déjà été traité.');
    tag.status = 'contested';
    tag.contestReason = cleanText(reason, 200) || null;
    tag.contestedAt = now;
    tag.resolveAt = now + 30000;
    // Provisionally reinstate the player as hider pending GM decision.
    const target = game.players[userId];
    if (target) {
      this.revertToHider(game, target, now);
      target.activeTagId = tag.id;
    }
    this.addEvent(game, {
      type: 'tag_contested',
      message: `⚖️ ${tag.targetName} conteste le tag de ${tag.seekerName} et redevient cacheur en attendant la décision du GM.`,
      audience: 'all',
    });
    this.sendNotice(game, tag.seekerId, `⚖️ ${tag.targetName} conteste ton tag. Décision du GM en attente.`, 'warning');
    this.sendNotice(game, userId, '⚖️ Contestation enregistrée : tu redevines cacheur en attendant le GM.', 'info');
    this.persist(game);
    this.broadcastNow(game);
    return tag;
  }

  rejectTag(game, tag, mode, now, resolvedBy = null) {
    if (!['contested', 'pending'].includes(tag.status)) return;
    tag.status = 'rejected';
    tag.resolvedAt = now;
    tag.resolvedBy = resolvedBy || mode;
    const target = game.players[tag.targetId];
    if (target && target.activeTagId === tag.id) {
      if (target.role !== 'hider') this.revertToHider(game, target, now);
      target.activeTagId = null;
    }
    this.addEvent(game, {
      type: 'tag_rejected',
      message: mode === 'auto_no_gm'
        ? `⚖️ Contestation acceptée (aucun GM) : ${tag.targetName} redevient cacheur.`
        : `⚖️ Le GM refuse le tag : ${tag.targetName} redevient cacheur.`,
      audience: 'all',
    });
    game._dirty = true;
    this.scheduleBroadcast(game);
  }

  resolveTag(game, actorId, tagId, uphold, now = clock()) {
    this.requireManager(game, actorId);
    const tag = game.tags.find((t) => t.id === tagId);
    if (!tag) throw new GameError('Tag introuvable.');
    if (tag.status !== 'contested') throw new GameError("Ce tag n'est pas en contestation.");
    const target = game.players[tag.targetId];
    if (uphold) {
      tag.status = 'upheld';
      tag.resolvedAt = now;
      tag.resolvedBy = actorId;
      if (target) {
        if (target.role === 'hider') this.convertToSeeker(game, target, now);
        if (target.activeTagId === tag.id) target.activeTagId = null;
      }
      this.addEvent(game, {
        type: 'tag_upheld',
        message: `⚖️ Le GM valide le tag : ${tag.targetName} reste chasseur.`,
        audience: 'all',
      });
      this.sendNotice(game, tag.seekerId, `⚖️ Le GM valide ton tag sur ${tag.targetName}.`, 'success');
      this.sendNotice(game, tag.targetId, `⚖️ Le GM valide le tag : tu restes chasseur.`, 'warning');
    } else {
      tag.status = 'contested';
      // Reject via shared helper (handles reinstatement and event text).
      tag.status = 'contested';
      this.rejectTag(game, tag, 'gm', now, actorId);
      this.sendNotice(game, tag.seekerId, `⚖️ Le GM refuse ton tag sur ${tag.targetName}.`, 'warning');
      this.sendNotice(game, tag.targetId, `⚖️ Le GM refuse le tag : tu restes cacheur.`, 'success');
    }
    game._dirty = true;
    this.checkAutoEnd(game, now);
    this.persist(game);
    this.broadcastNow(game);
    return tag;
  }

  checkAutoEnd(game, now = clock()) {
    if (game.phase !== 'active') return false;
    const hiders = Object.values(game.players).filter((p) => p.role === 'hider');
    if (hiders.length > 0) return false;
    const open = game.tags.some((t) => t.status === 'pending' || t.status === 'contested');
    if (open) return false;
    this.endGame(game, null, {
      winner: 'seekers', reason: 'all_tagged',
      message: 'Tous les cacheurs ont été touchés — les chasseurs gagnent !',
    }, now);
    return true;
  }

  // ───────────────────────────── Danger / pause ─────────────────────────────

  triggerDanger(game, userId, payload = {}, now = clock()) {
    if (!['hiding', 'active'].includes(game.phase)) {
      if (game.phase === 'paused_danger') throw new GameError('Le jeu est déjà en pause.');
      throw new GameError("Le bouton d'urgence n'est disponible que pendant une partie en cours.");
    }
    const player = this.requirePlayer(game, userId);
    const type = ['danger', 'injury', 'gm_pause'].includes(payload.type) ? payload.type : 'danger';
    if (type === 'gm_pause') this.requireManager(game, userId);
    const message = cleanText(payload.message || '', 240);

    if (isLat(payload.lat) && isLng(payload.lng)) {
      // Update reporter position before computing the rendezvous point.
      this.updateLocationInternal(game, player, { lat: payload.lat, lng: payload.lng, accuracy: payload.accuracy }, now, {});
    }

    game.prevPhase = game.phase;
    game.pausedFromPhase = game.phase;
    game.phase = 'paused_danger';
    game.phaseStartedAt = now;
    game.pauseStartedAt = now;

    const located = Object.values(game.players).filter((p) => p.connected && p.lat != null);
    const fallback = Object.values(game.players).filter((p) => p.lat != null);
    const points = (located.length ? located : fallback).map((p) => ({ lat: p.lat, lng: p.lng }));
    let rendezvous = centroid(points);
    if (!rendezvous) rendezvous = { lat: game.settings.hub.lat, lng: game.settings.hub.lng };
    rendezvous = clampToArea(rendezvous, game.settings.playArea, 0.92);

    const labels = {
      danger: `⚠️ Alerte danger signalée par ${player.displayName}`,
      injury: `🩹 ${player.displayName} signale une blessure`,
      gm_pause: `⏸️ Le GM met la partie en pause`,
    };
    const danger = {
      id: uuid(), type, message,
      byUserId: player.id, byName: player.displayName,
      createdAt: now,
      lat: player.lat ?? null, lng: player.lng ?? null,
      rendezvous, active: true,
      videoRequested: game.settings.emergencyVideo !== false,
    };
    game.danger = danger;
    this.addEvent(game, {
      type: `danger_${type}`,
      message: `${labels[type]}${message ? ` : ${message}` : ''}. Jeu en pause — positions révélées, rendez-vous au point de rassemblement.`,
      audience: 'all',
    });
    this.persist(game);
    this.broadcastNow(game);
    this.emitToGame(game.id, 'emergency:video-request', {
      dangerId: danger.id, type, videoRequested: danger.videoRequested, byName: player.displayName,
    });
    return danger;
  }

  resumeDanger(game, actorId, now = clock()) {
    this.requireManager(game, actorId);
    if (game.phase !== 'paused_danger' || !game.danger) throw new GameError("La partie n'est pas en pause.");
    const pauseDuration = Math.max(0, now - (game.pauseStartedAt || now));
    game.totalPausedMs += pauseDuration;

    for (const p of Object.values(game.players)) {
      if (p.nextPingAt != null) p.nextPingAt += pauseDuration;
      if (p.camping.since != null) p.camping.since += pauseDuration;
      if (p.heightCooldownUntil) p.heightCooldownUntil += pauseDuration;
      if (p.loop?.recent?.length) {
        for (const pt of p.loop.recent) pt.t += pauseDuration;
        if (p.loop.cooldownUntil) p.loop.cooldownUntil += pauseDuration;
      }
      if (p.role === 'hider') {
        p.camping = emptyCamping();
        if (p.lat != null) { p.camping.anchorLat = p.lat; p.camping.anchorLng = p.lng; p.camping.since = now; }
        if (p.nextPingAt == null) p.nextPingAt = now + game.settings.pingIntervalSec * 1000;
      }
    }
    for (const b of game.boosts) {
      if (!b.collectedBy) { b.spawnedAt += pauseDuration; b.expiresAt += pauseDuration; }
    }
    if (game.nextBoostAt != null) game.nextBoostAt += pauseDuration;
    if (game.hideEndsAt != null) game.hideEndsAt += pauseDuration;
    for (const tag of game.tags) {
      if (tag.status === 'pending') tag.expiresAt += pauseDuration;
      if (tag.status === 'contested' && tag.resolveAt) tag.resolveAt += pauseDuration;
    }

    const prev = game.pausedFromPhase || game.prevPhase || 'active';
    game.phase = prev;
    game.prevPhase = null;
    game.pausedFromPhase = null;
    game.pauseStartedAt = null;
    game.phaseStartedAt = now;
    game.danger = null;
    const pausedBy = this.requirePlayer(game, actorId).displayName;
    this.addEvent(game, { type: 'danger_resume', message: `▶️ ${pausedBy} reprend la partie. La chasse continue !`, audience: 'all' });
    this.persist(game);
    this.broadcastNow(game);
    this.emitToGame(game.id, 'emergency:end', {});
    return game;
  }

  // ───────────────────────────── End / history ─────────────────────────────

  endGame(game, actorId, opts = {}, now = clock()) {
    if (game.phase === 'ended') return game;
    if (actorId) {
      this.requireManager(game, actorId);
    } else if (opts.auto !== false && !['all_tagged', 'timeout'].includes(opts.reason)) {
      throw new GameError('Action réservée au GM.');
    }
    if (game.phase === 'paused_danger' && game.pauseStartedAt) {
      game.totalPausedMs += Math.max(0, now - game.pauseStartedAt);
    }
    game.endedAt = now;
    game.phase = 'ended';
    game.prevPhase = null;
    game.pausedFromPhase = null;
    game.pauseStartedAt = null;
    game.danger = null;
    game.winner = ['seekers', 'hiders', 'draw'].includes(opts.winner) ? opts.winner : 'draw';
    game.endReason = opts.reason || 'gm_end';
    const defaultMessages = {
      all_tagged: 'Tous les cacheurs ont été touchés — les chasseurs gagnent !',
      timeout: 'Temps écoulé — les cacheurs gagnent !',
      gm_end: 'Partie terminée par le GM.',
      danger_stop: 'Partie arrêtée pour raisons de sécurité.',
    };
    game.endMessage = cleanText(opts.message, 300) || defaultMessages[game.endReason] || defaultMessages.gm_end;
    const winnerLabel = game.winner === 'seekers' ? 'les chasseurs' : game.winner === 'hiders' ? 'les cacheurs' : 'égalité';
    this.addEvent(game, { type: 'game_end', message: `🏁 Partie terminée — ${game.endMessage} (${winnerLabel}).`, audience: 'all' });
    game._dirty = false;
    this.persist(game);
    this.broadcastNow(game);
    this.emitToGame(game.id, 'emergency:end', {});
    return game;
  }

  elapsedMs(game) {
    if (!game.startedAt) return 0;
    const end = game.endedAt || clock();
    const pausedNow = game.phase === 'paused_danger' && game.pauseStartedAt ? end - game.pauseStartedAt : 0;
    return Math.max(0, end - game.startedAt - (game.totalPausedMs || 0) - pausedNow);
  }

  summarizeForHistory(game, viewerId) {
    const players = Object.values(game.players).map((p) => ({
      id: p.id, displayName: p.displayName, username: p.username, emoji: p.emoji, color: p.color,
      avatarUrl: p.avatarUrl || null, gravatarHash: p.gravatarHash || null,
      role: p.role, startingRole: p.startingRole,
      trail: p.trail || [], trailDistanceMeters: Math.round(p.trailDistanceMeters || 0),
      stats: { pingsSent: p.pingsSent || 0, tagsMade: p.tagsMade || 0, boostsCollected: p.boostsCollected || 0 },
    }));
    const viewer = game.players[viewerId];
    return {
      id: game.id, code: game.code, name: game.name,
      createdAt: game.createdAt, endedAt: game.endedAt, durationMs: this.elapsedMs(game),
      winner: game.winner, endReason: game.endReason, endMessage: game.endMessage,
      settings: settingsSummary(game.settings),
      playerCount: players.length,
      me: viewer ? { role: viewer.role, startingRole: viewer.startingRole, stats: { pingsSent: viewer.pingsSent || 0, tagsMade: viewer.tagsMade || 0, boostsCollected: viewer.boostsCollected || 0 } } : null,
      players,
      pings: (game.pings || []).filter((p) => !p._decoy).map((p) => this.publicPing(p)),
      tags: game.tags || [],
      events: (game.events || []).slice(-40),
      route: {
        hub: game.settings.hub, playArea: game.settings.playArea,
        meetingPoint: game.settings.meetingPoint,
      },
      pingsCount: (game.pings || []).filter((p) => !p._decoy).length,
    };
  }

  listHistoryForUser(userId) {
    const results = [];
    const seen = new Set();
    // In-memory ended games first (most recent state), then DB rows.
    for (const game of this.games.values()) {
      if (game.phase !== 'ended' || !game.players[userId]) continue;
      seen.add(game.id);
      results.push(this.summarizeForHistory(game, userId));
    }
    for (const row of this._stmtEnded.all()) {
      if (seen.has(row.id)) continue;
      try {
        const game = JSON.parse(row.state_json);
        if (!game.players?.[userId]) continue;
        results.push(this.summarizeForHistory(game, userId));
      } catch { /* ignore corrupted row */ }
    }
    results.sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0));
    return results.slice(0, 60);
  }

  getHistoryForUser(userId, gameId) {
    const live = this.games.get(gameId);
    if (live && live.players[userId] && live.phase === 'ended') return this.summarizeForHistory(live, userId);
    const row = this._stmtGame.get(gameId);
    if (!row || row.ended_at == null) return null;
    try {
      const game = JSON.parse(row.state_json);
      if (!game.players?.[userId]) return null;
      if (game.phase !== 'ended' && row.ended_at == null) return null;
      return this.summarizeForHistory(game, userId);
    } catch { return null; }
  }

  // ───────────────────────────── Chat / taunts ─────────────────────────────

  canAccessChannel(game, player, channel) {
    if (!CHANNELS.includes(channel)) return false;
    return this.accessChannels(game, player).includes(channel);
  }

  sendChat(game, userId, channel, text, now = clock()) {
    const player = this.requirePlayer(game, userId);
    if (!this.canAccessChannel(game, player, channel)) throw new GameError("Tu n'as pas accès à ce salon de discussion.");
    const clean = cleanText(text, 500);
    if (!clean) throw new GameError('Message vide.');
    const msg = {
      id: uuid(), gameId: game.id, channel, userId,
      displayName: player.displayName, emoji: player.emoji, color: player.color, role: player.role,
      avatarUrl: player.avatarUrl || null, gravatarHash: player.gravatarHash || null,
      text: clean, createdAt: now,
    };
    this.db.prepare(`INSERT INTO game_messages (id, game_id, channel, user_id, display_name, role, text, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(msg.id, game.id, channel, userId, msg.displayName, msg.role, clean, now);
    for (const [memberId, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0) continue;
      const member = game.players[memberId];
      if (member && this.canAccessChannel(game, member, channel)) {
        this.sendToUser(game.id, memberId, 'chat:new', msg);
      }
    }
    return msg;
  }

  getChatHistory(game, userId, channel, limit = 150) {
    const player = this.requirePlayer(game, userId);
    if (!CHANNELS.includes(channel)) throw new GameError('Salon invalide.');
    if (!this.canAccessChannel(game, player, channel)) throw new GameError("Tu n'as pas accès à ce salon de discussion.");
    const rows = this.db.prepare(`SELECT * FROM game_messages WHERE game_id = ? AND channel = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(game.id, channel, limit).reverse();
    return rows.map((r) => {
      const p = game.players[r.user_id];
      return {
        id: r.id, gameId: r.game_id, channel: r.channel, userId: r.user_id,
        displayName: r.display_name, role: r.role, text: r.text, createdAt: r.created_at,
        emoji: p?.emoji || '💬', color: p?.color || '#ff5a1f',
        avatarUrl: p?.avatarUrl || null, gravatarHash: p?.gravatarHash || null,
      };
    });
  }

  sendTaunt(game, userId, emoji, now = clock()) {
    const player = this.requirePlayer(game, userId);
    if (game.phase === 'ended') throw new GameError('La partie est terminée.');
    if (!TAUNT_EMOJIS.includes(emoji)) throw new GameError('Taunt invalide.');
    if (now - (player.lastTauntAt || 0) < 2500) throw new GameError('Doucement ! Attends 2 s entre deux taunts.');
    player.lastTauntAt = now;
    const payload = {
      id: uuid(), userId, name: player.displayName, role: player.role, emoji, createdAt: now,
    };
    this.emitToGame(game.id, 'taunt:new', payload);
    return payload;
  }

  // ───────────────────────────── Voice signalling ─────────────────────────────

  voiceJoin(game, userId) {
    const player = this.requirePlayer(game, userId);
    if (!game.voiceMembers) game.voiceMembers = new Set();
    const peers = [...game.voiceMembers].filter((id) => id !== userId && game.players[id]);
    game.voiceMembers.add(userId);
    const members = [...game.voiceMembers].filter((id) => game.players[id]).map((id) => ({
      id, displayName: game.players[id].displayName, emoji: game.players[id].emoji, color: game.players[id].color, role: game.players[id].role,
      avatarUrl: game.players[id].avatarUrl || null, gravatarHash: game.players[id].gravatarHash || null,
    }));
    this.emitToGame(game.id, 'voice:peer-joined', { userId, displayName: player.displayName, emoji: player.emoji });
    this.emitToGame(game.id, 'voice:update', { members });
    return { peers: peers.map((id) => ({ id, displayName: game.players[id].displayName, emoji: game.players[id].emoji, avatarUrl: game.players[id].avatarUrl || null, gravatarHash: game.players[id].gravatarHash || null })), members };
  }

  voiceLeave(game, userId) {
    if (!game.voiceMembers?.has(userId)) return { members: this.voiceMembers(game) };
    game.voiceMembers.delete(userId);
    this.emitToGame(game.id, 'voice:peer-left', { userId });
    const members = this.voiceMembers(game);
    this.emitToGame(game.id, 'voice:update', { members });
    return { members };
  }

  voiceMembers(game) {
    return [...(game.voiceMembers || [])].filter((id) => game.players[id]).map((id) => ({
      id, displayName: game.players[id].displayName, emoji: game.players[id].emoji, color: game.players[id].color, role: game.players[id].role,
      avatarUrl: game.players[id].avatarUrl || null, gravatarHash: game.players[id].gravatarHash || null,
    }));
  }

  voiceSignal(game, fromUserId, toUserId, signal) {
    if (!game.voiceMembers?.has(fromUserId) || !game.voiceMembers?.has(toUserId)) throw new GameError('Signal vocal refusé.');
    if (fromUserId === toUserId) return;
    if (!signal || typeof signal !== 'object' || JSON.stringify(signal).length > 20000) throw new GameError('Signal vocal invalide.');
    this.sendToUser(game.id, toUserId, 'voice:signal', { from: fromUserId, signal });
  }

  // ───────────────────────────── Streaming relay ─────────────────────────────

  relayStream(game, fromUserId, event, payload = {}) {
    const player = this.requirePlayer(game, fromUserId);
    const allowedEvents = ['stream:chunk', 'stream:end'];
    if (!allowedEvents.includes(event)) return;
    const kind = payload.kind === 'emergency' ? 'emergency' : 'live';
    if (game.settings.emergencyVideo === false && kind === 'emergency') {
      // Video disabled by GM: still ignore emergency requests client-side; don't relay.
      return;
    }
    if (typeof payload.streamId !== 'string' || payload.streamId.length > 80) throw new GameError('Flux invalide.');
    const outgoing = {
      fromUserId, fromName: player.displayName, fromEmoji: player.emoji, fromColor: player.color,
      fromAvatarUrl: player.avatarUrl || null, fromGravatarHash: player.gravatarHash || null,
      streamId: payload.streamId, kind,
    };
    if (event === 'stream:chunk') {
      outgoing.seq = Number.isFinite(payload.seq) ? payload.seq : 0;
      outgoing.mime = typeof payload.mime === 'string' ? payload.mime.slice(0, 80) : 'video/webm';
      outgoing.data = payload.data;
      outgoing.ts = clock();
      if (!outgoing.data) return;
    }
    for (const [memberId, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0 || memberId === fromUserId) continue;
      if (this.canManage(game, memberId)) this.sendToUser(game.id, memberId, event, outgoing);
    }
  }

  requestVideo(game, actorId, targetUserId = null) {
    this.requireManager(game, actorId);
    if (!['active', 'hiding'].includes(game.phase)) throw new GameError('La demande de caméra n’est possible que pendant la manche.');
    const actor = this.requirePlayer(game, actorId);
    const payload = { byName: actor.displayName, targetUserId: targetUserId || null, createdAt: clock() };
    const targets = [];
    for (const p of Object.values(game.players)) {
      if (p.id === actorId || !['hider', 'seeker'].includes(p.role)) continue;
      if (targetUserId && p.id !== targetUserId) continue;
      targets.push(p);
    }
    if (!targets.length) throw new GameError('Aucun joueur à qui demander la caméra.');
    for (const p of targets) {
      this.sendToUser(game.id, p.id, 'video:requested', payload);
      this.sendNotice(game, p.id, '📹 Le GM demande à voir ta caméra en direct.', 'info');
    }
    return { requested: targets.map((p) => p.id) };
  }

  // ───────────────────────────── Serialization ─────────────────────────────

  canSeeLive(game, viewer, target, revealAll) {
    if (viewer.id === target.id) return true;
    if (this.canManage(game, viewer.id)) return true;
    if (target.role === 'gm') return true;
    if (revealAll) return true;
    if (viewer.role === 'hider' || viewer.role === 'seeker') return target.role === viewer.role;
    return false;
  }

  serializePlayerFor(game, viewer, target, revealAll) {
    const manager = this.canManage(game, viewer.id);
    const live = this.canSeeLive(game, viewer, target, revealAll);
    const base = {
      id: target.id, username: target.username, displayName: target.displayName,
      emoji: target.emoji, color: target.color,
      avatarUrl: target.avatarUrl || null, gravatarHash: target.gravatarHash || null,
      role: target.role, startingRole: target.startingRole,
      connected: !!target.connected,
      isHost: target.id === game.hostUserId,
      isManager: this.canManage(game, target.id),
      joinedAt: target.joinedAt,
      stats: {
        distanceMeters: Math.round(target.trailDistanceMeters || 0),
        pingsSent: target.pingsSent || 0, boostsCollected: target.boostsCollected || 0, tagsMade: target.tagsMade || 0,
      },
    };
    if (!live) return base;

    const out = {
      ...base,
      lat: target.lat, lng: target.lng, accuracy: target.accuracy,
      altitude: target.altitude, heading: target.heading, speed: target.speed,
      updatedAt: target.updatedAt, outsideArea: !!target.outsideArea,
      heightViolation: !!target.heightViolation,
    };
    const detailed = target.id === viewer.id || manager
      || ((viewer.role === 'hider' || viewer.role === 'seeker') && target.role === viewer.role);
    if (detailed) {
      out.pingShrinkFactor = target.pingShrinkFactor;
      out.effectivePingRadiusMeters = target.role === 'hider'
        ? Math.max(10, Math.round(game.settings.pingRadiusMeters * target.pingShrinkFactor)) : null;
      out.nextPingAt = target.nextPingAt;
      out.effects = { ...target.effects };
      out.camping = target.id === viewer.id || manager ? {
        since: target.camping.since, flagged: target.camping.flagged, flaggedCount: target.camping.flaggedCount,
      } : undefined;
    }
    // Duo GPS fusion is private: only the player themselves (and the GM) sees it.
    if (target.id === viewer.id || manager) out.fused = target.fused || null;
    return out;
  }

  eventsFor(game, viewer) {
    const manager = this.canManage(game, viewer.id);
    return (game.events || []).filter((e) => {
      if (e.audience === 'all') return true;
      if (manager) return true;
      if (e.audience === 'gm') return false;
      if (e.audience === 'seekers') return viewer.role === 'seeker';
      if (e.audience === 'hiders') return viewer.role === 'hider';
      return false;
    }).slice(-120);
  }

  serializeGame(game, viewerId) {
    const viewer = game.players[viewerId];
    if (!viewer) return null;
    const manager = this.canManage(game, viewerId);
    const revealAll = game.phase === 'ended' || game.phase === 'paused_danger';

    const players = Object.values(game.players).map((p) => this.serializePlayerFor(game, viewer, p, revealAll));

    const seeAllPings = manager || viewer.role === 'seeker' || game.phase === 'ended';
    const pings = (game.pings || [])
      .filter((p) => seeAllPings || p.playerId === viewerId)
      .map((p) => this.publicPing(p));

    const now = clock();
    const boosts = (game.boosts || [])
      .filter((b) => !b.collectedBy && b.expiresAt > now)
      .map((b) => ({
        id: b.id, kind: b.kind, label: BOOSTS[b.kind]?.label || b.kind, icon: BOOSTS[b.kind]?.icon || '🎁',
        targetRole: b.targetRole, lat: b.lat, lng: b.lng, spawnedAt: b.spawnedAt, expiresAt: b.expiresAt,
      }));

    // Trails: self, GM, same role, managers; everyone at the end.
    const trails = {};
    const canSeeTrail = (target) => {
      if (game.phase === 'ended') return true;
      if (target.id === viewerId) return true;
      if (manager) return true;
      if (target.role === 'gm') return true;
      if ((viewer.role === 'hider' || viewer.role === 'seeker') && target.role === viewer.role) return true;
      return false;
    };
    for (const target of Object.values(game.players)) {
      if (canSeeTrail(target) && target.trail?.length) trails[target.id] = target.trail;
    }

    const tagsOut = (game.tags || []).slice(-60).map((t) => ({
      id: t.id, seekerId: t.seekerId, seekerName: t.seekerName, targetId: t.targetId, targetName: t.targetName,
      lat: t.lat, lng: t.lng, distance: t.distance, createdAt: t.createdAt, status: t.status,
      expiresAt: t.expiresAt || null, contestReason: t.contestReason, contestedAt: t.contestedAt, resolveAt: t.resolveAt,
      resolvedAt: t.resolvedAt, resolvedBy: t.resolvedBy,
    }));

    const duoPartner = game.duoPairs?.[viewerId] ? game.players[game.duoPairs[viewerId]] : null;
    const me = {
      ...this.serializePlayerFor(game, viewer, viewer, revealAll),
      canManage: manager,
      channels: this.accessChannels(game, viewer),
      pingRadiusNow: viewer.role === 'hider' ? this.effectivePingRadius(game, viewer) : null,
      activeTagId: viewer.activeTagId || null,
      fused: viewer.fused || null,
      duoPartner: duoPartner ? { id: duoPartner.id, displayName: duoPartner.displayName, emoji: duoPartner.emoji } : null,
    };

    const meetingPoint = game.danger?.rendezvous || game.settings.meetingPoint || game.settings.hub;

    return {
      id: game.id, code: game.code, name: game.name, hostUserId: game.hostUserId,
      phase: game.phase, prevPhase: game.prevPhase || null,
      createdAt: game.createdAt,
      startedAt: game.startedAt, phaseStartedAt: game.phaseStartedAt,
      hideEndsAt: game.hideEndsAt, activeStartedAt: game.activeStartedAt,
      totalPausedMs: game.totalPausedMs || 0, pauseStartedAt: game.pauseStartedAt,
      serverNow: now,
      settings: structuredClone(game.settings),
      me, players, pings, boosts, trails, tags: tagsOut,
      events: this.eventsFor(game, viewer),
      danger: game.danger ? { ...game.danger } : null,
      meetingPoint,
      voiceMembers: this.voiceMembers(game),
      availableChannels: this.accessChannels(game, viewer),
      winner: game.winner, endReason: game.endReason, endMessage: game.endMessage, endedAt: game.endedAt,
      elapsedMs: this.elapsedMs(game),
    };
  }

  // ───────────────────────────── Emission ─────────────────────────────

  sendToUser(gameId, userId, event, payload) {
    this.io?.to(`guser:${gameId}:${userId}`).emit(event, payload);
  }

  emitToGame(gameId, event, payload) {
    this.io?.to(`game:${gameId}`).emit(event, payload);
  }

  broadcastNow(game) {
    if (!this.io) return;
    if (game._broadcastTimer) { clearTimeout(game._broadcastTimer); game._broadcastTimer = null; }
    game.lastBroadcastAt = clock();
    for (const [userId, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0) continue;
      if (!game.players[userId]) continue;
      const state = this.serializeGame(game, userId);
      if (state) this.sendToUser(game.id, userId, 'game:state', state);
    }
  }

  broadcastState(game) { this.broadcastNow(game); }

  scheduleBroadcast(game) {
    if (!this.io) return;
    if (game._broadcastTimer) return;
    const elapsed = clock() - (game.lastBroadcastAt || 0);
    const delay = Math.max(0, 350 - elapsed);
    game._broadcastTimer = setTimeout(() => {
      game._broadcastTimer = null;
      if (this.games.has(game.id)) this.broadcastNow(game);
    }, delay);
    game._broadcastTimer.unref?.();
  }

  emitProximity(game, now) {
    if (game.phase !== 'active') return;
    const maxM = game.settings.heartbeatMeters;
    const seekers = Object.values(game.players).filter((p) => p.role === 'seeker' && p.connected && p.lat != null);
    for (const hider of Object.values(game.players)) {
      if (hider.role !== 'hider' || !game.sockets?.get(hider.id)?.size) continue;
      let best = null;
      if (hider.lat != null) {
        for (const s of seekers) {
          const d = haversine(hider.lat, hider.lng, s.lat, s.lng);
          if (best == null || d < best) best = d;
        }
      }
      const payload = {
        meters: best == null ? null : Math.round(best),
        max: maxM,
        intensity: best == null ? 0 : round2(Math.max(0, Math.min(1, 1 - best / maxM))),
        createdAt: now,
      };
      this.sendToUser(game.id, hider.id, 'proximity', payload);
    }
  }
}
