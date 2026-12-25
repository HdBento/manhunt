import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Crosshair, Crown, Eye, EyeOff, Gamepad2, Ghost, KeyRound, MapPin, Plus, Radar,
  Shield, Sparkles, Swords, Users, Video, Volume2, Wifi, X, Zap,
} from 'lucide-react';
import { Modal, Segmented, Spinner } from '../components/ui';
import { CustomEmoji } from '../components/CustomEmoji';
import { TacticalRadar } from '../components/TacticalRadar';
import { useGeolocation } from '../lib/geo';
import { api } from '../lib/api';
import { buildSettingsForPreset, DEFAULT_UI_PRESET_ID, GAME_PRESETS } from '../lib/presets';
import { socketAck } from '../lib/socket';
import { DEFAULT_SETTINGS, type GameInvite, type GameState, type GeoFix, type PlayableRole, type PresetId, type Role } from '../lib/types';
import { toast } from '../store/toast';
import { useAuth } from '../store/auth';

interface PlayPanelProps {
  onEnterGame: (gameId: string, state: GameState) => void;
  inviteCode?: string | null;
  onInviteConsumed?: () => void;
  pendingGroupInvite?: GameInvite | null;
  onAcceptGroupInvite?: (invite: GameInvite) => Promise<void>;
  onDismissGroupInvite?: () => void;
}

const FEATURES = [
  { icon: <Sparkles size={18} />, title: 'Boutique & Coffres', text: 'Gagne des pièces en survivant ou en ouvrant des coffres pour acheter Fantôme, Bouclier, Leurre ou Traqueur.' },
  { icon: <Radar size={18} />, title: 'Zone qui rétrécit', text: 'Périmètre dynamique par paliers avec cercle cible, grâce hors-zone et cœur 4 niveaux.' },
  { icon: <Users size={18} />, title: 'Escouades & Non-séparation', text: 'Groupes de 2, 3, 4+ joueurs assignables en un clic avec règle anti-séparation configurable.' },
  { icon: <Volume2 size={18} />, title: 'Vocal privé & Voix Speechify', text: 'Salons texte et audio privés Cacheurs / Chasseurs / Escouade + annonces vocales dramatiques.' },
  { icon: <Crown size={18} />, title: 'Console GM prioritaire', text: 'Pause, chronos ±1m, réanimation, dons de pièces/boosts, contrôle de zone et alertes vocales.' },
  { icon: <Video size={18} />, title: 'Vidéo sécurisée AES-256', text: 'Flux live vers le GM, caméra d’urgence et preuves vidéo chiffrées sur ton serveur.' },
  { icon: <Swords size={18} />, title: 'Tags & contestations', text: 'Un touché convertit ou élimine. Contestation arbitrée par le GM avec protection Bouclier.' },
  { icon: <Wifi size={18} />, title: 'Carte Google + Hors-ligne', text: 'Google Clair, Nuit tactique et Satellite avec bascule Esri automatique et cache hors-ligne.' },
];

function useCreateLocation(open: boolean) {
  const geo = useGeolocation(open, false, null);
  const [chosen, setChosen] = useState<GeoFix | null>(null);
  const chosenRef = useRef<GeoFix | null>(null);
  useEffect(() => {
    if (!open) { setChosen(null); chosenRef.current = null; }
  }, [open]);
  useEffect(() => {
    if (open && geo.fix && !chosenRef.current) {
      chosenRef.current = geo.fix;
      setChosen(geo.fix);
    }
  }, [open, geo.fix]);
  return { geo, chosen, setChosen: (f: GeoFix | null) => { chosenRef.current = f; setChosen(f); } };
}

export function PlayPanel({
  onEnterGame,
  inviteCode,
  onInviteConsumed,
  pendingGroupInvite,
  onAcceptGroupInvite,
  onDismissGroupInvite,
}: PlayPanelProps) {
  const user = useAuth((s) => s.user);
  const [createOpen, setCreateOpen] = useState(false);
  const [createPreset, setCreatePreset] = useState<PresetId>(DEFAULT_UI_PRESET_ID);
  const [joinOpen, setJoinOpen] = useState(false);
  const [prefillCode, setPrefillCode] = useState('');
  const [inviteJoining, setInviteJoining] = useState(false);

  useEffect(() => {
    if (inviteCode) {
      setPrefillCode(inviteCode.toUpperCase());
      setJoinOpen(true);
      onInviteConsumed?.();
    }
  }, [inviteCode, onInviteConsumed]);

  function openCreateWithPreset(presetId: PresetId) {
    setCreatePreset(presetId);
    setCreateOpen(true);
  }

  async function acceptInvite() {
    if (!pendingGroupInvite || !onAcceptGroupInvite || inviteJoining) return;
    setInviteJoining(true);
    try {
      await onAcceptGroupInvite(pendingGroupInvite);
    } finally {
      setInviteJoining(false);
    }
  }

  return (
    <div className="play-panel">
      {pendingGroupInvite && (
        <section className="card tight invite-banner" data-testid="group-invite-banner">
          <div className="row between gap-12 wrap">
            <div className="row gap-10 grow" style={{ minWidth: 0 }}>
              <CustomEmoji code=":squad:" size={26} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="eyebrow cyan">// Invitation d’escouade</div>
                <strong className="small truncate" style={{ display: 'block' }}>
                  {pendingGroupInvite.fromName} invite « {pendingGroupInvite.groupName} » dans {pendingGroupInvite.gameName}
                </strong>
                <div className="tiny muted mono">Code : {pendingGroupInvite.code}</div>
              </div>
            </div>
            <div className="row gap-6">
              <button type="button" className="btn btn-sm btn-primary btn-cut" onClick={acceptInvite} disabled={inviteJoining} data-testid="accept-group-invite">
                {inviteJoining ? <span className="spinner light" /> : <ArrowRight size={14} />} Rejoindre
              </button>
              {onDismissGroupInvite && (
                <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={onDismissGroupInvite} aria-label="Ignorer l'invitation">
                  <X size={15} />
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow accent">// Manhunt v2 · traque urbaine</span>
          <h1 className="hero-title">
            Prêt à<br /><span className="orange">disparaître&nbsp;?</span>
          </h1>
          <p className="hero-lead">
            Transforme ton quartier en terrain de jeu tactique. Escouades, boutique de boosts,
            coffres au sol, zone qui rétrécit et canaux privés pour cacheurs et chasseurs.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-lg btn-cut" onClick={() => openCreateWithPreset(DEFAULT_UI_PRESET_ID)} data-testid="open-create-game">
              <Plus size={19} /> Créer une partie
            </button>
            <button type="button" className="btn btn-surface btn-lg" onClick={() => { setPrefillCode(''); setJoinOpen(true); }} data-testid="open-join-game">
              <KeyRound size={18} /> Rejoindre avec un code
            </button>
          </div>
          <div className="hero-trust">
            <span><span className="dot online" /> {user ? `Agent ${user.displayName}` : 'Agent'} prêt</span>
            <span className="faint">·</span>
            <span>Escouades 2–6+</span>
            <span className="faint">·</span>
            <span>Jusqu’à 32 joueurs</span>
          </div>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="radar-card card cut">
            <div className="radar-card-head">
              <span className="eyebrow cyan">// Live ops · PPI</span>
              <span className="pill danger live">En chasse</span>
            </div>
            <div className="radar-stage radar-stage-square">
              <TacticalRadar variant="hero" periodSec={4.8} showLabels />
            </div>
            <div className="radar-readout">
              <div><span className="mono faint">PING</span><strong>45 s</strong></div>
              <div><span className="mono faint">ZONE</span><strong>750 m</strong></div>
              <div><span className="mono faint">COFFRES</span><strong className="amber">06 actifs</strong></div>
              <div><span className="mono faint">GM</span><strong className="violet">En ligne</strong></div>
            </div>
            <div className="radar-ticker mono"><span>48.8566° N</span><span>2.3522° E</span><span className="orange">SIGNAL OK</span></div>
          </div>
          <div className="hero-sticker">
            <span className="sticker-icon"><Zap size={16} /></span>
            <div><strong>Manhunt v2</strong><span>Boutique · Zone · Escouades</span></div>
          </div>
        </div>
      </section>

      <section className="play-presets">
        <div className="section-head">
          <div>
            <span className="eyebrow cyan">// Modes rapides</span>
            <h2>Lance une partie en un clic.</h2>
          </div>
          <p className="muted small section-head-note">Choisis un préréglage tactique — chaque règle reste entièrement personnalisable dans le salon.</p>
        </div>
        <div className="preset-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
          {GAME_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`card tight preset-card preset-${preset.accent}`}
              style={{ textAlign: 'left', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 10 }}
              onClick={() => openCreateWithPreset(preset.id)}
              data-testid={`quick-preset-${preset.id}`}
            >
              <div className="row between gap-8">
                <div className="row gap-8">
                  <CustomEmoji code={preset.emoji} size={26} />
                  <strong className="small">{preset.label}</strong>
                </div>
                {preset.id === DEFAULT_UI_PRESET_ID && <span className="pill amber" style={{ padding: '2px 7px' }}>Recommandé</span>}
              </div>
              <p className="tiny muted" style={{ lineHeight: 1.45 }}>{preset.subtitle}</p>
              <div className="row gap-6 wrap mt-auto">
                {preset.chips.map((chip) => (
                  <span key={chip} className="pill" style={{ padding: '2px 7px', fontSize: '0.68rem' }}>{chip}</span>
                ))}
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="play-features">
        <div className="section-head">
          <div>
            <span className="eyebrow accent">// Pack complet v2</span>
            <h2>Tout ce qu’une app payante promet.</h2>
          </div>
          <p className="muted small section-head-note">Sans abonnement, sans limite de parties. Tes règles, ta zone, ton terrain.</p>
        </div>
        <div className="feature-grid">
          {FEATURES.map((f) => (
            <div className="feature-card card tight" key={f.title}>
              <span className="feature-icon">{f.icon}</span>
              <strong>{f.title}</strong>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <CreateGameModal open={createOpen} initialPreset={createPreset} onClose={() => setCreateOpen(false)} onEnterGame={onEnterGame} />
      <JoinGameModal open={joinOpen} onClose={() => setJoinOpen(false)} onEnterGame={onEnterGame} initialCode={prefillCode} />
    </div>
  );
}

function CreateGameModal({
  open,
  initialPreset = DEFAULT_UI_PRESET_ID,
  onClose,
  onEnterGame,
}: {
  open: boolean;
  initialPreset?: PresetId;
  onClose: () => void;
  onEnterGame: PlayPanelProps['onEnterGame'];
}) {
  const user = useAuth((s) => s.user);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('gm');
  const [presetId, setPresetId] = useState<PresetId>(initialPreset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { geo, chosen } = useCreateLocation(open);

  useEffect(() => {
    if (open) {
      setError(null);
      setName('');
      setPresetId(initialPreset);
    }
  }, [open, initialPreset]);

  const center = chosen || geo.fix;

  async function create() {
    setBusy(true); setError(null);
    try {
      const lat = center?.lat ?? DEFAULT_SETTINGS.playArea.centerLat;
      const lng = center?.lng ?? DEFAULT_SETTINGS.playArea.centerLng;
      const baseWithCenter = {
        ...DEFAULT_SETTINGS,
        playArea: { centerLat: lat, centerLng: lng, radiusMeters: DEFAULT_SETTINGS.playArea.radiusMeters },
        hub: { lat, lng, label: 'Hub de départ' },
        meetingPoint: { lat, lng, label: 'Point de rassemblement' },
        referenceAltitudeMeters: center?.altitude != null ? Math.round(center.altitude) : 0,
      };
      const presetDelta = buildSettingsForPreset(presetId, baseWithCenter);
      const settings = {
        ...presetDelta,
        hub: baseWithCenter.hub,
        meetingPoint: baseWithCenter.meetingPoint,
        playArea: presetDelta.playArea || baseWithCenter.playArea,
        referenceAltitudeMeters: baseWithCenter.referenceAltitudeMeters,
      };
      const data = await api<{ gameId: string; code: string }>('/api/games', {
        method: 'POST',
        body: { name: name.trim() || undefined, role, settings },
      });
      const ack = await socketAck<{ gameId: string; state: GameState }>('game:join', { gameId: data.gameId });
      toast('Salon créé ! Partage le code à tes amis.', 'success');
      onClose();
      onEnterGame(ack.gameId, ack.state);
    } catch (err: any) {
      setError(err?.message || 'Impossible de créer la partie.');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      eyebrow="// Nouvelle partie"
      title="Ouvre le salon"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="button" className="btn btn-primary btn-cut" onClick={create} disabled={busy} data-testid="create-game-submit">
            {busy ? <span className="spinner light" /> : <Gamepad2 size={18} />} Créer le salon
          </button>
        </>
      )}
    >
      <div className="col gap-16">
        <div className="field">
          <label htmlFor="game-name">Nom de la partie <span className="faint">(optionnel)</span></label>
          <input id="game-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={`Manhunt de ${user?.displayName || 'l’équipe'}`} maxLength={40} data-testid="create-game-name" />
        </div>

        <div className="field">
          <label>Mode de jeu (préréglage)</label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }} role="radiogroup" aria-label="Préréglage de partie">
            {GAME_PRESETS.map((p) => {
              const active = presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`role-pick ${active ? 'active' : ''}`}
                  style={{ padding: '9px 10px', gap: 8 }}
                  onClick={() => setPresetId(p.id)}
                  data-testid={`create-preset-${p.id}`}
                >
                  <CustomEmoji code={p.emoji} size={22} />
                  <span className="role-pick-text">
                    <strong style={{ fontSize: '0.8rem' }}>{p.label}</strong>
                    <em style={{ fontSize: '0.68rem' }}>{p.chips.slice(0, 2).join(' · ')}</em>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <label>Ton rôle pour commencer</label>
          <div className="role-pick-grid" role="radiogroup" aria-label="Choix du rôle">
            {([
              { value: 'gm' as Role, icon: <Crown size={19} />, title: 'Game Master', text: 'Tu organises, vois tout, arbitres et contrôles la partie.' },
              { value: 'hider' as Role, icon: <EyeOff size={19} />, title: 'Cacheur', text: 'Tu te planques, tu ouvres des coffres et tu survis aux chasseurs.' },
              { value: 'seeker' as Role, icon: <Crosshair size={19} />, title: 'Chasseur', text: 'Tu traques les cacheurs au radar et tu les captures au contact.' },
            ]).map((r) => (
              <button key={r.value} type="button" role="radio" aria-checked={role === r.value} className={`role-pick ${role === r.value ? 'active' : ''} role-${r.value}`} onClick={() => setRole(r.value)}>
                <span className="role-pick-icon">{r.icon}</span>
                <span className="role-pick-text"><strong>{r.title}</strong><em>{r.text}</em></span>
              </button>
            ))}
          </div>
          {role !== 'gm' && <span className="field-hint">Sans GM, l’hôte dispose de tous les contrôles de partie (sans tricher sur les positions GPS ennemies).</span>}
        </div>

        <div className="field">
          <label>Point de départ</label>
          <div className={`geo-status ${chosen ? 'ok' : geo.error ? 'warn' : ''}`}>
            <span className="geo-status-icon">{chosen ? <MapPin size={18} /> : geo.error ? <Shield size={18} /> : <Spinner />}</span>
            {chosen ? (
              <div>
                <strong>Position GPS utilisée</strong>
                <span className="mono tiny">{chosen.lat.toFixed(5)}, {chosen.lng.toFixed(5)}{chosen.accuracy != null ? ` · ±${Math.round(chosen.accuracy)} m` : ''}{chosen.altitude != null ? ` · alt. ${Math.round(chosen.altitude)} m` : ''}</span>
              </div>
            ) : geo.status === 'requesting' || geo.status === 'idle' ? (
              <div><strong>Recherche de ta position…</strong><span>Autorise la localisation pour centrer la zone sur toi.</span></div>
            ) : geo.error ? (
              <div><strong>Localisation indisponible</strong><span>Zone par défaut sur Paris. Tu pourras la déplacer sur la carte dans le salon.</span></div>
            ) : (
              <div><strong>En attente du GPS…</strong><span>Tu pourras régler la zone dans le salon.</span></div>
            )}
          </div>
        </div>

        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

function JoinGameModal({ open, onClose, onEnterGame, initialCode = '' }: { open: boolean; onClose: () => void; onEnterGame: PlayPanelProps['onEnterGame']; initialCode?: string }) {
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [role, setRole] = useState<PlayableRole>('hider');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setCode(initialCode.toUpperCase()); setError(null); }
  }, [open, initialCode]);

  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = code.trim().toUpperCase();
    if (clean.length < 4) { setError('Entre un code de partie valide.'); return; }
    setBusy(true); setError(null);
    try {
      const ack = await socketAck<{ gameId: string; state: GameState }>('game:join', { code: clean, role });
      toast('Tu as rejoint la partie !', 'success');
      onClose();
      onEnterGame(ack.gameId, ack.state);
    } catch (err: any) {
      setError(err?.message || 'Impossible de rejoindre cette partie.');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      eyebrow="// Rejoindre"
      title="Entre dans la traque"
      size="narrow"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button type="submit" form="join-form" className="btn btn-primary btn-cut" disabled={busy} data-testid="join-game-submit">
            {busy ? <span className="spinner light" /> : <ArrowRight size={18} />} Rejoindre
          </button>
        </>
      )}
    >
      <form id="join-form" onSubmit={join} className="col gap-16">
        <div className="field">
          <label htmlFor="join-code">Code de la partie</label>
          <input
            id="join-code"
            className="input mono code-input"
            value={code}
            onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)); setError(null); }}
            placeholder="ABC123"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            data-testid="join-code-input"
          />
          <span className="field-hint">Le code à 6 caractères est affiché dans le salon de ton ami (ou dans le lien d’invitation).</span>
        </div>
        <div className="field">
          <label>Tu entres comme</label>
          <Segmented
            options={[
              { value: 'hider', label: 'Cacheur', icon: <Ghost size={15} /> },
              { value: 'seeker', label: 'Chasseur', icon: <Crosshair size={15} /> },
              { value: 'spectator', label: 'Spec', icon: <Eye size={15} /> },
            ]}
            value={role}
            onChange={setRole}
            tone={role === 'hider' ? 'cyan' : role === 'seeker' ? 'orange' : ''}
            ariaLabel="Rôle à rejoindre"
          />
          <span className="field-hint">Tu pourras changer de rôle ou rejoindre une escouade dans le salon avant le départ.</span>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}
