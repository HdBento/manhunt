import { useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, Check, Crown, Flag, History as HistoryIcon, MapPin, RotateCcw, Route, ShieldAlert,
  Sparkles, Swords, Timer, Trophy, UserCheck, Users, X, Zap,
} from 'lucide-react';
import { Avatar, EmptyState, RoleBadge } from '../components/ui';
import { ProtectedImg } from '../components/ProtectedImg';
import { useGame } from './context';
import { formatDistance, formatDuration, formatRelative, formatTime, winnerLabel } from '../lib/format';
import { mediaUrl } from '../lib/api';
import { toast } from '../store/toast';
import type { Player, Tag } from '../lib/types';

const TAG_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'En attente', tone: 'amber' },
  confirmed: { label: 'Confirmé', tone: 'lime' },
  contested: { label: 'Contesté', tone: 'danger' },
  upheld: { label: 'Validé par le GM', tone: 'lime' },
  rejected: { label: 'Refusé', tone: '' },
};

export function PlayersPanel() {
  const { state, act, online } = useGame();
  const [busyTag, setBusyTag] = useState<string | null>(null);
  const gm = state.players.find((p) => p.role === 'gm') || null;
  const hiders = state.players.filter((p) => p.role === 'hider');
  const seekers = state.players.filter((p) => p.role === 'seeker');

  async function resolve(tag: Tag, uphold: boolean) {
    setBusyTag(tag.id);
    try {
      await act('tag:resolve', { tagId: tag.id, uphold });
      toast(uphold ? 'Tag validé.' : 'Tag refusé : le joueur redevient cacheur.', 'info');
    } catch (err: any) { toast(err?.message || 'Décision impossible.', 'danger'); }
    finally { setBusyTag(null); }
  }

  function Card({ p }: { p: Player }) {
    const me = p.id === state.me.id;
    const converted = p.role !== p.startingRole;
    return (
      <div className={`player-card ${me ? 'me' : ''}`} data-testid={`player-card-${p.username}`}>
        <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
        <div className="grow">
          <div className="row gap-6 wrap">
            <strong className="small truncate">{p.displayName}</strong>
            {me && <span className="tiny faint">(toi)</span>}
            {p.isManager && <span className="pill violet" style={{ padding: '1px 6px' }}><Crown size={10} /> GM</span>}
            {converted && <span className="pill amber" style={{ padding: '1px 6px' }}>ex-{p.startingRole === 'hider' ? 'cacheur' : p.startingRole === 'seeker' ? 'chasseur' : 'GM'}</span>}
            {!p.connected && <span className="pill" style={{ padding: '1px 6px' }}>off</span>}
            {p.outsideArea && <span className="pill amber" style={{ padding: '1px 6px' }}>hors zone</span>}
            {p.heightViolation && <span className="pill danger" style={{ padding: '1px 6px' }}>hauteur !</span>}
          </div>
          <div className="player-stats mono tiny muted">
            <span><Route size={11} /> {formatDistance(p.stats.distanceMeters)}</span>
            <span><Activity size={11} /> {p.stats.pingsSent} pings</span>
            <span><Swords size={11} /> {p.stats.tagsMade} tags</span>
            <span><Zap size={11} /> {p.stats.boostsCollected} boosts</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="players-panel">
      <div className="team-column">
        <div className="team-head"><span className="dot" style={{ background: 'var(--cyan)' }} /><strong>Cacheurs</strong><span className="pill cyan">{hiders.length}</span></div>
        {hiders.length ? hiders.map((p) => <Card key={p.id} p={p} />) : <div className="team-empty small muted">Aucun cacheur restant.</div>}
      </div>
      <div className="team-column">
        <div className="team-head"><span className="dot" style={{ background: 'var(--orange)' }} /><strong>Chasseurs</strong><span className="pill orange">{seekers.length}</span></div>
        {seekers.length ? seekers.map((p) => <Card key={p.id} p={p} />) : <div className="team-empty small muted">Aucun chasseur pour l’instant.</div>}
      </div>
      {gm && (
        <div className="team-column">
          <div className="team-head"><span className="dot" style={{ background: 'var(--violet)' }} /><strong>Game Master</strong><span className="pill violet">1</span></div>
          <Card p={gm} />
        </div>
      )}

      <div className="team-column">
        <div className="team-head"><Swords size={14} /><strong>Tags</strong><span className="pill">{state.tags.length}</span></div>
        {state.tags.length === 0 ? <div className="team-empty small muted">Aucun tag pour le moment.</div> : (
          <div className="tag-log">
            {[...state.tags].reverse().slice(0, 12).map((t) => {
              const st = TAG_STATUS[t.status] || TAG_STATUS.pending;
              return (
                <div className={`tag-log-row st-${t.status}`} key={t.id} data-testid="tag-log-row">
                  <div className="row between gap-8">
                    <div className="small"><strong>{t.seekerName}</strong> → <strong>{t.targetName}</strong></div>
                    <span className={`pill ${st.tone}`}>{st.label}</span>
                  </div>
                  <div className="tiny muted">{formatTime(t.createdAt)} · à {t.distance} m{t.contestReason ? ` · « ${t.contestReason} »` : ''}</div>
                  {t.status === 'contested' && state.me.canManage && (
                    <div className="row gap-8 mt-8">
                      <button type="button" className="btn btn-sm btn-primary grow" onClick={() => resolve(t, true)} disabled={busyTag === t.id || !online}><Check size={13} /> Valider</button>
                      <button type="button" className="btn btn-sm btn-ghost grow" onClick={() => resolve(t, false)} disabled={busyTag === t.id || !online}><RotateCcw size={13} /> Refuser</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

const EVENT_ICONS: Record<string, React.ReactNode> = {
  game_start: <Flag size={14} />, phase_active: <Swords size={14} />, tag: <Swords size={14} />, tag_accepted: <UserCheck size={14} />,
  tag_confirmed: <UserCheck size={14} />, tag_contested: <ShieldAlert size={14} />, tag_rejected: <RotateCcw size={14} />, tag_upheld: <Check size={14} />,
  camping: <AlertTriangle size={14} />, loop: <Activity size={14} />, height_ping: <AlertTriangle size={14} />, danger: <ShieldAlert size={14} />,
  game_end: <Trophy size={14} />, boost_collect: <Zap size={14} />, gm_claim: <Crown size={14} />, force_ping: <Activity size={14} />,
};

export function JournalPanel() {
  const { state, now } = useGame();
  const events = useMemo(() => [...state.events].reverse(), [state.events]);
  if (!events.length) return <EmptyState icon={<HistoryIcon size={22} />} title="Journal vide">Les pings, tags, boosts et alertes s’afficheront ici en temps réel.</EmptyState>;
  return (
    <div className="journal-panel" data-testid="journal-panel">
      {events.map((e) => (
        <div className={`journal-row ev-${e.type}`} key={e.id}>
          <span className="journal-ico">{EVENT_ICONS[e.type] || <Activity size={14} />}</span>
          <div className="grow">
            <p className="small wrap-anywhere">{e.message}</p>
            <div className="tiny faint mono">{formatRelative(e.createdAt, now)}{e.audience !== 'all' ? ` · ${e.audience === 'gm' ? 'GM' : e.audience === 'hiders' ? 'cacheurs' : 'chasseurs'}` : ''}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function EndedSummary() {
  const { state, act, online } = useGame();
  const [busy, setBusy] = useState(false);
  const win = state.winner || 'draw';
  const durationMs = state.elapsedMs || (state.startedAt && state.endedAt ? state.endedAt - state.startedAt - state.totalPausedMs : 0);
  const players = [...state.players].sort((a, b) => ({ hider: 0, seeker: 1, gm: 2 }[a.startingRole] ?? 3) - ({ hider: 0, seeker: 1, gm: 2 }[b.startingRole] ?? 3));
  const photos = state.pings.filter((p) => p.photoMediaId);

  async function rematch() {
    setBusy(true);
    try { await act('game:reset'); toast('Salon rouvert pour la revanche !', 'success'); }
    catch (err: any) { toast(err?.message || 'Impossible de relancer.', 'danger'); }
    finally { setBusy(false); }
  }

  return (
    <div className="ended-summary" data-testid="ended-summary">
      <section className={`result-banner win-${win}`}>
        <span className="eyebrow">// Partie terminée</span>
        <h2>{winnerLabel(state.winner)}</h2>
        <p className="small">{state.endMessage}</p>
      </section>

      <div className="stat-strip mt-12">
        <div><span className="eyebrow"><Timer size={11} /> Durée</span><strong>{formatDuration(durationMs)}</strong></div>
        <div><span className="eyebrow"><Users size={11} /> Joueurs</span><strong>{state.players.length}</strong></div>
        <div><span className="eyebrow"><Sparkles size={11} /> Pings</span><strong>{state.pings.length}</strong></div>
        <div><span className="eyebrow"><Swords size={11} /> Tags</span><strong>{state.tags.length}</strong></div>
      </div>

      <section className="card tight mt-12">
        <div className="eyebrow accent mb-8">// Tracés & statistiques</div>
        <p className="small muted mb-8">Les parcours de tous les joueurs sont tracés sur la carte. Point de rassemblement : <span className="mono">{state.meetingPoint.lat.toFixed(5)}, {state.meetingPoint.lng.toFixed(5)}</span>.</p>
        <div className="end-player-list">
          {players.map((p) => (
            <div className="end-player-row" key={p.id}>
              <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
              <div className="grow">
                <div className="row gap-6 wrap"><strong className="small">{p.displayName}</strong><RoleBadge role={p.startingRole} />{p.role !== p.startingRole && <span className="pill amber" style={{ padding: '1px 6px' }}>→ {p.role === 'seeker' ? 'chasseur' : 'GM'}</span>}</div>
                <div className="player-stats mono tiny muted mt-4">
                  <span><Route size={11} /> {formatDistance(p.stats.distanceMeters)}</span>
                  <span><Sparkles size={11} /> {p.stats.pingsSent} pings</span>
                  <span><Swords size={11} /> {p.stats.tagsMade} tags</span>
                  <span><Zap size={11} /> {p.stats.boostsCollected} boosts</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {photos.length > 0 && (
        <section className="card tight mt-12">
          <div className="eyebrow accent mb-8">// Photos des pings · {photos.length}</div>
          <div className="end-photo-strip">
            {photos.slice(-6).map((p) => (
              <figure key={p.id}><ProtectedImg src={mediaUrl(p.photoMediaId!)} alt={`Photo de ${p.playerName}`} loading="lazy" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} /><figcaption className="tiny truncate">{p.playerName}</figcaption></figure>
            ))}
          </div>
        </section>
      )}

      <div className="row gap-8 mt-12 wrap">
        {state.me.canManage ? (
          <button type="button" className="btn btn-primary btn-cut grow" onClick={rematch} disabled={busy || !online} data-testid="rematch-btn">
            {busy ? <span className="spinner light" /> : <RotateCcw size={17} />} Revanche — rouvrir le salon
          </button>
        ) : <div className="small muted grow center">En attente du GM pour une revanche…</div>}
      </div>
    </div>
  );
}
