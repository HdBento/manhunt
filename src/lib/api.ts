import { Capacitor } from '@capacitor/core';
import { buildProtocolHeaders, setUpgradeRequired } from './protocol';
import type {
  Channel,
  ChatMessage,
  ConfigResponse,
  IceConfig,
  MediaMeta,
  TtsCueId,
  TtsCuesResponse,
  TtsLang,
  TtsSpeakResponse,
  TtsVoiceGender,
  User,
} from './types';

const TOKEN_KEY = 'mh_token';
const SERVER_KEY = 'mh_server_url';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export class UpgradeRequiredError extends ApiError {
  code = 'upgrade_required' as const;
  minClientProtocol?: number;
  minClientVersion?: string;
  serverVersion?: string;
  protocolVersion?: number;

  constructor(
    message: string,
    meta: {
      minClientProtocol?: number;
      minClientVersion?: string;
      serverVersion?: string;
      protocolVersion?: number;
    } = {},
  ) {
    super(message, 426);
    this.name = 'UpgradeRequiredError';
    this.minClientProtocol = meta.minClientProtocol;
    this.minClientVersion = meta.minClientVersion;
    this.serverVersion = meta.serverVersion;
    this.protocolVersion = meta.protocolVersion;
  }
}

export function getApiToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function setApiToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export function isNativeApp(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export function normalizeServerUrl(input: string): string {
  let raw = input.trim();
  if (!raw) throw new Error('Entre l’adresse du serveur (ex. https://manhunt.mondomaine.fr).');
  if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Adresse de serveur invalide.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Le serveur doit utiliser http:// ou https://.');
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/, '')}`;
}

export function getServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_KEY);
    if (saved) return saved.replace(/\/$/, '');
  } catch { /* ignore */ }
  const envUrl = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (envUrl) return envUrl.replace(/\/$/, '');
  if (isNativeApp()) return '';
  return window.location.origin;
}

export function hasServerUrl(): boolean {
  return !!getServerUrl();
}

export function setServerUrl(input: string): string {
  const url = normalizeServerUrl(input);
  try { localStorage.setItem(SERVER_KEY, url); } catch { /* ignore */ }
  return url;
}

export function clearServerUrl() {
  try { localStorage.removeItem(SERVER_KEY); } catch { /* ignore */ }
}

/** Resolve a server-relative asset path (e.g. /api/avatars/...) against the configured server URL. */
export function serverAssetUrl(pathOrUrl?: string | null): string {
  if (!pathOrUrl) return '';
  if (/^(https?:|blob:|data:)/i.test(pathOrUrl)) return pathOrUrl;
  return `${getServerUrl()}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function mediaUrl(mediaId: string): string {
  const base = getServerUrl();
  return `${base}/api/media/${encodeURIComponent(mediaId)}?token=${encodeURIComponent(getApiToken() || '')}`;
}

export function ttsAudioUrl(pathOrHash: string): string {
  const base = getServerUrl();
  const token = encodeURIComponent(getApiToken() || '');
  if (pathOrHash.startsWith('/')) {
    const sep = pathOrHash.includes('?') ? '&' : '?';
    return `${base}${pathOrHash}${token ? `${sep}token=${token}` : ''}`;
  }
  return `${base}/api/tts/audio/${encodeURIComponent(pathOrHash)}${token ? `?token=${token}` : ''}`;
}

interface ApiOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  token?: string | null;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const base = getServerUrl();
  if (!base) throw new ApiError('Aucun serveur configuré.', 0);
  const headers: Record<string, string> = {
    ...buildProtocolHeaders(),
  };
  const token = options.token === undefined ? getApiToken() : options.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { method: options.method || (body ? 'POST' : 'GET'), headers, body, signal: options.signal });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError('Serveur injoignable. Vérifie ta connexion et l’adresse du serveur.', 0);
  }
  let data: any = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (res.status === 426) {
    const msg = data?.error || 'Version de l’application trop ancienne. Mets à jour Manhunt.';
    const meta = {
      minClientProtocol: typeof data?.minClientProtocol === 'number' ? data.minClientProtocol : undefined,
      minClientVersion: typeof data?.minClientVersion === 'string' ? data.minClientVersion : undefined,
      serverVersion: typeof data?.serverVersion === 'string' ? data.serverVersion : undefined,
      protocolVersion: typeof data?.protocolVersion === 'number' ? data.protocolVersion : undefined,
    };
    setUpgradeRequired({ error: msg, code: 'upgrade_required', ...meta });
    throw new UpgradeRequiredError(msg, meta);
  }
  if (!res.ok) throw new ApiError(data?.error || `Erreur ${res.status}`, res.status);
  return data as T;
}

export async function uploadMedia(
  gameId: string,
  blob: Blob,
  kind: 'photo' | 'video' | 'emergency',
  extra: { pingId?: string | null; durationMs?: number | null; filename?: string } = {},
): Promise<MediaMeta> {
  const form = new FormData();
  // Strip codec parameters from the multipart Content-Type (e.g. "video/webm;codecs=vp8,opus" -> "video/webm").
  const cleanBlob = blob.type.includes(';') ? new Blob([blob], { type: blob.type.split(';')[0] }) : blob;
  const ext = cleanBlob.type.includes('mp4') ? 'mp4' : cleanBlob.type.includes('webm') ? 'webm' : cleanBlob.type.includes('png') ? 'png' : cleanBlob.type.includes('webp') ? 'webp' : 'jpg';
  const filename = extra.filename || `${kind}-${Date.now()}.${ext}`;
  form.append('file', cleanBlob, filename);
  form.append('kind', kind);
  if (extra.pingId) form.append('pingId', extra.pingId);
  if (extra.durationMs != null) form.append('durationMs', String(Math.round(extra.durationMs)));
  const data = await api<{ media: MediaMeta }>(`/api/games/${gameId}/media`, { method: 'POST', form });
  return data.media;
}

export async function getConfig(): Promise<ConfigResponse | null> {
  try {
    return await api<ConfigResponse>('/api/config', { token: null });
  } catch { return null; }
}

export async function getIceConfig(): Promise<IceConfig | null> {
  return getConfig();
}

export async function getMessages(gameId: string, channel: Channel): Promise<ChatMessage[]> {
  const data = await api<{ messages: ChatMessage[] }>(
    `/api/games/${encodeURIComponent(gameId)}/messages?channel=${encodeURIComponent(channel)}`,
  );
  return data.messages || [];
}

export async function inviteGroupToGame(groupId: string, gameId: string): Promise<{ ok: boolean; invitedUserIds?: string[] }> {
  return api<{ ok: boolean; invitedUserIds?: string[] }>(
    `/api/groups/${encodeURIComponent(groupId)}/invite-game`,
    { method: 'POST', body: { gameId } },
  );
}

export async function getTtsCues(): Promise<TtsCuesResponse | null> {
  try {
    return await api<TtsCuesResponse>('/api/tts/cues');
  } catch { return null; }
}

export async function requestTtsSpeak(payload: {
  cueId?: TtsCueId;
  text?: string;
  lang?: TtsLang;
  gender?: TtsVoiceGender;
  voiceId?: string;
}): Promise<TtsSpeakResponse> {
  return api<TtsSpeakResponse>('/api/tts/speak', { method: 'POST', body: payload });
}

export function shareBaseUrl(): string {
  if (isNativeApp()) return getServerUrl() || window.location.origin;
  return window.location.origin;
}

export function joinShareLink(code: string): string {
  return `${shareBaseUrl()}/?join=${encodeURIComponent(code)}`;
}

export async function uploadAvatar(file: File | Blob, filename?: string): Promise<User> {
  const form = new FormData();
  const name = filename || ('avatar-' + Date.now() + '.png');
  form.append('file', file, name);
  const data = await api<{ user: User }>('/api/auth/avatar', { method: 'POST', form });
  return data.user;
}

export async function deleteAvatar(): Promise<User> {
  const data = await api<{ user: User }>('/api/auth/avatar', { method: 'DELETE' });
  return data.user;
}
