import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { getIceConfig } from '../lib/api';
import { socketAck } from '../lib/socket';
import type { Role } from '../lib/types';

export interface VoiceMember {
  id: string;
  displayName: string;
  emoji: string;
  color?: string;
  role?: Role;
  avatarUrl?: string | null;
  gravatarHash?: string | null;
}

export type PeerState = 'connecting' | 'connected' | 'failed';

export interface VoiceChat {
  joined: boolean;
  connecting: boolean;
  muted: boolean;
  deafened: boolean;
  members: VoiceMember[];
  peerStates: Record<string, PeerState>;
  error: string | null;
  join: () => Promise<void>;
  leave: () => void;
  toggleMute: () => void;
  toggleDeafen: () => void;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  audio: HTMLAudioElement | null;
  pending: RTCIceCandidateInit[];
  hasRemote: boolean;
}

function friendlyMediaError(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Micro refusé. Autorise le microphone puis réessaie.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Aucun microphone détecté sur cet appareil.';
  if (name === 'NotReadableError') return 'Micro déjà utilisé par une autre application.';
  return 'Impossible d’activer le microphone (HTTPS requis).';
}

/**
 * WebRTC mesh voice chat for a game. Audio is peer-to-peer; the server only relays SDP/ICE signals.
 */
export function useVoiceChat(socket: Socket | null, myId: string, stateMembers: VoiceMember[], enabled: boolean): VoiceChat {
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [members, setMembers] = useState<VoiceMember[]>(stateMembers);
  const [peerStates, setPeerStates] = useState<Record<string, PeerState>>({});
  const [error, setError] = useState<string | null>(null);

  const joinedRef = useRef(false);
  const mutedRef = useRef(false);
  const deafenedRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const iceRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);
  const socketRef = useRef<Socket | null>(socket);
  const myIdRef = useRef(myId);
  const stateMembersSig = stateMembers.map((m) => m.id).sort().join(',');
  const lastMembersSigRef = useRef('');
  socketRef.current = socket;
  myIdRef.current = myId;

  const setPeerState = useCallback((id: string, st: PeerState | null) => {
    setPeerStates((prev) => {
      const next = { ...prev };
      if (st === null) delete next[id]; else next[id] = st;
      return next;
    });
  }, []);

  const cleanupPeer = useCallback((id: string) => {
    const entry = peersRef.current.get(id);
    if (!entry) return;
    peersRef.current.delete(id);
    try { entry.pc.onicecandidate = null; entry.pc.ontrack = null; entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch { /* ignore */ }
    if (entry.audio) { try { entry.audio.srcObject = null; entry.audio.remove(); } catch { /* ignore */ } }
    setPeerState(id, null);
  }, [setPeerState]);

  const teardown = useCallback((notifyServer: boolean) => {
    const s = socketRef.current;
    if (notifyServer && joinedRef.current && s?.connected) { try { s.emit('voice:leave', {}); } catch { /* ignore */ } }
    for (const id of [...peersRef.current.keys()]) cleanupPeer(id);
    if (localStreamRef.current) { try { localStreamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } localStreamRef.current = null; }
    joinedRef.current = false;
    setJoined(false);
    setConnecting(false);
    setPeerStates({});
    setMuted(false); mutedRef.current = false;
    setDeafened(false); deafenedRef.current = false;
  }, [cleanupPeer]);

  const signal = useCallback((to: string, data: unknown) => {
    const s = socketRef.current;
    if (s?.connected) s.emit('voice:signal', { to, signal: data });
  }, []);

  const createPeer = useCallback((id: string): PeerEntry => {
    const pc = new RTCPeerConnection({ iceServers: iceRef.current });
    const entry: PeerEntry = { pc, audio: null, pending: [], hasRemote: false };
    peersRef.current.set(id, entry);
    setPeerState(id, 'connecting');
    const stream = localStreamRef.current;
    if (stream) for (const track of stream.getTracks()) { try { pc.addTrack(track, stream); } catch { /* ignore */ } }
    pc.onicecandidate = (e) => {
      if (e.candidate) signal(id, { type: 'candidate', candidate: typeof e.candidate.toJSON === 'function' ? e.candidate.toJSON() : e.candidate });
    };
    pc.ontrack = (e) => {
      const audio = entry.audio || new Audio();
      audio.autoplay = true;
      audio.muted = deafenedRef.current;
      audio.setAttribute('playsinline', 'true');
      audio.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;';
      if (!entry.audio) { entry.audio = audio; document.body.appendChild(audio); }
      audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      audio.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') setPeerState(id, 'connected');
      else if (st === 'failed') setPeerState(id, 'failed');
      else if (st === 'disconnected' || st === 'closed') setPeerState(id, 'connecting');
    };
    return entry;
  }, [setPeerState, signal]);

  const join = useCallback(async () => {
    const s = socketRef.current;
    if (!s || joinedRef.current || connecting) return;
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Le voice chat n’est pas pris en charge par ce navigateur.'); return;
    }
    setConnecting(true); setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      localStreamRef.current = stream;
      mutedRef.current = false; deafenedRef.current = false; setMuted(false); setDeafened(false);
      const cfg = await getIceConfig();
      if (cfg?.iceServers?.length) iceRef.current = cfg.iceServers;
      const ack = await socketAck<{ peers: VoiceMember[]; members: VoiceMember[] }>('voice:join');
      joinedRef.current = true;
      setJoined(true);
      setMembers(ack.members || []);
      for (const p of ack.peers || []) {
        if (p.id === myIdRef.current) continue;
        const entry = createPeer(p.id);
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        signal(p.id, { type: 'offer', sdp: entry.pc.localDescription });
      }
    } catch (err: any) {
      if (localStreamRef.current) { try { localStreamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } localStreamRef.current = null; }
      setError(err?.name ? friendlyMediaError(err) : (err?.message || 'Connexion vocale impossible.'));
      joinedRef.current = false; setJoined(false);
    } finally { setConnecting(false); }
  }, [connecting, createPeer, signal]);

  const leave = useCallback(() => { teardown(true); setError(null); }, [teardown]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next; setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
  }, []);

  const toggleDeafen = useCallback(() => {
    const next = !deafenedRef.current;
    deafenedRef.current = next; setDeafened(next);
    for (const entry of peersRef.current.values()) if (entry.audio) entry.audio.muted = next;
  }, []);

  // Sync member list from game state snapshots.
  useEffect(() => {
    if (lastMembersSigRef.current === stateMembersSig && stateMembersSig !== '') return;
    const stateIds = stateMembers.map((m) => m.id).sort().join(',');
    setMembers((prev) => {
      const prevIds = prev.map((m) => m.id).sort().join(',');
      return prevIds === stateIds ? prev : stateMembers;
    });
    // Only follow state snapshots when they are fresher than our local voice:update list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateMembersSig]);

  // Socket signalling listeners.
  useEffect(() => {
    if (!socket) return;
    const onUpdate = (p: { members?: VoiceMember[] }) => {
      if (Array.isArray(p?.members)) {
        setMembers(p.members);
        lastMembersSigRef.current = p.members.map((m) => m.id).sort().join(',');
      }
    };
    const onPeerJoined = (p: { userId?: string }) => {
      if (!p?.userId || p.userId === myIdRef.current || !joinedRef.current) return;
      if (!peersRef.current.has(p.userId)) setPeerState(p.userId, 'connecting');
    };
    const onPeerLeft = (p: { userId?: string }) => {
      if (p?.userId) cleanupPeer(p.userId);
    };
    const onSignal = async (p: { from?: string; signal?: any }) => {
      const from = p?.from; const sg = p?.signal;
      if (!from || !sg || from === myIdRef.current || !joinedRef.current) return;
      try {
        let entry = peersRef.current.get(from);
        if (sg.type === 'offer') {
          if (!entry) entry = createPeer(from);
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sg.sdp));
          entry.hasRemote = true;
          for (const c of entry.pending.splice(0)) { try { await entry.pc.addIceCandidate(c); } catch { /* ignore */ } }
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          signal(from, { type: 'answer', sdp: entry.pc.localDescription });
        } else if (sg.type === 'answer') {
          if (!entry) return;
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sg.sdp));
          entry.hasRemote = true;
          for (const c of entry.pending.splice(0)) { try { await entry.pc.addIceCandidate(c); } catch { /* ignore */ } }
        } else if (sg.type === 'candidate' && sg.candidate) {
          if (!entry) return;
          if (entry.hasRemote) { try { await entry.pc.addIceCandidate(sg.candidate); } catch { /* ignore */ } }
          else entry.pending.push(sg.candidate);
        }
      } catch { setPeerState(from, 'failed'); }
    };
    const onDisconnect = () => {
      if (joinedRef.current) teardown(false);
    };
    socket.on('voice:update', onUpdate);
    socket.on('voice:peer-joined', onPeerJoined);
    socket.on('voice:peer-left', onPeerLeft);
    socket.on('voice:signal', onSignal);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('voice:update', onUpdate);
      socket.off('voice:peer-joined', onPeerJoined);
      socket.off('voice:peer-left', onPeerLeft);
      socket.off('voice:signal', onSignal);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket, cleanupPeer, createPeer, setPeerState, signal, teardown]);

  // Leave automatically when voice is not available (game ended/unmounted).
  useEffect(() => {
    if (!enabled && joinedRef.current) teardown(true);
  }, [enabled, teardown]);
  useEffect(() => () => { teardown(true); }, [teardown]);

  return { joined, connecting, muted, deafened, members, peerStates, error, join, leave, toggleMute, toggleDeafen };
}
