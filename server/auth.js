import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';

export const AVATAR_COLORS = ['#ff5a1f', '#35e0ff', '#b7f34a', '#ffca3a', '#ff5d8f', '#a78bfa', '#4ade80', '#fb923c'];
export const AVATAR_EMOJIS = ['🎯', '🦊', '🐺', '👻', '🥷', '🦉', '🐍', '🔥', '🌙', '⚡', '🕵️', '🐙', '🦇', '🎭', '🧭', '💀'];

export function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

export function signToken(userId, secret) {
  return jwt.sign({ sub: userId }, secret, { expiresIn: '30d' });
}

export function verifyToken(token, secret) {
  return jwt.verify(token, secret);
}

export function gravatarHashForEmail(email) {
  if (!email) return null;
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

/** Returns normalized lowercase email, null when empty, or throws on invalid input. */
export function normalizeEmail(input) {
  if (input === undefined || input === null) return null;
  const email = String(input).trim().toLowerCase();
  if (!email) return null;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    const err = new Error('Adresse e-mail invalide.'); err.code = 'INVALID_EMAIL'; throw err;
  }
  return email;
}

export function avatarUrlForRow(row) {
  if (!row || !row.avatar_file) return null;
  return `/api/avatars/${row.id}?v=${row.avatar_updated_at || 0}`;
}

export function publicUser(row, { includeEmail = false } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    emoji: row.emoji,
    color: row.color,
    createdAt: row.created_at,
    avatarUrl: avatarUrlForRow(row),
    gravatarHash: row.gravatar_hash || null,
    ...(includeEmail ? { email: row.email || null } : {}),
  };
}

export function publicUserFromAlias(row, prefix = '') {
  return {
    id: row[`${prefix}id`],
    username: row[`${prefix}username`],
    displayName: row[`${prefix}display_name`],
    emoji: row[`${prefix}emoji`],
    color: row[`${prefix}color`],
  };
}

export function createAuthMiddleware({ db, jwtSecret }) {
  const getUser = db.prepare('SELECT * FROM users WHERE id = ?');
  function resolveToken(token) {
    if (!token) return null;
    try {
      const payload = verifyToken(token, jwtSecret);
      if (!payload?.sub) return null;
      return getUser.get(payload.sub) || null;
    } catch {
      return null;
    }
  }
  function authRequired(req, res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : (typeof req.query.token === 'string' ? req.query.token : null);
    const user = resolveToken(token);
    if (!user) return res.status(401).json({ error: 'Session expirée ou invalide. Reconnecte-toi.' });
    req.user = user;
    next();
  }
  return { authRequired, resolveToken };
}
