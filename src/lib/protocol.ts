import { Capacitor } from '@capacitor/core';

export const CLIENT_VERSION = '2.1.0';
export const CLIENT_PROTOCOL_VERSION = 2;

export const CLIENT_CAPABILITIES = [
  'squads',
  'shop_custom',
  'gm_live_rules',
  'gm_bounty',
  'gm_markers',
  'tts_multilang_3',
  'tts_gender',
  'map_3d',
  'offline_map',
  'private_voice',
] as const;

export type ClientCapability = (typeof CLIENT_CAPABILITIES)[number];
export type ClientPlatform = 'android' | 'ios' | 'web';

export const HEADER_CLIENT_VERSION = 'X-Manhunt-Client-Version';
export const HEADER_CLIENT_PROTOCOL = 'X-Manhunt-Protocol';
export const HEADER_CLIENT_PLATFORM = 'X-Manhunt-Platform';

export interface ServerWelcomePayload {
  serverVersion: string;
  protocolVersion: number;
  negotiatedProtocol?: number;
  minClientProtocol: number;
  minClientVersion: string;
  supportedProtocols?: number[];
  capabilities: string[];
  updateRecommended: boolean;
}

export interface UpgradeRequiredInfo {
  error: string;
  code: 'upgrade_required';
  minClientProtocol?: number;
  minClientVersion?: string;
  serverVersion?: string;
  protocolVersion?: number;
}

export function detectPlatform(): ClientPlatform {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android') return 'android';
    if (p === 'ios') return 'ios';
  } catch {
    // Fallback to web
  }
  return 'web';
}

export function buildProtocolHeaders(): Record<string, string> {
  return {
    [HEADER_CLIENT_VERSION]: CLIENT_VERSION,
    [HEADER_CLIENT_PROTOCOL]: String(CLIENT_PROTOCOL_VERSION),
    [HEADER_CLIENT_PLATFORM]: detectPlatform(),
  };
}

export function buildSocketAuthMeta(token: string): {
  token: string;
  clientVersion: string;
  protocolVersion: number;
  platform: ClientPlatform;
  capabilities: string[];
} {
  return {
    token,
    clientVersion: CLIENT_VERSION,
    protocolVersion: CLIENT_PROTOCOL_VERSION,
    platform: detectPlatform(),
    capabilities: [...CLIENT_CAPABILITIES],
  };
}

let currentWelcome: ServerWelcomePayload | null = null;
let currentUpgrade: UpgradeRequiredInfo | null = null;

const welcomeListeners = new Set<(w: ServerWelcomePayload | null) => void>();
const upgradeListeners = new Set<(u: UpgradeRequiredInfo | null) => void>();

export function getServerWelcome(): ServerWelcomePayload | null {
  return currentWelcome;
}

export function setServerWelcome(payload: ServerWelcomePayload | null): void {
  currentWelcome = payload && typeof payload === 'object' ? {
    serverVersion: String(payload.serverVersion || ''),
    protocolVersion: Number(payload.protocolVersion) || CLIENT_PROTOCOL_VERSION,
    negotiatedProtocol: payload.negotiatedProtocol != null ? Number(payload.negotiatedProtocol) : undefined,
    minClientProtocol: Number(payload.minClientProtocol) || CLIENT_PROTOCOL_VERSION,
    minClientVersion: String(payload.minClientVersion || '2.0.0'),
    supportedProtocols: Array.isArray(payload.supportedProtocols) ? payload.supportedProtocols : undefined,
    capabilities: Array.isArray(payload.capabilities) ? payload.capabilities.map(String) : [],
    updateRecommended: Boolean(payload.updateRecommended),
  } : null;
  for (const cb of welcomeListeners) {
    try { cb(currentWelcome); } catch { /* ignore */ }
  }
}

export function hasServerCapability(cap: string): boolean {
  if (!currentWelcome) return true;
  return currentWelcome.capabilities.includes(cap);
}

export function subscribeServerWelcome(cb: (w: ServerWelcomePayload | null) => void): () => void {
  welcomeListeners.add(cb);
  cb(currentWelcome);
  return () => { welcomeListeners.delete(cb); };
}

export function getUpgradeRequired(): UpgradeRequiredInfo | null {
  return currentUpgrade;
}

export function setUpgradeRequired(info: UpgradeRequiredInfo | null): void {
  currentUpgrade = info;
  for (const cb of upgradeListeners) {
    try { cb(currentUpgrade); } catch { /* ignore */ }
  }
}

export function subscribeUpgradeRequired(cb: (u: UpgradeRequiredInfo | null) => void): () => void {
  upgradeListeners.add(cb);
  cb(currentUpgrade);
  return () => { upgradeListeners.delete(cb); };
}
