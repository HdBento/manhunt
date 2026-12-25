import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, Check, Clock, Compass, Crosshair, ExternalLink, Eye, Flag, Heart, ImagePlus, Info,
  Lock, MapPin, Mic, Package, Play, Radio, RotateCcw, ShieldAlert, ShoppingBag, Siren,
  SmilePlus, Sparkles, Square, Stethoscope, Users, Video, X, Zap,
} from 'lucide-react';
import { CustomEmoji, EmojiText } from '../components/CustomEmoji';
import { EmojiPicker } from '../components/EmojiPicker';
import { Avatar, CopyButton, Modal, RoleBadge } from '../components/ui';
import { uploadMedia } from '../lib/api';
import { QUICK_REACTION_EMOJIS } from '../lib/emojis';
import { formatClock, formatDistance } from '../lib/format';
import { haversineMeters } from '../lib/geo';
import { SHOP_BOOST_MAP } from '../lib/presets';
import type { Player, ShopBoostKind, Tag } from '../lib/types';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';
import { useGame } from './context';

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
  const { state, myFix, gm, online, mediaShare, openTab } = useGame();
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
    try { await gm.resume(); toast('La partie reprend !', 'success'); }
    catch (err: any) { toast(err?.message || 'Reprise impossible.', 'danger'); }
    finally { setBusy(false); }
  }

  return (
    <section className="danger-banner" data-testid="danger-banner">
      <div className="danger-banner-head">
        <span className="danger-beacon"><Siren size={20} /></span>
        <div className="grow">
          <span className="eyebrow" style={{ color: 'var(--danger-2)' }}>
            // Jeu en pause · {danger.type === 'injury' ? 'Blessure' : danger.type === 'gm_pause' ? 'GM' : 'Danger'}
          </span>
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
          <a className="btn btn-sm btn-danger grow" href={mapsUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Itinéraire</a>
          <CopyButton text={`${target.lat}, ${target.lng}`} label="Coordonnées" className="btn btn-sm btn-ghost" />
        </div>
      </div>
      {danger.videoRequested && (
        <div className="danger-video-row small">
          <Video size={15} />
          {mediaShare.status === 'sharing' && mediaShare.kind === 'emergency' ? (
            <span>Caméra d’urgence <strong>active</strong> — flux envoyé au GM.</span>
          ) : mediaShare.status === 'starting' ? (
            <span>Activation de la caméra d’urgence…</span>
          ) : state.me.role === 'gm' ? (
            <span>Flux caméra d’urgence demandés aux joueurs. <button type="button" className="link" onClick={() => openTab('gm')}>Voir les flux</button></span>
          ) : (
            <span>Caméra d’urgence en attente{mediaShare.error ? ` (${mediaShare.error})` : '…'} — autorise la caméra pour rassurer le GM.</span>
          )}
        </div>
      )}
      <div className="danger-actions">
        {state.me.canManage ? (
          <button type="button" className="btn btn-primary btn-block" onClick={resume} disabled={busy || !online} data-testid="resume-game">
            {busy ? <span className="spinner light" /> : <Play size={17} />} Reprendre la partie
          </button>
        ) : (
          <div className="small muted center">Tout le monde est révélé sur la carte. Le GM (ou l’hôte) reprendra la partie dès que possible.</div>
        )}
      </div>
    </section>
  );
}

function compassLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

export function ActionPanel() {
  const {
    state, now, serverNow, online, act, myFix,
    openRecorder, openDangerModal, openVoice, openTab,
    mediaShare, heartbeat, heartbeatLevel, heartbeatPayload,
    pickMode, setPickMode, shop, separation, sendTaunt, gm,
  } = useGame();
  const recentEmojis = usePrefs((st) => st.recentEmojis);
  const pushRecentEmoji = usePrefs((st) => st.pushRecentEmoji);

  const me = state.me;
  const s = state.settings;
  const eff = me.activeEffects;
  const economy = me.economy;
  const role = me.role;
  const phase = state.phase;

  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [sendingPing, setSendingPing] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [tagTarget, setTagTarget] = useState<Player | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tauntBusy, setTauntBusy] = useState(false);
  const [tauntReadyAt, setTauntReadyAt] = useState(0);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [chestBusy, setChestBusy] = useState<string | null>(null);
  const [invBusy, setInvBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => { setNote(''); setTagTarget(null); }, [state.phase]);

  const hiders = useMemo(() => state.players.filter((p) => p.role === 'hider'), [state.players]);
  const seekers = useMemo(() => state.players.filter((p) => p.role === 'seeker'), [state.players]);
  const pendingMyTag = state.tags.find((t) => t.targetId === me.id && t.status === 'pending');
  const mySentPending = state.tags.find((t) => t.seekerId === me.id && t.status === 'pending');
  const contested = state.tags.filter((t) => t.status === 'contested');

  const nextPingIn = me.nextPingAt ? Math.max(0, me.nextPingAt - serverNow) : null;
  const cooldownLeft = Math.max(0, cooldownUntil - now);
  const tauntCooldown = Math.max(0, tauntReadyAt - now);
  const isSharingLive = mediaShare.status === 'sharing' && mediaShare.kind === 'live';
  const isSharingEmergency = mediaShare.status === 'sharing' && mediaShare.kind === 'emergency';

  const myLat = myFix?.lat ?? me.lat ?? null;
  const myLng = myFix?.lng ?? me.lng ?? null;

  // Nearby collectible chest in range
  const nearbyChest = useMemo(() => {
    if (phase !== 'active' || (role !== 'hider' && role !== 'seeker') || myLat == null || myLng == null) return null;
    for (const c of state.chests || []) {
      const d = haversineMeters(myLat, myLng, c.lat, c.lng);
      if (d <= s.chestCollectRadiusMeters + 3) return { chest: c, dist: Math.round(d) };
    }
    return null;
  }, [phase, role, myLat, myLng, state.chests, s.chestCollectRadiusMeters]);

  // Active timed boosts badges
  const activeBoostBadges = useMemo(() => {
    const list: { key: string; emoji: string; label: string; leftSec: number; tone: string }[] = [];
    if (!eff) return list;
    const add = (key: string, emoji: string, label: string, until: number | null | undefined, tone: string) => {
      if (until && until > serverNow) list.push({ key, emoji, label, leftSec: Math.ceil((until - serverNow) / 1000), tone });
    };
    add('ghost', ':ghost:', 'Fantôme', eff.ghostUntil, 'violet');
    if (eff.shieldCharges > 0 && eff.shieldUntil && eff.shieldUntil > serverNow) {
      add('shield', ':shield:', `Bouclier ×${eff.shieldCharges}`, eff.shieldUntil, 'cyan');
    }
    add('immunity', ':shield:', 'Immunité', eff.tagImmunityUntil, 'lime');
    add('jammer', ':siren:', 'Brouilleur', eff.jammerUntil, 'amber');
    add('smoke', ':smoke:', 'Fumigène', eff.smokeVeilUntil, 'cyan');
    add('tracker', ':tracker:', 'Traqueur', eff.trackerUntil, 'orange');
    add('reach', ':hunter:', 'Portée +', eff.tagReachUntil, 'orange');
    add('surge', ':coin:', 'Pièces ×2', eff.coinSurgeUntil, 'amber');
    return list;
  }, [eff, serverNow]);

  const isGhostActive = Boolean(eff?.ghostUntil && eff.ghostUntil > serverNow);
  const isTagReachActive = Boolean(eff?.tagReachUntil && eff.tagReachUntil > serverNow);
  const effectiveTagRadius = isTagReachActive
    ? Math.round(s.tagRadiusMeters + Math.min(8, s.tagRadiusMeters * 0.5))
    : s.tagRadiusMeters;
  const tagStunLeftSec = eff?.tagStunUntil && eff.tagStunUntil > serverNow ? Math.ceil((eff.tagStunUntil - serverNow) / 1000) : 0;
  const jammedLeftSec = me.jammedUntil && me.jammedUntil > serverNow ? Math.ceil((me.jammedUntil - serverNow) / 1000) : 0;
  const trackerLock = me.trackerLock && me.trackerLock.expiresAt > serverNow ? me.trackerLock : null;

  const noSplitApplies = Boolean(
    me.squadId && phase === 'active' && (
      (role === 'seeker' && s.hunterGroupNoSplit) || (role === 'hider' && s.hiderGroupNoSplit)
    ),
  );

  function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) {
      toast('Choisis une image (JPEG, PNG, WebP ou HEIC).', 'warning');
      return;
    }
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
      toast(photoMediaId ? '📸 Ping photo envoyé et photo chiffrée.' : '📡 Ping manuel envoyé !', 'success');
      if (photo?.url) URL.revokeObjectURL(photo.url);
      setPhoto(null);
      setNote('');
      setCooldownUntil(Date.now() + 4000);
    } catch (err: any) { toast(err?.message || 'Ping non envoyé.', 'danger'); }
    finally { setSendingPing(false); }
  }

  async function confirmTag() {
    if (!tagTarget) return;
    setTagBusy(true);
    try {
      await act('tag:attempt', { targetUserId: tagTarget.id });
      toast(`🏷️ Tag envoyé sur ${tagTarget.displayName}.`, 'success');
      setTagTarget(null);
    } catch (err: any) { toast(err?.message || 'Tag impossible.', 'danger'); }
    finally { setTagBusy(false); }
  }

  async function resolveTag(tag: Tag, uphold: boolean) {
    try {
      await act('tag:resolve', { tagId: tag.id, uphold });
      toast(uphold ? 'Tag validé.' : 'Tag refusé : le joueur reste cacheur.', 'info');
    } catch (err: any) { toast(err?.message || 'Décision impossible.', 'danger'); }
  }

  async function handleTaunt(emoji: string) {
    if (tauntBusy || tauntCooldown > 0) return;
    setTauntBusy(true);
    try {
      await sendTaunt(emoji, true);
      if (emoji.startsWith(':')) pushRecentEmoji(emoji as any);
      setTauntReadyAt(Date.now() + 2500);
      setEmojiPickerOpen(false);
    } catch (err: any) { toast(err?.message || 'Taunt impossible.', 'warning'); }
    finally { setTauntBusy(false); }
  }

  async function toggleLiveShare() {
    setShareBusy(true);
    try {
      if (isSharingLive) mediaShare.stop();
      else await mediaShare.start('live');
    } finally { setShareBusy(false); }
  }

  async function openNearbyChest() {
    if (!nearbyChest) return;
    setChestBusy(nearbyChest.chest.id);
    try {
      await shop.collectChest(nearbyChest.chest.id);
    } catch (err: any) {
      toast(err?.message || 'Coffre trop loin ou déjà ouvert.', 'warning');
    } finally {
      setChestBusy(null);
    }
  }

  async function quickActivateInv(itemId: string, kind: ShopBoostKind) {
    setInvBusy(itemId);
    try {
      await shop.activateBoost({ itemId, kind });
      toast(`⚡ ${SHOP_BOOST_MAP[kind]?.label || kind} activé !`, 'success');
    } catch (err: any) {
      toast(err?.message || 'Activation impossible.', 'danger');
    } finally {
      setInvBusy(null);
    }
  }

  const quickTaunts = recentEmojis.length >= 4 ? recentEmojis : QUICK_REACTION_EMOJIS;

  return (
    <div className="action-panel" data-testid="action-panel">
      {phase === 'paused_danger' && <DangerBanner />}

      {pendingMyTag && (
        <div className="tag-pending-card">
          <span className="tag-pending-ico"><CustomEmoji code=":caught:" size={26} /></span>
          <div className="grow">
            <strong>{pendingMyTag.seekerName} pense t’avoir touché !</strong>
            <div className="tiny muted">Accepte ou conteste depuis la fenêtre de tag.</div>
          </div>
        </div>
      )}

      {/* Nearby Chest Collect Banner */}
      {nearbyChest && (
        <section
          className="card tight row between gap-10"
          style={{ borderColor: 'var(--amber)', background: 'var(--amber-soft)' }}
          data-testid="nearby-chest-banner"
        >
          <div className="row gap-8 grow" style={{ minWidth: 0 }}>
            <CustomEmoji code=":chest:" size={28} />
            <div className="grow" style={{ minWidth: 0 }}>
              <strong className="small">Coffre {nearbyChest.chest.tier === 'epic' ? 'épique' : nearbyChest.chest.tier === 'rare' ? 'rare' : ''} à portée !</strong>
              <div className="tiny muted">À {nearbyChest.dist} m · +{nearbyChest.chest.coinsRange[0]}–{nearbyChest.chest.coinsRange[1]} pièces</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={chestBusy === nearbyChest.chest.id || !online}
            onClick={openNearbyChest}
            data-testid="collect-chest-btn"
          >
            <Package size={14} /> Ouvrir
          </button>
        </section>
      )}

      {/* Squad No-Separation Status Card */}
      {noSplitApplies && (
        <section
          className={`squad-sep-meter ${separation?.penaltyActive ? 'danger' : separation?.violating ? 'warn' : ''}`}
          data-testid="squad-separation-card"
        >
          <div className="row between gap-8">
            <div className="row gap-6">
              <Users size={15} />
              <strong className="small">
                {separation?.penaltyActive
                  ? 'Escouade séparée · Pénalité active !'
                  : separation?.violating
                    ? `Regroupez-vous ! (${Math.ceil((separation.graceRemainingMs || 0) / 1000)}s)`
                    : 'Escouade soudée'}
              </strong>
            </div>
            <span className={`pill ${separation?.violating ? 'danger' : 'lime'}`}>
              {separation ? `${Math.round(separation.maxDistanceMeters)} m / ${s.groupMaxSeparationMeters} m` : `≤ ${s.groupMaxSeparationMeters} m`}
            </span>
          </div>
          <div className="squad-sep-track">
            <div
              className="squad-sep-fill"
              style={{
                width: `${Math.min(100, Math.round(((separation?.maxDistanceMeters || 0) / Math.max(1, s.groupMaxSeparationMeters)) * 100))}%`,
              }}
            />
          </div>
          {separation?.captureLocked && (
            <div className="tiny danger-text"><Lock size={11} /> Captures bloquées jusqu’au regroupement !</div>
          )}
          {separation?.actionsLocked && (
            <div className="tiny danger-text"><Lock size={11} /> Boutique & boosts verrouillés jusqu’au regroupement !</div>
          )}
        </section>
      )}

      {/* Seeker Active Tracker Lock Readout */}
      {role === 'seeker' && trackerLock && (
        <section
          className="card tight tracker-lock-card"
          style={{ borderColor: 'var(--orange)', background: 'var(--orange-soft)' }}
          data-testid="tracker-lock-card"
        >
          <div className="row between gap-10">
            <div className="row gap-8 grow" style={{ minWidth: 0 }}>
              <span
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: 'var(--surface)',
                  border: '2px solid var(--orange)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transform: `rotate(${trackerLock.bearingDeg}deg)`,
                  flex: 'none',
                }}
              >
                <Compass size={18} style={{ color: 'var(--orange)' }} />
              </span>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="eyebrow accent">// Traqueur verrouillé</div>
                <strong className="small truncate">{trackerLock.targetName}</strong>
                <div className="tiny mono">
                  {formatDistance(trackerLock.distanceMeters)} · Cap {Math.round(trackerLock.bearingDeg)}° ({compassLabel(trackerLock.bearingDeg)})
                </div>
              </div>
            </div>
            <span className="pill orange mono">{Math.ceil((trackerLock.expiresAt - serverNow) / 1000)}s</span>
          </div>
        </section>
      )}

      {/* Seeker Jammed Warning */}
      {role === 'seeker' && jammedLeftSec > 0 && (
        <section className="card tight" style={{ borderColor: 'var(--amber)', background: 'var(--amber-soft)' }} data-testid="jammed-banner">
          <div className="row between gap-8">
            <div className="row gap-8">
              <CustomEmoji code=":siren:" size={20} />
              <div className="small"><strong>Radar brouillé (EMP) !</strong><div className="tiny muted">Un cacheur proche perturbe vos capteurs.</div></div>
            </div>
            <span className="pill amber mono">{jammedLeftSec}s</span>
          </div>
        </section>
      )}

      {/* Priority Role Action FIRST: Seeker Catch/Tag List */}
      {role === 'seeker' && (phase === 'active' || phase === 'hiding') && (
        <section className="card tight tag-panel">
          <div className="row between mb-8">
            <div>
              <div className="eyebrow accent">// Attraper un cacheur</div>
              <div className="tiny muted mt-4">
                Touche-le (≤ <strong>{effectiveTagRadius} m</strong>{isTagReachActive ? ' · Portée +' : ''}), puis confirme ici.
              </div>
            </div>
            <Crosshair size={18} className="orange" />
          </div>
          {me.captureLocked && (
            <div className="tiny danger-text mb-8"><Lock size={12} /> Capture bloquée : rapproche-toi de ton escouade !</div>
          )}
          {tagStunLeftSec > 0 && (
            <div className="tiny amber mb-8">🛡️ Étourdi par un Bouclier : attends {tagStunLeftSec} s avant de retenter.</div>
          )}
          {hiders.length === 0 ? (
            <div className="small muted">Aucun cacheur en jeu pour l’instant.</div>
          ) : (
            <div className="tag-target-list">
              {hiders.map((h) => {
                const dist = myLat != null && myLng != null && h.lat != null && h.lng != null
                  ? haversineMeters(myLat, myLng, h.lat, h.lng)
                  : null;
                return (
                  <div className="tag-target-row" key={h.id}>
                    <Avatar emoji={h.emoji} color={h.color} size="sm" online={h.connected} showPresence avatarUrl={h.avatarUrl} gravatarHash={h.gravatarHash} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <strong className="small truncate">{h.displayName}</strong>
                      <div className="tiny muted">{dist != null ? `à ${formatDistance(dist)}` : 'position masquée'}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-orange"
                      onClick={() => setTagTarget(h)}
                      disabled={phase !== 'active' || !online || Boolean(me.captureLocked) || tagStunLeftSec > 0}
                      data-testid={`tag-btn-${h.username}`}
                    >
                      Touché !
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {mySentPending && <div className="tiny amber mt-8">🏷️ Tag envoyé à {mySentPending.targetName} — en attente de sa réponse.</div>}
          {phase === 'hiding' && <p className="field-hint mt-8">Restez au hub : les tags ouvrent à la fin de l’avance cacheurs.</p>}
        </section>
      )}

      {/* Priority Role Action FIRST: Hider Manual Ping & Photo */}
      {role === 'hider' && phase === 'active' && (
        <section className="card tight ping-composer" data-testid="ping-composer">
          <div className="row between mb-8">
            <div className="eyebrow accent">// Ping manuel</div>
            <span className="tiny muted">Photo + note attachées</span>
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
          <p className="field-hint mt-8">Mode {s.pingMode === 'precise' ? 'précis' : `imprécis (zone ${me.pingRadiusNow ?? s.pingRadiusMeters} m)`} · n’annule pas ton prochain ping auto.</p>
        </section>
      )}

      {/* Spectator overview card */}
      {role === 'spectator' && (
        <section className="card tight hint-card">
          <div className="row gap-10">
            <span className="hint-ico"><Eye size={18} /></span>
            <div className="small">
              <strong>Mode Spectateur</strong>
              <div className="tiny muted mt-2">
                {hiders.length} cacheur{hiders.length > 1 ? 's' : ''} en fuite · {seekers.length} chasseur{seekers.length > 1 ? 's' : ''} en traque.
                {s.spectatorFullVision ? ' Vision globale activée.' : ' Les positions adverses restent masquées pour éviter l’aide externe.'}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* GM quick card */}
      {role === 'gm' && (phase === 'active' || phase === 'hiding' || phase === 'countdown') && (
        <section className="card tight gm-quick">
          <div className="row between mb-8">
            <div><div className="eyebrow accent">// Console GM</div><div className="tiny muted mt-4">Contrôle prioritaire : rythme, zone, coffres & Speechify.</div></div>
            <button type="button" className="btn btn-sm btn-outline-violet" onClick={() => openTab('gm')}>Ouvrir <Crosshair size={14} /></button>
          </div>
          {contested.length > 0 && <div className="pill danger mb-8">{contested.length} tag{contested.length > 1 ? 's' : ''} à arbitrer</div>}
          <div className="row gap-8 wrap">
            {phase === 'active' && (
              <button type="button" className="btn btn-sm btn-surface" onClick={() => act('ping:force').then(() => toast('Ping général forcé !', 'success')).catch((e) => toast(e.message, 'danger'))}>
                <Radio size={14} /> Ping général
              </button>
            )}
            <button type="button" className="btn btn-sm btn-surface" onClick={() => gm.pause({ reason: 'Pause GM' }).then(() => toast('Partie mise en pause.', 'info')).catch((e) => toast(e.message, 'danger'))}>
              <ShieldAlert size={14} /> Pause GM
            </button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => openTab('gm')}>Terminer</button>
          </div>
        </section>
      )}

      {/* Status, Heartbeat & Economy/Boosts Summary */}
      <section className="status-card card tight">
        <div className="row between gap-8">
          <div className="row gap-8">
            <RoleBadge role={role} />
            {s.economyEnabled && (role === 'hider' || role === 'seeker') && (
              <button
                type="button"
                className="pill amber"
                style={{ cursor: 'pointer', padding: '3px 8px' }}
                onClick={() => openTab('boutique')}
                data-testid="action-open-shop"
              >
                <CustomEmoji code=":coin:" size={13} /> {economy?.coins ?? 0} · Boutique
              </button>
            )}
          </div>
          {role === 'hider' && (
            <div
              className={`heartbeat-chip ${heartbeatLevel > 0 ? 'on' : ''}`}
              data-testid="heartbeat"
              data-level={heartbeatLevel}
              data-intensity={(heartbeat.intensity || 0).toFixed(2)}
            >
              <Heart size={14} fill={heartbeatLevel > 0 ? 'currentColor' : 'none'} />
              {phase !== 'active'
                ? '—'
                : isGhostActive || heartbeatPayload?.suppressedByGhost
                  ? 'Fantôme · calme'
                  : heartbeatLevel > 0
                    ? `Niv.${heartbeatLevel} · ~${heartbeat.meters ?? '?'} m`
                    : 'Calme'}
            </div>
          )}
        </div>

        <div className="status-grid mt-12">
          {role === 'hider' && (
            <div>
              <span className="eyebrow">Prochain ping</span>
              <strong className="mono">{phase === 'active' && nextPingIn != null ? formatClock(nextPingIn) : phase === 'hiding' && state.hideEndsAt ? formatClock(Math.max(0, state.hideEndsAt - serverNow)) : '—'}</strong>
              <em>{phase === 'active' ? (s.pingMode === 'precise' ? 'précis' : `zone ${me.pingRadiusNow ?? s.pingRadiusMeters} m`) : phase === 'hiding' ? 'après cachette' : 'suspendu'}</em>
            </div>
          )}
          {role === 'seeker' && (
            <div><span className="eyebrow">Cacheurs</span><strong className="mono">{hiders.length}</strong><em>{hiders.length === 0 ? 'tous capturés' : 'en fuite'}</em></div>
          )}
          {(role === 'gm' || role === 'spectator') && (
            <div><span className="eyebrow">Équipes</span><strong className="mono">{hiders.length} / {seekers.length}</strong><em>cacheurs / chasseurs</em></div>
          )}
          <div>
            <span className="eyebrow">{role === 'hider' ? 'GPS' : 'Zone'}</span>
            <strong className="mono">
              {role === 'hider'
                ? (me.fused?.active ? `±${Math.round(me.fused.accuracy ?? 0)} m` : myFix ? `±${Math.round(myFix.accuracy ?? 0)} m` : me.lat != null ? 'OK' : 'Inconnu')
                : `${Math.round(state.zone?.current.radiusMeters ?? s.playArea.radiusMeters)} m`}
            </strong>
            <em>{role === 'hider' ? (me.fused?.active ? '2 📱 fusionnés' : myFix?.source === 'sim' ? 'simulé' : 'GPS actif') : `${state.players.length} joueurs`}</em>
          </div>
          <div>
            <span className="eyebrow">{s.economyEnabled ? 'Coffres' : 'Boosts'}</span>
            <strong className="mono">{s.economyEnabled ? (state.chests?.length ?? 0) : state.boosts.length}</strong>
            <em>{s.economyEnabled ? (s.chestsEnabled ? 'sur la carte' : 'désactivés') : (s.boostsEnabled ? 'dans la zone' : 'désactivés')}</em>
          </div>
        </div>

        {/* Active v2 Boost Effects */}
        {activeBoostBadges.length > 0 && (
          <div className="row gap-6 wrap mt-8">
            {activeBoostBadges.map((b) => (
              <span key={b.key} className={`pill ${b.tone}`}>
                <CustomEmoji code={b.emoji} size={13} /> {b.label} · {b.leftSec}s
              </span>
            ))}
          </div>
        )}

        {/* Legacy v1 map pickup effects */}
        {role === 'hider' && phase === 'active' && me.effects && (me.effects.ghostPings > 0 || me.effects.decoyNext) && (
          <div className="row gap-6 wrap mt-8">
            {me.effects.ghostPings > 0 && <span className="pill violet">👻 Fantôme ×{me.effects.ghostPings}</span>}
            {me.effects.decoyNext && <span className="pill amber">🎭 Leurre prêt</span>}
          </div>
        )}

        {/* Quick Inventory Shortcuts right on ActionPanel */}
        {(role === 'hider' || role === 'seeker') && phase === 'active' && (economy?.inventory?.length || 0) > 0 && (
          <div className="row gap-6 wrap mt-8" style={{ paddingTop: 8, borderTop: '1px dashed var(--line)' }}>
            <span className="tiny muted">Sac :</span>
            {economy!.inventory.map((item) => {
              const def = SHOP_BOOST_MAP[item.kind];
              return (
                <button
                  key={item.id}
                  type="button"
                  className="btn btn-sm btn-surface"
                  style={{ minHeight: 30, padding: '3px 8px', fontSize: '0.73rem' }}
                  disabled={!online || invBusy === item.id || Boolean(me.actionsLocked)}
                  onClick={() => quickActivateInv(item.id, item.kind)}
                >
                  <CustomEmoji code={def?.emojiShortcode || ':chest:'} size={15} /> {def?.label || item.kind} <Zap size={11} />
                </button>
              );
            })}
            <button type="button" className="btn btn-sm btn-ghost" style={{ minHeight: 30, padding: '3px 8px', fontSize: '0.73rem', marginLeft: 'auto' }} onClick={() => openTab('boutique')}>
              <ShoppingBag size={12} /> Boutique
            </button>
          </div>
        )}

        {me.pingShrinkFactor != null && me.pingShrinkFactor < 0.999 && role === 'hider' && (
          <div className="tiny amber mt-8">🌀 Boucle détectée : rayon de ping réduit à {Math.round(me.pingShrinkFactor * 100)} %.</div>
        )}
        {me.heightViolation && <div className="tiny danger-text mt-8">🪜 Tu dépasses la hauteur max autorisée : redescends vite !</div>}
        {me.outsideArea && <div className="tiny amber mt-8">⚠️ Tu es hors de la zone de jeu : reviens vite dans le périmètre !</div>}
      </section>

      {/* Hiding / Headstart Hint */}
      {phase === 'hiding' && (
        <section className="card tight hint-card">
          <div className="row gap-10">
            <span className="hint-ico">{role === 'hider' ? <Sparkles size={18} /> : role === 'seeker' ? <Clock size={18} /> : <Info size={18} />}</span>
            <div className="small">
              {role === 'hider' && <><strong>Disperse-toi !</strong> Tu as {formatClock(Math.max(0, (state.hideEndsAt || now) - serverNow))} pour te planquer avant le départ des chasseurs.</>}
              {role === 'seeker' && <><strong>Patientez au hub.</strong> Top départ de la chasse dans {formatClock(Math.max(0, (state.hideEndsAt || now) - serverNow))}.</>}
              {(role === 'gm' || role === 'spectator') && <><strong>Phase de cachette.</strong> Les cacheurs prennent leur avance.</>}
            </div>
          </div>
        </section>
      )}

      {/* Contested Tags */}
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
              ) : <div className="tiny amber mt-4">Décision du GM en attente{t.resolveAt ? ' · auto si aucun GM' : ''}.</div>}
            </div>
          ))}
        </section>
      )}

      {/* Custom SVG Emoji Taunts */}
      {phase !== 'paused_danger' && (
        <section className="card tight taunt-card">
          <div className="row between mb-8">
            <div className="eyebrow accent">// Réactions & Taunts</div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.73rem' }}
              onClick={() => setEmojiPickerOpen((v) => !v)}
              data-testid="taunt-picker-toggle"
            >
              <SmilePlus size={14} /> {emojiPickerOpen ? 'Fermer' : '24 emojis'}
            </button>
          </div>
          <div className="taunt-row">
            {quickTaunts.map((code) => (
              <button
                type="button"
                key={code}
                className="taunt-btn"
                onClick={() => handleTaunt(code)}
                disabled={!online || tauntBusy || tauntCooldown > 0}
                aria-label={`Taunt ${code}`}
                data-testid={`taunt-${code.replace(/:/g, '')}`}
              >
                <CustomEmoji code={code} size={24} />
              </button>
            ))}
          </div>
          {emojiPickerOpen && (
            <div className="mt-8">
              <EmojiPicker
                onSelect={(code) => handleTaunt(code)}
                onClose={() => setEmojiPickerOpen(false)}
                recentCodes={recentEmojis}
              />
            </div>
          )}
          {tauntCooldown > 0 && <div className="tiny faint mt-4">Taunt disponible dans {Math.ceil(tauntCooldown / 1000)} s…</div>}
        </section>
      )}

      {/* Camera, Voice & Safety */}
      {phase !== 'ended' && (
        <section className="card tight media-share-card">
          <div className="eyebrow accent mb-8">// Caméra, Vocal & Sécurité</div>
          {role !== 'gm' && role !== 'spectator' && (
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
            <button type="button" className="btn btn-sm btn-surface grow" onClick={openRecorder} disabled={!online} data-testid="open-recorder"><Video size={15} /> Vidéo</button>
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
        eyebrow="// Capture"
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
          Tu déclares avoir touché <strong>{tagTarget?.displayName}</strong>. Le serveur vérifie que vous êtes à moins de <strong>{effectiveTagRadius} m</strong>.
          {tagTarget?.displayName} {s.captureMode === 'eliminate_spectator' ? 'deviendra spectateur' : 'deviendra chasseur'} et pourra contester ton tag.
        </p>
        <p className="field-hint mt-12">Si la cible dispose d’un Bouclier actif, la capture sera bloquée.</p>
      </Modal>
    </div>
  );
}
