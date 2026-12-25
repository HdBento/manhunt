import fs from 'node:fs';
import path from 'node:path';

export const PROTOCOL_VERSION = 2;
export const MIN_SUPPORTED_PROTOCOL = 2;
export const MIN_COMPAT_CLIENT_VERSION = '2.0.0';
export const SUPPORTED_PROTOCOLS = Object.freeze([2]);

export const SERVER_CAPABILITIES = Object.freeze([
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
]);

export const HEADER_CLIENT_PROTOCOL = 'x-manhunt-protocol';
export const HEADER_CLIENT_VERSION = 'x-manhunt-client-version';
export const HEADER_CLIENT_PLATFORM = 'x-manhunt-platform';
export const HEADER_SERVER_PROTOCOL = 'X-Manhunt-Server-Protocol';
export const HEADER_MIN_PROTOCOL = 'X-Manhunt-Min-Protocol';
export const HEADER_SERVER_VERSION = 'X-Manhunt-Server-Version';

export function parseSemver(version) {
  if (typeof version !== 'string') return null;
  const m = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

function resolveServerVersion() {
  try {
    const pkgPath = path.resolve(import.meta.dirname, '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const raw = typeof pkg?.version === 'string' ? pkg.version.trim() : '';
    if (raw && compareSemver(raw, '2.1.0') >= 0) return raw;
  } catch { /* fallback to default */ }
  return '2.1.0';
}

export const SERVER_VERSION = resolveServerVersion();

export function parseProtocolVersion(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function getProtocolInfo() {
  return {
    serverVersion: SERVER_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    minClientProtocol: MIN_SUPPORTED_PROTOCOL,
    minClientVersion: MIN_COMPAT_CLIENT_VERSION,
    supportedProtocols: [...SUPPORTED_PROTOCOLS],
    capabilities: [...SERVER_CAPABILITIES],
  };
}

/**
 * Evaluates optional client handshake metadata from HTTP headers or Socket.IO auth.
 * - Omitted protocolVersion (legacy v2.0.0 clients) ALWAYS succeeds seamlessly.
 * - Explicit protocolVersion < MIN_SUPPORTED_PROTOCOL returns compatible: false (426 upgrade_required).
 * - Future protocolVersion >= PROTOCOL_VERSION negotiates cleanly to PROTOCOL_VERSION.
 */
export function negotiateClientHandshake(meta = {}) {
  const input = meta && typeof meta === 'object' ? meta : {};
  const parsedProtocol = parseProtocolVersion(input.protocolVersion);
  const rawClientVersion = typeof input.clientVersion === 'string' ? input.clientVersion.trim().slice(0, 32) : '';
  const clientVersion = rawClientVersion || null;
  const rawPlatform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase().slice(0, 24) : '';
  const platform = rawPlatform || 'unknown';
  const capabilities = Array.isArray(input.capabilities)
    ? [...new Set(input.capabilities.filter((c) => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim().slice(0, 48)))].slice(0, 40)
    : [];

  const explicitlyUnsupported = parsedProtocol !== null && parsedProtocol < MIN_SUPPORTED_PROTOCOL;
  const compatible = !explicitlyUnsupported;
  const negotiatedProtocol = compatible
    ? (parsedProtocol !== null ? Math.min(Math.floor(parsedProtocol), PROTOCOL_VERSION) : PROTOCOL_VERSION)
    : null;

  const updateRecommended = Boolean(
    clientVersion && parseSemver(clientVersion) && compareSemver(clientVersion, SERVER_VERSION) < 0,
  );

  const clientMeta = {
    protocolVersion: parsedProtocol,
    negotiatedProtocol,
    clientVersion,
    platform,
    capabilities,
    legacyV200: parsedProtocol === null && !clientVersion,
  };

  const welcomePayload = {
    serverVersion: SERVER_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    negotiatedProtocol: negotiatedProtocol ?? PROTOCOL_VERSION,
    minClientProtocol: MIN_SUPPORTED_PROTOCOL,
    minClientVersion: MIN_COMPAT_CLIENT_VERSION,
    supportedProtocols: [...SUPPORTED_PROTOCOLS],
    capabilities: [...SERVER_CAPABILITIES],
    updateRecommended,
  };

  return {
    ok: compatible,
    compatible,
    code: compatible ? null : 'upgrade_required',
    error: compatible
      ? null
      : `Version de l’application trop ancienne (protocole ${parsedProtocol} < ${MIN_SUPPORTED_PROTOCOL}). Mets à jour Manhunt vers la version ${MIN_COMPAT_CLIENT_VERSION} ou supérieure.`,
    serverVersion: SERVER_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    negotiatedProtocol,
    minClientProtocol: MIN_SUPPORTED_PROTOCOL,
    minClientVersion: MIN_COMPAT_CLIENT_VERSION,
    supportedProtocols: [...SUPPORTED_PROTOCOLS],
    capabilities: [...SERVER_CAPABILITIES],
    updateRecommended,
    clientMeta,
    welcomePayload,
  };
}

/**
 * Express middleware:
 * - Always attaches X-Manhunt-Server-Protocol, X-Manhunt-Min-Protocol, X-Manhunt-Server-Version.
 * - Inspects optional X-Manhunt-Protocol & X-Manhunt-Client-Version headers.
 * - Rejects with HTTP 426 Upgrade Required ONLY when X-Manhunt-Protocol is explicitly < MIN_SUPPORTED_PROTOCOL.
 */
export function createProtocolMiddleware() {
  return function protocolCompatibilityMiddleware(req, res, next) {
    res.setHeader(HEADER_SERVER_PROTOCOL, String(PROTOCOL_VERSION));
    res.setHeader(HEADER_MIN_PROTOCOL, String(MIN_SUPPORTED_PROTOCOL));
    res.setHeader(HEADER_SERVER_VERSION, SERVER_VERSION);

    if (req.method === 'OPTIONS') return next();

    const negotiation = negotiateClientHandshake({
      protocolVersion: req.get(HEADER_CLIENT_PROTOCOL),
      clientVersion: req.get(HEADER_CLIENT_VERSION),
      platform: req.get(HEADER_CLIENT_PLATFORM),
    });

    req.clientProtocol = negotiation.clientMeta;

    if (!negotiation.ok) {
      return res.status(426).json({
        error: negotiation.error,
        code: 'upgrade_required',
        minClientProtocol: MIN_SUPPORTED_PROTOCOL,
        minClientVersion: MIN_COMPAT_CLIENT_VERSION,
        serverVersion: SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
      });
    }

    return next();
  };
}
