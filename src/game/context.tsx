import { createContext, useContext } from 'react';
import type { Socket } from 'socket.io-client';
import type { PickMode } from '../components/MapView';
import type { GameState, GeoFix, IncomingStream, StreamKind } from '../lib/types';
import type { VoiceChat } from './useVoice';

export type GameTab = 'partie' | 'chat' | 'joueurs' | 'journal' | 'gm' | 'reglages';

export interface StreamChunk {
  seq: number;
  blob: Blob;
  ts: number;
}

export interface MediaShareState {
  status: 'idle' | 'starting' | 'sharing' | 'error';
  kind: StreamKind | null;
  error: string | null;
  previewStream: MediaStream | null;
  start: (kind: StreamKind) => Promise<void>;
  stop: () => void;
}

export interface GameContextValue {
  state: GameState;
  now: number;
  serverNow: number;
  online: boolean;
  socket: Socket | null;
  myFix: GeoFix | null;
  pickMode: PickMode;
  setPickMode: (m: PickMode) => void;
  updateSettings: (patch: Record<string, unknown>) => Promise<void>;
  act: <T = any>(event: string, payload?: unknown) => Promise<T>;
  openRecorder: () => void;
  openDangerModal: (kind: 'danger' | 'injury') => void;
  openVoice: () => void;
  openTab: (tab: GameTab) => void;
  heartbeat: { meters: number | null; intensity: number };
  voice: VoiceChat;
  mediaShare: MediaShareState;
  streams: Record<string, IncomingStream>;
  streamTick: number;
  getChunks: (key: string) => StreamChunk[];
}

export const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used inside GameContext');
  return ctx;
}
