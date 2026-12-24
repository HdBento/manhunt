import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Camera, Check, Clock, Image as ImageIcon, MapPin, Mic, MicOff, PhoneOff, Radio, ShieldAlert, Siren, Square, Stethoscope,
  Upload, Video, Volume2, VolumeX, X,
} from 'lucide-react';
import { Avatar, Modal, RoleBadge, Toggle } from '../components/ui';
import { useGame } from './context';
import { acquireCameraStream, cameraErrorMessage, newStreamId, pickVideoMime, startChunkedStream, stopStreamTracks, type ChunkStreamer } from '../lib/camera';
import { mediaUrl, uploadMedia } from '../lib/api';
import { useAssetUrl } from '../lib/useAssetUrl';
import { formatClock, formatRelative, formatTime } from '../lib/format';
import { PING_REASON_LABELS, type MediaMeta, type Ping } from '../lib/types';
import { toast } from '../store/toast';

/* ───────────────────────── Ping detail ───────────────────────── */
export function PingDetailModal({ ping, onClose }: { ping: Ping | null; onClose: () => void }) {
  const { now } = useGame();
  const photoSrc = useAssetUrl(ping?.photoMediaId ? mediaUrl(ping.photoMediaId) : null);
  return (
    <Modal open={!!ping} onClose={onClose} eyebrow="// Ping" title={ping ? `${ping.kind === 'precise' ? 'Position exacte' : 'Zone approximative'} · ${ping.playerName}` : ''} size="narrow">
      {ping && (
        <div className="col gap-12">
          <div className="row gap-8 wrap">
            <span className={`pill ${ping.kind === 'precise' ? 'orange' : 'cyan'}`}>{ping.kind === 'precise' ? '🎯 Précis' : `◎ Zone ${ping.radiusMeters} m`}</span>
            <span className="pill">{PING_REASON_LABELS[ping.reason] || ping.reason}</span>
            <span className="pill ghost">{formatTime(ping.createdAt)} · {formatRelative(ping.createdAt, now)}</span>
          </div>
          {ping.note && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>« {ping.note} »</p>}
          {ping.photoMediaId ? (
            photoSrc ? (
              <a href={photoSrc} target="_blank" rel="noreferrer" className="ping-photo-link">
                <img src={photoSrc} alt={`Photo jointe au ping de ${ping.playerName}`} className="ping-photo-full" data-testid="ping-detail-photo" />
              </a>
            ) : <div className="row gap-8 small faint"><span className="spinner" /> Chargement de la photo chiffrée…</div>
          ) : <div className="small faint">Aucune photo jointe à ce ping.</div>}
          <div className="tiny muted mono"><MapPin size={12} /> {ping.lat.toFixed(5)}, {ping.lng.toFixed(5)}</div>
        </div>
      )}
    </Modal>
  );
}

/* ───────────────────────── Tag contest ───────────────────────── */
export function TagContestModal() {
  const { state, serverNow, act, online } = useGame();
  const tag = state.tags.find((t) => t.targetId === state.me.id && t.status === 'pending');
  const [reason, setReason] = useState('');
  const [showReason, setShowReason] = useState(false);
  const [busy, setBusy] = useState<'accept' | 'contest' | null>(null);
  useEffect(() => { setReason(''); setShowReason(false); setBusy(null); }, [tag?.id]);
  if (!tag) return null;
  const deadline = tag.expiresAt || tag.createdAt + state.settings.contestWindowSec * 1000;
  const left = Math.max(0, deadline - serverNow);

  async function accept() {
    setBusy('accept');
    try { await act('tag:accept', { tagId: tag!.id }); toast('Tag accepté : tu restes chasseur.', 'info'); }
    catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(null); }
  }
  async function contest() {
    if (!showReason) { setShowReason(true); return; }
    setBusy('contest');
    try { await act('tag:contest', { tagId: tag!.id, reason: reason.trim() || 'Pas touché' }); toast('Contestation envoyée au GM. Tu redevines cacheur en attendant.', 'warning'); }
    catch (err: any) { toast(err?.message || 'Action impossible.', 'danger'); }
    finally { setBusy(null); }
  }

  return (
    <Modal open={!!tag} onClose={() => {}} closable={false} eyebrow="// Tag reçu" title={`${tag.seekerName} pense t’avoir touché !`} size="narrow">
      <div className="col gap-12" data-testid="tag-contest-modal">
        <div className="contest-timer"><Clock size={15} /> Réponse automatique = acceptation dans <strong className="mono">{formatClock(left)}</strong></div>
        <p className="small">
          Tu passes <strong>chasseur</strong> immédiatement. Si tu penses que le contact n’a pas eu lieu (distance, mur, erreur…), conteste :
          tu redevins cacheur et le GM tranche. Sans GM, la contestation est acceptée automatiquement.
        </p>
        {showReason && (
          <div className="field">
            <label htmlFor="contest-reason">Pourquoi contestes-tu ? <span className="faint">(optionnel)</span></label>
            <textarea id="contest-reason" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ex. Il était à plus de 20 m, derrière la grille…" maxLength={200} rows={2} autoFocus data-testid="contest-reason" />
          </div>
        )}
        <div className="row gap-8 wrap">
          <button type="button" className="btn btn-primary grow" onClick={accept} disabled={!!busy || !online} data-testid="tag-accept"><Check size={17} /> {busy === 'accept' ? '…' : 'J’accepte, je suis chasseur'}</button>
          <button type="button" className="btn btn-outline-danger grow" onClick={contest} disabled={!!busy || !online} data-testid="tag-contest"><X size={17} /> {showReason ? (busy === 'contest' ? 'Envoi…' : 'Envoyer la contestation') : 'Non, je conteste'}</button>
        </div>
        <div className="tiny faint center">Un tag contesté est arbitré par le GM (ou automatiquement accepté s’il n’y a pas de GM).</div>
      </div>
    </Modal>
  );
}

/* ───────────────────────── Danger / injury ───────────────────────── */
const QUICK_REASONS = {
  danger: ['Tiers suspect', 'Accident', 'Zone dangereuse', 'Bagarre', 'Autre problème'],
  injury: ['Chute', 'Entorse', 'Choc / collision', 'Malaise', 'Autre blessure'],
};

export function DangerModal({ kind, onClose }: { kind: 'danger' | 'injury' | null; onClose: () => void }) {
  const { act, myFix, online, state } = useGame();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setMessage(''); setBusy(false); }, [kind]);
  if (!kind) return null;
  const isInjury = kind === 'injury';
  async function trigger() {
    setBusy(true);
    try {
      await act('danger:trigger', {
        type: kind,
        message: message.trim(),
        lat: myFix?.lat, lng: myFix?.lng, accuracy: myFix?.accuracy ?? undefined,
      });
      toast(isInjury ? 'Blessure signalée : jeu en pause, le GM est prévenu.' : 'Alerte danger : jeu en pause et positions révélées.', 'warning');
      onClose();
    } catch (err: any) { toast(err?.message || 'Alerte impossible.', 'danger'); }
    finally { setBusy(false); }
  }
  return (
    <Modal
      open={!!kind}
      onClose={busy ? () => {} : onClose}
      eyebrow={isInjury ? '// Blessure' : '// Urgence'}
      title={isInjury ? 'Signaler une blessure' : 'Mettre le jeu en pause'}
      size="narrow"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="button" className={`btn ${isInjury ? 'btn-primary' : 'btn-danger'} btn-cut`} onClick={trigger} disabled={busy || !online} data-testid="danger-confirm">
            {busy ? <span className="spinner light" /> : isInjury ? <Stethoscope size={17} /> : <Siren size={17} />}
            {isInjury ? 'Signaler & mettre en pause' : 'Déclencher l’alerte'}
          </button>
        </>
      )}
    >
      <div className="col gap-12">
        <div className={`danger-info-box ${isInjury ? 'injury' : ''}`}>
          {isInjury ? <Stethoscope size={18} /> : <ShieldAlert size={18} />}
          <div className="small">
            {isInjury ? 'Le GM est alerté immédiatement. Le jeu se met en pause, toutes les positions sont révélées et un point de rassemblement proche de tout le monde est calculé.' : 'Le jeu se met en pause : toutes les positions sont révélées, la caméra d’urgence est demandée vers le GM et un point de rassemblement proche de tout le monde est calculé.'}
          </div>
        </div>
        <div className="row gap-6 wrap">
          {QUICK_REASONS[kind].map((r) => (
            <button type="button" key={r} className={`pill ${message === r ? 'orange' : ''}`} onClick={() => setMessage(r)} style={{ cursor: 'pointer', padding: '7px 11px' }}>{r}</button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="danger-msg">Précise la situation <span className="faint">(optionnel)</span></label>
          <textarea id="danger-msg" className="textarea" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={isInjury ? 'ex. Cheville tordue près du parc, besoin d’aide…' : 'ex. Individu suspect qui nous suit…'} maxLength={240} rows={3} data-testid="danger-message" />
        </div>
        {!myFix && state.me.lat == null && <div className="field-hint amber">Ta position est inconnue : le point de rendez-vous sera calculé avec les autres joueurs localisés.</div>}
      </div>
    </Modal>
  );
}

/* ───────────────────────── Secure video recorder ───────────────────────── */
export function VideoRecorderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, socket, online } = useGame();
  const [step, setStep] = useState<'intro' | 'starting' | 'ready' | 'recording' | 'uploading' | 'done' | 'error'>('intro');
  const [error, setError] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [uploaded, setUploaded] = useState<MediaMeta | null>(null);
  const [streamLive, setStreamLive] = useState(true);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamerRef = useRef<ChunkStreamer | null>(null);
  const streamIdRef = useRef<string>('');
  const startRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (open) {
      setStep('intro'); setError(null); setDuration(0); setUploaded(null); setPreviewStream(null); setStreamLive(true);
    } else {
      cleanup(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = previewStream;
  }, [previewStream, step]);

  useEffect(() => () => { cleanup(false); }, []); // eslint-disable-next-line react-hooks/exhaustive-deps

  function cleanup(emitEnd = true) {
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
    if (streamerRef.current) {
      try { streamerRef.current.stop(); } catch { /* ignore */ }
      streamerRef.current = null;
      if (emitEnd && streamIdRef.current) { try { socket?.emit('stream:end', { streamId: streamIdRef.current, kind: 'live' }); } catch { /* ignore */ } }
    }
    const rec = recorderRef.current;
    if (rec) {
      recorderRef.current = null;
      rec.onstop = null;
      rec.ondataavailable = null;
      try { if (rec.state !== 'inactive') rec.stop(); } catch { /* ignore */ }
    }
    stopStreamTracks(streamRef.current);
    streamRef.current = null;
    setPreviewStream(null);
  }

  async function startCamera() {
    setError(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('L’enregistrement vidéo n’est pas pris en charge par ce navigateur.'); setStep('error'); return;
    }
    setStep('starting');
    try {
      const stream = await acquireCameraStream({ width: 640, height: 480 });
      if (!openRef.current) { stopStreamTracks(stream); return; }
      streamRef.current = stream;
      setPreviewStream(stream);
      setStep('ready');
    } catch (err) {
      setError(cameraErrorMessage(err)); setStep('error');
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    setError(null);
    chunksRef.current = [];
    let rec: MediaRecorder;
    const mime = pickVideoMime();
    try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
    catch (err) { setError('Impossible de démarrer l’enregistreur vidéo.'); setStep('error'); return; }
    recorderRef.current = rec;
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunksRef.current.push(e.data); };
    rec.onstop = () => {
      const finalDuration = Math.max(0, Date.now() - startRef.current);
      const rawType = rec.mimeType || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: (rawType.split(';')[0] || 'video/webm') as string });
      if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
      streamerRef.current = null;
      stopStreamTracks(streamRef.current); streamRef.current = null; setPreviewStream(null);
      if (!openRef.current) return;
      if (blob.size === 0) { setError('Enregistrement vide — réessaie.'); setStep('error'); return; }
      setStep('uploading');
      uploadMedia(state.id, blob, 'video', { durationMs: finalDuration })
        .then((media) => { if (!openRef.current) return; setUploaded(media); setStep('done'); toast('Vidéo chiffrée et enregistrée sur le serveur.', 'success'); })
        .catch((err) => { if (!openRef.current) return; setError(err?.message || 'Envoi impossible.'); setStep('error'); });
    };
    try { rec.start(1000); }
    catch { setError('Impossible de démarrer l’enregistrement.'); setStep('error'); return; }
    startRef.current = Date.now();
    setDuration(0);
    timerRef.current = window.setInterval(() => setDuration(Date.now() - startRef.current), 250);
    setStep('recording');
    if (streamLive && socket) {
      const sid = newStreamId();
      streamIdRef.current = sid;
      let seq = 0;
      streamerRef.current = startChunkedStream(stream, (blob, _s, _m) => {
        blob.arrayBuffer().then((buf) => {
          if (socket.connected) socket.emit('stream:chunk', { streamId: sid, kind: 'live', seq: seq++, mime: blob.type.split(';')[0] || 'video/webm', data: buf });
        }).catch(() => {});
      }, 2200);
    }
  }

  function stopRecording() {
    if (streamerRef.current) {
      try { streamerRef.current.stop(); } catch { /* ignore */ }
      streamerRef.current = null;
      if (streamIdRef.current) { try { socket?.emit('stream:end', { streamId: streamIdRef.current, kind: 'live' }); } catch { /* ignore */ } }
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch { cleanup(false); }
    }
  }

  function handleClose() {
    if (step === 'uploading') return;
    cleanup(true);
    onClose();
  }

  const preview = (
    <div className="recorder-preview">
      <video ref={videoRef} autoPlay muted playsInline className="recorder-video" />
      {!previewStream && <div className="recorder-placeholder"><Camera size={30} /><span>{step === 'intro' ? 'Aperçu caméra' : step === 'starting' ? 'Activation de la caméra…' : step === 'done' ? 'Vidéo envoyée ✓' : 'Caméra coupée'}</span></div>}
      {step === 'recording' && <span className="pill danger live recorder-badge">REC · {formatClock(duration)}</span>}
      {step === 'recording' && streamerRef.current && <span className="pill cyan recorder-live-badge"><Radio size={11} /> Direct GM</span>}
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={handleClose}
      closable={step !== 'uploading'}
      eyebrow="// Preuve vidéo"
      title="Enregistrer une vidéo"
      footer={(
        <>
          {step === 'intro' && <button type="button" className="btn btn-primary btn-cut" onClick={startCamera} data-testid="recorder-start-camera"><Camera size={17} /> Activer la caméra</button>}
          {step === 'starting' && <button type="button" className="btn btn-surface" disabled><span className="spinner" /> Activation…</button>}
          {step === 'ready' && <button type="button" className="btn btn-primary btn-cut" onClick={startRecording} data-testid="recorder-start-record"><Video size={17} /> Démarrer l’enregistrement</button>}
          {step === 'recording' && <button type="button" className="btn btn-danger btn-cut" onClick={stopRecording} data-testid="recorder-stop-record"><Square size={15} /> Arrêter & envoyer</button>}
          {step === 'uploading' && <button type="button" className="btn btn-surface" disabled><span className="spinner" /> Chiffrement & envoi…</button>}
          {step === 'done' && <button type="button" className="btn btn-primary" onClick={handleClose} data-testid="recorder-close">Fermer</button>}
          {(step === 'error' || step === 'intro' || step === 'ready') && <button type="button" className="btn btn-ghost" onClick={handleClose}>Annuler</button>}
        </>
      )}
    >
      <div className="col gap-12">
        {preview}
        {step === 'intro' && (
          <>
            <div className="row between gap-12">
              <div><strong className="small">Diffuser aussi en direct au GM</strong><div className="tiny muted">Le GM voit tes courtes séquences pendant l’enregistrement.</div></div>
              <Toggle checked={streamLive} onChange={setStreamLive} cyan label="Diffuser en direct au GM" />
            </div>
            <p className="small muted">La vidéo complète est <strong>chiffrée AES-256-GCM</strong> sur ton serveur Manhunt. Seuls toi et le GM pouvez y accéder.</p>
          </>
        )}
        {step === 'ready' && <p className="small muted">Cadre la scène puis démarre. Tu peux enregistrer jusqu’à 80 Mo (environ 1 à 2 minutes selon la qualité).</p>}
        {step === 'recording' && <p className="small muted">Enregistrement en cours… Parle distinctement si tu commentes la scène. {streamLive ? 'Le flux est envoyé au GM.' : ''}</p>}
        {step === 'uploading' && <div className="row gap-8 small muted"><Upload size={15} /> Chiffrement et transfert sécurisé vers le serveur…</div>}
        {step === 'done' && uploaded && (
          <div className="rec-success">
            <span className="rec-success-ico"><Check size={22} /></span>
            <div>
              <strong>Vidéo enregistrée et chiffrée</strong>
              <div className="small muted">{(uploaded.size / (1024 * 1024)).toFixed(1)} Mo · {formatClock(uploaded.durationMs || 0)} · AES-256-GCM</div>
              <div className="tiny muted">Archive disponible pour le GM de la partie.</div>
            </div>
          </div>
        )}
        {step === 'error' && <div className="form-error" role="alert">{error || 'Une erreur est survenue.'}</div>}
        {step === 'intro' && error && <div className="form-error" role="alert">{error}</div>}
        {!online && <div className="tiny amber">Hors-ligne : l’envoi échouera jusqu’à la reconnexion.</div>}
        {state.phase === 'lobby' && <div className="tiny amber">La partie n’a pas encore commencé : la vidéo sera tout de même archivée pour cette partie.</div>}
      </div>
    </Modal>
  );
}


/* ───────────────────────── Voice chat ───────────────────────── */
export function VoiceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { voice, online, state } = useGame();
  const myId = state.me.id;
  const { joined, connecting, muted, deafened, members, peerStates, error, join, leave, toggleMute, toggleDeafen } = voice;

  function close() {
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={close}
      eyebrow="// Vocal d’équipe"
      title="Voice chat"
      size="narrow"
      footer={joined ? (
        <>
          <button type="button" className="btn btn-sm btn-surface" onClick={toggleMute} data-testid="voice-mute">{muted ? <MicOff size={15} /> : <Mic size={15} />} {muted ? 'Micro coupé' : 'Couper le micro'}</button>
          <button type="button" className="btn btn-sm btn-surface" onClick={toggleDeafen} data-testid="voice-deafen">{deafened ? <VolumeX size={15} /> : <Volume2 size={15} />} {deafened ? 'Son coupé' : 'Couper le son'}</button>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={leave} data-testid="voice-leave"><PhoneOff size={15} /> Quitter</button>
        </>
      ) : (
        <>
          <button type="button" className="btn btn-ghost" onClick={close}>Fermer</button>
          <button type="button" className="btn btn-primary btn-cut" onClick={() => join()} disabled={connecting || !online} data-testid="voice-join">{connecting ? <span className="spinner light" /> : <Mic size={17} />} {connecting ? 'Connexion…' : 'Rejoindre le vocal'}</button>
        </>
      )}
    >
      <div className="voice-modal col gap-12" data-testid="voice-modal">
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className={`voice-status-card ${joined ? 'on' : ''}`}>
          <span className="voice-ico">{joined ? (muted ? <MicOff size={19} /> : <Mic size={19} />) : <Mic size={19} />}</span>
          <div className="grow">
            <strong>{joined ? 'Tu es dans le vocal' : connecting ? 'Connexion au vocal…' : 'Salon vocal de la partie'}</strong>
            <div className="tiny muted">{joined ? `${muted ? 'Micro coupé' : 'Micro ouvert'}${deafened ? ' · son des autres coupé' : ''} · audio pair-à-pair WebRTC` : 'Audio chiffré de pair à pair (WebRTC). Rien n’est enregistré sur le serveur.'}</div>
          </div>
        </div>
        <div>
          <div className="eyebrow mb-8">// Dans le vocal · {members.length}</div>
          {members.length === 0 ? (
            <div className="stream-empty small muted"><Mic size={18} /><span>Personne pour l’instant. Rejoins le vocal, tes coéquipiers verront que tu es connecté.</span></div>
          ) : (
            <div className="voice-member-list">
              {members.map((m) => {
                const isMe = m.id === myId;
                const st = isMe ? null : peerStates[m.id];
                return (
                  <div className="voice-member-row" key={m.id} data-testid="voice-member">
                    <Avatar emoji={m.emoji || '🎙️'} color={m.color} size="sm" avatarUrl={m.avatarUrl} gravatarHash={m.gravatarHash} />
                    <div className="grow">
                      <div className="row gap-6 wrap"><strong className="small">{m.displayName}</strong>{isMe && <span className="pill cyan" style={{ padding: '1px 6px' }}>Toi</span>}{m.role && <RoleBadge role={m.role} />}</div>
                      <div className="tiny muted">{isMe ? (joined ? (muted ? 'micro coupé' : 'micro ouvert') : 'pas dans le vocal') : st === 'connected' ? 'connecté · audio en direct' : st === 'failed' ? 'connexion échouée' : joined ? 'connexion en cours…' : 'dans le vocal'}</div>
                    </div>
                    <span className={`voice-peer-dot ${isMe ? (joined ? 'on' : '') : st === 'connected' ? 'on' : st === 'failed' ? 'fail' : ''}`} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <p className="field-hint">Utilise un casque pour éviter l’effet larsen. Sur iPhone, autorise le microphone lors de la première connexion. En cas de réseau mobile strict (NAT), un serveur TURN peut être configuré côté serveur (<code>TURN_URL</code>).</p>
      </div>
    </Modal>
  );
}
