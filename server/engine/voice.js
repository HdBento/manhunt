import { GameError, VOICE_CHANNELS } from '../gameConstants.js';

export function ensureVoiceRooms(game) {
  if (!(game.voiceRooms instanceof Map)) {
    const map = new Map();
    if (game.voiceRoomsData && typeof game.voiceRoomsData === 'object') {
      for (const [roomKey, ids] of Object.entries(game.voiceRoomsData)) {
        if (Array.isArray(ids) && ids.length) map.set(roomKey, new Set(ids));
      }
      delete game.voiceRoomsData;
    } else if (game.voiceMembers instanceof Set && game.voiceMembers.size > 0) {
      map.set('global', new Set(game.voiceMembers));
    }
    game.voiceRooms = map;
  }
  return game.voiceRooms;
}

export function serializeVoiceRoomsForPersist(game) {
  const rooms = ensureVoiceRooms(game);
  const out = {};
  for (const [key, set] of rooms.entries()) {
    if (set.size > 0) out[key] = [...set];
  }
  return out;
}

export function authorizedVoiceChannels(game, player, manager) {
  const channels = ['global'];
  if (player.role === 'hider') channels.push('hiders');
  if (player.role === 'seeker') channels.push('seekers');
  if (player.squadId && game.squads?.[player.squadId]) channels.push('squad');
  if (player.role === 'gm' || manager.canManage(game, player.id)) {
    if (!channels.includes('gm')) channels.push('gm');
  }
  return channels;
}

export function resolveVoiceRoomKey(game, player, channel, manager) {
  const ch = VOICE_CHANNELS.includes(channel) ? channel : 'global';
  if (ch === 'global') return { channel: 'global', roomKey: 'global' };
  if (ch === 'hiders') {
    if (player.role !== 'hider') throw new GameError('Salon vocal réservé aux cacheurs.');
    return { channel: 'hiders', roomKey: 'hiders' };
  }
  if (ch === 'seekers') {
    if (player.role !== 'seeker') throw new GameError('Salon vocal réservé aux chasseurs.');
    return { channel: 'seekers', roomKey: 'seekers' };
  }
  if (ch === 'gm') {
    if (player.role !== 'gm' && !manager.canManage(game, player.id)) {
      throw new GameError('Salon vocal réservé au Game Master.');
    }
    return { channel: 'gm', roomKey: 'gm' };
  }
  if (ch === 'squad') {
    if (!player.squadId || !game.squads?.[player.squadId]) {
      throw new GameError('Rejoins une escouade pour utiliser le salon vocal d’escouade.');
    }
    return { channel: 'squad', roomKey: `squad:${player.squadId}` };
  }
  throw new GameError('Salon vocal invalide.');
}

export function channelNameFromRoomKey(roomKey) {
  if (!roomKey) return null;
  if (roomKey.startsWith('squad:')) return 'squad';
  return roomKey;
}

export function findUserVoiceRoom(game, userId) {
  const rooms = ensureVoiceRooms(game);
  for (const [roomKey, set] of rooms.entries()) {
    if (set.has(userId)) return roomKey;
  }
  return null;
}

export function isAuthorizedForRoomKey(game, player, roomKey, manager) {
  if (!player || !roomKey) return false;
  if (roomKey === 'global') return true;
  if (roomKey === 'hiders') return player.role === 'hider';
  if (roomKey === 'seekers') return player.role === 'seeker';
  if (roomKey === 'gm') return player.role === 'gm' || manager.canManage(game, player.id);
  if (roomKey.startsWith('squad:')) {
    const sid = roomKey.slice(6);
    return !!player.squadId && player.squadId === sid && !!game.squads?.[sid];
  }
  return false;
}

function serializeVoiceMember(game, userId, channel) {
  const p = game.players[userId];
  if (!p) return null;
  return {
    id: p.id,
    displayName: p.displayName,
    emoji: p.emoji,
    color: p.color,
    role: p.role,
    squadId: p.squadId || null,
    channel,
    serverMuted: !!p.voiceMuted,
    avatarUrl: p.avatarUrl || null,
    gravatarHash: p.gravatarHash || null,
  };
}

export function roomMembers(game, roomKey) {
  const rooms = ensureVoiceRooms(game);
  const set = rooms.get(roomKey);
  if (!set) return [];
  const ch = channelNameFromRoomKey(roomKey);
  return [...set].map((id) => serializeVoiceMember(game, id, ch)).filter(Boolean);
}

export function visibleVoiceRoomsFor(manager, game, viewerId) {
  const viewer = game.players[viewerId];
  if (!viewer) return {};
  const allowed = authorizedVoiceChannels(game, viewer, manager);
  const out = {};
  for (const ch of allowed) {
    const rk = ch === 'squad' ? `squad:${viewer.squadId}` : ch;
    out[ch] = roomMembers(game, rk);
  }
  return out;
}

function emitRoomScoped(manager, game, roomKey, event, payloadFactory) {
  if (roomKey === 'global') {
    for (const [uid, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0 || !game.players[uid]) continue;
      manager.sendToUser(game.id, uid, event, payloadFactory(uid));
    }
    return;
  }
  for (const [uid, sockets] of game.sockets || []) {
    if (!sockets || sockets.size === 0) continue;
    const p = game.players[uid];
    if (!p) continue;
    if (isAuthorizedForRoomKey(game, p, roomKey, manager)) {
      manager.sendToUser(game.id, uid, event, payloadFactory(uid));
    }
  }
}

export function voiceJoin(manager, game, userId, requestedChannel = 'global') {
  const player = manager.requirePlayer(game, userId);
  const channelArg = requestedChannel || 'global';
  const { channel, roomKey } = resolveVoiceRoomKey(game, player, channelArg, manager);
  const rooms = ensureVoiceRooms(game);

  // If already in another voice room, leave it cleanly first.
  const prevRoom = findUserVoiceRoom(game, userId);
  if (prevRoom && prevRoom !== roomKey) {
    voiceLeave(manager, game, userId);
  }

  let set = rooms.get(roomKey);
  if (!set) { set = new Set(); rooms.set(roomKey, set); }
  const peers = [...set]
    .filter((id) => id !== userId && game.players[id])
    .map((id) => serializeVoiceMember(game, id, channel))
    .filter(Boolean);
  set.add(userId);

  const members = roomMembers(game, roomKey);

  emitRoomScoped(manager, game, roomKey, 'voice:peer-joined', () => ({
    channel,
    userId,
    displayName: player.displayName,
    emoji: player.emoji,
    serverMuted: !!player.voiceMuted,
  }));
  emitRoomScoped(manager, game, roomKey, 'voice:update', (uid) => ({
    channel,
    members,
    rooms: visibleVoiceRoomsFor(manager, game, uid),
  }));

  if (player.voiceMuted) {
    manager.sendToUser(game.id, userId, 'voice:server-mute', { muted: true });
  }

  return {
    channel,
    peers,
    members,
    rooms: visibleVoiceRoomsFor(manager, game, userId),
    serverMuted: !!player.voiceMuted,
  };
}

export function voiceLeave(manager, game, userId) {
  const rooms = ensureVoiceRooms(game);
  const roomKey = findUserVoiceRoom(game, userId);
  if (!roomKey) {
    return {
      channel: 'global',
      members: roomMembers(game, 'global'),
      rooms: visibleVoiceRoomsFor(manager, game, userId),
    };
  }
  const channel = channelNameFromRoomKey(roomKey);
  const set = rooms.get(roomKey);
  set?.delete(userId);
  if (set && set.size === 0) rooms.delete(roomKey);

  const members = roomMembers(game, roomKey);
  emitRoomScoped(manager, game, roomKey, 'voice:peer-left', () => ({ channel, userId }));
  emitRoomScoped(manager, game, roomKey, 'voice:update', (uid) => ({
    channel,
    members,
    rooms: visibleVoiceRoomsFor(manager, game, uid),
  }));

  return {
    channel,
    members,
    rooms: visibleVoiceRoomsFor(manager, game, userId),
  };
}

export function voiceSignal(manager, game, fromUserId, toUserId, signal) {
  const fromRoom = findUserVoiceRoom(game, fromUserId);
  const toRoom = findUserVoiceRoom(game, toUserId);
  if (!fromRoom || !toRoom || fromRoom !== toRoom) {
    throw new GameError('Signal vocal refusé.');
  }
  const fromPlayer = game.players[fromUserId];
  const toPlayer = game.players[toUserId];
  if (!isAuthorizedForRoomKey(game, fromPlayer, fromRoom, manager) || !isAuthorizedForRoomKey(game, toPlayer, toRoom, manager)) {
    throw new GameError('Signal vocal refusé.');
  }
  if (fromUserId === toUserId) return;
  if (!signal || typeof signal !== 'object' || JSON.stringify(signal).length > 20000) {
    throw new GameError('Signal vocal invalide.');
  }
  manager.sendToUser(game.id, toUserId, 'voice:signal', {
    from: fromUserId,
    channel: channelNameFromRoomKey(fromRoom),
    signal,
  });
}

export function evictInvalidVoiceRoom(manager, game, userId, reason = 'Accès au salon vocal révoqué.') {
  const player = game.players[userId];
  const roomKey = findUserVoiceRoom(game, userId);
  if (!roomKey) return false;
  if (player && isAuthorizedForRoomKey(game, player, roomKey, manager)) return false;
  const channel = channelNameFromRoomKey(roomKey);
  voiceLeave(manager, game, userId);
  manager.sendToUser(game.id, userId, 'voice:force-leave', { channel, reason });
  return true;
}

export function evictAllInvalidVoiceRooms(manager, game, reason = 'Accès au salon vocal révoqué.') {
  const rooms = ensureVoiceRooms(game);
  let count = 0;
  for (const [, set] of [...rooms.entries()]) {
    for (const uid of [...set]) {
      if (evictInvalidVoiceRoom(manager, game, uid, reason)) count += 1;
    }
  }
  return count;
}

export function globalVoiceMembers(game) {
  return roomMembers(game, 'global');
}
