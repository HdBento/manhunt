import { useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, Check, ChevronDown, ChevronUp, Coins, Crown, Flag, History as HistoryIcon,
  Lock, Megaphone, MicOff, Package, RotateCcw, Route, Shield, ShieldAlert, Shrink, Smartphone,
  Sparkles, Swords, Timer, Trophy, UserCheck, Users, Zap,
} from 'lucide-react';
import { CustomEmoji, EmojiText } from '../components/CustomEmoji';
import { ProtectedImg } from '../components/ProtectedImg';
import { Avatar, CopyButton, EmptyState, RoleBadge, Segmented } from '../components/ui';
import { mediaUrl } from '../lib/api';
import { formatDistance, formatDuration, formatRelative, formatTime, winnerLabel } from '../lib/format';
import type { Player, Role, Squad, Tag } from '../lib/types';
import { toast } from '../store/toast';
import { useGame } from './context';

const TAG_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'En attente', tone: 'amber' },
  confirmed: { label: 'Confirmé', tone: 'lime' },
  contested: { label: 'Contesté', tone: 'danger' },
  upheld: { label: 'Validé par le GM', tone: 'lime' },
  rejected: { label: 'Refusé', tone: '' },
};

function CollapsibleDuoCard() {
  const { state, act, online } = useGame();
  const me = state.me;
  const [open, setOpen] = useState(Boolean(me.duoPartner));
  const [joinCode, setJoinCode] = useState('');
  const [genCode, setGenCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (me.role === 'gm' || me.role === 'spectator' || state.phase === 'ended') return null;
  const partner = me.duoPartner;
  const fused = me.fused;

  async function createCode() {
    setBusy('create');
    try { const res = await act<{ code: string }>('duo:create'); setGenCode(res.code); }
    catch (err: any) { toast(err?.message || 'Impossible de créer un code duo.', 'danger'); }
    finally { setBusy(null); }
  }

  async function acceptCode() {
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) { toast('Entre un code duo à 4 caractères.', 'warning'); return; }
    setBusy('join');
    try { await act('duo:accept', { code }); setJoinCode(''); setGenCode(null); toast('📱 Duo GPS formé !', 'success'); }
    catch (err: any) { toast(err?.message || 'Code duo invalide.', 'danger'); }
    finally { setBusy(null); }
  }

  async function split() {
    setBusy('leave');
    try { await act('duo:leave'); setGenCode(null); toast('Duo GPS dissous.', 'info'); }
    catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(null); }
  }

  return (
    <section className="card tight duo-card" data-testid="duo-card">
      <button
        type="button"
        className="row between gap-8"
        style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <div className="row gap-8">
          <Smartphone size={16} className="cyan" />
          <div>
            <div className="eyebrow accent">// Duo GPS · Fusion 2 téléphones</div>
            <div className="tiny muted">
              {partner ? `Lié avec ${partner.displayName}${fused?.active ? ' · Fusion active' : ''}` : 'Optionnel : améliore la précision GPS à 2.'}
            </div>
          </div>
        </div>
        <span className="muted">{open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
      </button>

      {open && (
        <div className="col gap-8 mt-10">
          {partner ? (
            <>
              <div className="duo-partner-row">
                <Avatar
                  emoji={partner.emoji}
                  color={state.players.find((p) => p.id === partner.id)?.color}
                  size="sm"
                  avatarUrl={state.players.find((p) => p.id === partner.id)?.avatarUrl}
                  gravatarHash={state.players.find((p) => p.id === partner.id)?.gravatarHash}
                />
                <div className="grow">
                  <strong className="small">Duo avec {partner.displayName}</strong>
                  <div className="tiny muted">
                    {fused?.active
                      ? `Fusion active · ±${Math.round(fused.accuracy ?? 0)} m (${fused.distanceMeters ?? 0} m)`
                      : fused?.distanceMeters != null
                        ? `Téléphones à ${fused.distanceMeters} m — rapprochez-vous à ≤ 40 m`
                        : 'En attente de vos positions GPS…'}
                  </div>
                </div>
                <span className={`pill ${fused?.active ? 'lime' : 'amber'}`}>{fused?.active ? 'Fusion' : 'Veille'}</span>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={split} disabled={busy === 'leave' || !online} data-testid="duo-leave">
                Séparer le duo
              </button>
            </>
          ) : (
            <>
              <p className="tiny muted">Quand deux téléphones sont à moins de 40 m, leurs coordonnées GPS sont fusionnées pour des pings plus précis.</p>
              <div className="row gap-8 wrap">
                <button type="button" className="btn btn-sm btn-outline-cyan" onClick={createCode} disabled={busy === 'create' || !online} data-testid="duo-create">
                  {busy === 'create' ? <span className="spinner" /> : <Smartphone size={14} />} Générer code duo
                </button>
                {genCode && (
                  <span className="code-box" data-testid="duo-code" style={{ fontSize: '0.9rem', padding: '5px 8px 5px 11px', letterSpacing: '0.2em' }}>
                    {genCode}
                    <CopyButton text={genCode} compact label="Copier le code duo" />
                  </span>
                )}
              </div>
              <div className="row gap-6">
                <input
                  className="input mono"
                  style={{ minHeight: 38, padding: '6px 10px', letterSpacing: '0.18em', textTransform: 'uppercase', fontSize: '0.86rem' }}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
                  placeholder="CODE"
                  aria-label="Code duo du partenaire"
                  data-testid="duo-code-input"
                />
                <button type="button" className="btn btn-sm btn-cyan" onClick={acceptCode} disabled={busy === 'join' || !online || joinCode.length < 4} data-testid="duo-join">
                  Former le duo
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function PlayersPanel() {
  const { state, serverNow, act, online } = useGame();
  const [busyTag, setBusyTag] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'role' | 'squad'>('role');

  const squads = state.squads || [];
  const squadById = useMemo(() => new Map(squads.map((sq) => [sq.id, sq])), [squads]);
  const gm = state.players.find((p) => p.role === 'gm') || null;
  const hiders = state.players.filter((p) => p.role === 'hider');
  const seekers = state.players.filter((p) => p.role === 'seeker');
  const spectators = state.players.filter((p) => p.role === 'spectator');

  async function resolve(tag: Tag, uphold: boolean) {
    setBusyTag(tag.id);
    try {
      await act('tag:resolve', { tagId: tag.id, uphold });
      toast(uphold ? 'Tag validé.' : 'Tag refusé : le joueur reste cacheur.', 'info');
    } catch (err: any) { toast(err?.message || 'Décision impossible.', 'danger'); }
    finally { setBusyTag(null); }
  }

  function activeEffectIcons(p: Player): string[] {
    const eff = p.activeEffects;
    if (!eff) return [];
    const icons: string[] = [];
    if (eff.ghostUntil && eff.ghostUntil > serverNow) icons.push(':ghost:');
    if (eff.shieldCharges > 0 && eff.shieldUntil && eff.shieldUntil > serverNow) icons.push(':shield:');
    if (eff.jammerUntil && eff.jammerUntil > serverNow) icons.push(':siren:');
    if (eff.smokeVeilUntil && eff.smokeVeilUntil > serverNow) icons.push(':smoke:');
    if (eff.trackerUntil && eff.trackerUntil > serverNow) icons.push(':tracker:');
    if (eff.coinSurgeUntil && eff.coinSurgeUntil > serverNow) icons.push(':coin:');
    return icons;
  }

  function Card({ p }: { p: Player }) {
    const isMe = p.id === state.me.id;
    const converted = p.role !== p.startingRole;
    const sq: Squad | null = p.squadId ? squadById.get(p.squadId) || null : null;
    const fx = activeEffectIcons(p);
    return (
      <div className={`player-card ${isMe ? 'me' : ''}`} data-testid={`player-card-${p.username}`}>
        <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row gap-6 wrap">
            <strong className="small truncate">{p.displayName}</strong>
            {isMe && <span className="tiny faint">(toi)</span>}
            {p.isManager && <span className="pill violet" style={{ padding: '1px 6px' }}><Crown size={10} /> {p.role === 'gm' ? 'GM' : 'Hôte'}</span>}
            {sq && (
              <span className="pill" style={{ padding: '1px 6px', borderColor: `${sq.color}66`, background: `${sq.color}1c` }}>
                <CustomEmoji code={sq.emoji} size={11} /> {sq.name}
              </span>
            )}
            {converted && (
              <span className="pill amber" style={{ padding: '1px 6px' }}>
                ex-{p.startingRole === 'hider' ? 'cacheur' : p.startingRole === 'seeker' ? 'chasseur' : p.startingRole === 'spectator' ? 'spec' : 'GM'}
              </span>
            )}
            {!p.connected && <span className="pill" style={{ padding: '1px 6px' }}>off</span>}
            {p.outsideArea && <span className="pill amber" style={{ padding: '1px 6px' }}>hors zone</span>}
            {p.heightViolation && <span className="pill danger" style={{ padding: '1px 6px' }}>hauteur !</span>}
            {p.captureLocked && <span className="pill danger" style={{ padding: '1px 6px' }}><Lock size={9} /> séparé</span>}
            {(p.chatMuted || p.voiceMuted) && <span className="pill danger" style={{ padding: '1px 5px' }}><MicOff size={9} /></span>}
            {fx.map((code, i) => <CustomEmoji key={`${code}-${i}`} code={code} size={14} />)}
          </div>
          <div className="player-stats mono tiny muted">
            <span><Route size={11} /> {formatDistance(p.stats.distanceMeters)}</span>
            <span><Activity size={11} /> {p.stats.pingsSent} pings</span>
            <span><Swords size={11} /> {p.stats.tagsMade} tags</span>
            {(p.stats.chestsOpened || 0) > 0 && <span><Package size={11} /> {p.stats.chestsOpened}</span>}
            {p.economy && <span style={{ color: 'var(--amber)' }}><Coins size={11} /> {p.economy.coins}</span>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="players-panel" data-testid="players-panel">
      {squads.length > 0 && (
        <Segmented<'role' | 'squad'>
          size="sm"
          value={viewMode}
          onChange={setViewMode}
          tone="cyan"
          ariaLabel="Mode d’affichage des joueurs"
          options={[
            { value: 'role', label: 'Par rôle' },
            { value: 'squad', label: `Par escouade (${squads.length})` },
          ]}
        />
      )}

      {viewMode === 'squad' && squads.length > 0 ? (
        <>
          {squads.map((sq) => {
            const members = state.players.filter((p) => p.squadId === sq.id);
            return (
              <div className="team-column" key={sq.id}>
                <div className="team-head">
                  <CustomEmoji code={sq.emoji || ':squad:'} size={16} />
                  <strong>{sq.name}</strong>
                  {sq.separation?.violating && <span className="pill danger">séparée ({Math.round(sq.separation.maxDistanceMeters)} m)</span>}
                  <span className="pill">{members.length}</span>
                </div>
                {members.length ? members.map((p) => <Card key={p.id} p={p} />) : <div className="team-empty small muted">Escouade vide.</div>}
              </div>
            );
          })}
          {state.players.some((p) => !p.squadId) && (
            <div className="team-column">
              <div className="team-head"><Users size={14} /><strong>Joueurs solo / GM</strong><span className="pill">{state.players.filter((p) => !p.squadId).length}</span></div>
              {state.players.filter((p) => !p.squadId).map((p) => <Card key={p.id} p={p} />)}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="team-column">
            <div className="team-head"><span className="dot" style={{ background: 'var(--cyan)' }} /><strong>Cacheurs</strong><span className="pill cyan">{hiders.length}</span></div>
            {hiders.length ? hiders.map((p) => <Card key={p.id} p={p} />) : <div className="team-empty small muted">Aucun cacheur restant.</div>}
          </div>
          <div className="team-column">
            <div className="team-head"><span className="dot" style={{ background: 'var(--orange)' }} /><strong>Chasseurs</strong><span className="pill orange">{seekers.length}</span></div>
            {seekers.length ? seekers.map((p) => <Card key={p.id} p={p} />) : <div className="team-empty small muted">Aucun chasseur pour l’instant.</div>}
          </div>
          {spectators.length > 0 && (
            <div className="team-column">
              <div className="team-head"><span className="dot" style={{ background: 'var(--muted)' }} /><strong>Spectateurs</strong><span className="pill">{spectators.length}</span></div>
              {spectators.map((p) => <Card key={p.id} p={p} />)}
            </div>
          )}
          {gm && (
            <div className="team-column">
              <div className="team-head"><span className="dot" style={{ background: 'var(--violet)' }} /><strong>Game Master</strong><span className="pill violet">1</span></div>
              <Card p={gm} />
            </div>
          )}
        </>
      )}

      {/* Tags Log */}
      <div className="team-column">
        <div className="team-head"><Swords size={14} /><strong>Tags</strong><span className="pill">{state.tags.length}</span></div>
        {state.tags.length === 0 ? (
          <div className="team-empty small muted">Aucun tag pour le moment.</div>
        ) : (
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

      {/* Collapsible Duo GPS card (relocated here from ActionPanel for cleaner gameplay!) */}
      <CollapsibleDuoCard />
    </div>
  );
}

const EVENT_ICONS: Record<string, React.ReactNode> = {
  game_start: <Flag size={14} />,
  countdown_start: <Timer size={14} />,
  phase_active: <Swords size={14} />,
  tag: <Swords size={14} />,
  tag_accepted: <UserCheck size={14} />,
  tag_confirmed: <UserCheck size={14} />,
  tag_contested: <ShieldAlert size={14} />,
  tag_rejected: <RotateCcw size={14} />,
  tag_upheld: <Check size={14} />,
  shield_block: <Shield size={14} />,
  camping: <AlertTriangle size={14} />,
  loop: <Activity size={14} />,
  height_ping: <AlertTriangle size={14} />,
  danger: <ShieldAlert size={14} />,
  game_end: <Trophy size={14} />,
  boost_collect: <Zap size={14} />,
  boost_activate: <Zap size={14} />,
  shop_buy: <Coins size={14} />,
  chest_spawn: <Package size={14} />,
  chest_opened: <Package size={14} />,
  zone_warning: <Shrink size={14} />,
  zone_shrinking: <Shrink size={14} />,
  zone_final: <Shrink size={14} />,
  squad_separation: <Users size={14} />,
  squad_reunited: <Users size={14} />,
  gm_announce: <Megaphone size={14} />,
  gm_claim: <Crown size={14} />,
  force_ping: <Activity size={14} />,
};

export function JournalPanel() {
  const { state, now } = useGame();
  const events = useMemo(() => [...state.events].reverse(), [state.events]);
  if (!events.length) {
    return (
      <EmptyState icon={<HistoryIcon size={22} />} title="Journal vide">
        Les pings, coffres, boosts, réductions de zone et captures s’afficheront ici en temps réel.
      </EmptyState>
    );
  }
  return (
    <div className="journal-panel" data-testid="journal-panel">
      {events.map((e) => (
        <div className={`journal-row ev-${e.type}`} key={e.id}>
          <span className="journal-ico">{EVENT_ICONS[e.type] || <Activity size={14} />}</span>
          <div className="grow">
            <p className="small wrap-anywhere">
              <EmojiText text={e.message} size={16} />
            </p>
            <div className="tiny faint mono">
              {formatRelative(e.createdAt, now)}
              {e.audience !== 'all'
                ? ` · ${e.audience === 'gm' ? 'GM' : e.audience === 'hiders' ? 'cacheurs' : e.audience === 'seekers' ? 'chasseurs' : 'escouade'}`
                : ''}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export const LogPanel = JournalPanel;

const ROLE_ORDER: Record<Role, number> = { hider: 0, seeker: 1, gm: 2, spectator: 3 };

export function EndedSummary() {
  const { state, act, online } = useGame();
  const [busy, setBusy] = useState(false);
  const win = state.winner || 'draw';
  const durationMs = state.elapsedMs || (state.startedAt && state.endedAt ? state.endedAt - state.startedAt - state.totalPausedMs : 0);
  const players = [...state.players].sort((a, b) => (ROLE_ORDER[a.startingRole] ?? 4) - (ROLE_ORDER[b.startingRole] ?? 4));
  const squadById = useMemo(() => new Map((state.squads || []).map((sq) => [sq.id, sq])), [state.squads]);
  const photos = state.pings.filter((p) => p.photoMediaId);
  const totalChests = players.reduce((acc, p) => acc + (p.stats.chestsOpened || 0), 0);

  // Fun awards
  const topRunner = [...players].sort((a, b) => b.stats.distanceMeters - a.stats.distanceMeters)[0];
  const topHunter = [...players].filter((p) => p.stats.tagsMade > 0).sort((a, b) => b.stats.tagsMade - a.stats.tagsMade)[0];
  const topLooter = [...players].filter((p) => (p.stats.chestsOpened || 0) > 0).sort((a, b) => (b.stats.chestsOpened || 0) - (a.stats.chestsOpened || 0))[0];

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
        <div><span className="eyebrow"><Swords size={11} /> Tags</span><strong>{state.tags.length}</strong></div>
        <div><span className="eyebrow">{totalChests > 0 ? <><Package size={11} /> Coffres</> : <><Sparkles size={11} /> Pings</>}</span><strong>{totalChests > 0 ? totalChests : state.pings.length}</strong></div>
      </div>

      {/* Match Awards */}
      {(topRunner?.stats.distanceMeters > 50 || topHunter || topLooter) && (
        <section className="card tight mt-12">
          <div className="eyebrow accent mb-8">// Distinctions</div>
          <div className="row gap-6 wrap">
            {topHunter && (
              <span className="pill orange">
                <CustomEmoji code=":hunter:" size={14} /> Chasseur d’élite : {topHunter.displayName} ({topHunter.stats.tagsMade})
              </span>
            )}
            {topRunner && topRunner.stats.distanceMeters > 50 && (
              <span className="pill cyan">
                <CustomEmoji code=":run:" size={14} /> Marathonien : {topRunner.displayName} ({formatDistance(topRunner.stats.distanceMeters)})
              </span>
            )}
            {topLooter && (
              <span className="pill amber">
                <CustomEmoji code=":chest:" size={14} /> Chasseur de trésors : {topLooter.displayName} ({topLooter.stats.chestsOpened})
              </span>
            )}
          </div>
        </section>
      )}

      <section className="card tight mt-12">
        <div className="eyebrow accent mb-8">// Tracés & statistiques</div>
        <p className="small muted mb-8">
          Les parcours complets sont affichés sur la carte. Rassemblement : <span className="mono">{state.meetingPoint.lat.toFixed(5)}, {state.meetingPoint.lng.toFixed(5)}</span>.
        </p>
        <div className="end-player-list">
          {players.map((p) => {
            const sq = p.squadId ? squadById.get(p.squadId) : null;
            return (
              <div className="end-player-row" key={p.id}>
                <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row gap-6 wrap">
                    <strong className="small truncate">{p.displayName}</strong>
                    <RoleBadge role={p.startingRole} />
                    {sq && <span className="tiny muted">[{sq.name}]</span>}
                    {p.role !== p.startingRole && (
                      <span className="pill amber" style={{ padding: '1px 6px' }}>
                        → {p.role === 'seeker' ? 'chasseur' : p.role === 'spectator' ? 'spectateur' : 'GM'}
                      </span>
                    )}
                  </div>
                  <div className="player-stats mono tiny muted mt-4">
                    <span><Route size={11} /> {formatDistance(p.stats.distanceMeters)}</span>
                    <span><Sparkles size={11} /> {p.stats.pingsSent} pings</span>
                    <span><Swords size={11} /> {p.stats.tagsMade} tags</span>
                    {(p.stats.chestsOpened || 0) > 0 && <span><Package size={11} /> {p.stats.chestsOpened} coffres</span>}
                    {(p.stats.coinsEarned || p.economy?.totalCoinsEarned || 0) > 0 && (
                      <span style={{ color: 'var(--amber)' }}><Coins size={11} /> {p.stats.coinsEarned || p.economy?.totalCoinsEarned} 🪙</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {photos.length > 0 && (
        <section className="card tight mt-12">
          <div className="eyebrow accent mb-8">// Photos des pings · {photos.length}</div>
          <div className="end-photo-strip">
            {photos.slice(-6).map((p) => (
              <figure key={p.id}>
                <ProtectedImg src={mediaUrl(p.photoMediaId!)} alt={`Photo de ${p.playerName}`} loading="lazy" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                <figcaption className="tiny truncate">{p.playerName}</figcaption>
              </figure>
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
