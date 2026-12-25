import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const ROOT = path.resolve(import.meta.dirname, '..');

function deriveKey(raw) {
  if (!raw) return crypto.createHash('sha256').update('manhunt-dev-media-key-change-me').digest();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return crypto.createHash('sha256').update(raw).digest();
}

function parseIceServers() {
  if (process.env.ICE_SERVERS) {
    try {
      const parsed = JSON.parse(process.env.ICE_SERVERS);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch { /* ignore malformed env */ }
  }
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    servers.push({
      urls: process.env.TURN_URL,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  return servers;
}

export function loadConfig(overrides = {}) {
  const env = process.env.NODE_ENV || 'development';
  const dataDir = path.resolve(overrides.dataDir || process.env.DATA_DIR || path.join(ROOT, 'data'));
  fs.mkdirSync(dataDir, { recursive: true });
  const uploadsDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const avatarsDir = path.join(dataDir, 'avatars');
  fs.mkdirSync(avatarsDir, { recursive: true });
  const ttsCacheDir = path.join(dataDir, 'tts-cache');
  fs.mkdirSync(ttsCacheDir, { recursive: true });

  const jwtSecret = overrides.jwtSecret || process.env.JWT_SECRET || 'manhunt-dev-jwt-secret-change-me-in-production';
  const mediaKey = deriveKey(overrides.mediaKey || process.env.MEDIA_ENCRYPTION_KEY);

  return {
    env,
    rootDir: ROOT,
    distDir: overrides.distDir || path.join(ROOT, 'dist'),
    dataDir,
    uploadsDir,
    avatarsDir,
    ttsCacheDir,
    dbPath: path.join(dataDir, 'manhunt.db'),
    port: overrides.port ?? Number(process.env.PORT || 3000),
    jwtSecret,
    mediaKey,
    mediaMaxBytes: overrides.mediaMaxBytes ?? Number(process.env.MEDIA_MAX_MB || 80) * 1024 * 1024,
    iceServers: parseIceServers(),
    authRateLimit: overrides.authRateLimit ?? (env !== 'test'),
    serveWeb: overrides.serveWeb ?? true,
    publicUrl: process.env.PUBLIC_URL || '',
    speechifyApiKey: overrides.speechifyApiKey ?? (process.env.SPEECHIFY_API_KEY || ''),
    speechifyApiUrl: overrides.speechifyApiUrl || process.env.SPEECHIFY_API_URL || 'https://api.sws.speechify.com/v1/audio/speech',
    speechifyVoicesUrl: overrides.speechifyVoicesUrl || process.env.SPEECHIFY_VOICES_URL || 'https://api.sws.speechify.com/v1/voices',
    speechifyModel: overrides.speechifyModel || process.env.SPEECHIFY_MODEL || 'simba-3.5',
    speechifyVoiceFr: overrides.speechifyVoiceFr ?? (process.env.SPEECHIFY_VOICE_FR || ''),
    speechifyVoiceEn: overrides.speechifyVoiceEn ?? (process.env.SPEECHIFY_VOICE_EN || ''),
    speechifyVoiceZh: overrides.speechifyVoiceZh ?? (process.env.SPEECHIFY_VOICE_ZH || ''),
    speechifyVoiceMale: overrides.speechifyVoiceMale ?? (process.env.SPEECHIFY_VOICE_MALE || ''),
    speechifyVoiceFemale: overrides.speechifyVoiceFemale ?? (process.env.SPEECHIFY_VOICE_FEMALE || ''),
    speechifyDefaultGender: overrides.speechifyDefaultGender ?? (process.env.SPEECHIFY_DEFAULT_GENDER || 'female'),
    ttsPackDir: overrides.ttsPackDir || path.join(ROOT, 'server', 'assets', 'tts-pack'),
  };
}
