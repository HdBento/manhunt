import { useEffect, useRef, useState } from 'react';
import { Hash, Lock, MessageCircle, Send } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { Avatar, EmptyState, RoleBadge, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { socketAck } from '../lib/socket';
import { CHANNEL_LABELS, type Channel, type ChatMessage } from '../lib/types';
import { formatTime } from '../lib/format';
import { playMessageSound } from '../lib/sound';
import { toast } from '../store/toast';

interface ChatPanelProps {
  gameId: string;
  channels: Channel[];
  socket: Socket | null;
  myId: string;
  online: boolean;
  initialChannel?: Channel;
}

const CHANNEL_ICON: Record<Channel, string> = { global: '🌍', seekers: '🎯', hiders: '👻', gm: '👑' };

export function ChatPanel({ gameId, channels, socket, myId, online, initialChannel = 'global' }: ChatPanelProps) {
  const [channel, setChannel] = useState<Channel>(channels.includes(initialChannel) ? initialChannel : 'global');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [unread, setUnread] = useState<Partial<Record<Channel, number>>>({});
  const endRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<Channel>(channel);
  channelRef.current = channel;
  const channelsKey = channels.join(',');

  useEffect(() => {
    if (!channels.includes(channel)) setChannel('global');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelsKey]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUnread((prev) => ({ ...prev, [channel]: 0 }));
    api<{ messages: ChatMessage[] }>(`/api/games/${gameId}/messages?channel=${channel}`)
      .then((res) => { if (!cancelled) setMessages(res.messages || []); })
      .catch((err) => { if (!cancelled) toast(err?.message || 'Impossible de charger le chat.', 'danger'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [gameId, channel]);

  useEffect(() => {
    if (!socket) return;
    const onMessage = (msg: ChatMessage) => {
      if (!msg || msg.gameId !== gameId) return;
      if (msg.channel === channelRef.current) {
        setMessages((prev) => prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]);
        if (msg.userId !== myId) playMessageSound();
      } else {
        setUnread((prev) => ({ ...prev, [msg.channel]: (prev[msg.channel] || 0) + 1 }));
      }
    };
    socket.on('chat:new', onMessage);
    return () => { socket.off('chat:new', onMessage); };
  }, [socket, gameId, myId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, channel, loading]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || sending) return;
    if (!online) { toast('Hors-ligne : message non envoyé.', 'warning'); return; }
    setSending(true);
    try {
      const res = await socketAck<{ message: ChatMessage }>('chat:send', { channel, text: clean });
      if (res.message) setMessages((prev) => prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]);
      setText('');
    } catch (err: any) { toast(err?.message || 'Message non envoyé.', 'danger'); }
    finally { setSending(false); }
  }

  return (
    <div className="chat-panel" data-testid="chat-panel">
      <div className="chat-tabs" role="tablist" aria-label="Salons de discussion">
        {channels.map((c) => (
          <button key={c} type="button" role="tab" aria-selected={channel === c} className={`chat-tab ${channel === c ? 'active' : ''} ch-${c}`} onClick={() => setChannel(c)} data-testid={`chat-tab-${c}`}>
            <span>{CHANNEL_ICON[c]}</span>{CHANNEL_LABELS[c]}
            {(unread[c] || 0) > 0 && <i className="unread">{unread[c]}</i>}
          </button>
        ))}
      </div>
      <div className="chat-context tiny muted">
        {channel === 'global' && <><Hash size={12} /> Tous les joueurs</>}
        {channel === 'seekers' && <><Lock size={12} /> Canal privé des chasseurs</>}
        {channel === 'hiders' && <><Lock size={12} /> Canal privé des cacheurs</>}
        {channel === 'gm' && <><Lock size={12} /> Canal du Game Master</>}
      </div>
      <div className="chat-messages" data-testid="chat-messages">
        {loading ? <div className="chat-empty"><Spinner /> Chargement…</div>
          : messages.length === 0 ? (
            <div className="chat-empty"><MessageCircle size={24} /><strong>Silence radio</strong><span>Lance la conversation dans #{CHANNEL_LABELS[channel].toLowerCase()}.</span></div>
          ) : messages.map((m) => {
            const mine = m.userId === myId;
            return (
              <div key={m.id} className={`chat-msg ${mine ? 'mine' : ''}`} data-testid="chat-message">
                {!mine && <Avatar emoji={m.emoji || '💬'} color={m.color} size="sm" avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />}
                <div className="chat-bubble">
                  <div className="chat-meta">
                    {!mine && <strong className="small">{m.displayName}</strong>}
                    <RoleBadge role={m.role} />
                    <span className="tiny faint mono">{formatTime(m.createdAt)}</span>
                  </div>
                  <p className="small wrap-anywhere">{m.text}</p>
                </div>
              </div>
            );
          })}
        <div ref={endRef} />
      </div>
      <form className="chat-form" onSubmit={send}>
        <input
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={online ? `Message dans ${CHANNEL_LABELS[channel].toLowerCase()}…` : 'Hors-ligne — reconnexion…'}
          maxLength={500}
          disabled={!online}
          aria-label="Message"
          data-testid="chat-input"
        />
        <button type="submit" className="btn btn-primary btn-icon" disabled={!text.trim() || sending || !online} aria-label="Envoyer" data-testid="chat-send">
          {sending ? <span className="spinner light" /> : <Send size={18} />}
        </button>
      </form>
    </div>
  );
}
