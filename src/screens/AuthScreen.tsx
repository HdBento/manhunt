import { useState } from 'react';
import {
  ArrowRight, Eye, EyeOff, Lock, LogIn, Map, Moon, Radio, Server, ShieldCheck, Sun, User as UserIcon, UserPlus, Video,
} from 'lucide-react';
import { Logo, Modal, Segmented } from '../components/ui';
import { TacticalRadar } from '../components/TacticalRadar';
import { clearServerUrl, getServerUrl, isNativeApp, normalizeServerUrl, setServerUrl } from '../lib/api';
import { resetSocket } from '../lib/socket';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;

export function ServerSettingsModal({ open, onClose, onChanged }: { open: boolean; onClose: () => void; onChanged?: () => void }) {
  const [url, setUrl] = useState(() => getServerUrl());
  const [error, setError] = useState<string | null>(null);
  const native = isNativeApp();

  function save() {
    try {
      const normalized = normalizeServerUrl(url);
      setServerUrl(normalized);
      resetSocket();
      toast('Serveur enregistré. Reconnexion…', 'success');
      onClose();
      onChanged?.();
    } catch (err: any) {
      setError(err?.message || 'Adresse invalide.');
    }
  }

  function useThisOrigin() {
    clearServerUrl();
    resetSocket();
    setUrl(window.location.origin);
    toast('Serveur réinitialisé sur cette page.', 'success');
    onClose();
    onChanged?.();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="// Connexion"
      title="Serveur Manhunt"
      footer={(
        <>
          {!native && (
            <button type="button" className="btn btn-ghost" onClick={useThisOrigin}>Serveur de cette page</button>
          )}
          <button type="button" className="btn btn-primary" onClick={save}>Enregistrer</button>
        </>
      )}
    >
      <p className="muted small mb-16">
        {native
          ? "L’application native est autonome : indique l’adresse de ton serveur Manhunt (domaine HTTPS ou IP locale du serveur sur le même Wi-Fi)."
          : "Par défaut, l’application utilise le serveur qui l’héberge. Tu peux pointer vers un autre serveur Manhunt."}
      </p>
      <div className="field">
        <label htmlFor="server-url">Adresse du serveur</label>
        <div className="input-wrap">
          <Server size={17} />
          <input id="server-url" className="input mono" value={url} onChange={(e) => { setUrl(e.target.value); setError(null); }} placeholder="https://manhunt.mondomaine.fr" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" />
        </div>
        {error && <span className="field-hint danger-text">{error}</span>}
        <span className="field-hint">Exemples : <code>https://manhunt.tondomaine.fr</code> · <code>http://192.168.1.20:3000</code> (même réseau). En production, utilise HTTPS pour sécuriser la caméra, le micro et les vidéos.</span>
      </div>
      {!native && <p className="tiny faint mt-12">Serveur actuel : <span className="mono">{getServerUrl()}</span></p>}
    </Modal>
  );
}

export function ServerSetupScreen({ onDone }: { onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      setServerUrl(url);
      resetSocket();
      onDone();
    } catch (err: any) {
      setError(err?.message || 'Adresse invalide.');
    }
  }

  return (
    <div className="server-setup">
      <div className="server-card card cut">
        <Logo showVersion />
        <div className="eyebrow accent mt-24">// Première configuration</div>
        <h2>Connecte ton serveur</h2>
        <p className="muted small mt-8">
          Cette app native embarque tout le jeu, mais les parties, la carte et les vidéos passent par ton serveur Manhunt.
          Entre son adresse une seule fois — elle sera mémorisée.
        </p>
        <form onSubmit={submit} className="col gap-12 mt-20">
          <div className="field">
            <label htmlFor="setup-server">Adresse du serveur</label>
            <div className="input-wrap">
              <Server size={17} />
              <input
                id="setup-server"
                className="input mono"
                value={url}
                onChange={(e) => { setUrl(e.target.value); setError(null); }}
                placeholder="https://manhunt.tondomaine.fr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="url"
              />
            </div>
            {error && <span className="field-hint danger-text">{error}</span>}
            <span className="field-hint">Sur le même Wi-Fi : <code>http://IP-DU-SERVEUR:3000</code>. À distance : ton domaine HTTPS.</span>
          </div>
          <button type="submit" className="btn btn-primary btn-lg btn-cut btn-block">
            Se connecter au serveur <ArrowRight size={18} />
          </button>
        </form>
        <div className="server-steps">
          <div><span className="mono cyan">01</span> Le serveur tourne (<code>npm start</code>) sur un PC, un Raspberry ou un VPS.</div>
          <div><span className="mono cyan">02</span> Tous les joueurs entrent la même adresse.</div>
          <div><span className="mono cyan">03</span> Crée ton profil, invite tes amis, lance la traque.</div>
        </div>
      </div>
    </div>
  );
}

export function AuthScreen({ inviteCode }: { inviteCode?: string | null }) {
  const login = useAuth((s) => s.login);
  const register = useAuth((s) => s.register);
  const busy = useAuth((s) => s.busy);
  const theme = usePrefs((s) => s.theme);
  const toggleTheme = usePrefs((s) => s.toggleTheme);
  const [mode, setMode] = useState<'login' | 'register'>(inviteCode ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const native = isNativeApp();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const u = username.trim();
    if (mode === 'register') {
      if (!USERNAME_RE.test(u)) { setError('Pseudo invalide : 3 à 20 caractères (lettres, chiffres, _ . -).'); return; }
      if (password.length < 6) { setError('Choisis un mot de passe de 6 caractères minimum.'); return; }
    }
    if (!u || !password) { setError('Remplis ton pseudo et ton mot de passe.'); return; }
    try {
      if (mode === 'login') await login(u, password);
      else await register(u, displayName.trim() || u, password, email.trim() || undefined);
    } catch (err: any) {
      setError(err?.message || 'Connexion impossible.');
    }
  }

  return (
    <div className="auth-screen">
      <section className="auth-art">
        <div className="auth-art-top">
          <Logo showVersion />
          <div className="row gap-8">
            <span className="pill ghost mono hide-mobile">v2.0 · Web / APK / iOS</span>
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              title={theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'}
              aria-label={theme === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'}
              data-testid="auth-theme-toggle"
            >
              {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </button>
          </div>
        </div>

        <div className="auth-hero">
          <span className="eyebrow accent">// Traque urbaine · temps réel</span>
          <h1>
            DISPARAIS.<br />
            <span className="hero-outline">SOIS TRAQUÉ.</span><br />
            <span className="orange">SURVIS.</span>
          </h1>
          <p className="auth-lead">
            Le cache-cache grandeur nature, transformé en jeu tactique. Escouades, boutique de boosts,
            zone rétrécissante, canaux vocaux privés et annonces vocales — tout est dans ta poche.
          </p>
          <div className="auth-feature-grid">
            <div className="auth-feature"><Radio size={17} /><span><strong>Pings & Zone</strong><em>Zone rétrécissante, cœur 4 niveaux</em></span></div>
            <div className="auth-feature"><Map size={17} /><span><strong>Boutique & Coffres</strong><em>Fantôme, Bouclier, Leurre, Traqueur</em></span></div>
            <div className="auth-feature"><Video size={17} /><span><strong>Vocal & Caméra</strong><em>Canaux privés, preuves AES-256</em></span></div>
            <div className="auth-feature"><ShieldCheck size={17} /><span><strong>Escouades & GM</strong><em>Non-séparation, console GM prioritaire</em></span></div>
          </div>
        </div>

        <div className="auth-radar" aria-hidden="true">
          <TacticalRadar variant="ambient" periodSec={6.2} showLabels={false} />
        </div>

        <div className="auth-art-foot">
          <span><span className="dot online" /> Prêt pour le web, Android & iOS</span>
          <span className="mono hide-mobile">48.8566° N / 2.3522° E</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card card">
          <div className="eyebrow accent">// Accès agent</div>
          <h2 className="mt-4">{mode === 'login' ? 'Reprends la traque' : 'Rejoins le terrain'}</h2>
          <p className="muted small mt-8">
            {mode === 'login' ? 'Connecte-toi pour retrouver tes amis, tes groupes et tes parties.' : 'Un pseudo, un mot de passe — et ton équipe peut te rejoindre avec un code.'}
          </p>

          {inviteCode && (
            <div className="invite-banner mt-16">
              <span className="eyebrow cyan">// Invitation</span>
              <p className="small">Connecte-toi ou crée ton profil pour rejoindre la partie <strong className="mono">{inviteCode}</strong>.</p>
            </div>
          )}

          <div className="mt-16">
            <Segmented
              options={[{ value: 'login', label: 'Connexion' }, { value: 'register', label: 'Créer un compte' }]}
              value={mode}
              onChange={(v) => { setMode(v); setError(null); }}
              tone="orange"
              ariaLabel="Mode de connexion"
            />
          </div>

          {mode === 'login' ? (
            <form key="login" id="login-form" name="login" method="post" action="/api/auth/login" autoComplete="on" onSubmit={submit} className="col gap-12 mt-16" data-testid="login-form">
              <input type="hidden" name="action" value="login" />
              <div className="field">
                <label htmlFor="auth-username">Pseudo</label>
                <div className="input-wrap">
                  <UserIcon size={17} />
                  <input id="auth-username" name="username" className="input" value={username} onChange={(e) => { setUsername(e.target.value); setError(null); }} placeholder="ex. shadow_fox" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" inputMode="text" maxLength={20} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="auth-password">Mot de passe</label>
                <div className="input-wrap">
                  <Lock size={17} />
                  <input id="auth-password" name="password" className="input" style={{ paddingRight: 46 }} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError(null); }} placeholder="Ton mot de passe" autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                  <button type="button" className="icon-btn input-action" style={{ width: 36, height: 36 }} onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} tabIndex={-1}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button type="submit" className="btn btn-primary btn-lg btn-cut btn-block mt-4" disabled={busy}>
                {busy ? <span className="spinner light" /> : <LogIn size={19} />}
                Entrer dans la traque
              </button>
            </form>
          ) : (
            <form key="register" id="register-form" name="register" method="post" action="/api/auth/register" autoComplete="on" onSubmit={submit} className="col gap-12 mt-16" data-testid="register-form">
              <input type="hidden" name="action" value="register" />
              <div className="field">
                <label htmlFor="auth-username">Pseudo</label>
                <div className="input-wrap">
                  <UserIcon size={17} />
                  <input id="auth-username" name="username" className="input" value={username} onChange={(e) => { setUsername(e.target.value); setError(null); }} placeholder="ex. shadow_fox" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" inputMode="text" maxLength={20} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="auth-email">E-mail <span className="faint">(optionnel · pour Gravatar)</span></label>
                <input id="auth-email" name="email" type="email" className="input" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} placeholder="toi@exemple.fr" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="email" inputMode="email" maxLength={254} />
                <span className="field-hint">Jamais affiché publiquement. Sert uniquement à récupérer ta photo Gravatar ou à créer ton compte plus tard.</span>
              </div>
              <div className="field">
                <label htmlFor="auth-display">Nom affiché <span className="faint">(optionnel)</span></label>
                <input id="auth-display" name="nickname" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="ex. Maya" maxLength={24} autoComplete="nickname" />
              </div>
              <div className="field">
                <label htmlFor="auth-password">Mot de passe</label>
                <div className="input-wrap">
                  <Lock size={17} />
                  <input id="auth-password" name="password" className="input" style={{ paddingRight: 46 }} type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError(null); }} placeholder="6 caractères minimum" autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                  <button type="button" className="icon-btn input-action" style={{ width: 36, height: 36 }} onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} tabIndex={-1}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                <span className="field-hint">Ton gestionnaire de mots de passe peut enregistrer ces identifiants (formulaire dédié).</span>
              </div>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button type="submit" className="btn btn-primary btn-lg btn-cut btn-block mt-4" disabled={busy}>
                {busy ? <span className="spinner light" /> : <UserPlus size={19} />}
                Créer mon profil
              </button>
            </form>
          )}

          <div className="auth-trust">
            <span><span className="dot online" /> Temps réel</span>
            <span>·</span>
            <span>Vidéos chiffrées AES-256</span>
            <span>·</span>
            <span>Multi-plateforme</span>
          </div>
        </div>

        <div className="auth-server-line">
          <button type="button" className="link-btn" onClick={() => setServerOpen(true)}>
            <Server size={14} /> {native ? 'Changer de serveur' : `Serveur : ${getServerUrl().replace(/^https?:\/\//, '')}`}
          </button>
        </div>
      </section>

      <ServerSettingsModal open={serverOpen} onClose={() => setServerOpen(false)} onChanged={() => { window.location.reload(); }} />
    </div>
  );
}
