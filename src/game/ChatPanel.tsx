import { useContext, useEffect, useRef, useState } from 'react';
import { Hash, Lock, MessageCircle, MicOff, Send, SmilePlus } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { CustomEmoji, EmojiText } from '../components/CustomEmoji';
import { EmojiPicker } from '../components/EmojiPicker';
import { Avatar, RoleBadge, Spinner } from '../components/ui';
import { getMessages } from '../lib/api';
import { formatTime } from '../lib/format';
import { socketAck } from '../lib/socket';
import { playMessageSound } from '../lib/sound';
import { CHANNEL_LABELS, type Channel, type ChatMessage } from '../lib/types';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';
import { GameContext } from './context';

interface ChatPanelProps {
  gameId: string;
  channels: Channel[];
  socket: Socket | null;
  myId: string;
  online: boolean;
  initialChannel?: Channel;
}

const CHANNEL_EMOJI: Record<Channel, string> = {
  global: ':radar:',
  seekers: ':hunter:',
  hiders: ':hider:',
  squad: ':squad:',
  gm: ':crown:',
};

export function ChatPanel({ gameId, channels, socket, myId, online, initialChannel = 'global' }: ChatPanelProps) {
  const gameCtx = useContext(GameContext);
  const chatMuted = Boolean(gameCtx?.state?.me?.chatMuted);
  const mySquad = gameCtx?.state?.squads?.find((sq) => sq.id === gameCtx.state.me.squadId) || null;
  const recentEmojis = usePrefs((s) => s.recentEmojis);
  const pushRecentEmoji = usePrefs((s) => s.pushRecentEmoji);

  const [channel, setChannel] = useState<Channel>(channels.includes(initialChannel) ? initialChannel : 'global');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [unread, setUnread] = useState<Partial<Record<Channel, number>>>({});
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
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
    getMessages(gameId, channel)
      .then((msgs) => { if (!cancelled) setMessages(msgs); })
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
    if (!clean || sending || chatMuted) return;
    if (!online) { toast('Hors-ligne : message non envoyé.', 'warning'); return; }
    setSending(true);
    try {
      const res = await socketAck<{ message: ChatMessage }>('chat:send', { channel, text: clean });
      if (res.message) setMessages((prev) => prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]);
      setText('');
      setPickerOpen(false);
    } catch (err: any) {
      toast(err?.message || 'Message non envoyé.', 'danger');
    } finally {
      setSending(false);
    }
  }

  function insertEmoji(code: string) {
    setText((prev) => {
      const sep = prev && !prev.endsWith(' ') ? ' ' : '';
      return `${prev}${sep}${code} `.slice(0, 500);
    });
    if (code.startsWith(':')) pushRecentEmoji(code as any);
    inputRef.current?.focus();
  }

  return (
    <div className="chat-panel" data-testid="chat-panel">
      <div className="chat-tabs" role="tablist" aria-label="Salons de discussion">
        {channels.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={channel === c}
            className={`chat-tab ${channel === c ? 'active' : ''} ch-${c}`}
            onClick={() => setChannel(c)}
            data-testid={`chat-tab-${c}`}
          >
            <CustomEmoji code={CHANNEL_EMOJI[c]} size={15} />
            <span>{c === 'squad' && mySquad ? mySquad.name : CHANNEL_LABELS[c]}</span>
            {c !== 'global' && <Lock size={10} style={{ opacity: 0.7 }} />}
            {(unread[c] || 0) > 0 && <i className="unread">{unread[c]}</i>}
          </button>
        ))}
      </div>

      <div className="chat-context tiny muted">
        {channel === 'global' && <><Hash size={12} /> Tous les joueurs de la partie</>}
        {channel === 'seekers' && <><Lock size={12} /> Canal privé des chasseurs (invisible aux cacheurs et au GM)</>}
        {channel === 'hiders' && <><Lock size={12} /> Canal privé des cacheurs (invisible aux chasseurs et au GM)</>}
        {channel === 'squad' && <><Lock size={12} /> Canal privé de ton escouade{mySquad ? ` « ${mySquad.name} »` : ''}</>}
        {channel === 'gm' && <><Lock size={12} /> Canal privé du Game Master</>}
      </div>

      <div className="chat-messages" data-testid="chat-messages">
        {loading ? (
          <div className="chat-empty"><Spinner /> Chargement…</div>
        ) : messages.length === 0 ? (
          <div className="chat-empty">
            <MessageCircle size={24} />
            <strong>Silence radio</strong>
            <span>Lance la conversation dans #{CHANNEL_LABELS[channel].toLowerCase()}.</span>
          </div>
        ) : (
          messages.map((m) => {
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
                  <p className="small wrap-anywhere">
                    <EmojiText text={m.text} size={19} jumboSize={34} />
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {pickerOpen && !chatMuted && (
        <div className="chat-picker-wrap">
          <EmojiPicker
            onSelect={insertEmoji}
            onClose={() => setPickerOpen(false)}
            recentCodes={recentEmojis}
          />
        </div>
      )}

      {chatMuted && (
        <div
          className="row gap-8 tiny"
          style={{ padding: '7px 10px', borderRadius: 10, background: 'var(--danger-soft)', color: 'var(--danger-2)' }}
          data-testid="chat-muted-banner"
        >
          <MicOff size={14} />
          <span>Le Game Master a coupé ton accès au chat.</span>
        </div>
      )}

      <form className="chat-form" onSubmit={send}>
        <button
          type="button"
          className={`btn btn-icon chat-emoji-trigger ${pickerOpen ? 'btn-cyan' : 'btn-surface'}`}
          onClick={() => setPickerOpen((v) => !v)}
          disabled={!online || chatMuted}
          aria-label="Choisir un emoji Manhunt"
          title="Emojis Manhunt"
          data-testid="chat-emoji-btn"
        >
          <SmilePlus size={18} />
        </button>
        <input
          ref={inputRef}
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            chatMuted
              ? 'Chat bloqué par le GM…'
              : online
                ? `Message dans ${CHANNEL_LABELS[channel].toLowerCase()}…`
                : 'Hors-ligne — reconnexion…'
          }
          maxLength={500}
          disabled={!online || chatMuted}
          aria-label="Message"
          data-testid="chat-input"
        />
        <button
          type="submit"
          className="btn btn-primary btn-icon"
          disabled={!text.trim() || sending || !online || chatMuted}
          aria-label="Envoyer"
          data-testid="chat-send"
        >
          {sending ? <span className="spinner light" /> : <Send size={18} />}
        </button>
      </form>
    </div>
  );
}
