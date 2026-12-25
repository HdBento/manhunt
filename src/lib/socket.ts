import { io, type Socket } from 'socket.io-client';
import { getApiToken, getServerUrl } from './api';
import {
  buildSocketAuthMeta,
  setServerWelcome,
  setUpgradeRequired,
  type ServerWelcomePayload,
} from './protocol';

let socket: Socket | null = null;
let socketToken: string | null = null;
let socketUrl = '';

export function getSocket(): Socket {
  const token = getApiToken();
  const base = getServerUrl();
  if (!token) throw new Error('Session expirée. Reconnecte-toi.');
  if (!base) throw new Error('Aucun serveur configuré.');
  if (socket && (socketToken !== token || socketUrl !== base)) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  if (!socket) {
    socket = io(base, {
      auth: buildSocketAuthMeta(token),
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 400,
      reconnectionDelayMax: 3000,
      timeout: 8000,
    });
    socket.on('server:welcome', (welcome: ServerWelcomePayload) => {
      setServerWelcome(welcome);
      setUpgradeRequired(null);
    });
    socket.on('connect_error', (err: any) => {
      if (err?.data?.code === 'upgrade_required') {
        setUpgradeRequired({
          error: err.message || 'Version de l’application trop ancienne. Mets à jour Manhunt.',
          code: 'upgrade_required',
          minClientProtocol: err.data.minClientProtocol,
          minClientVersion: err.data.minClientVersion,
          serverVersion: err.data.serverVersion,
          protocolVersion: err.data.protocolVersion,
        });
      }
    });
    socketToken = token;
    socketUrl = base;
  }
  return socket;
}

export function peekSocket(): Socket | null {
  return socket;
}

export function resetSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
  }
  socket = null;
  socketToken = null;
  socketUrl = '';
}

export async function socketAck<T = Record<string, unknown>>(event: string, payload: unknown = {}, timeoutMs = 10000): Promise<T> {
  const s = getSocket();
  let res: any;
  try {
    res = await s.timeout(timeoutMs).emitWithAck(event, payload ?? {});
  } catch (err: any) {
    if (String(err?.message || '').includes('timeout')) throw new Error('Le serveur ne répond pas. Vérifie ta connexion.');
    throw new Error(err?.message || 'Connexion au serveur impossible.');
  }
  if (!res || res.ok !== true) throw new Error(res?.error || 'Action refusée.');
  return res as T;
}
