import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Camera, Crosshair, Crown, EyeOff, Gamepad2, Ghost, KeyRound, MapPin, Plus, Radar,
  Shield, Sparkles, Swords, Users, Video, Volume2, Wifi, Zap,
} from 'lucide-react';
import { Modal, Segmented, Spinner } from '../components/ui';
import { useGeolocation } from '../lib/geo';
import { api } from '../lib/api';
import { socketAck } from '../lib/socket';
import { DEFAULT_SETTINGS, type GameState, type GeoFix, type Role } from '../lib/types';
import { toast } from '../store/toast';
import { useAuth } from '../store/auth';

interface PlayPanelProps {
  onEnterGame: (gameId: string, state: GameState) => void;
  inviteCode?: string | null;
  onInviteConsumed?: () => void;
}

const FEATURES = [
  { icon: <Radar size={18} />, title: 'Pings sur mesure', text: 'Précis ou zone, fréquence et rayon réglables. Photo et note attachées.' },
  { icon: <MapPin size={18} />, title: 'Carte & périmètre', text: 'Zone de jeu, hub de départ, point de rassemblement et tracés complets.' },
  { icon: <Video size={18} />, title: 'Vidéo sécurisée', text: 'Flux live vers le GM, caméra d’urgence et preuves chiffrées AES-256.' },
  { icon: <Swords size={18} />, title: 'Tags & contestation', text: 'Un touché = un nouveau chasseur. Contestation arbitrée par le GM.' },
  { icon: <Sparkles size={18} />, title: 'Boosts & taunts', text: 'Radar, Verrou, Fantôme, Leurre : des boosts apparaissent dans la zone.' },
  { icon: <Shield size={18} />, title: 'Règles anti-triche', text: 'Anti-camping, ping qui se rétrécit en boucle, limite de hauteur.' },
  { icon: <Users size={18} />, title: 'Amis, groupes & vocal', text: 'Liste d’amis, groupes avec chat, et salon voice chat intégré.' },
  { icon: <Wifi size={18} />, title: 'Pensée hors-ligne', text: 'Application installable, carte en cache et dernier état consultable.' },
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

export function PlayPanel({ onEnterGame, inviteCode, onInviteConsumed }: PlayPanelProps) {
  const user = useAuth((s) => s.user);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [prefillCode, setPrefillCode] = useState('');

  useEffect(() => {
    if (inviteCode) {
      setPrefillCode(inviteCode.toUpperCase());
      setJoinOpen(true);
      onInviteConsumed?.();
    }
  }, [inviteCode, onInviteConsumed]);

  return (
    <div className="play-panel">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow accent">// Manhunt · traque urbaine</span>
          <h1 className="hero-title">
            Prêt à<br /><span className="orange">disparaître&nbsp;?</span>
          </h1>
          <p className="hero-lead">
            Transforme ton quartier en terrain de jeu. Les cacheurs se dispersent, les chasseurs les traquent au ping,
            et le Game Master garde tout le monde à l’œil.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-lg btn-cut" onClick={() => setCreateOpen(true)} data-testid="open-create-game">
              <Plus size={19} /> Créer une partie
            </button>
            <button type="button" className="btn btn-surface btn-lg" onClick={() => { setPrefillCode(''); setJoinOpen(true); }} data-testid="open-join-game">
              <KeyRound size={18} /> Rejoindre avec un code
            </button>
          </div>
          <div className="hero-trust">
            <span><span className="dot online" /> {user ? `Agent ${user.displayName}` : 'Agent'} prêt</span>
            <span className="faint">·</span>
            <span>1 GM max</span>
            <span className="faint">·</span>
            <span>Jusqu’à 32 joueurs</span>
          </div>
        </div>

        <div className="hero-visual" aria-hidden="true">
          <div className="radar-card card cut">
            <div className="radar-card-head">
              <span className="eyebrow cyan">// Live ops</span>
              <span className="pill danger live">En chasse</span>
            </div>
            <div className="radar-stage">
              <div className="radar-ring r1" /><div className="radar-ring r2" /><div className="radar-ring r3" />
              <div className="radar-cross h" /><div className="radar-cross v" />
              <div className="radar-sweep-css" />
              <span className="radar-dot seeker" style={{ top: '26%', left: '68%' }}><i />Chasseur</span>
              <span className="radar-dot hider" style={{ top: '66%', left: '24%' }}><i />Cacheur</span>
              <span className="radar-dot gm" style={{ top: '72%', left: '69%' }}><i />GM</span>
              <span className="radar-self" />
            </div>
            <div className="radar-readout">
              <div><span className="mono faint">PING</span><strong>45 s</strong></div>
              <div><span className="mono faint">ZONE</span><strong>750 m</strong></div>
              <div><span className="mono faint">BOOSTS</span><strong>02 actifs</strong></div>
              <div><span className="mono faint">GM</span><strong className="violet">En ligne</strong></div>
            </div>
            <div className="radar-ticker mono"><span>48.8566° N</span><span>2.3522° E</span><span className="orange">SIGNAL OK</span></div>
          </div>
          <div className="hero-sticker">
            <span className="sticker-icon"><Zap size={16} /></span>
            <div><strong>+12 fonctionnalités</strong><span>pensées pour jouer sans arbitre</span></div>
          </div>
        </div>
      </section>

      <section className="play-features">
        <div className="section-head">
          <div>
            <span className="eyebrow accent">// Pack complet</span>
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

      <CreateGameModal open={createOpen} onClose={() => setCreateOpen(false)} onEnterGame={onEnterGame} />
      <JoinGameModal open={joinOpen} onClose={() => setJoinOpen(false)} onEnterGame={onEnterGame} initialCode={prefillCode} />
    </div>
  );
}

function CreateGameModal({ open, onClose, onEnterGame }: { open: boolean; onClose: () => void; onEnterGame: PlayPanelProps['onEnterGame'] }) {
  const user = useAuth((s) => s.user);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('gm');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { geo, chosen } = useCreateLocation(open);

  useEffect(() => { if (open) { setError(null); setName(''); } }, [open]);

  const center = chosen || geo.fix;

  async function create() {
    setBusy(true); setError(null);
    try {
      const lat = center?.lat ?? DEFAULT_SETTINGS.playArea.centerLat;
      const lng = center?.lng ?? DEFAULT_SETTINGS.playArea.centerLng;
      const settings = {
        hub: { lat, lng, label: 'Hub de départ' },
        meetingPoint: { lat, lng, label: 'Point de rassemblement' },
        playArea: { centerLat: lat, centerLng: lng, radiusMeters: 750 },
        referenceAltitudeMeters: center?.altitude != null ? Math.round(center.altitude) : 0,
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
          <label>Ton rôle pour commencer</label>
          <div className="role-pick-grid" role="radiogroup" aria-label="Choix du rôle">
            {([
              { value: 'gm' as Role, icon: <Crown size={19} />, title: 'Game Master', text: 'Tu organises, vois tout, arbitres et lances la partie.' },
              { value: 'hider' as Role, icon: <EyeOff size={19} />, title: 'Cacheur', text: 'Tu te planques, tu envoies des pings, tu survis aux chasseurs.' },
              { value: 'seeker' as Role, icon: <Crosshair size={19} />, title: 'Chasseur', text: 'Tu traques les cacheurs et les convertis au contact.' },
            ]).map((r) => (
              <button key={r.value} type="button" role="radio" aria-checked={role === r.value} className={`role-pick ${role === r.value ? 'active' : ''} role-${r.value}`} onClick={() => setRole(r.value)}>
                <span className="role-pick-icon">{r.icon}</span>
                <span className="role-pick-text"><strong>{r.title}</strong><em>{r.text}</em></span>
              </button>
            ))}
          </div>
          {role !== 'gm' && <span className="field-hint">Sans GM, l’hôte gère la partie. Un cacheur pourra devenir GM si l’option est activée (1 seul GM).</span>}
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
          <span className="field-hint">Le hub, le point de rassemblement et la zone de 750 m sont modifiables dans le salon (carte, rayon, réglages avancés).</span>
        </div>

        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}

function JoinGameModal({ open, onClose, onEnterGame, initialCode = '' }: { open: boolean; onClose: () => void; onEnterGame: PlayPanelProps['onEnterGame']; initialCode?: string }) {
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [role, setRole] = useState<'hider' | 'seeker'>('hider');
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
            ]}
            value={role}
            onChange={setRole}
            tone={role === 'hider' ? 'cyan' : 'orange'}
            ariaLabel="Rôle à rejoindre"
          />
          <span className="field-hint">Tu pourras changer de rôle dans le salon tant que la partie n’a pas commencé.</span>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}
