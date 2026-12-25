import { useEffect, useRef, useState } from 'react';
import { Check, Search, UserMinus, UserPlus, Users, UsersRound, X } from 'lucide-react';
import { Avatar, EmptyState, Spinner } from '../components/ui';
import { api } from '../lib/api';
import type { FriendEntry, FriendsData, User } from '../lib/types';
import { toast } from '../store/toast';
import { useAuth } from '../store/auth';

interface FriendsPanelProps {
  data: FriendsData | null;
  loading: boolean;
  reload: () => Promise<void>;
  onOpenGroups?: () => void;
}

interface SearchUser extends User {
  online: boolean;
  relationship: 'none' | 'friends' | 'incoming' | 'outgoing';
}

export function FriendsPanel({ data, loading, reload, onOpenGroups }: FriendsPanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [directBusy, setDirectBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const myUsername = useAuth((s) => s.user?.username) || 'ton_pseudo';
  const seqRef = useRef(0);

  const friends = data?.friends || [];
  const incoming = data?.incoming || [];
  const outgoing = data?.outgoing || [];

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); setSearching(false); return; }
    const seq = ++seqRef.current;
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await api<{ users: SearchUser[] }>(`/api/users/search?q=${encodeURIComponent(q)}`);
        if (seq === seqRef.current) setResults(res.users);
      } catch { if (seq === seqRef.current) setResults([]); }
      finally { if (seq === seqRef.current) setSearching(false); }
    }, 280);
    return () => window.clearTimeout(t);
  }, [query]);

  async function sendRequest(username: string) {
    const clean = username.trim();
    if (!clean) { setError('Entre un pseudo.'); return; }
    setDirectBusy(true); setError(null);
    try {
      const res = await api<{ ok: boolean; autoAccepted?: boolean; user?: FriendEntry }>('/api/friends/request', { method: 'POST', body: { username: clean } });
      toast(res.autoAccepted ? `Vous êtes maintenant amis avec ${res.user?.displayName || clean} !` : `Demande envoyée à ${res.user?.displayName || clean}.`, 'success');
      setQuery('');
      setResults([]);
      await reload();
    } catch (err: any) {
      setError(err?.message || 'Demande impossible.');
    } finally { setDirectBusy(false); }
  }

  async function searchAction(user: SearchUser) {
    if (user.relationship === 'friends') return;
    if (user.relationship === 'outgoing') { toast('Demande déjà envoyée.', 'info'); return; }
    setBusyId(user.id);
    try {
      if (user.relationship === 'incoming') await respond(user.id, true);
      else {
        const res = await api<{ autoAccepted?: boolean }>('/api/friends/request', { method: 'POST', body: { username: user.username } });
        toast(res.autoAccepted ? `Vous êtes maintenant amis avec ${user.displayName} !` : `Demande envoyée à ${user.displayName}.`, 'success');
        await reload();
      }
      setResults((prev) => prev.map((u) => u.id === user.id ? { ...u, relationship: 'friends' } : u));
    } catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusyId(null); }
  }

  async function respond(userId: string, accept: boolean) {
    setBusyId(userId);
    try {
      await api('/api/friends/respond', { method: 'POST', body: { userId, accept } });
      toast(accept ? 'Ami ajouté !' : 'Demande refusée.', accept ? 'success' : 'info');
      await reload();
    } catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusyId(null); }
  }

  async function removeFriend(userId: string) {
    setBusyId(userId);
    try {
      await api(`/api/friends/${userId}`, { method: 'DELETE' });
      toast('Ami retiré.', 'info');
      setConfirmRemove(null);
      await reload();
    } catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusyId(null); }
  }

  return (
    <div className="panel friends-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow accent">// Réseau</span>
          <h2>Tes amis</h2>
          <p className="muted small mt-4">Ajoute tes coéquipiers, retrouve-les en ligne et rassemble-les en escouades dans tes groupes.</p>
        </div>
        <div className="row gap-8 wrap">
          {friends.length > 0 && onOpenGroups && (
            <button type="button" className="btn btn-sm btn-outline-cyan" onClick={onOpenGroups}>
              <UsersRound size={14} /> Former un groupe
            </button>
          )}
          <span className="pill lime"><Users size={13} /> {friends.filter((f) => f.online).length} en ligne / {friends.length}</span>
        </div>
      </div>

      <div className="card tight add-friend-card">
        <div className="add-friend-row">
          <div className="input-wrap grow">
            <Search size={17} />
            <input
              className="input"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && query.trim()) { e.preventDefault(); if (results.length === 0) sendRequest(query); else searchAction(results[0]); } }}
              placeholder="Pseudo ou nom affiché (2 caractères min)…"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-testid="friend-search-input"
            />
          </div>
          <button type="button" className="btn btn-primary" onClick={() => sendRequest(query)} disabled={directBusy || query.trim().length < 3} data-testid="friend-add-direct">
            {directBusy ? <span className="spinner light" /> : <UserPlus size={17} />} Ajouter
          </button>
        </div>
        {error && <div className="form-error mt-12" role="alert">{error}</div>}
        {query.trim().length >= 2 && (
          <div className="search-results">
            {searching && <div className="search-loading"><Spinner /> Recherche…</div>}
            {!searching && results.length === 0 && (
              <div className="search-empty small muted">Aucun joueur trouvé. Vérifie l’orthographe du pseudo.</div>
            )}
            {!searching && results.map((u) => (
              <div className="search-row" key={u.id}>
                <Avatar emoji={u.emoji} color={u.color} online={u.online} showPresence avatarUrl={u.avatarUrl} gravatarHash={u.gravatarHash} />
                <div className="grow">
                  <strong className="truncate">{u.displayName}</strong>
                  <div className="tiny muted">@{u.username} · {u.online ? 'en ligne' : 'hors ligne'}</div>
                </div>
                {u.relationship === 'friends' ? <span className="pill lime"><Check size={12} /> Ami</span>
                  : u.relationship === 'outgoing' ? <span className="pill">Envoyée</span>
                    : u.relationship === 'incoming' ? <button type="button" className="btn btn-sm btn-cyan" onClick={() => searchAction(u)} disabled={busyId === u.id}>Accepter</button>
                      : <button type="button" className="btn btn-sm btn-outline-orange" onClick={() => searchAction(u)} disabled={busyId === u.id}><UserPlus size={14} /> Ajouter</button>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="friends-grid mt-16">
        <section className="col gap-12">
          <div className="section-mini-head"><h3>Mon équipe</h3><span className="mono tiny muted">{friends.length} ami{friends.length > 1 ? 's' : ''}</span></div>
          {loading && !data ? (
            <div className="card center muted"><Spinner /> Chargement…</div>
          ) : friends.length === 0 ? (
            <EmptyState icon={<Users size={24} />} title="Personne dans ton équipe pour l’instant">
              Cherche un pseudo ci-dessus ou partage le tien <strong className="mono">@{myUsername}</strong> à tes amis.
            </EmptyState>
          ) : (
            <div className="friend-list">
              {friends.map((f) => (
                <div className="friend-card card tight" key={f.id}>
                  <Avatar emoji={f.emoji} color={f.color} online={f.online} showPresence avatarUrl={f.avatarUrl} gravatarHash={f.gravatarHash} />
                  <div className="grow">
                    <strong className="truncate">{f.displayName}</strong>
                    <div className="tiny muted truncate">@{f.username} · <span className={f.online ? 'lime' : ''}>{f.online ? 'En ligne' : 'Hors ligne'}</span></div>
                  </div>
                  {confirmRemove === f.id ? (
                    <div className="row gap-4">
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => removeFriend(f.id)} disabled={busyId === f.id}>Confirmer</button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmRemove(null)}>Non</button>
                    </div>
                  ) : (
                    <button type="button" className="icon-btn" title="Retirer cet ami" aria-label={`Retirer ${f.displayName}`} onClick={() => setConfirmRemove(f.id)}><UserMinus size={17} /></button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="col gap-12">
          <div className="section-mini-head"><h3>Demandes</h3>{incoming.length > 0 && <span className="pill orange">{incoming.length} reçue{incoming.length > 1 ? 's' : ''}</span>}</div>
          <div className="card tight col gap-8">
            {incoming.length === 0 && outgoing.length === 0 && <p className="small muted">Aucune demande en attente.</p>}
            {incoming.map((f) => (
              <div className="request-row" key={f.id}>
                <Avatar emoji={f.emoji} color={f.color} size="sm" online={f.online} showPresence avatarUrl={f.avatarUrl} gravatarHash={f.gravatarHash} />
                <div className="grow"><strong className="small truncate">{f.displayName}</strong><div className="tiny muted">@{f.username} veut t’ajouter</div></div>
                <button type="button" className="btn btn-sm btn-lime" onClick={() => respond(f.id, true)} disabled={busyId === f.id} aria-label={`Accepter ${f.displayName}`}><Check size={15} /></button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => respond(f.id, false)} disabled={busyId === f.id} aria-label={`Refuser ${f.displayName}`}><X size={15} /></button>
              </div>
            ))}
            {incoming.length > 0 && outgoing.length > 0 && <div className="divider" style={{ margin: '6px 0' }} />}
            {outgoing.map((f) => (
              <div className="request-row" key={f.id}>
                <Avatar emoji={f.emoji} color={f.color} size="sm" avatarUrl={f.avatarUrl} gravatarHash={f.gravatarHash} />
                <div className="grow"><strong className="small truncate">{f.displayName}</strong><div className="tiny muted">@{f.username} · en attente</div></div>
                <button type="button" className="icon-btn" title="Annuler la demande" onClick={() => removeFriend(f.id)} disabled={busyId === f.id}><X size={16} /></button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
