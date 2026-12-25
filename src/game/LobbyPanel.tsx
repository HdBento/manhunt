import { useEffect, useMemo, useState } from 'react';
import {
  Check, Copy, Crown, Edit3, Flag, Gamepad2, MapPin, Play, Plus, Radar, Send, Settings2,
  Shield, Shuffle, Sparkles, Timer, Trash2, UserMinus, Users, UsersRound, Volume2, X,
} from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { Avatar, CopyButton, RoleBadge, Segmented, Toggle } from '../components/ui';
import { api, joinShareLink } from '../lib/api';
import { formatDuration } from '../lib/format';
import { getPresetById } from '../lib/presets';
import {
  AVATAR_COLORS,
  type CustomEmojiShortcode,
  type GameSettings,
  type Group,
  type PlayableRole,
  type Player,
  type Squad,
} from '../lib/types';
import { toast } from '../store/toast';
import { useGame } from './context';
import { SettingsForm } from './SettingsForm';

const SQUAD_EMOJIS: CustomEmojiShortcode[] = [':squad:', ':hunter:', ':hider:', ':ghost:', ':shield:', ':boom:'];

export function RulesSummary({ settings: s }: { settings: GameSettings }) {
  const preset = getPresetById(s.presetId);
  const items: { icon: React.ReactNode; label: string; value: string }[] = [
    ...(preset ? [{ icon: <Sparkles size={14} />, label: 'Préréglage', value: preset.label }] : []),
    { icon: <Timer size={14} />, label: 'Départ', value: `${s.countdownSec > 0 ? `décompte ${s.countdownSec} s · ` : ''}cachette ${s.hideDurationSec > 0 ? formatDuration(s.hideDurationSec * 1000) : 'immédiate'}` },
    { icon: <Radar size={14} />, label: 'Pings', value: `${s.pingMode === 'precise' ? 'précis' : 'zone'} · ${s.pingIntervalSec} s${s.pingMode === 'imprecise' ? ` · ${s.pingRadiusMeters} m` : ''}` },
    { icon: <MapPin size={14} />, label: 'Zone', value: s.shrinkingZoneEnabled ? `${s.playArea.radiusMeters} m → ${s.zoneFinalRadiusMeters} m (${s.zoneShrinkStages} paliers)` : `fixe · rayon ${s.playArea.radiusMeters} m` },
    { icon: <Flag size={14} />, label: 'Durée max', value: s.timeLimitMin > 0 ? `${s.timeLimitMin} min` : 'illimitée' },
    { icon: <Gamepad2 size={14} />, label: 'Capture', value: `${s.tagRadiusMeters} m · ${s.captureMode === 'eliminate_spectator' ? 'spectateur' : 'devient chasseur'}` },
    { icon: <Sparkles size={14} />, label: 'Économie', value: s.economyEnabled ? `${s.startingCoins} 🪙 · ${s.shopEnabled ? 'boutique' : 'sans boutique'}${s.chestsEnabled ? ` · ${s.maxChests} coffres` : ''}` : 'désactivée' },
    { icon: <Users size={14} />, label: 'Non-séparation', value: s.hunterGroupNoSplit || s.hiderGroupNoSplit ? `${s.groupMaxSeparationMeters} m (grâce ${s.groupSeparationGraceSec} s)` : 'désactivée' },
    { icon: <Radar size={14} />, label: 'Battement cœur', value: s.heartbeatEnabled ? (s.heartbeatThresholds ? `${s.heartbeatThresholds.join('/')} m` : `jusqu’à ${s.heartbeatMeters} m`) : 'désactivé' },
    { icon: <Shield size={14} />, label: 'Anti-triche', value: [s.noCamping && `camping ${s.campingSeconds}s`, s.loopShrink && 'anti-boucle', s.heightLimitEnabled && `hauteur +${s.maxHeightMeters}m`].filter(Boolean).join(' · ') || 'aucune' },
    { icon: <Volume2 size={14} />, label: 'Voix Speechify', value: s.ttsAnnouncementsEnabled ? `activée (${s.ttsLang.toUpperCase()})` : 'désactivée' },
    { icon: <Crown size={14} />, label: 'GM cacheur', value: s.allowHiderGm ? 'autorisé (1 GM)' : 'non autorisé' },
  ];
  return (
    <div className="rules-summary">
      {items.map((it) => (
        <div className="rule-chip" key={it.label}>
          <span className="rule-chip-ico">{it.icon}</span>
          <span className="rule-chip-label">{it.label}</span>
          <strong>{it.value}</strong>
        </div>
      ))}
    </div>
  );
}

function LobbyPlayerRow({
  p,
  meId,
  hostUserId,
  manager,
  squad,
  busy,
  onRole,
  onManagerRole,
  onKick,
}: {
  p: Player;
  meId: string;
  hostUserId: string;
  manager: boolean;
  squad: Squad | null;
  busy: string | null;
  onRole: (role: PlayableRole) => void;
  onManagerRole: (role: PlayableRole) => void;
  onKick: () => void;
}) {
  const isMe = p.id === meId;
  return (
    <div className={`lobby-player ${isMe ? 'me' : ''}`} data-testid={`lobby-player-${p.username}`}>
      <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row gap-6 wrap">
          <strong className="small truncate">{p.displayName}</strong>
          {isMe && <span className="pill" style={{ padding: '2px 6px' }}>Toi</span>}
          {p.id === hostUserId && <span className="pill amber" style={{ padding: '2px 6px' }}><Crown size={10} /> Hôte</span>}
          {squad && (
            <span
              className="pill"
              style={{
                padding: '2px 6px',
                borderColor: `${squad.color}66`,
                background: `${squad.color}1e`,
                color: 'var(--text)',
              }}
            >
              <CustomEmoji code={squad.emoji} size={12} /> {squad.name}
            </span>
          )}
          {!p.connected && <span className="pill" style={{ padding: '2px 6px' }}>déconnecté</span>}
        </div>
        <div className="tiny muted">@{p.username}</div>
      </div>

      {isMe && p.role !== 'gm' && (
        <div className="lobby-role-switch">
          <Segmented<PlayableRole>
            size="sm"
            value={(p.role === 'hider' || p.role === 'seeker' || p.role === 'spectator' ? p.role : 'hider')}
            options={[
              { value: 'hider', label: 'Cacheur' },
              { value: 'seeker', label: 'Chasseur' },
              { value: 'spectator', label: 'Spec' },
            ]}
            onChange={onRole}
            tone={p.role === 'hider' ? 'cyan' : p.role === 'seeker' ? 'orange' : ''}
            ariaLabel="Changer mon rôle"
          />
        </div>
      )}

      {!isMe && manager && p.role !== 'gm' && (
        <div className="row gap-4" style={{ flex: 'none' }}>
          <select
            className="select"
            style={{ minHeight: 32, padding: '4px 26px 4px 8px', fontSize: '0.74rem', width: 'auto' }}
            value={p.role}
            disabled={busy === `mrole-${p.id}`}
            aria-label={`Rôle de ${p.displayName}`}
            onChange={(e) => onManagerRole(e.target.value as PlayableRole)}
          >
            <option value="hider">Cacheur</option>
            <option value="seeker">Chasseur</option>
            <option value="spectator">Spectateur</option>
          </select>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 32, height: 32 }}
            title="Retirer du salon"
            aria-label={`Retirer ${p.displayName}`}
            onClick={onKick}
            disabled={busy === `kick-${p.id}`}
          >
            <UserMinus size={15} />
          </button>
        </div>
      )}

      {!isMe && manager && p.role === 'gm' && (
        <button
          type="button"
          className="icon-btn"
          style={{ width: 32, height: 32 }}
          title="Retirer du salon"
          aria-label={`Retirer ${p.displayName}`}
          onClick={onKick}
          disabled={busy === `kick-${p.id}`}
        >
          <UserMinus size={15} />
        </button>
      )}
    </div>
  );
}

export function LobbyPanel() {
  const {
    state,
    act,
    updateSettings,
    pickMode,
    setPickMode,
    myFix,
    squads: squadActions,
    gm: gmActions,
    applyPreset,
    online,
  } = useGame();

  const me = state.me;
  const manager = me.canManage;
  const [busy, setBusy] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(true);

  // Squads UI state
  const [createOpen, setCreateOpen] = useState(false);
  const [squadName, setSquadName] = useState('');
  const [squadColor, setSquadColor] = useState(AVATAR_COLORS[2]);
  const [squadEmoji, setSquadEmoji] = useState<CustomEmojiShortcode>(':squad:');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  // Friend groups import/invite state
  const [friendGroups, setFriendGroups] = useState<Group[]>([]);
  const [importOpen, setImportOpen] = useState(false);

  // Auto-assign options
  const [keepSquadsTogether, setKeepSquadsTogether] = useState(true);
  const [seekerRatio, setSeekerRatio] = useState(0.35);

  useEffect(() => {
    let cancelled = false;
    api<{ groups: Group[] }>('/api/groups')
      .then((res) => { if (!cancelled) setFriendGroups(res.groups || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const players = state.players;
  const squadList = state.squads || [];
  const squadById = useMemo(() => new Map(squadList.map((sq) => [sq.id, sq])), [squadList]);
  const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const gmPlayer = players.find((p) => p.role === 'gm') || null;
  const hiders = players.filter((p) => p.role === 'hider');
  const seekers = players.filter((p) => p.role === 'seeker');
  const spectators = players.filter((p) => p.role === 'spectator');
  const canStart = hiders.length >= 1 && seekers.length >= 1;
  const activePreset = getPresetById(state.settings.presetId);

  async function run(key: string, fn: () => Promise<unknown>, okMsg?: string) {
    setBusy(key);
    try {
      await fn();
      if (okMsg) toast(okMsg, 'success');
    } catch (err: any) {
      toast(err?.message || 'Action impossible.', 'danger');
    } finally {
      setBusy(null);
    }
  }

  function shareLink() {
    const link = joinShareLink(state.code);
    if (navigator.share) {
      navigator.share({ title: `Manhunt — ${state.name}`, text: `Rejoins ma partie Manhunt avec le code ${state.code}`, url: link }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(link).then(() => toast('Lien d’invitation copié !', 'success')).catch(() => toast('Copie impossible.', 'warning'));
    }
  }

  async function handleCreateSquad(e: React.FormEvent) {
    e.preventDefault();
    const clean = squadName.trim();
    if (clean.length < 2) { toast('Choisis un nom d’escouade (2 caractères min).', 'warning'); return; }
    await run('sq-create', async () => {
      await squadActions.create({ name: clean, color: squadColor, emoji: squadEmoji });
      setSquadName('');
      setCreateOpen(false);
    }, `Escouade « ${clean} » créée !`);
  }

  async function handleRenameSquad(squadId: string) {
    const clean = renameText.trim();
    if (clean.length < 2) { toast('Nom trop court.', 'warning'); return; }
    await run(`sq-ren-${squadId}`, async () => {
      await squadActions.rename(squadId, clean);
      setRenamingId(null);
      setRenameText('');
    }, 'Escouade renommée.');
  }

  return (
    <div className="lobby-panel" data-testid="lobby-panel">
      {/* Code & active preset */}
      <section className="lobby-code-card card tight">
        <div className="row between gap-8 wrap">
          <div>
            <div className="eyebrow accent">// Code d’invitation</div>
            <div className="row gap-8 mt-4 wrap">
              <span className="lobby-code" data-testid="lobby-code">{state.code}</span>
              <CopyButton text={state.code} label="Copier" className="btn btn-sm btn-surface" />
            </div>
          </div>
          <div className="row gap-6 wrap">
            {activePreset && (
              <span className={`pill ${activePreset.accent}`}>
                <CustomEmoji code={activePreset.emoji} size={13} /> {activePreset.label}
              </span>
            )}
            <button type="button" className="btn btn-sm btn-outline-cyan" onClick={shareLink}><Copy size={14} /> Partager</button>
          </div>
        </div>
        <p className="field-hint mt-8">Partage ce code ou invite directement un groupe d’amis ci-dessous.</p>
      </section>

      {/* Multi-Player Squads Section */}
      <section className="card tight" data-testid="lobby-squads">
        <div className="row between gap-8 wrap mb-8">
          <div>
            <div className="eyebrow accent">// Escouades & Groupes · {squadList.length}</div>
            <div className="tiny muted mt-4">Formez des équipes de 2, 3, 4+ joueurs et assignez-les en 1 clic.</div>
          </div>
          <div className="row gap-6 wrap">
            {friendGroups.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${importOpen ? 'btn-cyan' : 'btn-surface'}`}
                onClick={() => { setImportOpen((v) => !v); setCreateOpen(false); }}
                disabled={!online}
                data-testid="squad-import-toggle"
              >
                <UsersRound size={14} /> Groupes d’amis
              </button>
            )}
            {me.role !== 'gm' || manager ? (
              <button
                type="button"
                className={`btn btn-sm ${createOpen ? 'btn-primary' : 'btn-outline-cyan'}`}
                onClick={() => { setCreateOpen((v) => !v); setImportOpen(false); }}
                disabled={!online}
                data-testid="squad-create-toggle"
              >
                <Plus size={14} /> Escouade
              </button>
            ) : null}
          </div>
        </div>

        {/* Friend groups import & invite drawer */}
        {importOpen && friendGroups.length > 0 && (
          <div className="col gap-6 mb-10" style={{ padding: 10, borderRadius: 11, background: 'var(--bg-deep)', border: '1px solid var(--line)' }}>
            <div className="row between">
              <span className="eyebrow">// Tes groupes d’amis</span>
              <button type="button" className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setImportOpen(false)} aria-label="Fermer"><X size={13} /></button>
            </div>
            {friendGroups.map((g) => (
              <div key={g.id} className="row between gap-8 wrap" style={{ padding: '6px 0', borderTop: '1px solid var(--line)' }}>
                <div className="grow" style={{ minWidth: 0 }}>
                  <strong className="small truncate">{g.name}</strong>
                  <div className="tiny muted">{g.members.length} membre{g.members.length > 1 ? 's' : ''}</div>
                </div>
                <div className="row gap-6">
                  <button
                    type="button"
                    className="btn btn-sm btn-surface"
                    disabled={busy === `inv-${g.id}` || !online}
                    onClick={() => run(`inv-${g.id}`, async () => {
                      const res = await squadActions.inviteGroup(g.id);
                      const count = res?.invitedUserIds?.length || 0;
                      toast(count > 0 ? `Invitation envoyée à ${count} ami(s) en ligne !` : 'Invitation envoyée (aucun membre connecté pour le moment).', 'info');
                    })}
                  >
                    <Send size={13} /> Inviter
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-cyan"
                    disabled={busy === `imp-${g.id}` || !online}
                    onClick={() => run(`imp-${g.id}`, async () => {
                      await squadActions.importGroup(g.id);
                      setImportOpen(false);
                    }, `Escouade « ${g.name} » importée dans le salon !`)}
                    data-testid={`import-group-${g.id}`}
                  >
                    <UsersRound size={13} /> Importer
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Create new squad inline form */}
        {createOpen && (
          <form onSubmit={handleCreateSquad} className="col gap-10 mb-10" style={{ padding: 10, borderRadius: 11, background: 'var(--bg-deep)', border: '1px solid var(--line-strong)' }}>
            <div className="row gap-6">
              <input
                className="input"
                style={{ minHeight: 38, padding: '6px 10px' }}
                value={squadName}
                onChange={(e) => setSquadName(e.target.value)}
                placeholder="ex. Escouade Alpha"
                maxLength={28}
                autoFocus
                data-testid="squad-name-input"
              />
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy === 'sq-create' || squadName.trim().length < 2} data-testid="squad-create-submit">
                <Check size={14} /> Créer
              </button>
            </div>
            <div className="row between gap-8 wrap">
              <div className="row gap-4">
                {SQUAD_EMOJIS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    className={`icon-btn ${squadEmoji === code ? 'on' : ''}`}
                    style={{
                      width: 34,
                      height: 34,
                      borderColor: squadEmoji === code ? 'var(--cyan)' : 'var(--line)',
                      background: squadEmoji === code ? 'var(--cyan-soft)' : 'var(--surface)',
                    }}
                    onClick={() => setSquadEmoji(code)}
                    aria-label={`Emblème ${code}`}
                  >
                    <CustomEmoji code={code} size={20} />
                  </button>
                ))}
              </div>
              <div className="row gap-6">
                {AVATAR_COLORS.slice(0, 6).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSquadColor(c)}
                    aria-label={`Couleur ${c}`}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: c,
                      border: squadColor === c ? '2px solid var(--text)' : '2px solid transparent',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>
          </form>
        )}

        {/* Squad cards */}
        {squadList.length === 0 ? (
          <div className="lobby-empty">
            <span className="small muted">Aucune escouade. Créez un groupe ou importez vos amis pour jouer soudés.</span>
          </div>
        ) : (
          <div className="col gap-8">
            {squadList.map((sq) => {
              const isMember = me.squadId === sq.id;
              const isLeader = sq.leaderId === me.id;
              const canEdit = isLeader || manager;
              const members = sq.memberIds.map((id) => playerById.get(id)).filter((x): x is Player => Boolean(x));
              const full = sq.memberIds.length >= state.settings.maxSquadSize;

              return (
                <div
                  key={sq.id}
                  className="squad-card col gap-8"
                  data-testid={`squad-card-${sq.id}`}
                  style={{
                    padding: '10px 11px',
                    borderRadius: 12,
                    background: 'var(--bg-deep)',
                    border: '1px solid var(--line)',
                    borderLeft: `3px solid ${sq.color}`,
                  }}
                >
                  <div className="row between gap-8 wrap">
                    <div className="row gap-8 grow" style={{ minWidth: 0 }}>
                      <CustomEmoji code={sq.emoji || ':squad:'} size={22} />
                      {renamingId === sq.id ? (
                        <div className="row gap-4 grow">
                          <input
                            className="input"
                            style={{ minHeight: 32, padding: '4px 8px', fontSize: '0.84rem' }}
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            maxLength={28}
                            autoFocus
                          />
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => handleRenameSquad(sq.id)}><Check size={13} /></button>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRenamingId(null)}><X size={13} /></button>
                        </div>
                      ) : (
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="row gap-6 wrap">
                            <strong className="small truncate">{sq.name}</strong>
                            <span className="pill" style={{ padding: '1px 6px' }}>{members.length}/{state.settings.maxSquadSize}</span>
                            {sq.assignedRole && <RoleBadge role={sq.assignedRole} />}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="row gap-4">
                      {isMember ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busy === `sq-leave-${sq.id}` || !online}
                          onClick={() => run(`sq-leave-${sq.id}`, () => squadActions.leave(), 'Tu as quitté l’escouade.')}
                        >
                          Quitter
                        </button>
                      ) : me.role !== 'gm' ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-cyan"
                          disabled={full || busy === `sq-join-${sq.id}` || !online}
                          onClick={() => run(`sq-join-${sq.id}`, () => squadActions.join(sq.id), `Tu rejoins ${sq.name} !`)}
                          data-testid={`squad-join-${sq.id}`}
                        >
                          {full ? 'Complet' : 'Rejoindre'}
                        </button>
                      ) : null}

                      {canEdit && renamingId !== sq.id && (
                        <>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 30, height: 30 }}
                            title="Renommer l’escouade"
                            onClick={() => { setRenamingId(sq.id); setRenameText(sq.name); }}
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 30, height: 30 }}
                            title="Supprimer l’escouade"
                            disabled={busy === `sq-del-${sq.id}` || !online}
                            onClick={() => run(`sq-del-${sq.id}`, () => squadActions.delete(sq.id), 'Escouade supprimée.')}
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Member chips */}
                  <div className="row gap-6 wrap">
                    {members.map((m) => (
                      <span
                        key={m.id}
                        className="row gap-6"
                        style={{
                          padding: '3px 8px 3px 4px',
                          borderRadius: 99,
                          background: 'var(--surface)',
                          border: '1px solid var(--line)',
                          fontSize: '0.74rem',
                        }}
                      >
                        <Avatar emoji={m.emoji} color={m.color} size="sm" avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />
                        <span className="truncate" style={{ maxWidth: 100 }}>{m.displayName}</span>
                        {m.id === sq.leaderId && <Crown size={11} style={{ color: 'var(--amber)' }} />}
                      </span>
                    ))}
                  </div>

                  {/* 1-tap Whole-Squad Role Assignment Bar for GM / Host */}
                  {manager && (
                    <div className="squad-assign-bar col gap-6" style={{ paddingTop: 6, borderTop: '1px dashed var(--line)' }}>
                      <span className="tiny muted">Assigner toute l’escouade ({members.length}) :</span>
                      <div className="row gap-6 wrap">
                        <button
                          type="button"
                          className={`btn btn-sm grow ${sq.assignedRole === 'hider' ? 'btn-cyan' : 'btn-outline-cyan'}`}
                          disabled={busy === `sq-role-${sq.id}-hider` || !online}
                          onClick={() => run(`sq-role-${sq.id}-hider`, () => squadActions.assignRole(sq.id, 'hider'), `${sq.name} → Cacheurs !`)}
                          data-testid={`squad-assign-hider-${sq.id}`}
                        >
                          → Cacheurs
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm grow ${sq.assignedRole === 'seeker' ? 'btn-primary' : 'btn-outline-orange'}`}
                          disabled={busy === `sq-role-${sq.id}-seeker` || !online}
                          onClick={() => run(`sq-role-${sq.id}-seeker`, () => squadActions.assignRole(sq.id, 'seeker'), `${sq.name} → Chasseurs !`)}
                          data-testid={`squad-assign-seeker-${sq.id}`}
                        >
                          → Chasseurs
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${sq.assignedRole === 'spectator' ? 'btn-surface' : 'btn-ghost'}`}
                          disabled={busy === `sq-role-${sq.id}-spectator` || !online}
                          onClick={() => run(`sq-role-${sq.id}-spectator`, () => squadActions.assignRole(sq.id, 'spectator'), `${sq.name} → Spectateurs.`)}
                          data-testid={`squad-assign-spectator-${sq.id}`}
                        >
                          → Spec
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Auto-Assign Controls for Manager */}
        {manager && (
          <div className="col gap-8 mt-10" style={{ paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <div className="row between gap-8">
              <div className="toggle-text">
                <div className="small"><strong>Garder les escouades ensemble</strong></div>
                <div className="tiny muted">La répartition auto ne sépare jamais les membres d’une escouade.</div>
              </div>
              <Toggle checked={keepSquadsTogether} onChange={setKeepSquadsTogether} cyan label="Garder les escouades ensemble" />
            </div>
            <div className="row between gap-8 wrap">
              <div className="row gap-4">
                <span className="tiny muted">Chasseurs :</span>
                {[0.25, 0.35, 0.5].map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`pill ${seekerRatio === r ? 'orange' : ''}`}
                    style={{ cursor: 'pointer', padding: '4px 8px' }}
                    onClick={() => setSeekerRatio(r)}
                  >
                    {Math.round(r * 100)} %
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-surface"
                disabled={busy === 'auto-assign' || !online || players.filter((p) => p.role !== 'gm' && p.role !== 'spectator').length < 2}
                onClick={() => run('auto-assign', () => squadActions.autoAssign({ seekerRatio, keepSquadsTogether }), 'Équipes réparties automatiquement !')}
                data-testid="lobby-auto-assign"
              >
                <Shuffle size={14} /> Répartir auto
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Players by Team */}
      <section className="card tight">
        <div className="row between mb-8">
          <div className="eyebrow">// Joueurs · {players.length}</div>
          <span className="tiny muted">Choisis ton rôle ci-dessous</span>
        </div>

        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--violet)' }} /> Game Master {gmPlayer ? '' : '· siège libre'}</div>
          {gmPlayer ? (
            <LobbyPlayerRow
              p={gmPlayer}
              meId={me.id}
              hostUserId={state.hostUserId}
              manager={manager}
              squad={null}
              busy={busy}
              onRole={(role) => run('role', () => act('lobby:setRole', { role }))}
              onManagerRole={(role) => run(`mrole-${gmPlayer.id}`, () => gmActions.setPlayerRole(gmPlayer.id, role))}
              onKick={() => run(`kick-${gmPlayer.id}`, () => act('lobby:kick', { userId: gmPlayer.id }))}
            />
          ) : (
            <div className="lobby-empty">
              {me.role === 'hider' && state.settings.allowHiderGm ? (
                <>
                  <span className="small muted">Aucun GM. Un cacheur peut prendre le rôle (1 seul).</span>
                  <button type="button" className="btn btn-sm btn-outline-violet" onClick={() => run('claim', () => act('game:claimGm'))} disabled={busy === 'claim'} data-testid="claim-gm">
                    <Crown size={14} /> Devenir GM
                  </button>
                </>
              ) : (
                <span className="small muted">
                  {me.role === 'seeker'
                    ? 'Aucun GM. L’hôte gère la partie (seul un cacheur peut devenir GM).'
                    : state.settings.allowHiderGm
                      ? 'Aucun GM pour le moment (l’hôte dispose des contrôles).'
                      : 'Aucun GM · option désactivée par l’hôte.'}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--cyan)' }} /> Cacheurs · {hiders.length}</div>
          {hiders.length ? hiders.map((p) => (
            <LobbyPlayerRow
              key={p.id}
              p={p}
              meId={me.id}
              hostUserId={state.hostUserId}
              manager={manager}
              squad={p.squadId ? squadById.get(p.squadId) || null : null}
              busy={busy}
              onRole={(role) => run('role', () => act('lobby:setRole', { role }))}
              onManagerRole={(role) => run(`mrole-${p.id}`, () => gmActions.setPlayerRole(p.id, role))}
              onKick={() => run(`kick-${p.id}`, () => act('lobby:kick', { userId: p.id }))}
            />
          )) : <div className="lobby-empty"><span className="small muted">Aucun cacheur — il en faut au moins 1.</span></div>}
        </div>

        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--orange)' }} /> Chasseurs · {seekers.length}</div>
          {seekers.length ? seekers.map((p) => (
            <LobbyPlayerRow
              key={p.id}
              p={p}
              meId={me.id}
              hostUserId={state.hostUserId}
              manager={manager}
              squad={p.squadId ? squadById.get(p.squadId) || null : null}
              busy={busy}
              onRole={(role) => run('role', () => act('lobby:setRole', { role }))}
              onManagerRole={(role) => run(`mrole-${p.id}`, () => gmActions.setPlayerRole(p.id, role))}
              onKick={() => run(`kick-${p.id}`, () => act('lobby:kick', { userId: p.id }))}
            />
          )) : <div className="lobby-empty"><span className="small muted">Aucun chasseur — il en faut au moins 1.</span></div>}
        </div>

        {spectators.length > 0 && (
          <div className="lobby-group">
            <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--muted)' }} /> Spectateurs · {spectators.length}</div>
            {spectators.map((p) => (
              <LobbyPlayerRow
                key={p.id}
                p={p}
                meId={me.id}
                hostUserId={state.hostUserId}
                manager={manager}
                squad={p.squadId ? squadById.get(p.squadId) || null : null}
                busy={busy}
                onRole={(role) => run('role', () => act('lobby:setRole', { role }))}
                onManagerRole={(role) => run(`mrole-${p.id}`, () => gmActions.setPlayerRole(p.id, role))}
                onKick={() => run(`kick-${p.id}`, () => act('lobby:kick', { userId: p.id }))}
              />
            ))}
          </div>
        )}
      </section>

      {/* Start Match / Wait Card */}
      {manager ? (
        <section className="lobby-start card tight">
          <div className="row between gap-12 wrap">
            <div className="grow">
              <div className="eyebrow accent">// Lancement</div>
              <strong style={{ display: 'block', marginTop: 4 }}>{canStart ? 'Tout est prêt pour la traque.' : 'Il manque encore des joueurs.'}</strong>
              <div className="tiny muted mt-4">
                {hiders.length} cacheur{hiders.length > 1 ? 's' : ''} · {seekers.length} chasseur{seekers.length > 1 ? 's' : ''}
                {spectators.length > 0 ? ` · ${spectators.length} spec` : ''}
                {state.settings.countdownSec > 0 ? ` · décompte ${state.settings.countdownSec} s` : ''}
                {state.settings.economyEnabled ? ' · boutique active' : ''}
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-lg btn-cut" disabled={!canStart || busy === 'start' || !online} onClick={() => run('start', () => act('game:start'))} data-testid="start-game">
              {busy === 'start' ? <span className="spinner light" /> : <Play size={19} />} Lancer la partie
            </button>
          </div>
          {!canStart && <p className="field-hint mt-8">Il faut au moins 1 cacheur et 1 chasseur. Partage le code <strong className="mono">{state.code}</strong> pour compléter l’équipe.</p>}
        </section>
      ) : (
        <div className="lobby-wait card tight row gap-10">
          <span className="dot online" />
          <div className="small"><strong>En attente du GM ou de l’hôte…</strong><div className="tiny muted">Tu peux changer de rôle ou rejoindre une escouade avant le lancement.</div></div>
        </div>
      )}

      {/* Settings & Presets Accordion */}
      <section className="card tight lobby-settings">
        <button type="button" className="row between btn-block" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} style={{ textAlign: 'left' }}>
          <div className="row gap-8">
            <Settings2 size={16} className="muted" />
            <div>
              <div className="eyebrow accent">// Règles & Préréglages</div>
              <strong style={{ display: 'block', marginTop: 2 }}>{manager ? 'Personnalise toutes les règles v2' : 'Règles configurées pour la manche'}</strong>
            </div>
          </div>
          <span className="pill">{showSettings ? 'Masquer' : 'Afficher'}</span>
        </button>
        {showSettings && (
          <div className="mt-12">
            {manager ? (
              <SettingsForm
                settings={state.settings}
                onChange={(patch) => { updateSettings(patch).catch((err) => toast(err.message, 'danger')); }}
                onApplyPreset={(presetId) => {
                  applyPreset(presetId)
                    .then(() => toast('Préréglage appliqué !', 'success'))
                    .catch((err: any) => toast(err?.message || 'Impossible d’appliquer le préréglage.', 'danger'));
                }}
                myFix={myFix}
                pickMode={pickMode}
                setPickMode={setPickMode}
                myId={me.id}
              />
            ) : <RulesSummary settings={state.settings} />}
          </div>
        )}
      </section>
    </div>
  );
}
