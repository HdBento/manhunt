import { GameError } from './gameConstants.js';
import { addOnline, removeOnline } from './presence.js';

export function setupRealtime({ io, manager, resolveToken, getUserFresh = null }) {
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    const user = resolveToken(token);
    if (!user) return next(new Error('Session expirée ou invalide. Reconnecte-toi.'));
    socket.data.userRow = user;
    socket.data.gameId = null;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.userRow;
    // Always read the latest profile row before joining a game: the socket may have been opened before an avatar upload or email change.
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

      // Voice cleanup if this was the user's last socket in this game.
      if (game.voiceMembers?.has(user.id)) {
        const remaining = (game.sockets.get(user.id)?.size || 0) - (game.sockets.get(user.id)?.has(socket.id) ? 1 : 0);
        if (remaining <= 0) {
          game.voiceMembers.delete(user.id);
          manager.emitToGame(gameId, 'voice:peer-left', { userId: user.id });
          manager.emitToGame(gameId, 'voice:update', { members: manager.voiceMembers(game) });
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

    on('tag:attempt', async (payload) => {
      const { game } = context();
      const tag = manager.attemptTag(game, user.id, String(payload.targetUserId || ''));
      return { tag };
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
      const taunt = manager.sendTaunt(game, user.id, payload.emoji);
      return { taunt };
    });

    on('voice:join', async () => {
      const { game } = context();
      return manager.voiceJoin(game, user.id);
    });

    on('gm:request-video', async (payload) => {
      const { game } = context();
      return manager.requestVideo(game, user.id, payload.targetUserId ? String(payload.targetUserId) : null);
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
