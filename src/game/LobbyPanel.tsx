import { useState } from 'react';
import {
  Copy, Crown, Flag, Gamepad2, Ghost, MapPin, Play, Radar, Shield, Sparkles, Timer, UserMinus, Users,
} from 'lucide-react';
import { Avatar, CopyButton, RoleBadge, Segmented } from '../components/ui';
import { SettingsForm } from './SettingsForm';
import { useGame } from './context';
import { joinShareLink } from '../lib/api';
import { formatDuration } from '../lib/format';
import { toast } from '../store/toast';
import type { GameSettings, Player } from '../lib/types';

export function RulesSummary({ settings: s }: { settings: GameSettings }) {
  const items: { icon: React.ReactNode; label: string; value: string }[] = [
    { icon: <Radar size={14} />, label: 'Pings', value: `${s.pingMode === 'precise' ? 'précis' : 'zone'} · ${s.pingIntervalSec} s${s.pingMode === 'imprecise' ? ` · rayon ${s.pingRadiusMeters} m` : ''}` },
    { icon: <MapPin size={14} />, label: 'Zone', value: `rayon ${s.playArea.radiusMeters} m` },
    { icon: <Timer size={14} />, label: 'Cachette', value: s.hideDurationSec > 0 ? formatDuration(s.hideDurationSec * 1000) : 'immédiate' },
    { icon: <Flag size={14} />, label: 'Durée max', value: s.timeLimitMin > 0 ? `${s.timeLimitMin} min` : 'illimitée' },
    { icon: <Gamepad2 size={14} />, label: 'Tag', value: `${s.tagRadiusMeters} m · contestation ${s.contestWindowSec} s` },
    { icon: <Radar size={14} />, label: 'Anti-camping', value: s.noCamping ? `${s.campingSeconds} s immobile` : 'désactivé' },
    { icon: <Shield size={14} />, label: 'Anti-boucle', value: s.loopShrink ? `rayon ×0,65 / boucle` : 'désactivé' },
    { icon: <Shield size={14} />, label: 'Hauteur', value: s.heightLimitEnabled ? `max +${s.maxHeightMeters} m` : 'désactivée' },
    { icon: <Sparkles size={14} />, label: 'Boosts', value: s.boostsEnabled ? `1 / ${s.boostIntervalSec} s · ${s.maxBoosts} max` : 'désactivés' },
    { icon: <Crown size={14} />, label: 'GM cacheur', value: s.allowHiderGm ? 'autorisé (1 GM)' : 'non autorisé' },
    { icon: <Radar size={14} />, label: 'Cœur', value: `à ${s.heartbeatMeters} m` },
    { icon: <Shield size={14} />, label: 'Caméra urgence', value: s.emergencyVideo ? 'activée' : 'désactivée' },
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

function LobbyPlayerRow({ p, meId, hostUserId, manager, busy, onRole, onKick }: {
  p: Player; meId: string; hostUserId: string; manager: boolean; busy: string | null;
  onRole: (role: 'hider' | 'seeker') => void; onKick: () => void;
}) {
  const isMe = p.id === meId;
  return (
    <div className={`lobby-player ${isMe ? 'me' : ''}`} data-testid={`lobby-player-${p.username}`}>
      <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
      <div className="grow">
        <div className="row gap-6 wrap">
          <strong className="small truncate">{p.displayName}</strong>
          {isMe && <span className="pill" style={{ padding: '2px 6px' }}>Toi</span>}
          {p.id === hostUserId && <span className="pill amber" style={{ padding: '2px 6px' }}><Crown size={10} /> Hôte</span>}
          {!p.connected && <span className="pill" style={{ padding: '2px 6px' }}>déconnecté</span>}
        </div>
        <div className="tiny muted">@{p.username}</div>
      </div>
      {isMe && p.role !== 'gm' && (
        <div className="lobby-role-switch">
          <Segmented
            size="sm"
            value={p.role as 'hider' | 'seeker'}
            options={[{ value: 'hider', label: 'Cacheur' }, { value: 'seeker', label: 'Chasseur' }]}
            onChange={onRole}
            tone={p.role === 'hider' ? 'cyan' : 'orange'}
            ariaLabel="Changer mon rôle"
          />
        </div>
      )}
      {!isMe && manager && (
        <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} title="Retirer du salon" aria-label={`Retirer ${p.displayName}`} onClick={onKick} disabled={busy === `kick-${p.id}`}>
          <UserMinus size={16} />
        </button>
      )}
    </div>
  );
}

export function LobbyPanel() {
  const { state, act, updateSettings, pickMode, setPickMode, myFix } = useGame();
  const me = state.me;
  const manager = me.canManage;
  const [busy, setBusy] = useState<string | null>(null);
  const players = state.players;
  const gm = players.find((p) => p.role === 'gm') || null;
  const hiders = players.filter((p) => p.role === 'hider');
  const seekers = players.filter((p) => p.role === 'seeker');
  const [showSettings, setShowSettings] = useState(true);
  const canStart = hiders.length >= 1 && seekers.length >= 1;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); } catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(null); }
  }

  function shareLink() {
    const link = joinShareLink(state.code);
    if (navigator.share) {
      navigator.share({ title: `Manhunt — ${state.name}`, text: `Rejoins ma partie Manhunt avec le code ${state.code}`, url: link }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(link).then(() => toast('Lien d’invitation copié !', 'success')).catch(() => toast('Copie impossible.', 'warning'));
    }
  }

  return (
    <div className="lobby-panel" data-testid="lobby-panel">
      <section className="lobby-code-card card tight">
        <div className="row between gap-8 wrap">
          <div>
            <div className="eyebrow accent">// Code d’invitation</div>
            <div className="row gap-8 mt-4 wrap">
              <span className="lobby-code" data-testid="lobby-code">{state.code}</span>
              <CopyButton text={state.code} label="Copier" className="btn btn-sm btn-surface" />
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-outline-cyan" onClick={shareLink}><Copy size={14} /> Partager le lien</button>
        </div>
        <p className="field-hint mt-8">Tes amis ouvrent le lien ou entrent ce code dans « Rejoindre avec un code ».</p>
      </section>

      <section className="card tight">
        <div className="row between mb-8">
          <div className="eyebrow">// Joueurs · {players.length}</div>
          <span className="tiny muted">Touches ton rôle pour changer</span>
        </div>
        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--violet)' }} /> Game Master {gm ? '' : '· siège libre'}</div>
          {gm ? <LobbyPlayerRow p={gm} meId={me.id} hostUserId={state.hostUserId} manager={manager} busy={busy} onRole={(role) => run('role', () => act('lobby:setRole', { role }))} onKick={() => run('kick-' + gm.id, () => act('lobby:kick', { userId: gm.id }))} /> : (
            <div className="lobby-empty">
              {me.role === 'hider' && state.settings.allowHiderGm ? (
                <>
                  <span className="small muted">Aucun GM. Un cacheur peut prendre le rôle (1 seul).</span>
                  <button type="button" className="btn btn-sm btn-outline-violet" onClick={() => run('claim', () => act('game:claimGm'))} disabled={busy === 'claim'} data-testid="claim-gm"><Crown size={14} /> Devenir GM</button>
                </>
              ) : <span className="small muted">{me.role === 'seeker' ? 'Aucun GM. Seul un cacheur peut devenir GM (si autorisé).' : state.settings.allowHiderGm ? 'Aucun GM pour le moment.' : 'Aucun GM · option désactivée par l’hôte.'}</span>}
            </div>
          )}
        </div>
        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--cyan)' }} /> Cacheurs · {hiders.length}</div>
          {hiders.length ? hiders.map((p) => <LobbyPlayerRow key={p.id} p={p} meId={me.id} hostUserId={state.hostUserId} manager={manager} busy={busy} onRole={(role) => run('role', () => act('lobby:setRole', { role }))} onKick={() => run('kick-' + p.id, () => act('lobby:kick', { userId: p.id }))} />) : <div className="lobby-empty"><span className="small muted">Aucun cacheur — il en faut au moins 1.</span></div>}
        </div>
        <div className="lobby-group">
          <div className="lobby-group-head"><span className="dot" style={{ background: 'var(--orange)' }} /> Chasseurs · {seekers.length}</div>
          {seekers.length ? seekers.map((p) => <LobbyPlayerRow key={p.id} p={p} meId={me.id} hostUserId={state.hostUserId} manager={manager} busy={busy} onRole={(role) => run('role', () => act('lobby:setRole', { role }))} onKick={() => run('kick-' + p.id, () => act('lobby:kick', { userId: p.id }))} />) : <div className="lobby-empty"><span className="small muted">Aucun chasseur — il en faut au moins 1.</span></div>}
        </div>
      </section>

      {manager ? (
        <section className="lobby-start card tight">
          <div className="row between gap-12 wrap">
            <div className="grow">
              <div className="eyebrow accent">// Lancement</div>
              <strong style={{ display: 'block', marginTop: 4 }}>{canStart ? 'Tout est prêt pour la traque.' : 'Il manque encore des joueurs.'}</strong>
              <div className="tiny muted mt-4">{hiders.length} cacheur{hiders.length > 1 ? 's' : ''} · {seekers.length} chasseur{seekers.length > 1 ? 's' : ''} · zone de {state.settings.playArea.radiusMeters} m</div>
            </div>
            <button type="button" className="btn btn-primary btn-lg btn-cut" disabled={!canStart || busy === 'start'} onClick={() => run('start', () => act('game:start'))} data-testid="start-game">
              {busy === 'start' ? <span className="spinner light" /> : <Play size={19} />} Lancer la partie
            </button>
          </div>
          {!canStart && <p className="field-hint mt-8">Il faut au moins 1 cacheur et 1 chasseur. Partage le code <strong className="mono">{state.code}</strong> pour compléter l’équipe.</p>}
        </section>
      ) : (
        <div className="lobby-wait card tight row gap-10">
          <span className="dot online" />
          <div className="small"><strong>En attente du GM{me.role === 'gm' ? '' : ' ou de l’hôte'}…</strong><div className="tiny muted">Tu peux encore changer de rôle ou proposer de devenir GM si le siège est libre.</div></div>
        </div>
      )}

      <section className="card tight lobby-settings">
        <button type="button" className="row between btn-block" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} style={{ textAlign: 'left' }}>
          <div><div className="eyebrow accent">// Réglages de la partie</div><strong style={{ display: 'block', marginTop: 2 }}>{manager ? 'Personnalise les règles' : 'Règles configurées par le GM'}</strong></div>
          <span className="pill">{showSettings ? 'Masquer' : 'Afficher'}</span>
        </button>
        {showSettings && (
          <div className="mt-12">
            {manager ? (
              <SettingsForm settings={state.settings} onChange={(patch) => { updateSettings(patch).catch((err) => toast(err.message, 'danger')); }} myFix={myFix} pickMode={pickMode} setPickMode={setPickMode} myId={me.id} />
            ) : <RulesSummary settings={state.settings} />}
          </div>
        )}
      </section>
    </div>
  );
}
