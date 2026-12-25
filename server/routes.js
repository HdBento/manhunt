import express from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  uuid, now, cleanText, escapeLike, isFiniteNumber,
} from './utils.js';
import {
  hashPassword, verifyPassword, signToken, publicUser, gravatarHashForEmail, normalizeEmail, AVATAR_COLORS, AVATAR_EMOJIS, createAuthMiddleware,
} from './auth.js';
import { isOnline } from './presence.js';
import {
  GameError, CHANNELS, GAME_PRESETS, SHOP_BOOSTS, CUSTOM_EMOJI_SHORTCODES,
} from './gameConstants.js';
import {
  createTtsService,
  TTS_CUES,
  TTS_CUE_IDS,
  TTS_LANGS,
  TTS_GENDERS,
  TTS_HASH_RE,
  DEFAULT_SPEECHIFY_MODEL,
  DEFAULT_VOICE_MALE,
  DEFAULT_VOICE_FEMALE,
  DEFAULT_TTS_GENDER,
  normalizeLang,
  normalizeGender,
} from './tts.js';
import { getProtocolInfo } from './protocol.js';

const USER_COLS = 'id, username, display_name, emoji, color, created_at, email, gravatar_hash, avatar_file, avatar_mime, avatar_updated_at';
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;

export function createApiRouter({
  db,
  manager: managerArg,
  games,
  io,
  config,
  authRequired: authRequiredArg,
  notifyUser: notifyUserArg,
  tts: ttsArg,
} = {}) {
  const router = express.Router();
  const manager = managerArg || games;
  const authRequired = authRequiredArg || createAuthMiddleware({ db, jwtSecret: config.jwtSecret }).authRequired;
  const notifyUser = notifyUserArg || ((userId, event, payload) => {
    io?.to?.(`user:${userId}`)?.emit?.(event, payload);
  });
  const tts = ttsArg !== undefined ? ttsArg : createTtsService(config);

  const findUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const findUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');

  function withPresence(row, extra = {}) {
    return { ...publicUser(row), online: isOnline(row.id), ...extra };
  }

  function fail(res, status, error) {
    return res.status(status).json({ error });
  }

  // ───────────────────────────── Auth ─────────────────────────────

  const authLimiter = config.authRateLimit
    ? rateLimit({ windowMs: 10 * 60 * 1000, limit: 80, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Trop de tentatives. Réessaie dans quelques minutes.' } })
    : (req, res, next) => next();

  router.get('/config', (req, res) => {
    const protocol = getProtocolInfo();
    res.json({
      iceServers: config.iceServers,
      maxUploadMb: Math.round(config.mediaMaxBytes / (1024 * 1024)),
      maxHttpBufferMb: 8,
      version: protocol.serverVersion,
      ...protocol,
      ttsEnabled: Boolean(tts?.enabled),
      ttsLiveEnabled: Boolean(tts?.liveEnabled),
      ttsPackAvailable: Boolean(tts?.packAvailable),
      ttsDefaultLang: tts?.defaultLang || 'fr',
      ttsDefaultGender: tts?.defaultGender || DEFAULT_TTS_GENDER,
      ttsLangs: [...TTS_LANGS],
      ttsGenders: [...TTS_GENDERS],
      presets: GAME_PRESETS,
      shopCatalog: SHOP_BOOSTS,
      customEmojis: CUSTOM_EMOJI_SHORTCODES,
    });
  });

  router.get('/health', (req, res) => {
    const protocol = getProtocolInfo();
    res.json({
      ok: true,
      name: 'manhunt',
      version: protocol.serverVersion,
      ...protocol,
      time: now(),
    });
  });

  router.post('/auth/register', authLimiter, (req, res) => {
    const body = req.body || {};
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const displayName = cleanText(body.displayName || username, 24) || username;
    if (!USERNAME_RE.test(username)) {
      return fail(res, 400, "Pseudo invalide : 3 à 20 caractères (lettres, chiffres, _ . -).");
    }
    if (password.length < 6 || password.length > 120) {
      return fail(res, 400, 'Mot de passe : 6 caractères minimum.');
    }
    let email = null;
    try { email = normalizeEmail(body.email); } catch (err) { return fail(res, 400, err.message); }
    if (findUserByUsername.get(username)) {
      return fail(res, 409, 'Ce pseudo est déjà pris. Choisis-en un autre.');
    }
    const id = uuid();
    const ts = now();
    const emoji = AVATAR_EMOJIS[Math.floor(Math.random() * AVATAR_EMOJIS.length)];
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    db.prepare(`INSERT INTO users (id, username, display_name, password_hash, emoji, color, created_at, email, gravatar_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, username, displayName, hashPassword(password), emoji, color, ts, email, gravatarHashForEmail(email));
    const user = findUserById.get(id);
    res.status(201).json({ token: signToken(id, config.jwtSecret), user: publicUser(user, { includeEmail: true }) });
  });

  router.post('/auth/login', authLimiter, (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') return fail(res, 400, 'Pseudo et mot de passe requis.');
    const user = findUserByUsername.get(username.trim());
    if (!user || !verifyPassword(password, user.password_hash)) {
      return fail(res, 401, 'Pseudo ou mot de passe incorrect.');
    }
    res.json({ token: signToken(user.id, config.jwtSecret), user: publicUser(user, { includeEmail: true }) });
  });

  router.get('/auth/me', authRequired, (req, res) => {
    const gamesPlayed = (() => {
      try {
        return manager.listHistoryForUser(req.user.id).length;
      } catch { return 0; }
    })();
    res.json({ user: { ...publicUser(req.user, { includeEmail: true }), online: true }, stats: { gamesPlayed } });
  });

  router.patch('/auth/me', authRequired, (req, res) => {
    const body = req.body || {};
    const current = req.user;
    const displayName = body.displayName !== undefined ? cleanText(body.displayName, 24) : current.display_name;
    if (!displayName) return fail(res, 400, 'Le nom affiché ne peut pas être vide.');
    let emoji = current.emoji;
    if (body.emoji !== undefined) {
      if (!AVATAR_EMOJIS.includes(body.emoji)) return fail(res, 400, 'Avatar invalide.');
      emoji = body.emoji;
    }
    let color = current.color;
    if (body.color !== undefined) {
      if (!AVATAR_COLORS.includes(body.color)) return fail(res, 400, 'Couleur invalide.');
      color = body.color;
    }
    let email = current.email || null;
    if (body.email !== undefined) {
      try { email = normalizeEmail(body.email); } catch (err) { return fail(res, 400, err.message); }
    }
    db.prepare('UPDATE users SET display_name = ?, emoji = ?, color = ?, email = ?, gravatar_hash = ? WHERE id = ?')
      .run(displayName, emoji, color, email, gravatarHashForEmail(email), current.id);
    const updated = findUserById.get(current.id);
    manager.refreshUserProfile(updated);
    res.json({ user: publicUser(updated, { includeEmail: true }) });
  });

  // ───────────────────────────── Profile pictures (PNG / GIF / JPEG / WebP) ─────────────────────────────

  const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
  const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: AVATAR_MAX_BYTES, files: 1 } });

  function detectAvatarImage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return { mime: 'image/png', ext: 'png' };
    const head6 = buf.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return { mime: 'image/gif', ext: 'gif' };
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
    return null;
  }

  function removeAvatarFile(filename) {
    if (!filename) return;
    try { fs.unlinkSync(path.join(config.avatarsDir, path.basename(filename))); } catch { /* ignore */ }
  }

  // Public, cache-busted avatar endpoint (used by <img> in the app).
  router.get('/avatars/:userId', (req, res) => {
    const user = findUserById.get(req.params.userId);
    if (!user || !user.avatar_file) return fail(res, 404, 'Avatar introuvable.');
    const filePath = path.join(config.avatarsDir, path.basename(user.avatar_file));
    if (!fs.existsSync(filePath)) return fail(res, 404, 'Avatar introuvable.');
    try {
      const data = fs.readFileSync(filePath);
      res.setHeader('Content-Type', user.avatar_mime || 'application/octet-stream');
      res.setHeader('Content-Length', data.length);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(data);
    } catch { fail(res, 500, 'Lecture de l’avatar impossible.'); }
  });

  router.post('/auth/avatar', authRequired, (req, res, next) => {
    avatarUpload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'Image trop lourde (5 Mo maximum).');
        return fail(res, 400, 'Upload d’image invalide.');
      }
      next();
    });
  }, (req, res) => {
    try {
      if (!req.file?.buffer?.length) return fail(res, 400, 'Aucune image reçue.');
      const detected = detectAvatarImage(req.file.buffer);
      if (!detected) return fail(res, 415, 'Format d’image non pris en charge. Utilise PNG, GIF (animé accepté), JPEG ou WebP.');
      const id = req.user.id;
      const old = findUserById.get(id);
      const filename = `${id}-${Date.now()}.${detected.ext}`;
      fs.writeFileSync(path.join(config.avatarsDir, filename), req.file.buffer, { mode: 0o644 });
      db.prepare('UPDATE users SET avatar_file = ?, avatar_mime = ?, avatar_updated_at = ? WHERE id = ?').run(filename, detected.mime, now(), id);
      if (old?.avatar_file && old.avatar_file !== filename) removeAvatarFile(old.avatar_file);
      const updated = findUserById.get(id);
      manager.refreshUserProfile(updated);
      res.status(201).json({ user: publicUser(updated, { includeEmail: true }) });
    } catch (err) {
      console.error('[avatar upload]', err);
      fail(res, 500, 'Enregistrement de l’avatar impossible.');
    }
  });

  router.delete('/auth/avatar', authRequired, (req, res) => {
    const current = findUserById.get(req.user.id);
    removeAvatarFile(current?.avatar_file);
    db.prepare('UPDATE users SET avatar_file = NULL, avatar_mime = NULL, avatar_updated_at = ? WHERE id = ?').run(now(), req.user.id);
    const updated = findUserById.get(req.user.id);
    manager.refreshUserProfile(updated);
    res.json({ user: publicUser(updated, { includeEmail: true }) });
  });

  // ───────────────────────────── Users / friends ─────────────────────────────

  function relationship(a, b) {
    const row = db.prepare(`SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`).get(a, b, b, a);
    if (!row) return 'none';
    if (row.status === 'accepted') return 'friends';
    return row.requester_id === a ? 'outgoing' : 'incoming';
  }

  function areFriends(a, b) {
    return relationship(a, b) === 'friends';
  }

  router.get('/users/search', authRequired, (req, res) => {
    const q = cleanText(String(req.query.q || ''), 30);
    if (q.length < 2) return res.json({ users: [] });
    const like = `%${escapeLike(q)}%`;
    const rows = db.prepare(`SELECT ${USER_COLS} FROM users WHERE id != ? AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\') ORDER BY username COLLATE NOCASE LIMIT 15`)
      .all(req.user.id, like, like);
    res.json({ users: rows.map((u) => withPresence(u, { relationship: relationship(req.user.id, u.id) })) });
  });

  router.get('/friends', authRequired, (req, res) => {
    const me = req.user.id;
    const rows = db.prepare(`
      SELECT f.status, f.requester_id, f.addressee_id, f.created_at AS friendship_created_at,
        u.id, u.username, u.display_name, u.emoji, u.color, u.created_at, u.email, u.gravatar_hash, u.avatar_file, u.avatar_mime, u.avatar_updated_at
      FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
      WHERE f.requester_id = ? OR f.addressee_id = ?
      ORDER BY f.updated_at DESC
    `).all(me, me, me);
    const friends = []; const incoming = []; const outgoing = [];
    for (const row of rows) {
      const user = withPresence(row, { since: row.friendship_created_at });
      if (row.status === 'accepted') friends.push(user);
      else if (row.addressee_id === me) incoming.push(user);
      else outgoing.push(user);
    }
    res.json({ friends, incoming, outgoing });
  });

  router.post('/friends/request', authRequired, (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    if (!username) return fail(res, 400, 'Pseudo requis.');
    const target = findUserByUsername.get(username);
    if (!target) return fail(res, 404, 'Aucun joueur trouvé avec ce pseudo.');
    if (target.id === req.user.id) return fail(res, 400, 'Tu ne peux pas t’ajouter toi-même en ami.');
    const rel = relationship(req.user.id, target.id);
    if (rel === 'friends') return fail(res, 409, 'Vous êtes déjà amis.');
    if (rel === 'outgoing') return fail(res, 409, 'Demande déjà envoyée. Patiente un peu !');
    const ts = now();
    if (rel === 'incoming') {
      db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE requester_id = ? AND addressee_id = ?')
        .run('accepted', ts, target.id, req.user.id);
      notifyUser(target.id, 'friends:update', {});
      notifyUser(req.user.id, 'friends:update', {});
      return res.json({ ok: true, autoAccepted: true, user: withPresence(target) });
    }
    db.prepare('INSERT INTO friendships (requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, target.id, 'pending', ts, ts);
    notifyUser(target.id, 'friends:update', {});
    res.json({ ok: true, user: withPresence(target) });
  });

  router.post('/friends/respond', authRequired, (req, res) => {
    const { userId, accept } = req.body || {};
    if (typeof userId !== 'string') return fail(res, 400, 'Joueur invalide.');
    const row = db.prepare('SELECT * FROM friendships WHERE requester_id = ? AND addressee_id = ? AND status = ?').get(userId, req.user.id, 'pending');
    if (!row) return fail(res, 404, 'Demande d’ami introuvable.');
    if (accept) {
      db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE requester_id = ? AND addressee_id = ?').run('accepted', now(), userId, req.user.id);
    } else {
      db.prepare('DELETE FROM friendships WHERE requester_id = ? AND addressee_id = ?').run(userId, req.user.id);
    }
    notifyUser(userId, 'friends:update', {});
    notifyUser(req.user.id, 'friends:update', {});
    res.json({ ok: true });
  });

  router.delete('/friends/:userId', authRequired, (req, res) => {
    const other = req.params.userId;
    const result = db.prepare(`DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`)
      .run(req.user.id, other, other, req.user.id);
    if (!result.changes) return fail(res, 404, 'Ami introuvable.');
    notifyUser(other, 'friends:update', {});
    notifyUser(req.user.id, 'friends:update', {});
    res.json({ ok: true });
  });

  // ───────────────────────────── Groups ─────────────────────────────

  const findGroup = db.prepare('SELECT * FROM groups WHERE id = ?');
  const findGroupByCode = db.prepare('SELECT * FROM groups WHERE invite_code = ?');
  const isGroupMember = db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?');

  function generateGroupCode() {
    for (let i = 0; i < 40; i++) {
      const code = Array.from(crypto.randomBytes(6)).map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
      if (!findGroupByCode.get(code)) return code;
    }
    return uuid().slice(0, 8).toUpperCase();
  }

  function groupMessages(groupId, limit = 80) {
    const rows = db.prepare(`
      SELECT m.id, m.group_id, m.user_id, m.text, m.created_at, u.id AS uid, u.display_name, u.emoji, u.color,
        u.avatar_file, u.avatar_updated_at, u.gravatar_hash
      FROM group_messages m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?
    `).all(groupId, limit).reverse();
    return rows.map((r) => ({
      id: r.id, groupId: r.group_id, userId: r.user_id, displayName: r.display_name,
      emoji: r.emoji, color: r.color, text: r.text, createdAt: r.created_at,
      avatarUrl: r.avatar_file ? `/api/avatars/${r.user_id}?v=${r.avatar_updated_at || 0}` : null,
      gravatarHash: r.gravatar_hash || null,
    }));
  }

  function groupPayload(group, viewerId) {
    const memberRows = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.emoji, u.color, u.created_at, u.email, u.gravatar_hash, u.avatar_file, u.avatar_mime, u.avatar_updated_at, gm.joined_at
      FROM group_members gm JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ? ORDER BY gm.joined_at ASC
    `).all(group.id);
    const last = db.prepare(`
      SELECT m.id, m.text, m.user_id, m.created_at, u.display_name, u.emoji, u.avatar_file, u.avatar_updated_at, u.gravatar_hash
      FROM group_messages m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1
    `).get(group.id);
    return {
      id: group.id, name: group.name, ownerId: group.owner_id, inviteCode: group.invite_code,
      createdAt: group.created_at, isOwner: group.owner_id === viewerId,
      members: memberRows.map((m) => withPresence(m, { isOwner: m.id === group.owner_id })),
      lastMessage: last ? {
        id: last.id, text: last.text, userId: last.user_id, createdAt: last.created_at,
        displayName: last.display_name, emoji: last.emoji,
        avatarUrl: last.avatar_file ? `/api/avatars/${last.user_id}?v=${last.avatar_updated_at || 0}` : null,
        gravatarHash: last.gravatar_hash || null,
      } : null,
    };
  }

  function notifyGroupMembers(groupId, event, payload, exceptUserId = null) {
    const members = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(groupId);
    for (const m of members) {
      if (m.user_id !== exceptUserId) notifyUser(m.user_id, event, payload);
    }
  }

  router.get('/groups', authRequired, (req, res) => {
    const groups = db.prepare(`
      SELECT g.* FROM groups g JOIN group_members gm ON gm.group_id = g.id
      WHERE gm.user_id = ? ORDER BY g.created_at DESC
    `).all(req.user.id);
    res.json({ groups: groups.map((g) => groupPayload(g, req.user.id)) });
  });

  router.post('/groups', authRequired, (req, res) => {
    const name = cleanText(req.body?.name || '', 40);
    if (name.length < 2) return fail(res, 400, 'Nom de groupe trop court (2 caractères min).');
    const memberIds = Array.isArray(req.body?.memberIds) ? [...new Set(req.body.memberIds.filter((x) => typeof x === 'string'))] : [];
    const id = uuid();
    const ts = now();
    const code = generateGroupCode();
    db.prepare('INSERT INTO groups (id, name, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)').run(id, name, req.user.id, code, ts);
    db.prepare('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, req.user.id, ts);
    for (const uid of memberIds.slice(0, 20)) {
      if (uid === req.user.id) continue;
      if (!findUserById.get(uid) || !areFriends(req.user.id, uid)) continue;
      db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, uid, ts);
    }
    const group = findGroup.get(id);
    notifyGroupMembers(id, 'groups:update', { groupId: id }, req.user.id);
    res.status(201).json({ group: groupPayload(group, req.user.id) });
  });

  router.post('/groups/join', authRequired, (req, res) => {
    const code = cleanText(String(req.body?.code || ''), 12).toUpperCase();
    if (!code) return fail(res, 400, 'Code d’invitation requis.');
    const group = findGroupByCode.get(code);
    if (!group) return fail(res, 404, 'Aucun groupe trouvé avec ce code.');
    const count = db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?').get(group.id).c;
    if (!isGroupMember.get(group.id, req.user.id)) {
      if (count >= 30) return fail(res, 409, 'Ce groupe est complet (30 membres max).');
      db.prepare('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(group.id, req.user.id, now());
      notifyGroupMembers(group.id, 'groups:update', { groupId: group.id }, req.user.id);
    }
    res.json({ group: groupPayload(group, req.user.id) });
  });

  router.post('/groups/:id/members', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (!isGroupMember.get(group.id, req.user.id)) return fail(res, 403, 'Tu n’es pas membre de ce groupe.');
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const target = username ? findUserByUsername.get(username) : findUserById.get(String(req.body?.userId || ''));
    if (!target) return fail(res, 404, 'Joueur introuvable.');
    if (!areFriends(req.user.id, target.id)) return fail(res, 403, `Ajoute d’abord ${target.display_name} en ami avant de l’inviter dans le groupe.`);
    if (isGroupMember.get(group.id, target.id)) return fail(res, 409, 'Ce joueur est déjà dans le groupe.');
    const count = db.prepare('SELECT COUNT(*) AS c FROM group_members WHERE group_id = ?').get(group.id).c;
    if (count >= 30) return fail(res, 409, 'Ce groupe est complet (30 membres max).');
    db.prepare('INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)').run(group.id, target.id, now());
    notifyUser(target.id, 'groups:update', { groupId: group.id });
    res.json({ group: groupPayload(group, req.user.id) });
  });

  router.delete('/groups/:id/members/:userId', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (!isGroupMember.get(group.id, req.user.id)) return fail(res, 403, 'Tu n’es pas membre de ce groupe.');
    const targetId = req.params.userId;
    if (!isGroupMember.get(group.id, targetId)) return fail(res, 404, 'Ce joueur n’est pas dans le groupe.');
    if (targetId !== req.user.id && req.user.id !== group.owner_id) {
      return fail(res, 403, 'Seul le propriétaire peut retirer un autre membre.');
    }
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(group.id, targetId);
    if (targetId === group.owner_id) {
      const next = db.prepare('SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at ASC LIMIT 1').get(group.id);
      if (next) {
        db.prepare('UPDATE groups SET owner_id = ? WHERE id = ?').run(next.user_id, group.id);
        notifyUser(next.user_id, 'groups:update', { groupId: group.id });
      } else {
        db.prepare('DELETE FROM group_messages WHERE group_id = ?').run(group.id);
        db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
        return res.json({ ok: true, deleted: true });
      }
    }
    notifyUser(targetId, 'groups:update', { groupId: group.id });
    notifyGroupMembers(group.id, 'groups:update', { groupId: group.id });
    res.json({ ok: true, group: groupPayload(findGroup.get(group.id), req.user.id) });
  });

  router.delete('/groups/:id', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (group.owner_id !== req.user.id) return fail(res, 403, 'Seul le propriétaire peut supprimer le groupe.');
    notifyGroupMembers(group.id, 'groups:update', { groupId: group.id, deleted: true }, req.user.id);
    db.prepare('DELETE FROM group_messages WHERE group_id = ?').run(group.id);
    db.prepare('DELETE FROM group_members WHERE group_id = ?').run(group.id);
    db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
    res.json({ ok: true });
  });

  router.get('/groups/:id/messages', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (!isGroupMember.get(group.id, req.user.id)) return fail(res, 403, 'Tu n’es pas membre de ce groupe.');
    res.json({ messages: groupMessages(group.id, 100) });
  });

  router.post('/groups/:id/messages', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (!isGroupMember.get(group.id, req.user.id)) return fail(res, 403, 'Tu n’es pas membre de ce groupe.');
    const text = cleanText(req.body?.text || '', 500);
    if (!text) return fail(res, 400, 'Message vide.');
    const id = uuid();
    const ts = now();
    db.prepare('INSERT INTO group_messages (id, group_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(id, group.id, req.user.id, text, ts);
    const selfPublic = publicUser(req.user);
    const message = {
      id, groupId: group.id, userId: req.user.id, displayName: req.user.display_name,
      emoji: req.user.emoji, color: req.user.color, text, createdAt: ts,
      avatarUrl: selfPublic.avatarUrl, gravatarHash: selfPublic.gravatarHash,
    };
    notifyGroupMembers(group.id, 'group:message', { groupId: group.id, message }, req.user.id);
    res.status(201).json({ message });
  });

  router.post('/groups/:id/invite-game', authRequired, (req, res) => {
    const group = findGroup.get(req.params.id);
    if (!group) return fail(res, 404, 'Groupe introuvable.');
    if (!isGroupMember.get(group.id, req.user.id)) return fail(res, 403, 'Tu n’es pas membre de ce groupe.');
    const gameId = typeof req.body?.gameId === 'string' ? req.body.gameId.trim() : '';
    if (!gameId) return fail(res, 400, 'Identifiant de partie requis.');
    const game = manager.getGameForMember(gameId, req.user.id);
    if (!game) return fail(res, 404, 'Partie introuvable ou accès refusé.');
    if (game.phase === 'ended') return fail(res, 400, 'Impossible d’inviter dans une partie terminée.');

    const members = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?').all(group.id);
    const invitePayload = {
      gameId: game.id,
      code: game.code,
      gameName: game.name,
      fromUserId: req.user.id,
      fromName: req.user.display_name,
      groupId: group.id,
      groupName: group.name,
      createdAt: now(),
    };

    const invitedUserIds = [];
    for (const m of members) {
      if (m.user_id === req.user.id) continue;
      if (game.players?.[m.user_id]) continue;
      if (!isOnline(m.user_id)) continue;
      if (io && typeof io.to === 'function') {
        io.to(`user:${m.user_id}`).emit('game:invite', invitePayload);
      } else {
        notifyUser(m.user_id, 'game:invite', invitePayload);
      }
      invitedUserIds.push(m.user_id);
    }

    res.json({ ok: true, invitedUserIds, invitedCount: invitedUserIds.length, code: game.code });
  });

  // ───────────────────────────── Games ─────────────────────────────

  router.post('/games', authRequired, (req, res) => {
    const body = req.body || {};
    const game = manager.createGame({
      hostUser: req.user,
      name: body.name,
      role: body.role,
      settings: body.settings,
    });
    res.status(201).json({ gameId: game.id, code: game.code, state: manager.serializeGame(game, req.user.id) });
  });

  router.get('/games/history', authRequired, (req, res) => {
    res.json({ games: manager.listHistoryForUser(req.user.id) });
  });

  router.get('/games/history/:id', authRequired, (req, res) => {
    const game = manager.getHistoryForUser(req.user.id, req.params.id);
    if (!game) return fail(res, 404, 'Partie terminée introuvable.');
    res.json({ game });
  });

  router.get('/games/:id/messages', authRequired, (req, res) => {
    const game = manager.getGameForMember(req.params.id, req.user.id);
    if (!game) return fail(res, 404, 'Partie introuvable ou accès refusé.');
    const channel = CHANNELS.includes(req.query.channel) ? req.query.channel : 'global';

    if (channel === 'squad') {
      const player = game.players?.[req.user.id];
      const channelKey = typeof manager.resolveMessageChannelKey === 'function'
        ? manager.resolveMessageChannelKey(game, req.user.id, 'squad')
        : (player?.squadId ? `squad:${player.squadId}` : null);
      if (!channelKey) {
        return fail(res, 403, "Tu dois appartenir à une escouade pour accéder à ce salon.");
      }
      if (typeof manager.resolveMessageChannelKey === 'function' && typeof manager.getChatHistory === 'function') {
        try {
          const messages = manager.getChatHistory(game, req.user.id, 'squad');
          return res.json({ channel: 'squad', messages });
        } catch (err) {
          if (err instanceof GameError) return fail(res, 403, err.message);
          throw err;
        }
      }
      const rows = db.prepare(
        'SELECT * FROM game_messages WHERE game_id = ? AND channel = ? ORDER BY created_at DESC, rowid DESC LIMIT 150',
      ).all(game.id, channelKey).reverse();
      const messages = rows.map((r) => {
        const p = game.players?.[r.user_id];
        return {
          id: r.id, gameId: r.game_id, channel: 'squad', userId: r.user_id,
          displayName: r.display_name, role: r.role, text: r.text, createdAt: r.created_at,
          emoji: p?.emoji || '💬', color: p?.color || '#ff5a1f',
          avatarUrl: p?.avatarUrl || null, gravatarHash: p?.gravatarHash || null,
        };
      });
      return res.json({ channel: 'squad', messages });
    }

    try {
      const messages = manager.getChatHistory(game, req.user.id, channel);
      res.json({ channel, messages });
    } catch (err) {
      if (err instanceof GameError) return fail(res, 403, err.message);
      throw err;
    }
  });

  // ───────────────────────────── Media (encrypted at rest) ─────────────────────────────

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.mediaMaxBytes, files: 1 } });

  const PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);
  const VIDEO_MIMES = new Set(['video/webm', 'video/mp4', 'video/quicktime', 'video/ogg', 'video/x-matroska']);
  const MIME_EXT = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'image/gif': '.gif',
    'video/webm': '.webm', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/ogg': '.ogv', 'video/x-matroska': '.mkv',
  };

  function mediaMeta(row) {
    return {
      id: row.id, gameId: row.game_id, userId: row.user_id, kind: row.kind, pingId: row.ping_id,
      mime: row.original_mime, size: row.size, durationMs: row.duration_ms, encrypted: !!row.encrypted, createdAt: row.created_at,
    };
  }

  router.post('/games/:id/media', authRequired, (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return fail(res, 413, `Fichier trop volumineux (max ${Math.round(config.mediaMaxBytes / (1024 * 1024))} Mo).`);
        }
        return fail(res, 400, 'Upload invalide.');
      }
      next();
    });
  }, (req, res) => {
    try {
      const game = manager.getGameForMember(req.params.id, req.user.id);
      if (!game) return fail(res, 404, 'Partie introuvable ou accès refusé.');
      const file = req.file;
      if (!file || !file.buffer?.length) return fail(res, 400, 'Aucun fichier reçu.');
      const kind = ['photo', 'video', 'emergency'].includes(req.body?.kind) ? req.body.kind : null;
      if (!kind) return fail(res, 400, 'Type de média invalide (photo, video ou emergency).');
      let mime = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
      if (!mime || mime === 'application/octet-stream') {
        // Some WebViews / mobile browsers send octet-stream for recorded clips or camera photos: infer from extension.
        const ext = String(file.originalname || '').toLowerCase().split('.').pop();
        mime = ({
          webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', ogv: 'video/ogg', mkv: 'video/x-matroska',
          jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif',
        })[ext] || mime;
      }
      if (kind === 'photo' && !PHOTO_MIMES.has(mime)) return fail(res, 415, "Format d'image non pris en charge (JPEG, PNG, WebP ou HEIC).");
      if (kind !== 'photo' && !VIDEO_MIMES.has(mime)) { console.warn('[media] format refusé:', { kind, rawMime: file.mimetype, mime, name: file.originalname }); return fail(res, 415, "Format vidéo non pris en charge (WebM ou MP4)."); }

      let pingId = req.body?.pingId ? String(req.body.pingId) : null;
      if (pingId) {
        if (kind !== 'photo') return fail(res, 400, 'Seules les photos peuvent être attachées à un ping.');
        const ping = (game.pings || []).find((p) => p.id === pingId && p.playerId === req.user.id);
        if (!ping) return fail(res, 400, 'Ping introuvable pour cette photo.');
      }

      const durationMs = isFiniteNumber(Number(req.body?.durationMs)) ? Math.max(0, Math.round(Number(req.body.durationMs))) : null;
      const id = uuid();
      const filename = `${id}.enc`;
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', config.mediaKey, iv);
      const ciphertext = Buffer.concat([cipher.update(file.buffer), cipher.final()]);
      const tag = cipher.getAuthTag();
      const blob = Buffer.concat([iv, tag, ciphertext]);
      fs.writeFileSync(path.join(config.uploadsDir, filename), blob, { mode: 0o600 });

      const ts = now();
      db.prepare(`INSERT INTO media (id, game_id, user_id, kind, ping_id, filename, original_mime, size, duration_ms, encrypted, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`)
        .run(id, game.id, req.user.id, kind, pingId, filename, mime, file.size, durationMs, ts);

      if (pingId && manager.games.has(game.id)) {
        const live = manager.games.get(game.id);
        const ping = live.pings.find((p) => p.id === pingId);
        if (ping) { ping.photoMediaId = id; manager.persist(live); manager.scheduleBroadcast(live); }
      }
      const row = db.prepare('SELECT * FROM media WHERE id = ?').get(id);
      res.status(201).json({ media: mediaMeta(row) });
    } catch (err) {
      console.error('[media upload]', err);
      fail(res, 500, "Impossible d'enregistrer le média.");
    }
  });

  router.get('/games/:id/media', authRequired, (req, res) => {
    const game = manager.getGameForMember(req.params.id, req.user.id);
    if (!game) return fail(res, 404, 'Partie introuvable ou accès refusé.');
    if (!manager.canManage(game, req.user.id)) return fail(res, 403, 'Archivage réservé au GM.');
    const rows = db.prepare('SELECT * FROM media WHERE game_id = ? ORDER BY created_at DESC').all(req.params.id);
    res.json({ media: rows.map(mediaMeta) });
  });

  router.get('/media/:id', authRequired, (req, res) => {
    const media = db.prepare('SELECT * FROM media WHERE id = ?').get(req.params.id);
    if (!media) return fail(res, 404, 'Média introuvable.');
    const game = manager.getGameForMember(media.game_id, req.user.id);
    if (!game) return fail(res, 404, 'Média introuvable.');
    const player = game.players[req.user.id];
    const isManager = manager.canManage(game, req.user.id);
    let allowed = isManager || media.user_id === req.user.id;
    if (!allowed && media.kind === 'photo') {
      if (game.phase === 'ended' || game.phase === 'paused_danger') allowed = true;
      else if (player.role === 'seeker') allowed = true;
    }
    if (!allowed) return fail(res, 403, 'Accès à ce média refusé.');
    try {
      const blob = fs.readFileSync(path.join(config.uploadsDir, media.filename));
      const iv = blob.subarray(0, 12);
      const tag = blob.subarray(12, 28);
      const data = blob.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', config.mediaKey, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(data), decipher.final()]);
      const ext = MIME_EXT[media.original_mime] || '.bin';
      res.setHeader('Content-Type', media.original_mime);
      res.setHeader('Content-Length', plain.length);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="${media.kind}-${media.id.slice(0, 8)}${ext}"`);
      res.send(plain);
    } catch (err) {
      console.error('[media read]', err.message);
      fail(res, 500, 'Impossible de lire le média chiffré.');
    }
  });

  // ───────────────────────────── Speechify TTS ─────────────────────────────

  const ttsSpeakLimiter = config.ttsRateLimit === false
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 5 * 60 * 1000,
        limit: Number.isFinite(config.ttsSpeakRateLimit) ? config.ttsSpeakRateLimit : 30,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) => req.user?.id || req.ip,
        validate: { keyGeneratorIpFallback: false },
        message: { error: 'Trop de requêtes vocales. Réessaie dans quelques minutes.' },
      });

  router.get('/tts/cues', authRequired, (req, res) => {
    res.json({
      enabled: Boolean(tts?.enabled),
      liveEnabled: Boolean(tts?.liveEnabled),
      packAvailable: Boolean(tts?.packAvailable),
      model: tts?.model || DEFAULT_SPEECHIFY_MODEL,
      defaultLang: tts?.defaultLang || 'fr',
      defaultGender: tts?.defaultGender || DEFAULT_TTS_GENDER,
      langs: [...TTS_LANGS],
      genders: [...TTS_GENDERS],
      voices: tts?.voices
        ? { ...tts.voices }
        : {
            male: DEFAULT_VOICE_MALE,
            female: DEFAULT_VOICE_FEMALE,
            fr: DEFAULT_VOICE_FEMALE,
            en: DEFAULT_VOICE_FEMALE,
            zh: DEFAULT_VOICE_FEMALE,
          },
      cues: tts?.cues || TTS_CUES,
    });
  });

  router.get('/tts/pack', authRequired, (req, res) => {
    const manifest = tts?.getPackManifest ? tts.getPackManifest() : null;
    res.json({
      available: Boolean(tts?.packAvailable && manifest),
      model: manifest?.model || tts?.model || DEFAULT_SPEECHIFY_MODEL,
      langs: manifest?.langs || [...TTS_LANGS],
      genders: manifest?.genders || [...TTS_GENDERS],
      voices: manifest?.voices || {
        male: tts?.voices?.male || DEFAULT_VOICE_MALE,
        female: tts?.voices?.female || DEFAULT_VOICE_FEMALE,
      },
      defaultGender: tts?.defaultGender || DEFAULT_TTS_GENDER,
      totalExpected: TTS_CUE_IDS.length * TTS_LANGS.length * TTS_GENDERS.length,
      totalFiles: manifest?.totalFiles ?? 0,
      totalBytes: manifest?.totalBytes ?? 0,
      generatedAt: manifest?.generatedAt || null,
      cues: manifest?.cues || {},
    });
  });

  router.get('/tts/cue/:cueId', authRequired, async (req, res) => {
    const cueId = String(req.params.cueId || '').trim();
    if (!tts || !tts.hasCue(cueId)) {
      return fail(res, 404, 'Réplique audio introuvable.');
    }
    const lang = normalizeLang(req.query.lang, tts.defaultLang || 'fr');
    const rawGender = req.query.gender !== undefined ? String(req.query.gender).trim() : '';
    const gender = rawGender ? normalizeGender(rawGender, tts.defaultGender || DEFAULT_TTS_GENDER) : undefined;
    const text = tts.getCueText(cueId, lang);
    const result = await tts.synthesize({ cueId, lang, gender });
    if (!result.ok || !result.buffer) {
      return res.status(503).json({
        error: result.error || 'Synthèse vocale indisponible.',
        fallback: 'browser_tts',
        text,
        lang,
        gender: gender || tts.defaultGender || DEFAULT_TTS_GENDER,
      });
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', result.buffer.length);
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-TTS-Cache', result.cached ? 'hit' : 'miss');
    res.setHeader('X-TTS-Source', result.source || (result.cached ? 'cache' : 'speechify'));
    res.setHeader('X-TTS-Lang', result.lang || lang);
    res.setHeader('X-TTS-Gender', result.gender || tts.defaultGender || DEFAULT_TTS_GENDER);
    res.send(result.buffer);
  });

  router.post('/tts/speak', authRequired, ttsSpeakLimiter, async (req, res) => {
    const body = req.body || {};
    const lang = normalizeLang(body.lang, tts?.defaultLang || 'fr');
    const rawGender = body.gender !== undefined && body.gender !== null ? String(body.gender).trim() : '';
    const gender = rawGender ? normalizeGender(rawGender, tts?.defaultGender || DEFAULT_TTS_GENDER) : undefined;
    const cueId = typeof body.cueId === 'string' ? body.cueId.trim() : '';
    const rawText = typeof body.text === 'string' ? cleanText(body.text, 280) : '';
    const voiceId = typeof body.voiceId === 'string' ? cleanText(body.voiceId, 80) : '';

    if (!rawText && (!cueId || !tts?.hasCue(cueId))) {
      return fail(res, 400, 'Texte ou identifiant de réplique requis.');
    }
    const text = rawText || tts.getCueText(cueId, lang);
    if (!text) return fail(res, 400, 'Texte TTS vide.');

    if (!tts) {
      return res.status(503).json({
        error: 'Service TTS indisponible.',
        fallback: 'browser_tts',
        text,
        lang,
        gender: gender || DEFAULT_TTS_GENDER,
      });
    }

    const result = await tts.synthesize({
      text: rawText || undefined,
      cueId: rawText ? undefined : cueId,
      lang,
      gender,
      voiceId: voiceId || undefined,
    });
    if (!result.ok) {
      return res.status(503).json({
        error: result.error || 'Synthèse vocale indisponible.',
        fallback: 'browser_tts',
        text: result.text || text,
        lang: result.lang || lang,
        gender: result.gender || gender || tts.defaultGender || DEFAULT_TTS_GENDER,
      });
    }

    res.json({
      id: result.hash,
      url: result.url,
      mime: 'audio/mpeg',
      cached: Boolean(result.cached),
      source: result.source || (result.cached ? 'cache' : 'speechify'),
      text: result.text,
      lang: result.lang || lang,
      gender: result.gender || gender || tts.defaultGender || DEFAULT_TTS_GENDER,
      voiceId: result.voiceId || null,
    });
  });

  router.get('/tts/audio/:hash', authRequired, (req, res) => {
    const hash = String(req.params.hash || '');
    if (!TTS_HASH_RE.test(hash)) {
      return fail(res, 400, 'Identifiant audio invalide.');
    }
    const buf = tts?.readCachedAudio(hash);
    if (!buf) {
      return fail(res, 404, 'Audio introuvable.');
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', buf.length);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  });

  // API 404 fallback
  router.use((req, res) => fail(res, 404, 'Route API introuvable.'));

  return router;
}
