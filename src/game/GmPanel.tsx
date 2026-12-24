import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, Check, Eye, Flag, Gift, Play, Power, Radio, RotateCcw, Settings2, ShieldAlert, Siren, Square, Trophy, Video, Volume2, VolumeX,
} from 'lucide-react';
import { Avatar, EmptyState, Modal, RoleBadge, Segmented } from '../components/ui';
import { useGame } from './context';
import type { IncomingStream, StreamKind } from '../lib/types';
import { formatDistance, formatRelative } from '../lib/format';
import { toast } from '../store/toast';

function LiveStreamTile({ streamKey, stream, muted, onToggleMute }: { streamKey: string; stream: IncomingStream; muted: boolean; onToggleMute: () => void }) {
  const { getChunks, streamTick, now } = useGame();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSeqRef = useRef(-1);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    const chunks = getChunks(streamKey);
    const fresh = chunks.filter((c) => c.seq > lastSeqRef.current);
    if (!fresh.length) return;
    const latest = fresh[fresh.length - 1];
    lastSeqRef.current = latest.seq;
    const url = URL.createObjectURL(latest.blob);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
    const v = videoRef.current;
    if (v) { v.src = url; v.muted = muted; v.play().catch(() => {}); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamTick, streamKey]);

  useEffect(() => { if (videoRef.current) videoRef.current.muted = muted; }, [muted]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const fresh = now - stream.lastAt < 7000;
  const isLive = stream.active && fresh;
  return (
    <div className={`stream-tile ${isLive ? 'live' : 'ended'} kind-${stream.kind}`} data-testid="stream-tile">
      <div className="stream-video-wrap">
        <video ref={videoRef} className="stream-video" playsInline autoPlay muted />
        {!stream.active && <div className="stream-offline">Flux terminé</div>}
        <span className={`pill ${isLive ? 'danger live' : ''} stream-badge`}>{stream.kind === 'emergency' ? '🆘 Urgence' : 'Direct GM'}</span>
      </div>
      <div className="stream-foot">
        <Avatar emoji={stream.fromEmoji} color={stream.fromColor} size="sm" avatarUrl={stream.fromAvatarUrl} gravatarHash={stream.fromGravatarHash} />
        <div className="grow"><strong className="small truncate">{stream.fromName}</strong><div className="tiny muted">{isLive ? 'En direct' : formatRelative(stream.lastAt, now)}</div></div>
        <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={onToggleMute} aria-label={muted ? 'Activer le son du flux' : 'Couper le son du flux'}>{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
      </div>
    </div>
  );
}

export function GmPanel() {
  const { state, now, act, online, streams, openTab } = useGame();
  const me = state.me;
  const phase = state.phase;
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [endOpen, setEndOpen] = useState(false);
  const [winner, setWinner] = useState<'seekers' | 'hiders' | 'draw'>('draw');
  const [endMessage, setEndMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const hiders = state.players.filter((p) => p.role === 'hider');
  const contested = state.tags.filter((t) => t.status === 'contested');
  const streamList = useMemo(() => Object.entries(streams).filter(([, s]) => s.active || (s.lastAt > 0 && now - s.lastAt < 5000)).sort((a, b) => Number(b[1].active) - Number(a[1].active) || b[1].lastAt - a[1].lastAt), [streams, now]);

  if (!me.canManage) return <EmptyState icon={<ShieldAlert size={22} />} title="Réservé au Game Master">Seul le GM (ou l’hôte tant qu’aucun GM n’est désigné) peut utiliser cette console.</EmptyState>;

  async function run(key: string, fn: () => Promise<unknown>, okMsg?: string) {
    setBusy(key);
    try { await fn(); if (okMsg) toast(okMsg, 'success'); }
    catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(null); }
  }

  async function finish() {
    setBusy('end');
    try {
      await act('game:end', { winner, message: endMessage.trim() || undefined });
      setEndOpen(false);
      toast('Partie terminée. Les tracés sont affichés.', 'success');
    } catch (err: any) { toast(err?.message || 'Impossible de terminer.', 'danger'); }
    finally { setBusy(null); }
  }

  return (
    <div className="gm-panel" data-testid="gm-panel">
      {phase === 'ended' ? (
        <section className="card tight">
          <div className="eyebrow accent mb-8">// Partie terminée</div>
          <p className="small muted mb-12">Ouvre une revanche pour rejouer avec le même groupe et les mêmes réglages.</p>
          <button type="button" className="btn btn-primary btn-block btn-cut" onClick={() => run('reset', () => act('game:reset'), 'Salon rouvert pour la revanche !')} disabled={busy === 'reset' || !online}><RotateCcw size={17} /> Rouvrir le salon</button>
        </section>
      ) : (
        <>
          <section className="card tight">
            <div className="row between mb-8">
              <div><div className="eyebrow accent">// Flux caméra</div><div className="tiny muted mt-4">Les joueurs qui partagent leur caméra apparaissent ici.</div></div>
              <span className="pill danger live">{streamList.filter(([, s]) => s.active).length} actif{streamList.filter(([, s]) => s.active).length > 1 ? 's' : ''}</span>
            </div>
            <button type="button" className="btn btn-sm btn-outline-cyan btn-block mb-8" onClick={() => run('req', () => act('gm:request-video'), 'Demande de caméra envoyée aux joueurs.')} disabled={!online || phase === 'lobby' || busy === 'req'} data-testid="gm-request-video"><Camera size={15} /> Demander les caméras aux joueurs</button>
            {streamList.length === 0 ? (
              <div className="stream-empty small muted"><Video size={20} /><span>Aucun flux actif. Les joueurs peuvent activer « Flux GM en direct » ou la caméra d’urgence se lance en cas de danger.</span></div>
            ) : (
              <div className="stream-grid">
                {streamList.map(([key, s]) => (
                  <LiveStreamTile key={key} streamKey={key} stream={s} muted={muted[key] ?? true} onToggleMute={() => setMuted((m) => ({ ...m, [key]: !(m[key] ?? true) }))} />
                ))}
              </div>
            )}
          </section>

          {contested.length > 0 && (
            <section className="card tight gm-contests">
              <div className="eyebrow accent mb-8">// Contestations à arbitrer · {contested.length}</div>
              {contested.map((t) => (
                <div className="contest-row" key={t.id}>
                  <div className="small"><strong>{t.targetName}</strong> conteste le tag de <strong>{t.seekerName}</strong> (à {t.distance} m).</div>
                  {t.contestReason && <div className="tiny muted">« {t.contestReason} »</div>}
                  <div className="row gap-8 mt-8">
                    <button type="button" className="btn btn-sm btn-primary grow" onClick={() => run(`u-${t.id}`, () => act('tag:resolve', { tagId: t.id, uphold: true }), 'Tag validé : le joueur reste chasseur.')} disabled={!online}><Check size={14} /> Valider</button>
                    <button type="button" className="btn btn-sm btn-ghost grow" onClick={() => run(`r-${t.id}`, () => act('tag:resolve', { tagId: t.id, uphold: false }), 'Tag refusé : le joueur redevient cacheur.')} disabled={!online}><RotateCcw size={14} /> Refuser</button>
                  </div>
                </div>
              ))}
            </section>
          )}

          <section className="card tight">
            <div className="eyebrow accent mb-8">// Outils GM</div>
            <div className="gm-tools-grid">
              <button type="button" className="btn btn-sm btn-surface" onClick={() => run('forceAll', () => act('ping:force'), 'Ping général forcé !')} disabled={phase !== 'active' || !online || busy === 'forceAll'}><Radio size={14} /> Ping général</button>
              <button type="button" className="btn btn-sm btn-surface" onClick={() => run('boost-hider', () => act('boost:spawn', { targetRole: 'hider' }), 'Boost cacheur apparu dans la zone.')} disabled={phase !== 'active' || !online}><Gift size={14} /> Boost cacheur</button>
              <button type="button" className="btn btn-sm btn-surface" onClick={() => run('boost-seeker', () => act('boost:spawn', { targetRole: 'seeker' }), 'Boost chasseur apparu dans la zone.')} disabled={phase !== 'active' || !online}><Gift size={14} /> Boost chasseur</button>
              <button type="button" className="btn btn-sm btn-surface" onClick={() => openTab('reglages')}><Settings2 size={14} /> Régler la partie</button>
              {phase === 'paused_danger' ? (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => run('resume', () => act('danger:resume'), 'La partie reprend !')} disabled={!online}><Play size={14} /> Reprendre</button>
              ) : (
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => run('pause', () => act('danger:trigger', { type: 'gm_pause', message: 'Pause décidée par le GM' }), 'Partie mise en pause.')} disabled={phase === 'lobby' || !online}><Square size={14} /> Pause GM</button>
              )}
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { setWinner('draw'); setEndMessage(''); setEndOpen(true); }} disabled={phase === 'lobby' || !online} data-testid="gm-end-open"><Trophy size={14} /> Terminer…</button>
            </div>
          </section>

          {phase === 'active' && hiders.length > 0 && (
            <section className="card tight">
              <div className="eyebrow accent mb-8">// Pings ciblés</div>
              <div className="col gap-6">
                {hiders.map((h) => (
                  <div className="row between gap-8" key={h.id}>
                    <div className="row gap-8 grow"><Avatar emoji={h.emoji} color={h.color} size="sm" online={h.connected} showPresence avatarUrl={h.avatarUrl} gravatarHash={h.gravatarHash} /><div className="grow"><strong className="small truncate">{h.displayName}</strong><div className="tiny muted">{h.outsideArea ? 'hors zone' : h.camping?.flagged ? 'a campé' : h.connected ? 'en jeu' : 'déconnecté'}</div></div></div>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => run(`fp-${h.id}`, () => act('ping:force', { targetUserId: h.id }), `Ping forcé sur ${h.displayName}.`)} disabled={!online}><Eye size={14} /> Ping</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="card tight gm-status-card">
            <div className="eyebrow accent mb-8">// Statut de la manche</div>
            <div className="gm-status-grid">
              <div><span className="eyebrow">Cacheurs</span><strong className="mono cyan">{hiders.length}</strong></div>
              <div><span className="eyebrow">Chasseurs</span><strong className="mono orange">{state.players.filter((p) => p.role === 'seeker').length}</strong></div>
              <div><span className="eyebrow">Boosts actifs</span><strong className="mono">{state.boosts.length}</strong></div>
              <div><span className="eyebrow">Pings</span><strong className="mono">{state.pings.length}</strong></div>
            </div>
            <p className="field-hint mt-8">Ta position de GM est toujours visible par tous les joueurs. Les règles (ping, zone, anti-camping, hauteur, boosts…) se règlent dans l’onglet Réglages.</p>
          </section>
        </>
      )}

      <Modal
        open={endOpen}
        onClose={endBusyClose(busy, () => setEndOpen(false))}
        eyebrow="// Fin de partie"
        title="Terminer la manche"
        size="narrow"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEndOpen(false)} disabled={busy === 'end'}>Annuler</button>
            <button type="button" className="btn btn-danger btn-cut" onClick={finish} disabled={busy === 'end'} data-testid="gm-end-confirm">{busy === 'end' ? <span className="spinner light" /> : <Flag size={17} />} Terminer & afficher les tracés</button>
          </>
        )}
      >
        <div className="col gap-16">
          <div className="field">
            <label>Issue de la partie</label>
            <Segmented
              options={[{ value: 'seekers', label: 'Chasseurs' }, { value: 'hiders', label: 'Cacheurs' }, { value: 'draw', label: 'Égalité' }]}
              value={winner}
              onChange={setWinner}
              tone="orange"
              ariaLabel="Vainqueur"
            />
          </div>
          <div className="field">
            <label htmlFor="end-message">Message de fin <span className="faint">(optionnel)</span></label>
            <input id="end-message" className="input" value={endMessage} onChange={(e) => setEndMessage(e.target.value)} placeholder="ex. Belle cachette dans le parc !" maxLength={200} />
          </div>
          <p className="field-hint">Toutes les positions et tous les tracés seront révélés sur la carte. La partie rejoindra l’historique de chaque joueur.</p>
        </div>
      </Modal>
    </div>
  );
}

function endBusyClose(busy: string | null, close: () => void) {
  return () => { if (busy !== 'end') close(); };
}
