import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { getIceConfig } from '../lib/api';
import { socketAck } from '../lib/socket';
import type { VoiceChannel, VoiceMember } from '../lib/types';
import { toast } from '../store/toast';

export type { VoiceMember };

export type PeerState = 'connecting' | 'connected' | 'failed';

export type VoiceRoomsMap = Partial<Record<VoiceChannel, VoiceMember[]>>;

export interface VoiceChat {
  joined: boolean;
  connecting: boolean;
  muted: boolean;
  serverMuted: boolean;
  deafened: boolean;
  activeChannel: VoiceChannel | null;
  availableChannels: VoiceChannel[];
  members: VoiceMember[];
  rooms: VoiceRoomsMap;
  peerStates: Record<string, PeerState>;
  error: string | null;
  join: (channel?: VoiceChannel) => Promise<void>;
  switchChannel: (channel: VoiceChannel) => Promise<void>;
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

function roomsSignature(rooms: VoiceRoomsMap | undefined, members: VoiceMember[]): string {
  if (rooms && Object.keys(rooms).length > 0) {
    return Object.keys(rooms)
      .sort()
      .map((ch) => `${ch}:${(rooms[ch as VoiceChannel] || []).map((m) => `${m.id}:${m.serverMuted ? 1 : 0}`).sort().join(',')}`)
      .join('|');
  }
  return `global:${members.map((m) => `${m.id}:${m.serverMuted ? 1 : 0}`).sort().join(',')}`;
}

/**
 * Multi-room WebRTC mesh voice chat for a game (private hiders/seekers/squad/gm + global).
 * Audio is peer-to-peer; the server enforces channel access and relays SDP/ICE only within the same room.
 */
export function useVoiceChat(
  socket: Socket | null,
  myId: string,
  stateMembers: VoiceMember[],
  enabled: boolean,
  stateRooms?: VoiceRoomsMap,
  availableChannels: VoiceChannel[] = ['global'],
  initialServerMuted = false,
): VoiceChat {
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [muted, setMuted] = useState(initialServerMuted);
  const [serverMuted, setServerMuted] = useState(initialServerMuted);
  const [deafened, setDeafened] = useState(false);
  const [activeChannel, setActiveChannel] = useState<VoiceChannel | null>(null);
  const [rooms, setRooms] = useState<VoiceRoomsMap>(() => stateRooms || { global: stateMembers });
  const [peerStates, setPeerStates] = useState<Record<string, PeerState>>({});
  const [error, setError] = useState<string | null>(null);

  const joinedRef = useRef(false);
  const activeChannelRef = useRef<VoiceChannel | null>(null);
  const mutedRef = useRef(initialServerMuted);
  const serverMutedRef = useRef(initialServerMuted);
  const deafenedRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const iceRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);
  const socketRef = useRef<Socket | null>(socket);
  const myIdRef = useRef(myId);
  const lastRoomsSigRef = useRef('');
  socketRef.current = socket;
  myIdRef.current = myId;

  // Keep serverMuted synced with game state snapshots.
  useEffect(() => {
    serverMutedRef.current = initialServerMuted;
    setServerMuted(initialServerMuted);
    if (initialServerMuted) {
      mutedRef.current = true;
      setMuted(true);
      localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = false; });
    }
  }, [initialServerMuted]);

  const setPeerState = useCallback((id: string, st: PeerState | null) => {
    setPeerStates((prev) => {
      const next = { ...prev };
      if (st === null) delete next[id];
      else next[id] = st;
      return next;
    });
  }, []);

  const cleanupPeer = useCallback((id: string) => {
    const entry = peersRef.current.get(id);
    if (!entry) return;
    peersRef.current.delete(id);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
    } catch { /* ignore */ }
    if (entry.audio) {
      try { entry.audio.srcObject = null; entry.audio.remove(); } catch { /* ignore */ }
    }
    setPeerState(id, null);
  }, [setPeerState]);

  const closeAllPeers = useCallback(() => {
    for (const id of [...peersRef.current.keys()]) cleanupPeer(id);
    setPeerStates({});
  }, [cleanupPeer]);

  const teardown = useCallback((notifyServer: boolean) => {
    const s = socketRef.current;
    const prevChannel = activeChannelRef.current;
    if (notifyServer && joinedRef.current && s?.connected) {
      try { s.emit('voice:leave', prevChannel ? { channel: prevChannel } : {}); } catch { /* ignore */ }
    }
    closeAllPeers();
    if (localStreamRef.current) {
      try { localStreamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
      localStreamRef.current = null;
    }
    joinedRef.current = false;
    activeChannelRef.current = null;
    setJoined(false);
    setActiveChannel(null);
    setConnecting(false);
    setMuted(serverMutedRef.current);
    mutedRef.current = serverMutedRef.current;
    setDeafened(false);
    deafenedRef.current = false;
  }, [closeAllPeers]);

  const signal = useCallback((to: string, data: unknown) => {
    const s = socketRef.current;
    if (s?.connected) {
      s.emit('voice:signal', { to, signal: data, channel: activeChannelRef.current || undefined });
    }
  }, []);

  const createPeer = useCallback((id: string): PeerEntry => {
    const pc = new RTCPeerConnection({ iceServers: iceRef.current });
    const entry: PeerEntry = { pc, audio: null, pending: [], hasRemote: false };
    peersRef.current.set(id, entry);
    setPeerState(id, 'connecting');
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try { pc.addTrack(track, stream); } catch { /* ignore */ }
      }
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        signal(id, {
          type: 'candidate',
          candidate: typeof e.candidate.toJSON === 'function' ? e.candidate.toJSON() : e.candidate,
        });
      }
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

  const ensureMicStream = useCallback(async (): Promise<MediaStream> => {
    if (localStreamRef.current && localStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live')) {
      return localStreamRef.current;
    }
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Le voice chat n’est pas pris en charge par ce navigateur.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    const effectiveMuted = serverMutedRef.current || mutedRef.current;
    stream.getAudioTracks().forEach((t) => { t.enabled = !effectiveMuted; });
    localStreamRef.current = stream;
    return stream;
  }, []);

  const connectToChannel = useCallback(async (channel: VoiceChannel, keepMicOnError: boolean) => {
    const s = socketRef.current;
    if (!s || connecting) return;
    if (joinedRef.current && activeChannelRef.current === channel) return;

    setConnecting(true);
    setError(null);
    try {
      await ensureMicStream();
      const cfg = await getIceConfig();
      if (cfg?.iceServers?.length) iceRef.current = cfg.iceServers;

      // Close previous channel peers before negotiating with new room peers.
      closeAllPeers();

      const ack = await socketAck<{
        channel?: VoiceChannel;
        peers: VoiceMember[];
        members: VoiceMember[];
        rooms?: VoiceRoomsMap;
      }>('voice:join', { channel });

      const resolvedChannel: VoiceChannel = ack.channel || channel;
      joinedRef.current = true;
      activeChannelRef.current = resolvedChannel;
      setJoined(true);
      setActiveChannel(resolvedChannel);

      if (ack.rooms) {
        setRooms(ack.rooms);
        lastRoomsSigRef.current = roomsSignature(ack.rooms, ack.members || []);
      } else {
        setRooms((prev) => ({ ...prev, [resolvedChannel]: ack.members || [] }));
      }

      for (const p of ack.peers || []) {
        if (p.id === myIdRef.current) continue;
        const entry = createPeer(p.id);
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        signal(p.id, { type: 'offer', sdp: entry.pc.localDescription });
      }
    } catch (err: any) {
      if (!keepMicOnError && localStreamRef.current) {
        try { localStreamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        localStreamRef.current = null;
      }
      setError(err?.name ? friendlyMediaError(err) : (err?.message || 'Connexion vocale impossible.'));
      if (!keepMicOnError) {
        joinedRef.current = false;
        activeChannelRef.current = null;
        setJoined(false);
        setActiveChannel(null);
      }
    } finally {
      setConnecting(false);
    }
  }, [closeAllPeers, connecting, createPeer, ensureMicStream, signal]);

  const join = useCallback(async (channel: VoiceChannel = 'global') => {
    if (joinedRef.current && activeChannelRef.current === channel) return;
    await connectToChannel(channel, joinedRef.current);
  }, [connectToChannel]);

  const switchChannel = useCallback(async (channel: VoiceChannel) => {
    if (joinedRef.current && activeChannelRef.current === channel) return;
    await connectToChannel(channel, joinedRef.current);
  }, [connectToChannel]);

  const leave = useCallback(() => {
    teardown(true);
    setError(null);
  }, [teardown]);

  const toggleMute = useCallback(() => {
    if (serverMutedRef.current) {
      toast('Ton micro a été coupé par le Game Master.', 'warning');
      return;
    }
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
  }, []);

  const toggleDeafen = useCallback(() => {
    const next = !deafenedRef.current;
    deafenedRef.current = next;
    setDeafened(next);
    for (const entry of peersRef.current.values()) {
      if (entry.audio) entry.audio.muted = next;
    }
  }, []);

  // Sync rooms/members from game state snapshots.
  const incomingSig = roomsSignature(stateRooms, stateMembers);
  useEffect(() => {
    if (lastRoomsSigRef.current === incomingSig && incomingSig !== '') return;
    if (stateRooms && Object.keys(stateRooms).length > 0) {
      setRooms(stateRooms);
    } else {
      setRooms((prev) => ({ ...prev, global: stateMembers }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSig]);

  // Socket signalling & moderation listeners.
  useEffect(() => {
    if (!socket) return;

    const onUpdate = (p: { channel?: VoiceChannel; members?: VoiceMember[]; rooms?: VoiceRoomsMap }) => {
      if (p?.rooms && typeof p.rooms === 'object') {
        setRooms(p.rooms);
        lastRoomsSigRef.current = roomsSignature(p.rooms, p.members || []);
      } else if (Array.isArray(p?.members)) {
        const ch: VoiceChannel = p.channel || 'global';
        setRooms((prev) => {
          const next = { ...prev, [ch]: p.members! };
          lastRoomsSigRef.current = roomsSignature(next, p.members!);
          return next;
        });
      }
    };

    const onPeerJoined = (p: { channel?: VoiceChannel; userId?: string }) => {
      if (!p?.userId || p.userId === myIdRef.current || !joinedRef.current) return;
      if (p.channel && activeChannelRef.current && p.channel !== activeChannelRef.current) return;
      if (!peersRef.current.has(p.userId)) setPeerState(p.userId, 'connecting');
    };

    const onPeerLeft = (p: { channel?: VoiceChannel; userId?: string }) => {
      if (!p?.userId) return;
      if (p.channel && activeChannelRef.current && p.channel !== activeChannelRef.current) return;
      cleanupPeer(p.userId);
    };

    const onForceLeave = (p: { channel?: VoiceChannel; reason?: string }) => {
      if (!joinedRef.current) return;
      if (p?.channel && activeChannelRef.current && p.channel !== activeChannelRef.current) return;
      teardown(false);
      toast(p?.reason || 'Tu as été retiré du salon vocal suite à un changement d’équipe.', 'warning');
    };

    const onServerMute = (p: { muted?: boolean; byName?: string }) => {
      const nextMuted = Boolean(p?.muted);
      serverMutedRef.current = nextMuted;
      setServerMuted(nextMuted);
      if (nextMuted) {
        mutedRef.current = true;
        setMuted(true);
        localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = false; });
        toast(`🔇 ${p?.byName || 'Le GM'} a coupé ton micro.`, 'warning');
      } else {
        toast(`🎙️ ${p?.byName || 'Le GM'} a réactivé ton accès au micro.`, 'info');
      }
    };

    const onSignal = async (p: { from?: string; signal?: any; channel?: VoiceChannel }) => {
      const from = p?.from;
      const sg = p?.signal;
      if (!from || !sg || from === myIdRef.current || !joinedRef.current) return;
      if (p.channel && activeChannelRef.current && p.channel !== activeChannelRef.current) return;
      try {
        let entry = peersRef.current.get(from);
        if (sg.type === 'offer') {
          if (!entry) entry = createPeer(from);
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sg.sdp));
          entry.hasRemote = true;
          for (const c of entry.pending.splice(0)) {
            try { await entry.pc.addIceCandidate(c); } catch { /* ignore */ }
          }
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          signal(from, { type: 'answer', sdp: entry.pc.localDescription });
        } else if (sg.type === 'answer') {
          if (!entry) return;
          await entry.pc.setRemoteDescription(new RTCSessionDescription(sg.sdp));
          entry.hasRemote = true;
          for (const c of entry.pending.splice(0)) {
            try { await entry.pc.addIceCandidate(c); } catch { /* ignore */ }
          }
        } else if (sg.type === 'candidate' && sg.candidate) {
          if (!entry) return;
          if (entry.hasRemote) {
            try { await entry.pc.addIceCandidate(sg.candidate); } catch { /* ignore */ }
          } else {
            entry.pending.push(sg.candidate);
          }
        }
      } catch {
        setPeerState(from, 'failed');
      }
    };

    const onDisconnect = () => {
      if (joinedRef.current) teardown(false);
    };

    socket.on('voice:update', onUpdate);
    socket.on('voice:peer-joined', onPeerJoined);
    socket.on('voice:peer-left', onPeerLeft);
    socket.on('voice:force-leave', onForceLeave);
    socket.on('voice:server-mute', onServerMute);
    socket.on('voice:signal', onSignal);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('voice:update', onUpdate);
      socket.off('voice:peer-joined', onPeerJoined);
      socket.off('voice:peer-left', onPeerLeft);
      socket.off('voice:force-leave', onForceLeave);
      socket.off('voice:server-mute', onServerMute);
      socket.off('voice:signal', onSignal);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket, cleanupPeer, createPeer, setPeerState, signal, teardown]);

  // Leave automatically when voice is disabled or component unmounts.
  useEffect(() => {
    if (!enabled && joinedRef.current) teardown(true);
  }, [enabled, teardown]);
  useEffect(() => () => { teardown(true); }, [teardown]);

  const members = activeChannel
    ? (rooms[activeChannel] || [])
    : (rooms.global || stateMembers);

  return {
    joined,
    connecting,
    muted: muted || serverMuted,
    serverMuted,
    deafened,
    activeChannel,
    availableChannels,
    members,
    rooms,
    peerStates,
    error,
    join,
    switchChannel,
    leave,
    toggleMute,
    toggleDeafen,
  };
}
