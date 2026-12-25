import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check, Crown, LogOut, MessageCircle, Plus, Send, Smile, Trash2, UserPlus, Users, UsersRound, X,
} from 'lucide-react';
import { Avatar, CopyButton, EmptyState, Modal, Spinner } from '../components/ui';
import { CustomEmoji, EmojiText } from '../components/CustomEmoji';
import { EmojiPicker } from '../components/EmojiPicker';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { FriendEntry, Group, GroupMessage } from '../lib/types';
import { formatTime } from '../lib/format';
import { toast } from '../store/toast';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';

interface GroupsPanelProps {
  groups: Group[];
  friends: FriendEntry[];
  loading: boolean;
  reload: () => Promise<void>;
}

export function GroupsPanel({ groups, friends, loading, reload }: GroupsPanelProps) {
  const me = useAuth((s) => s.user);
  const recentEmojis = usePrefs((s) => s.recentEmojis);
  const pushRecentEmoji = usePrefs((s) => s.pushRecentEmoji);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [addMemberId, setAddMemberId] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const activeGroup = useMemo(() => groups.find((g) => g.id === activeId) || null, [groups, activeId]);

  useEffect(() => {
    if (activeId && !activeGroup && !loading) setActiveId(null);
  }, [activeId, activeGroup, loading]);

  useEffect(() => {
    if (!activeId) { setMessages([]); setText(''); setEmojiOpen(false); setAddMemberId(''); setConfirmDelete(false); return; }
    let cancelled = false;
    setMessagesLoading(true);
    api<{ messages: GroupMessage[] }>(`/api/groups/${activeId}/messages`)
      .then((res) => { if (!cancelled) setMessages(res.messages); })
      .catch((err) => { if (!cancelled) toast(err?.message || 'Impossible de charger les messages.', 'danger'); })
      .finally(() => { if (!cancelled) setMessagesLoading(false); });
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    let s;
    try { s = getSocket(); } catch { return; }
    const onMessage = (payload: { groupId: string; message: GroupMessage }) => {
      if (payload?.groupId !== activeId || !payload.message) return;
      setMessages((prev) => prev.some((m) => m.id === payload.message.id) ? prev : [...prev, payload.message]);
    };
    s.on('group:message', onMessage);
    return () => { s.off('group:message', onMessage); };
  }, [activeId]);

  useEffect(() => {
    if (activeId) chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, activeId]);

  async function createGroup(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (name.length < 2) { setCreateError('Choisis un nom de 2 caractères minimum.'); return; }
    setCreating(true); setCreateError(null);
    try {
      const res = await api<{ group: Group }>('/api/groups', { method: 'POST', body: { name, memberIds: [...picked] } });
      await reload();
      setCreateOpen(false); setNewName(''); setPicked(new Set());
      setActiveId(res.group.id);
      toast(`Groupe « ${res.group.name} » créé !`, 'success');
    } catch (err: any) { setCreateError(err?.message || 'Création impossible.'); }
    finally { setCreating(false); }
  }

  async function joinGroup(e: React.FormEvent) {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) { setJoinError('Entre un code d’invitation.'); return; }
    setJoining(true); setJoinError(null);
    try {
      const res = await api<{ group: Group }>('/api/groups/join', { method: 'POST', body: { code } });
      await reload();
      setJoinOpen(false); setJoinCode('');
      setActiveId(res.group.id);
      toast(`Tu as rejoint « ${res.group.name} » !`, 'success');
    } catch (err: any) { setJoinError(err?.message || 'Impossible de rejoindre ce groupe.'); }
    finally { setJoining(false); }
  }

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || !activeId || sending) return;
    setSending(true);
    try {
      const res = await api<{ message: GroupMessage }>(`/api/groups/${activeId}/messages`, { method: 'POST', body: { text: clean } });
      setMessages((prev) => prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]);
      setText('');
      setEmojiOpen(false);
    } catch (err: any) { toast(err?.message || 'Message non envoyé.', 'danger'); }
    finally { setSending(false); }
  }

  async function addMember() {
    if (!activeGroup || !addMemberId) return;
    setBusy(true);
    try {
      await api(`/api/groups/${activeGroup.id}/members`, { method: 'POST', body: { userId: addMemberId } });
      setAddMemberId('');
      await reload();
      toast('Membre ajouté au groupe.', 'success');
    } catch (err: any) { toast(err?.message || 'Ajout impossible.', 'danger'); }
    finally { setBusy(false); }
  }

  async function removeMember(userId: string) {
    if (!activeGroup) return;
    setBusy(true);
    try {
      const leaving = userId === me?.id;
      await api(`/api/groups/${activeGroup.id}/members/${userId}`, { method: 'DELETE' });
      if (leaving) { setActiveId(null); toast('Tu as quitté le groupe.', 'info'); }
      else toast('Membre retiré.', 'info');
      await reload();
    } catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(false); }
  }

  async function deleteGroup() {
    if (!activeGroup) return;
    setBusy(true);
    try {
      await api(`/api/groups/${activeGroup.id}`, { method: 'DELETE' });
      setActiveId(null);
      await reload();
      toast('Groupe supprimé.', 'info');
    } catch (err: any) { toast(err?.message || 'Suppression impossible.', 'danger'); }
    finally { setBusy(false); }
  }

  const candidates = activeGroup ? friends.filter((f) => !activeGroup.members.some((m) => m.id === f.id)) : [];

  return (
    <div className="panel groups-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow cyan">// Escouades permanentes</span>
          <h2>Groupes d’amis</h2>
          <p className="muted small mt-4">Forme des groupes de 2, 3, 4+ joueurs, discutez ensemble et importez votre groupe directement en escouade dans un salon de partie.</p>
        </div>
        <div className="row gap-8 wrap">
          <button type="button" className="btn btn-surface btn-sm" onClick={() => { setJoinOpen(true); setJoinError(null); }}><Users size={15} /> Rejoindre par code</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setCreateOpen(true); setCreateError(null); }} data-testid="open-create-group"><Plus size={16} /> Créer un groupe</button>
        </div>
      </div>

      <div className="card tight row gap-10" style={{ borderColor: 'rgba(184, 255, 59, 0.25)', background: 'var(--squad-soft, var(--lime-soft))' }}>
        <CustomEmoji code=":squad:" size={24} />
        <div className="grow small">
          <strong>Import rapide en salon</strong>
          <div className="tiny muted">Dans le salon d’une partie, clique sur « Importer un groupe d’amis » pour réunir tes membres dans une même escouade et les assigner en bloc (Cacheurs / Chasseurs / Spectateurs).</div>
        </div>
      </div>

      {loading && groups.length === 0 ? (
        <div className="card center muted"><Spinner /> Chargement des groupes…</div>
      ) : groups.length === 0 ? (
        <EmptyState icon={<UsersRound size={26} />} title="Aucun groupe pour l’instant">
          Crée un groupe pour ta bande (2, 3, 4+ joueurs), ou rejoins celui d’un ami avec son code d’invitation.
          <div className="mt-12"><button type="button" className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}><Plus size={15} /> Créer mon premier groupe</button></div>
        </EmptyState>
      ) : (
        <div className="group-grid">
          {groups.map((g) => {
            const onlineCount = g.members.filter((m) => m.online).length;
            return (
              <button type="button" key={g.id} className="group-card card tight" onClick={() => setActiveId(g.id)} data-testid={`group-card-${g.name}`}>
                <div className="row between top">
                  <div className="row gap-8 grow" style={{ minWidth: 0 }}>
                    <span className="group-emblem"><UsersRound size={19} /></span>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <strong className="truncate" style={{ fontSize: '1.02rem' }}>{g.name}</strong>
                      <div className="tiny muted">{g.members.length} membre{g.members.length > 1 ? 's' : ''} · {onlineCount} en ligne · {g.isOwner ? 'Chef' : 'Membre'}</div>
                    </div>
                  </div>
                  <span className="code-box tiny" style={{ letterSpacing: '0.14em', padding: '4px 8px' }}>{g.inviteCode}</span>
                </div>
                <div className="row between mt-12">
                  <div className="avatar-stack">
                    {g.members.slice(0, 5).map((m) => <Avatar key={m.id} emoji={m.emoji} color={m.color} size="sm" online={m.online} showPresence avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />)}
                    {g.members.length > 5 && <span className="more">+{g.members.length - 5}</span>}
                  </div>
                  <span className="pill"><MessageCircle size={12} /> {g.lastMessage ? `${g.lastMessage.emoji} ${g.lastMessage.displayName}` : 'Ouvrir le chat'}</span>
                </div>
                {g.lastMessage && <p className="group-preview small muted truncate mt-8">« <EmojiText text={g.lastMessage.text} size={15} jumboSize={17} /> »</p>}
              </button>
            );
          })}
        </div>
      )}

      {/* Group detail / chat modal */}
      <Modal
        open={!!activeGroup}
        onClose={() => setActiveId(null)}
        eyebrow="// Groupe · Prêt pour Escouade"
        title={activeGroup?.name || ''}
        size="wide"
      >
        {activeGroup && (
          <div className="group-chat-layout">
            <aside className="group-side">
              <div className="card tight">
                <div className="eyebrow">Code d’invitation</div>
                <div className="row between mt-8">
                  <span className="code-box" data-testid="group-invite-code">{activeGroup.inviteCode}</span>
                  <CopyButton text={activeGroup.inviteCode} label="Copier" className="btn btn-ghost btn-sm" />
                </div>
                <p className="field-hint mt-8">Partage ce code : tes amis le saisissent dans « Rejoindre par code ». En salon de partie, importe ce groupe en escouade en 1 clic.</p>
              </div>
              <div className="col gap-8">
                <div className="section-mini-head"><h4 className="upper small strong" style={{ letterSpacing: '0.08em' }}>Membres · {activeGroup.members.length}</h4></div>
                <div className="member-list">
                  {activeGroup.members.map((m) => (
                    <div className="member-row" key={m.id}>
                      <Avatar emoji={m.emoji} color={m.color} size="sm" online={m.online} showPresence avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />
                      <div className="grow">
                        <strong className="small truncate">{m.displayName} {m.id === me?.id ? <span className="faint">(toi)</span> : null}</strong>
                        <div className="tiny muted truncate">@{m.username}</div>
                      </div>
                      {m.isOwner && <span className="pill violet"><Crown size={11} /> Owner</span>}
                      {(activeGroup.isOwner && m.id !== me?.id) && (
                        <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} title="Retirer du groupe" onClick={() => removeMember(m.id)} disabled={busy}><X size={15} /></button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {candidates.length > 0 && (
                <div className="col gap-6">
                  <div className="field-label">Inviter un ami</div>
                  <div className="row gap-6">
                    <select className="select" style={{ minHeight: 38, padding: '6px 30px 6px 10px', fontSize: '0.83rem' }} value={addMemberId} onChange={(e) => setAddMemberId(e.target.value)} aria-label="Ami à inviter">
                      <option value="">Choisir un ami…</option>
                      {candidates.map((f) => <option key={f.id} value={f.id}>{f.displayName} (@{f.username})</option>)}
                    </select>
                    <button type="button" className="btn btn-cyan btn-sm" onClick={addMember} disabled={!addMemberId || busy}><UserPlus size={15} /></button>
                  </div>
                </div>
              )}
              <div className="group-danger-zone">
                {activeGroup.isOwner ? (
                  confirmDelete ? (
                    <div className="row gap-6">
                      <button type="button" className="btn btn-sm btn-danger grow" onClick={deleteGroup} disabled={busy}>Supprimer le groupe</button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmDelete(false)}>Annuler</button>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-sm btn-outline-danger btn-block" onClick={() => setConfirmDelete(true)}><Trash2 size={14} /> Supprimer le groupe</button>
                  )
                ) : (
                  <button type="button" className="btn btn-sm btn-outline-danger btn-block" onClick={() => removeMember(me!.id)} disabled={busy}><LogOut size={14} /> Quitter le groupe</button>
                )}
              </div>
            </aside>

            <section className="group-chat">
              <div className="group-chat-head">
                <strong>Chat du groupe</strong>
                <span className="pill live cyan">Temps réel</span>
              </div>
              <div className="group-messages" data-testid="group-messages">
                {messagesLoading ? <div className="center muted small"><Spinner /> Chargement…</div>
                  : messages.length === 0 ? (
                    <div className="chat-empty">
                      <MessageCircle size={22} />
                      <span>Commence la conversation avec ton équipe.</span>
                    </div>
                  ) : messages.map((m) => {
                    const mine = m.userId === me?.id;
                    return (
                      <div key={m.id} className={`group-msg ${mine ? 'mine' : ''}`}>
                        <Avatar emoji={m.emoji} color={m.color} size="sm" avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />
                        <div className="group-msg-bubble">
                          <div className="row gap-6"><strong className="tiny">{m.displayName}</strong><span className="tiny faint mono">{formatTime(m.createdAt)}</span></div>
                          <p className="small wrap-anywhere"><EmojiText text={m.text} /></p>
                        </div>
                      </div>
                    );
                  })}
                <div ref={chatEndRef} />
              </div>
              {emojiOpen && (
                <div style={{ padding: '0 10px 8px' }}>
                  <EmojiPicker
                    recentCodes={recentEmojis}
                    onClose={() => setEmojiOpen(false)}
                    onSelect={(code) => {
                      pushRecentEmoji(code);
                      setText((prev) => (prev ? `${prev} ${code}` : code));
                    }}
                  />
                </div>
              )}
              <form className="group-chat-form" onSubmit={sendMessage}>
                <button
                  type="button"
                  className={`btn btn-icon ${emojiOpen ? 'btn-cyan' : 'btn-surface'}`}
                  onClick={() => setEmojiOpen((v) => !v)}
                  aria-label="Insérer un emoji Manhunt"
                >
                  <Smile size={18} />
                </button>
                <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Écris à ton groupe…" maxLength={500} aria-label="Message de groupe" />
                <button type="submit" className="btn btn-primary btn-icon" disabled={!text.trim() || sending} aria-label="Envoyer"><Send size={18} /></button>
              </form>
            </section>
          </div>
        )}
      </Modal>

      {/* Create group modal */}
      <Modal
        open={createOpen}
        onClose={creating ? () => {} : () => setCreateOpen(false)}
        eyebrow="// Nouveau groupe"
        title="Monte ton escouade"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCreateOpen(false)} disabled={creating}>Annuler</button>
            <button type="submit" form="create-group-form" className="btn btn-primary btn-cut" disabled={creating}>
              {creating ? <span className="spinner light" /> : <Plus size={18} />} Créer le groupe
            </button>
          </>
        )}
      >
        <form id="create-group-form" onSubmit={createGroup} className="col gap-16">
          <div className="field">
            <label htmlFor="group-name">Nom du groupe</label>
            <input id="group-name" className="input" value={newName} onChange={(e) => { setNewName(e.target.value); setCreateError(null); }} placeholder="ex. Les Rôdeurs du 11e" maxLength={40} autoFocus data-testid="group-name-input" />
          </div>
          <div className="field">
            <label>Ajouter des amis <span className="faint">(2, 3, 4+ joueurs)</span></label>
            {friends.length === 0 ? (
              <p className="small muted">Tu n’as pas encore d’amis : crée le groupe puis partage son code d’invitation.</p>
            ) : (
              <div className="friend-pick-list">
                {friends.map((f) => {
                  const on = picked.has(f.id);
                  return (
                    <button type="button" key={f.id} className={`friend-pick ${on ? 'on' : ''}`} onClick={() => setPicked((prev) => { const n = new Set(prev); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })} aria-pressed={on}>
                      <Avatar emoji={f.emoji} color={f.color} size="sm" online={f.online} showPresence avatarUrl={f.avatarUrl} gravatarHash={f.gravatarHash} />
                      <span className="grow"><strong className="small">{f.displayName}</strong><span className="tiny muted"> @{f.username}</span></span>
                      <span className={`pick-check ${on ? 'on' : ''}`}>{on && <Check size={13} />}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {createError && <div className="form-error" role="alert">{createError}</div>}
        </form>
      </Modal>

      {/* Join group modal */}
      <Modal
        open={joinOpen}
        onClose={joining ? () => {} : () => setJoinOpen(false)}
        eyebrow="// Invitation"
        title="Rejoindre un groupe"
        size="narrow"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setJoinOpen(false)} disabled={joining}>Annuler</button>
            <button type="submit" form="join-group-form" className="btn btn-cyan btn-cut" disabled={joining}>{joining ? <span className="spinner light" /> : <Users size={17} />} Rejoindre</button>
          </>
        )}
      >
        <form id="join-group-form" onSubmit={joinGroup} className="col gap-12">
          <div className="field">
            <label htmlFor="group-code">Code d’invitation</label>
            <input id="group-code" className="input mono code-input" value={joinCode} onChange={(e) => { setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)); setJoinError(null); }} placeholder="ABC123" autoCapitalize="characters" autoFocus data-testid="group-join-code" />
            <span className="field-hint">Demande le code affiché dans le groupe à ton ami.</span>
          </div>
          {joinError && <div className="form-error" role="alert">{joinError}</div>}
        </form>
      </Modal>
    </div>
  );
}
