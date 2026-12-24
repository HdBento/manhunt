import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Camera, Check, Clock, Crosshair, ExternalLink, Flag, Heart, ImagePlus, Info, MapPin, Mic,
  Play, Radio, RotateCcw, ShieldAlert, Smartphone, Sparkles, Siren, Square, Stethoscope, Video, X, Zap,
} from 'lucide-react';
import { Avatar, CopyButton, Modal, RoleBadge } from '../components/ui';
import { useGame } from './context';
import { uploadMedia } from '../lib/api';
import { haversineMeters } from '../lib/geo';
import { formatClock, formatDistance, formatRelative } from '../lib/format';
import { TAUNT_EMOJIS, type Player, type Tag, type TauntEmoji } from '../lib/types';
import { toast } from '../store/toast';

function LocalPreview({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
    return () => { if (ref.current) ref.current.srcObject = null; };
  }, [stream]);
  if (!stream) return null;
  return <video ref={ref} className="local-preview" autoPlay muted playsInline />;
}

function DangerBanner() {
  const { state, myFix, act, online, mediaShare, openTab } = useGame();
  const danger = state.danger;
  const [busy, setBusy] = useState(false);
  if (!danger) return null;
  const target = danger.rendezvous;
  const dist = myFix ? haversineMeters(myFix.lat, myFix.lng, target.lat, target.lng) : null;
  const isIOS = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const mapsUrl = isIOS
    ? `https://maps.apple.com/?daddr=${target.lat},${target.lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}`;
  const title = danger.type === 'injury' ? 'Blessure signalée' : danger.type === 'gm_pause' ? 'Partie en pause' : 'Alerte danger';
  async function resume() {
    setBusy(true);
    try { await act('danger:resume'); toast('La partie reprend !', 'success'); }
    catch (err: any) { toast(err?.message || 'Reprise impossible.', 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <section className="danger-banner" data-testid="danger-banner">
      <div className="danger-banner-head">
        <span className="danger-beacon"><Siren size={20} /></span>
        <div className="grow">
          <span className="eyebrow" style={{ color: 'var(--danger-2)' }}>// Jeu en pause · {danger.type === 'injury' ? 'Blessure' : danger.type === 'gm_pause' ? 'GM' : 'Danger'}</span>
          <h3>{title}</h3>
          <p className="small">Signalé par <strong>{danger.byName}</strong>{danger.message ? ` — « ${danger.message} »` : ''}</p>
        </div>
      </div>
      <div className="rendezvous-box">
        <div className="row gap-8"><MapPin size={16} /><strong className="small">Point de rassemblement le plus proche de tous</strong></div>
        <div className="row between gap-8 wrap mt-8">
          <span className="mono small">{target.lat.toFixed(5)}, {target.lng.toFixed(5)}</span>
          {dist != null && <span className="pill danger"><Flag size={12} /> à {formatDistance(dist)} de toi</span>}
        </div>
        <div className="row gap-8 mt-12 wrap">
          <a className="btn btn-sm btn-danger grow" href={mapsUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Itinéraire vers le rendez-vous</a>
          <CopyButton text={`${target.lat}, ${target.lng}`} label="Coordonnées" className="btn btn-sm btn-ghost" />
        </div>
      </div>
      {danger.videoRequested && (
        <div className="danger-video-row small">
          <Video size={15} />
          {mediaShare.status === 'sharing' && mediaShare.kind === 'emergency' ? <span>Caméra d’urgence <strong>active</strong> — flux envoyé au GM.</span>
            : mediaShare.status === 'starting' ? <span>Activation de la caméra d’urgence…</span>
            : state.me.role === 'gm' ? <span>Flux caméra d’urgence demandés aux joueurs. <button type="button" className="link" onClick={() => openTab('gm')}>Voir les flux</button></span>
              : <span>Caméra d’urgence en attente{mediaShare.error ? ` (${mediaShare.error})` : '…'} — autorise la caméra pour rassurer le GM.</span>}
        </div>
      )}
      <div className="danger-actions">
        {state.me.canManage ? (
          <button type="button" className="btn btn-primary btn-block" onClick={resume} disabled={busy || !online} data-testid="resume-game">
            {busy ? <span className="spinner light" /> : <Play size={17} />} Reprendre la partie
          </button>
        ) : (
          <div className="small muted center">Tout le monde est révélé sur la carte. Le GM (ou l’hôte) reprendra la partie quand la situation est réglée.</div>
        )}
      </div>
    </section>
  );
}

function DuoCard() {
  const { state, act, online } = useGame();
  const me = state.me;
  const [joinCode, setJoinCode] = useState('');
  const [genCode, setGenCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (me.role === 'gm') return null;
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
    try { await act('duo:accept', { code }); setJoinCode(''); setGenCode(null); toast('📱 Duo GPS formé ! Rapprochez vos téléphones pour fusionner vos positions.', 'success'); }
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
      <div className="row between mb-8">
        <div><div className="eyebrow accent">// Duo GPS · 2 téléphones</div><div className="tiny muted mt-4">Deux téléphones proches = une position plus précise.</div></div>
        <Smartphone size={18} className="cyan" />
      </div>
      {partner ? (
        <div className="col gap-8">
          <div className="duo-partner-row">
            <Avatar emoji={partner.emoji} color={state.players.find((p) => p.id === partner.id)?.color} size="sm" avatarUrl={state.players.find((p) => p.id === partner.id)?.avatarUrl} gravatarHash={state.players.find((p) => p.id === partner.id)?.gravatarHash} />
            <div className="grow"><strong className="small">Duo avec {partner.displayName}</strong><div className="tiny muted">{fused?.active ? `Fusion active · ±${Math.round(fused.accuracy ?? 0)} m (2 téléphones à ${fused.distanceMeters ?? 0} m)` : fused?.distanceMeters != null ? `Téléphones à ${fused.distanceMeters} m — rapprochez-vous à moins de 40 m` : 'En attente de vos positions GPS…'}</div></div>
            <span className={`pill ${fused?.active ? 'lime' : 'amber'}`}>{fused?.active ? 'Fusion' : 'Veille'}</span>
          </div>
          <div className="tiny muted">Quand la fusion est active, tes pings manuels et automatiques utilisent la position combinée des deux téléphones.</div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={split} disabled={busy === 'leave' || !online} data-testid="duo-leave">Séparer le duo</button>
        </div>
      ) : (
        <div className="col gap-8">
          <p className="tiny muted">Formez un binôme avec un autre joueur : quand vos téléphones sont à moins de 40 m, le serveur moyenne vos mesures GPS (pondérées par leur précision) pour améliorer la position de chacun.</p>
          <div className="row gap-8 wrap">
            <button type="button" className="btn btn-sm btn-outline-cyan" onClick={createCode} disabled={busy === 'create' || !online} data-testid="duo-create">{busy === 'create' ? <span className="spinner" /> : <Smartphone size={14} />} Générer mon code duo</button>
            {genCode && <span className="code-box" data-testid="duo-code" style={{ fontSize: '0.9rem', padding: '5px 8px 5px 11px', letterSpacing: '0.2em' }}>{genCode}<CopyButton text={genCode} compact label="Copier le code duo" /></span>}
          </div>
          <div className="row gap-6">
            <input className="input mono" style={{ minHeight: 38, padding: '6px 10px', letterSpacing: '0.18em', textTransform: 'uppercase', fontSize: '0.86rem' }} value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))} placeholder="CODE" aria-label="Code duo du partenaire" data-testid="duo-code-input" />
            <button type="button" className="btn btn-sm btn-cyan" onClick={acceptCode} disabled={busy === 'join' || !online || joinCode.length < 4} data-testid="duo-join">Former le duo</button>
          </div>
          {genCode && <div className="tiny cyan">Code valable 10 min : ton binôme le saisit de son côté.</div>}
        </div>
      )}
    </section>
  );
}

export function ActionPanel() {
  const { state, now, serverNow, online, act, myFix, openRecorder, openDangerModal, openVoice, openTab, mediaShare, heartbeat, pickMode, setPickMode } = useGame();
  const me = state.me;
  const s = state.settings;
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [sendingPing, setSendingPing] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [tagTarget, setTagTarget] = useState<Player | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tauntBusy, setTauntBusy] = useState(false);
  const [tauntReadyAt, setTauntReadyAt] = useState(0);
  const [shareBusy, setShareBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => {
    setNote(''); setTagTarget(null);
  }, [state.phase]);

  const role = me.role;
  const phase = state.phase;
  const hiders = useMemo(() => state.players.filter((p) => p.role === 'hider'), [state.players]);
  const seekers = useMemo(() => state.players.filter((p) => p.role === 'seeker'), [state.players]);
  const pendingMyTag = state.tags.find((t) => t.targetId === me.id && t.status === 'pending');
  const mySentPending = state.tags.find((t) => t.seekerId === me.id && t.status === 'pending');
  const contested = state.tags.filter((t) => t.status === 'contested');
  const nextPingIn = me.nextPingAt ? Math.max(0, me.nextPingAt - serverNow) : null;
  const cooldownLeft = Math.max(0, cooldownUntil - now);
  const tauntCooldown = Math.max(0, tauntReadyAt - now);
  const nearBoosts = state.boosts.filter((b) => b.targetRole === role);
  const isSharingLive = mediaShare.status === 'sharing' && mediaShare.kind === 'live';
  const isSharingEmergency = mediaShare.status === 'sharing' && mediaShare.kind === 'emergency';

  function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) { toast('Choisis une image (JPEG, PNG, WebP ou HEIC).', 'warning'); return; }
    if (f.size > 30 * 1024 * 1024) { toast('Photo trop lourde (30 Mo max).', 'warning'); return; }
    if (photo?.url) URL.revokeObjectURL(photo.url);
    setPhoto({ file: f, url: URL.createObjectURL(f) });
  }

  async function sendPing() {
    const cleanNote = note.trim();
    if (!photo && !cleanNote) { toast('Ajoute une note ou une photo à ton ping.', 'warning'); return; }
    if (!myFix && me.lat == null) { toast('Position inconnue : active la localisation.', 'warning'); return; }
    setSendingPing(true);
    try {
      let photoMediaId: string | null = null;
      if (photo) {
        const media = await uploadMedia(state.id, photo.file, 'photo');
        photoMediaId = media.id;
      }
      const loc = myFix
        ? { lat: myFix.lat, lng: myFix.lng, accuracy: myFix.accuracy, altitude: myFix.altitude, heading: myFix.heading, speed: myFix.speed }
        : { lat: me.lat ?? undefined, lng: me.lng ?? undefined, accuracy: me.accuracy ?? undefined, altitude: me.altitude ?? undefined };
      await act('ping:send', { ...loc, note: cleanNote, photoMediaId });
      toast(photoMediaId ? '📸 Ping photo envoyé et photo chiffrée sur le serveur.' : '📡 Ping manuel envoyé !', 'success');
      if (photo?.url) URL.revokeObjectURL(photo.url);
      setPhoto(null); setNote(''); setCooldownUntil(Date.now() + 4000);
    } catch (err: any) { toast(err?.message || 'Ping non envoyé.', 'danger'); }
    finally { setSendingPing(false); }
  }

  async function confirmTag() {
    if (!tagTarget) return;
    setTagBusy(true);
    try {
      await act('tag:attempt', { targetUserId: tagTarget.id });
      toast(`🏷️ Tag envoyé sur ${tagTarget.displayName}. Il/elle peut contester.`, 'success');
      setTagTarget(null);
    } catch (err: any) { toast(err?.message || 'Tag impossible.', 'danger'); }
    finally { setTagBusy(false); }
  }

  async function resolveTag(tag: Tag, uphold: boolean) {
    try {
      await act('tag:resolve', { tagId: tag.id, uphold });
      toast(uphold ? 'Tag validé : le joueur reste chasseur.' : 'Tag refusé : le joueur redevient cacheur.', 'info');
    } catch (err: any) { toast(err?.message || 'Décision impossible.', 'danger'); }
  }

  async function sendTaunt(emoji: TauntEmoji) {
    if (tauntBusy || tauntCooldown > 0) return;
    setTauntBusy(true);
    try { await act('taunt:send', { emoji }); setTauntReadyAt(Date.now() + 2500); }
    catch (err: any) { toast(err?.message || 'Taunt impossible.', 'warning'); }
    finally { setTauntBusy(false); }
  }

  async function toggleLiveShare() {
    setShareBusy(true);
    try {
      if (isSharingLive) mediaShare.stop();
      else await mediaShare.start('live');
    } finally { setShareBusy(false); }
  }

  return (
    <div className="action-panel" data-testid="action-panel">
      {phase === 'paused_danger' && <DangerBanner />}
      {pendingMyTag && (
        <div className="tag-pending-card">
          <span className="tag-pending-ico">🏷️</span>
          <div className="grow"><strong>{pendingMyTag.seekerName} pense t’avoir touché !</strong><div className="tiny muted">Tu es chasseur. Accepte ou conteste depuis la fenêtre de tag.</div></div>
        </div>
      )}

      <section className="status-card card tight">
        <div className="row between gap-8">
          <div className="row gap-8"><RoleBadge role={role} /><span className="pill">{phase === 'hiding' ? 'Cachette' : phase === 'active' ? 'Chasse en cours' : phase === 'paused_danger' ? 'Pause' : phase}</span></div>
          {role === 'hider' && (
            <div className={`heartbeat-chip ${heartbeat.intensity > 0 ? 'on' : ''}`} data-testid="heartbeat" data-intensity={heartbeat.intensity.toFixed(2)}>
              <Heart size={15} fill={heartbeat.intensity > 0 ? 'currentColor' : 'none'} />
              {phase === 'active' ? (heartbeat.intensity > 0 ? `Chasseur à ~${heartbeat.meters} m` : 'Silence radio') : '—'}
            </div>
          )}
        </div>
        <div className="status-grid mt-12">
          {role === 'hider' && (
            <div><span className="eyebrow">Prochain ping</span><strong className="mono">{phase === 'active' && nextPingIn != null ? formatClock(nextPingIn) : phase === 'hiding' && state.hideEndsAt ? formatClock(Math.max(0, state.hideEndsAt - serverNow)) : '—'}</strong><em>{phase === 'active' ? (s.pingMode === 'precise' ? 'précis' : `zone ${me.pingRadiusNow} m`) : phase === 'hiding' ? 'après la cachette' : 'suspendu'}</em></div>
          )}
          {role === 'seeker' && (
            <div><span className="eyebrow">Cacheurs restants</span><strong className="mono">{hiders.length}</strong><em>{hiders.length === 0 ? 'tous convertis' : 'à trouver'}</em></div>
          )}
          {role === 'gm' && (
            <div><span className="eyebrow">Cacheurs / chasseurs</span><strong className="mono">{hiders.length} / {seekers.length}</strong><em>GM toujours visible</em></div>
          )}
          <div><span className="eyebrow">{role === 'hider' ? 'Ta position' : 'Zone de jeu'}</span><strong className="mono">{role === 'hider' ? (me.fused?.active ? `±${Math.round(me.fused.accuracy ?? 0)} m` : myFix ? `±${Math.round(myFix.accuracy ?? 0)} m` : me.lat != null ? 'OK' : 'Inconnue') : `${s.playArea.radiusMeters} m`}</strong><em>{role === 'hider' ? (me.fused?.active ? '2 📱 fusionnés' : myFix ? (myFix.source === 'sim' ? 'GPS simulé' : 'GPS actif') : 'active le GPS') : `${state.players.length} joueurs`}</em></div>
          <div><span className="eyebrow">{role === 'gm' ? 'Boosts actifs' : 'Boosts pour toi'}</span><strong className="mono">{role === 'gm' ? state.boosts.length : nearBoosts.length}</strong><em>{s.boostsEnabled ? `dans la zone` : 'désactivés'}</em></div>
        </div>
        {role === 'hider' && phase === 'active' && me.effects && (me.effects.ghostPings > 0 || me.effects.decoyNext) && (
          <div className="row gap-6 wrap mt-8">
            {me.effects.ghostPings > 0 && <span className="pill violet">👻 Fantôme ×{me.effects.ghostPings} · prochain ping annulé</span>}
            {me.effects.decoyNext && <span className="pill amber">🎭 Leurre · prochain ping = fausse piste</span>}
          </div>
        )}
        {me.pingShrinkFactor != null && me.pingShrinkFactor < 0.999 && role === 'hider' && (
          <div className="tiny amber mt-8">🌀 Boucle détectée : rayon de ping réduit à {Math.round(me.pingShrinkFactor * 100)} %.</div>
        )}
        {me.heightViolation && <div className="tiny danger-text mt-8">🪜 Tu dépasses la hauteur maximale autorisée : redescends vite !</div>}
        {me.outsideArea && <div className="tiny amber mt-8">⚠️ Tu es hors de la zone de jeu : le GM est prévenu.</div>}
      </section>

      <DuoCard />

      {phase === 'hiding' && (
        <section className="card tight hint-card">
          <div className="row gap-10">
            <span className="hint-ico">{role === 'hider' ? <Sparkles size={18} /> : role === 'seeker' ? <Clock size={18} /> : <Info size={18} />}</span>
            <div className="small">
              {role === 'hider' && <><strong>Disperse-toi !</strong> Tu as {formatClock(Math.max(0, (state.hideEndsAt || now) - serverNow))} pour trouver une planque. Les pings démarrent à la fin du chrono.</>}
              {role === 'seeker' && <><strong>Restez au hub.</strong> Les cacheurs se dispersent encore — top départ dans {formatClock(Math.max(0, (state.hideEndsAt || now) - serverNow))}.</>}
              {role === 'gm' && <><strong>Phase de cachette.</strong> Les cacheurs se placent. Prépare tes flux et garde un œil sur la carte.</>}
            </div>
          </div>
        </section>
      )}

      {role === 'hider' && phase === 'active' && (
        <section className="card tight ping-composer" data-testid="ping-composer">
          <div className="row between mb-8">
            <div className="eyebrow accent">// Ping manuel</div>
            <span className="tiny muted">Photo + note attachées au ping</span>
          </div>
          {photo && (
            <div className="photo-preview-wrap">
              <img src={photo.url} alt="Aperçu de la photo à joindre" className="photo-preview" data-testid="ping-photo-preview" />
              <button type="button" className="photo-remove" onClick={() => { URL.revokeObjectURL(photo.url); setPhoto(null); }} aria-label="Retirer la photo"><X size={15} /></button>
            </div>
          )}
          <div className="row gap-8">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (ex. « Je suis passé par le parc »)" maxLength={200} aria-label="Note du ping" data-testid="ping-note-input" />
            <button type="button" className="btn btn-surface btn-icon" onClick={() => fileRef.current?.click()} title="Ajouter une photo" aria-label="Ajouter une photo" data-testid="ping-photo-btn"><ImagePlus size={18} /></button>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={pickPhoto} className="sr-only" data-testid="ping-photo-input" />
          </div>
          <button type="button" className="btn btn-cyan btn-block mt-8" onClick={sendPing} disabled={sendingPing || !online || cooldownLeft > 0 || (!photo && !note.trim())} data-testid="send-manual-ping">
            {sendingPing ? <span className="spinner light" /> : <Camera size={17} />}
            {cooldownLeft > 0 ? `Recharge ${Math.ceil(cooldownLeft / 1000)} s` : photo ? 'Envoyer le ping photo' : 'Envoyer le ping'}
          </button>
          <p className="field-hint mt-8">Le ping manuel respecte le mode {s.pingMode === 'precise' ? 'précis' : `imprécis (zone ${me.pingRadiusNow ?? s.pingRadiusMeters} m)`} et n’annule pas ton prochain ping auto.</p>
        </section>
      )}

      {role === 'seeker' && (phase === 'active' || phase === 'hiding') && (
        <section className="card tight tag-panel">
          <div className="row between mb-8">
            <div><div className="eyebrow accent">// Attraper un cacheur</div><div className="tiny muted mt-4">Touche-le (≤ {s.tagRadiusMeters} m), puis confirme ici. Il devient chasseur.</div></div>
            <Crosshair size={18} className="orange" />
          </div>
          {hiders.length === 0 ? <div className="small muted">Aucun cacheur en jeu pour l’instant.</div> : (
            <div className="tag-target-list">
              {hiders.map((h) => {
                const dist = me.lat != null && h.lat != null ? haversineMeters(me.lat, me.lng!, h.lat, h.lng!) : null;
                return (
                  <div className="tag-target-row" key={h.id}>
                    <Avatar emoji={h.emoji} color={h.color} size="sm" online={h.connected} showPresence avatarUrl={h.avatarUrl} gravatarHash={h.gravatarHash} />
                    <div className="grow"><strong className="small truncate">{h.displayName}</strong><div className="tiny muted">{dist != null ? `à ${formatDistance(dist)}` : 'position inconnue'}</div></div>
                    <button type="button" className="btn btn-sm btn-outline-orange" onClick={() => setTagTarget(h)} disabled={phase !== 'active' || !online} data-testid={`tag-btn-${h.username}`}>Touché !</button>
                  </div>
                );
              })}
            </div>
          )}
          {mySentPending && <div className="tiny amber mt-8">🏷️ Tag envoyé à {mySentPending.targetName} — en attente de sa réponse.</div>}
          {phase === 'hiding' && <p className="field-hint mt-8">Les tags ouvrent au top départ.</p>}
        </section>
      )}

      {contested.length > 0 && (
        <section className="card tight">
          <div className="eyebrow accent mb-8">// Tags contestés · {contested.length}</div>
          {contested.map((t) => (
            <div className="contest-row" key={t.id}>
              <div className="small"><strong>{t.targetName}</strong> conteste le tag de <strong>{t.seekerName}</strong>.</div>
              {t.contestReason && <div className="tiny muted">« {t.contestReason} »</div>}
              {me.canManage ? (
                <div className="row gap-8 mt-8">
                  <button type="button" className="btn btn-sm btn-primary grow" onClick={() => resolveTag(t, true)}><Check size={14} /> Valider</button>
                  <button type="button" className="btn btn-sm btn-ghost grow" onClick={() => resolveTag(t, false)}><RotateCcw size={14} /> Refuser</button>
                </div>
              ) : <div className="tiny amber mt-4">Décision du GM en attente{t.resolveAt ? ` · auto si aucun GM` : ''}.</div>}
            </div>
          ))}
        </section>
      )}

      {role === 'gm' && (phase === 'active' || phase === 'hiding') && (
        <section className="card tight gm-quick">
          <div className="row between mb-8">
            <div><div className="eyebrow accent">// Console GM</div><div className="tiny muted mt-4">Tu vois tout le monde en temps réel, où que tu sois.</div></div>
            <button type="button" className="btn btn-sm btn-outline-violet" onClick={() => openTab('gm')}>Ouvrir <Crosshair size={14} /></button>
          </div>
          {contested.length > 0 && <div className="pill danger mb-8">{contested.length} tag{contested.length > 1 ? 's' : ''} à arbitrer</div>}
          <div className="row gap-8 wrap">
            {phase === 'active' && <button type="button" className="btn btn-sm btn-surface" onClick={() => act('ping:force').then(() => toast('Ping général forcé !', 'success')).catch((e) => toast(e.message, 'danger'))}><Radio size={14} /> Ping général</button>}
            <button type="button" className="btn btn-sm btn-surface" onClick={() => openDangerModal('danger')}><ShieldAlert size={14} /> Mettre en pause</button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => openTab('gm')}>Terminer la partie</button>
          </div>
        </section>
      )}

      {phase !== 'paused_danger' && (
        <section className="card tight taunt-card">
          <div className="row between mb-8"><div className="eyebrow accent">// Taunts</div><span className="tiny muted">Son + emoji pour tout le monde</span></div>
          <div className="taunt-row">
            {TAUNT_EMOJIS.map((e) => (
              <button type="button" key={e} className="taunt-btn" onClick={() => sendTaunt(e)} disabled={!online || tauntBusy || tauntCooldown > 0} aria-label={`Taunt ${e}`} data-testid={`taunt-${e}`}>{e}</button>
            ))}
          </div>
          {tauntCooldown > 0 && <div className="tiny faint mt-4">Taunt disponible dans {Math.ceil(tauntCooldown / 1000)} s…</div>}
        </section>
      )}

      {phase !== 'ended' && (
        <section className="card tight media-share-card">
          <div className="eyebrow accent mb-8">// Caméra & vidéo</div>
          {role !== 'gm' && (
            <div className="row between gap-8">
              <div className="row gap-10 grow">
                <span className={`media-ico ${isSharingLive || isSharingEmergency ? 'live' : ''}`}><Video size={17} /></span>
                <div><strong className="small">Flux GM en direct</strong><div className="tiny muted">{isSharingLive ? 'Ta caméra est diffusée au GM.' : isSharingEmergency ? 'Flux d’urgence actif.' : 'Partage une vidéo continue avec le GM.'}</div></div>
              </div>
              <button type="button" className={`btn btn-sm ${isSharingLive ? 'btn-danger' : 'btn-outline-cyan'}`} onClick={toggleLiveShare} disabled={!online || shareBusy || isSharingEmergency || mediaShare.status === 'starting'} data-testid="toggle-live-share">
                {isSharingLive ? <><Square size={13} /> Stop</> : <><Radio size={14} /> Direct</>}
              </button>
            </div>
          )}
          {mediaShare.previewStream && <div className="local-preview-wrap"><LocalPreview stream={mediaShare.previewStream} /><span className="pill danger live">REC · {mediaShare.kind === 'emergency' ? 'urgence' : 'direct'}</span></div>}
          {mediaShare.error && <div className="form-error mt-8">{mediaShare.error}</div>}
          <div className="row gap-8 mt-12 wrap">
            <button type="button" className="btn btn-sm btn-surface grow" onClick={openRecorder} disabled={!online} data-testid="open-recorder"><Video size={15} /> Enregistrer une vidéo</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={openVoice} data-testid="open-voice"><Mic size={15} /> Vocal</button>
            {phase !== 'paused_danger' && <button type="button" className="btn btn-sm btn-ghost" onClick={() => openDangerModal('injury')}><Stethoscope size={15} /> Blessure</button>}
          </div>
          {phase !== 'paused_danger' && (
            <div className="row gap-8 mt-8">
              <button type="button" className="btn btn-sm btn-outline-danger grow" onClick={() => openDangerModal('danger')} data-testid="danger-btn"><ShieldAlert size={15} /> Danger · mettre en pause</button>
            </div>
          )}
        </section>
      )}

      {pickMode === 'sim' && (
        <div className="pick-banner"><Crosshair size={15} /><span>GPS simulé : clique sur la carte pour déplacer ton personnage.</span><button type="button" className="btn btn-sm btn-surface" onClick={() => setPickMode(null)}>OK</button></div>
      )}

      <Modal
        open={!!tagTarget}
        onClose={() => setTagTarget(null)}
        eyebrow="// Tag"
        title="Confirmer le contact"
        size="narrow"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setTagTarget(null)} disabled={tagBusy}>Annuler</button>
            <button type="button" className="btn btn-primary btn-cut" onClick={confirmTag} disabled={tagBusy} data-testid="confirm-tag">
              {tagBusy ? <span className="spinner light" /> : <Check size={18} />} Oui, je l’ai touché
            </button>
          </>
        )}
      >
        <p className="small">
          Tu declares avoir touché <strong>{tagTarget?.displayName}</strong>. Le serveur vérifie que vous êtes à moins de <strong>{s.tagRadiusMeters} m</strong>.
          {tagTarget?.displayName} devient chasseur et pourra contester ton tag auprès du GM.
        </p>
        <p className="field-hint mt-12">Un tag injustifié peut être refusé par le GM.</p>
      </Modal>
    </div>
  );
}
