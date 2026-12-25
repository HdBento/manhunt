import { GameError } from './gameConstants.js';
import { addOnline, removeOnline } from './presence.js';
import { findUserVoiceRoom } from './engine/voice.js';
import {
  negotiateClientHandshake, HEADER_CLIENT_PROTOCOL, HEADER_CLIENT_VERSION, HEADER_CLIENT_PLATFORM,
} from './protocol.js';

export function setupRealtime({ io, manager, resolveToken, getUserFresh = null }) {
  io.use((socket, next) => {
    const auth = socket.handshake.auth && typeof socket.handshake.auth === 'object' ? socket.handshake.auth : {};
    const headers = socket.handshake.headers || {};
    const negotiation = negotiateClientHandshake({
      protocolVersion: auth.protocolVersion ?? headers[HEADER_CLIENT_PROTOCOL],
      clientVersion: auth.clientVersion ?? headers[HEADER_CLIENT_VERSION],
      platform: auth.platform ?? headers[HEADER_CLIENT_PLATFORM],
      capabilities: auth.capabilities,
    });
    if (!negotiation.ok) {
      const err = new Error(negotiation.error);
      err.data = {
        code: 'upgrade_required',
        minClientProtocol: negotiation.minClientProtocol,
        minClientVersion: negotiation.minClientVersion,
        serverVersion: negotiation.serverVersion,
        protocolVersion: negotiation.protocolVersion,
      };
      return next(err);
    }

    const token = auth.token || socket.handshake.query?.token;
    const user = resolveToken(token);
    if (!user) return next(new Error('Session expirée ou invalide. Reconnecte-toi.'));
    socket.data.userRow = user;
    socket.data.gameId = null;
    socket.data.clientMeta = negotiation.clientMeta;
    socket.data.protocolNegotiation = negotiation;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.userRow;
    if (socket.data.protocolNegotiation?.welcomePayload) {
      socket.emit('server:welcome', socket.data.protocolNegotiation.welcomePayload);
    }
    const freshUser = () => {
      if (typeof getUserFresh === 'function') {
        const row = getUserFresh(user.id);
        if (row) socket.data.userRow = row;
      }
      return socket.data.userRow;
    };
    socket.join(`user:${user.id}`);
    const becameOnline = addOnline(user.id);
    if (becameOnline) io.emit('presence:update', { userId: user.id, online: true });

    function context() {
      const gameId = socket.data.gameId;
      if (!gameId) throw new GameError("Aucune partie rejointe. Entre un code pour commencer.");
      const game = manager.getGame(gameId);
      if (!game) throw new GameError('Cette partie n’existe plus.');
      manager.requirePlayer(game, user.id);
      return { game };
    }

    function on(event, handler) {
      socket.on(event, async (payload, ack) => {
        if (typeof payload === 'function') { ack = payload; payload = {}; }
        const data = payload && typeof payload === 'object' ? payload : {};
        try {
          const result = await handler(data);
          if (typeof ack === 'function') ack({ ok: true, ...(result || {}) });
        } catch (err) {
          if (err instanceof GameError) {
            if (typeof ack === 'function') ack({ ok: false, error: err.message, code: err.code });
          } else {
            console.error(`[socket:${event}]`, err);
            if (typeof ack === 'function') ack({ ok: false, error: 'Erreur serveur inattendue. Réessaie.' });
          }
        }
      });
    }

    function leaveCurrentGame(explicit = false) {
      const gameId = socket.data.gameId;
      socket.data.gameId = null;
      if (!gameId) return;
      const game = manager.getGame(gameId);
      socket.leave(`game:${gameId}`);
      socket.leave(`guser:${gameId}:${user.id}`);
      if (!game) return;

      // Multi-room voice cleanup if this was the user's last socket in this game.
      if (findUserVoiceRoom(game, user.id)) {
        const remaining = (game.sockets.get(user.id)?.size || 0) - (game.sockets.get(user.id)?.has(socket.id) ? 1 : 0);
        if (remaining <= 0) {
          manager.voiceLeave(game, user.id);
        }
      }

      if (explicit) {
        manager.leaveGame({ game, userId: user.id, socketId: socket.id });
      } else {
        manager.detachSocket(game, user.id, socket.id);
        if (game.phase === 'lobby') {
          manager.broadcastNow(game);
        } else {
          game._dirty = true;
          manager.scheduleBroadcast(game);
        }
      }
    }

    // ───────────────────────────── Core lifecycle & lobby ─────────────────────────────

    on('game:join', async (payload) => {
      let game = null;
      if (payload.gameId) game = manager.getGame(String(payload.gameId));
      else if (payload.code) game = manager.findGameByCode(payload.code);
      if (!game) {
        if (payload.gameId) {
          const historical = manager.getGameForMember(String(payload.gameId), user.id);
          if (historical) throw new GameError('Cette partie est terminée. Retrouve le tracé dans ton historique.');
        }
        throw new GameError('Partie introuvable. Vérifie le code.');
      }
      if (socket.data.gameId && socket.data.gameId !== game.id) leaveCurrentGame(true);
      const currentUser = freshUser();
      manager.joinGame({ game, user: currentUser, socketId: socket.id, role: payload.role });
      socket.data.gameId = game.id;
      socket.join(`game:${game.id}`);
      socket.join(`guser:${game.id}:${user.id}`);
      return { gameId: game.id, state: manager.serializeGame(game, user.id) };
    });

    on('game:leave', async () => {
      leaveCurrentGame(true);
      return {};
    });

    on('lobby:setRole', async (payload) => {
      const { game } = context();
      const role = payload.role;
      manager.setRole(game, user.id, role);
      return { role };
    });

    on('lobby:updateSettings', async (payload) => {
      const { game } = context();
      const patch = payload.settings && typeof payload.settings === 'object' ? payload.settings : payload;
      const settings = manager.updateSettings(game, user.id, patch);
      return { settings };
    });

    on('lobby:applyPreset', async (payload) => {
      const { game } = context();
      const settings = manager.applyPreset(game, user.id, payload.presetId);
      return { settings };
    });

    on('lobby:autoAssign', async (payload) => {
      const { game } = context();
      return manager.autoAssignRoles(game, user.id, payload);
    });

    on('lobby:kick', async (payload) => {
      const { game } = context();
      manager.kickPlayer(game, user.id, String(payload.userId || ''));
      return {};
    });

    on('game:start', async () => {
      const { game } = context();
      manager.startGame(game, user.id);
      return {};
    });

    on('game:end', async (payload) => {
      const { game } = context();
      const reason = payload.reason === 'danger_stop' ? 'danger_stop' : 'gm_end';
      manager.endGame(game, user.id, { winner: payload.winner, reason, message: payload.message });
      return {};
    });

    on('game:reset', async () => {
      const { game } = context();
      manager.resetToLobby(game, user.id);
      return {};
    });

    on('game:claimGm', async () => {
      const { game } = context();
      manager.claimGm(game, user.id);
      return {};
    });

    on('game:inviteGroup', async (payload) => {
      const { game } = context();
      return manager.inviteFriendGroupToGame(game, user.id, payload.groupId);
    });

    // ───────────────────────────── Multi-player Squads ─────────────────────────────

    on('squad:create', async (payload) => {
      const { game } = context();
      const squad = manager.createSquad(game, user.id, payload);
      return { squad };
    });

    on('squad:importGroup', async (payload) => {
      const { game } = context();
      return manager.importFriendGroupAsSquad(game, user.id, payload.groupId);
    });

    on('squad:join', async (payload) => {
      const { game } = context();
      const squad = manager.joinSquad(game, user.id, payload.squadId);
      return { squad };
    });

    on('squad:leave', async () => {
      const { game } = context();
      return manager.leaveSquad(game, user.id);
    });

    on('squad:rename', async (payload) => {
      const { game } = context();
      const squad = manager.renameSquad(game, user.id, payload);
      return { squad };
    });

    on('squad:delete', async (payload) => {
      const { game } = context();
      return manager.deleteSquad(game, user.id, payload.squadId);
    });

    on('squad:assignRole', async (payload) => {
      const { game } = context();
      return manager.assignSquadRole(game, user.id, payload.squadId, payload.role);
    });

    // ───────────────────────────── Gameplay / Location / Pings / Tags ─────────────────────────────

    on('location:update', async (payload) => {
      const { game } = context();
      const player = manager.updateLocation(game, user.id, payload);
      return { outsideArea: !!player.outsideArea };
    });

    on('ping:send', async (payload) => {
      const { game } = context();
      const ping = manager.manualPing(game, user.id, payload);
      return { ping };
    });

    on('ping:force', async (payload) => {
      const { game } = context();
      const pings = manager.forcePing(game, user.id, payload.targetUserId ? String(payload.targetUserId) : null);
      return { pings };
    });

    on('boost:spawn', async (payload) => {
      const { game } = context();
      const boost = manager.spawnBoost(game, user.id, payload.targetRole || null, payload.kind || null);
      return { boost };
    });

    // ───────────────────────────── Economy / Shop / Chests ─────────────────────────────

    on('shop:buy', async (payload) => {
      const { game } = context();
      return manager.buyShopBoost(game, user.id, payload);
    });

    on('boost:activate', async (payload) => {
      const { game } = context();
      return manager.activateBoost(game, user.id, payload);
    });

    on('chest:collect', async (payload) => {
      const { game } = context();
      return manager.collectChestManual(game, user.id, payload.chestId);
    });

    on('tag:attempt', async (payload) => {
      const { game } = context();
      const res = manager.attemptTag(game, user.id, String(payload.targetUserId || ''));
      if (res && res.blocked) return res;
      return { tag: res };
    });

    on('tag:accept', async (payload) => {
      const { game } = context();
      const tag = manager.acceptTag(game, user.id, String(payload.tagId || ''));
      return { tag };
    });

    on('tag:contest', async (payload) => {
      const { game } = context();
      const tag = manager.contestTag(game, user.id, String(payload.tagId || ''), payload.reason || '');
      return { tag };
    });

    on('tag:resolve', async (payload) => {
      const { game } = context();
      const tag = manager.resolveTag(game, user.id, String(payload.tagId || ''), !!payload.uphold);
      return { tag };
    });

    // ───────────────────────────── Danger / Pause ─────────────────────────────

    on('danger:trigger', async (payload) => {
      const { game } = context();
      const danger = manager.triggerDanger(game, user.id, payload);
      return { danger };
    });

    on('danger:resume', async () => {
      const { game } = context();
      manager.resumeDanger(game, user.id);
      return {};
    });

    // ───────────────────────────── Priority GM / Host Controls (20 commands) ─────────────────────────────

    on('gm:pause', async (payload) => {
      const { game } = context();
      return manager.gmPause(game, user.id, payload);
    });

    on('gm:resume', async () => {
      const { game } = context();
      return manager.gmResume(game, user.id);
    });

    on('gm:adjustTimer', async (payload) => {
      const { game } = context();
      return manager.gmAdjustTimer(game, user.id, payload);
    });

    on('gm:skipPhase', async () => {
      const { game } = context();
      return manager.gmSkipPhase(game, user.id);
    });

    on('gm:setPlayerRole', async (payload) => {
      const { game } = context();
      return manager.gmSetPlayerRole(game, user.id, payload);
    });

    on('gm:transferGm', async (payload) => {
      const { game } = context();
      return manager.gmTransferGm(game, user.id, payload);
    });

    on('gm:revive', async (payload) => {
      const { game } = context();
      return manager.gmRevive(game, user.id, payload);
    });

    on('gm:capture', async (payload) => {
      const { game } = context();
      return manager.gmCapture(game, user.id, payload);
    });

    on('gm:kick', async (payload) => {
      const { game } = context();
      return manager.gmKick(game, user.id, payload);
    });

    on('gm:mute', async (payload) => {
      const { game } = context();
      return manager.gmMute(game, user.id, payload);
    });

    on('gm:assignSquad', async (payload) => {
      const { game } = context();
      return manager.gmAssignSquad(game, user.id, payload);
    });

    on('gm:adjustCoins', async (payload) => {
      const { game } = context();
      return manager.gmAdjustCoins(game, user.id, payload);
    });

    on('gm:grantBoost', async (payload) => {
      const { game } = context();
      return manager.gmGrantBoost(game, user.id, payload);
    });

    on('gm:clearBoosts', async (payload) => {
      const { game } = context();
      return manager.gmClearBoosts(game, user.id, payload);
    });

    on('gm:moveZone', async (payload) => {
      const { game } = context();
      const zone = manager.gmMoveZone(game, user.id, payload);
      return { zone };
    });

    on('gm:zoneControl', async (payload) => {
      const { game } = context();
      const zone = manager.gmZoneControl(game, user.id, payload);
      return { zone };
    });

    on('gm:spawnChest', async (payload) => {
      const { game } = context();
      return manager.gmSpawnChest(game, user.id, payload);
    });

    on('gm:removeChest', async (payload) => {
      const { game } = context();
      return manager.gmRemoveChest(game, user.id, payload);
    });

    on('gm:revealAll', async (payload) => {
      const { game } = context();
      return manager.gmRevealAll(game, user.id, payload);
    });

    on('gm:announce', async (payload) => {
      const { game } = context();
      return manager.gmAnnounce(game, user.id, payload);
    });

    on('gm:updateShop', async (payload) => {
      const { game } = context();
      return manager.gmUpdateShop(game, user.id, payload);
    });

    on('gm:updateRules', async (payload) => {
      const { game } = context();
      return manager.gmUpdateRules(game, user.id, payload);
    });

    on('gm:setBounty', async (payload) => {
      const { game } = context();
      return manager.gmSetBounty(game, user.id, payload);
    });

    on('gm:placeMarker', async (payload) => {
      const { game } = context();
      return manager.gmPlaceMarker(game, user.id, payload);
    });

    on('gm:removeMarker', async (payload) => {
      const { game } = context();
      return manager.gmRemoveMarker(game, user.id, payload);
    });

    on('gm:clearMarkers', async (payload) => {
      const { game } = context();
      return manager.gmClearMarkers(game, user.id, payload);
    });

    on('gm:bulkAction', async (payload) => {
      const { game } = context();
      return manager.gmBulkAction(game, user.id, payload);
    });

    on('gm:request-video', async (payload) => {
      const { game } = context();
      return manager.requestVideo(game, user.id, payload.targetUserId ? String(payload.targetUserId) : null);
    });

    // ───────────────────────────── Comms / Duo / Private Voice ─────────────────────────────

    on('chat:send', async (payload) => {
      const { game } = context();
      const message = manager.sendChat(game, user.id, payload.channel, payload.text);
      return { message };
    });

    on('duo:create', async () => {
      const { game } = context();
      return manager.createDuoCode(game, user.id);
    });

    on('duo:accept', async (payload) => {
      const { game } = context();
      return manager.acceptDuo(game, user.id, payload.code);
    });

    on('duo:leave', async () => {
      const { game } = context();
      return manager.leaveDuo(game, user.id);
    });

    on('taunt:send', async (payload) => {
      const { game } = context();
      const taunt = manager.sendTaunt(game, user.id, payload.emoji, { mapPin: !!payload.mapPin });
      return { taunt };
    });

    on('voice:join', async (payload) => {
      const { game } = context();
      return manager.voiceJoin(game, user.id, payload.channel || 'global');
    });

    on('voice:leave', async () => {
      const { game } = context();
      return manager.voiceLeave(game, user.id);
    });

    on('voice:signal', async (payload) => {
      const { game } = context();
      manager.voiceSignal(game, user.id, String(payload.to || ''), payload.signal);
      return {};
    });

    // High-frequency binary relays: no ack, errors swallowed.
    socket.on('stream:chunk', (payload) => {
      try {
        const { game } = context();
        if (!payload || typeof payload !== 'object') return;
        const size = payload.data?.byteLength ?? payload.data?.length ?? 0;
        if (size > 8 * 1024 * 1024) return;
        manager.relayStream(game, user.id, 'stream:chunk', payload);
      } catch { /* ignore malformed chunks */ }
    });
    socket.on('stream:end', (payload) => {
      try {
        const { game } = context();
        if (!payload || typeof payload !== 'object') return;
        manager.relayStream(game, user.id, 'stream:end', payload);
      } catch { /* ignore */ }
    });

    socket.on('disconnect', () => {
      leaveCurrentGame(false);
      const becameOffline = removeOnline(user.id);
      if (becameOffline) io.emit('presence:update', { userId: user.id, online: false });
    });
  });
}
