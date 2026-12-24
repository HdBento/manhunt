import { useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, Server, UserPlus, User as UserIcon, ArrowRight, Radio, Map, Video, ShieldCheck } from 'lucide-react';
import { Logo, Segmented, Modal } from '../components/ui';
import { useAuth } from '../store/auth';
import { clearServerUrl, getServerUrl, isNativeApp, normalizeServerUrl, setServerUrl } from '../lib/api';
import { resetSocket } from '../lib/socket';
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
        <Logo />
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
                autoFocus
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
          <Logo />
          <span className="pill ghost mono hide-mobile">v1.0 · Web / APK / iOS</span>
        </div>

        <div className="auth-hero">
          <span className="eyebrow accent">// Traque urbaine · temps réel</span>
          <h1>
            DISPARAIS.<br />
            <span className="hero-outline">SOIS TRAQUÉ.</span><br />
            <span className="orange">SURVIS.</span>
          </h1>
          <p className="auth-lead">
            Le cache-cache grandeur nature, transformé en jeu tactique. Pings calibrés, carte live,
            preuves vidéo chiffrées, boosts et Game Master — tout est dans la poche de tes amis.
          </p>
          <div className="auth-feature-grid">
            <div className="auth-feature"><Radio size={17} /><span><strong>Pings réglables</strong><em>Précis ou zone, fréquence libre</em></span></div>
            <div className="auth-feature"><Map size={17} /><span><strong>Carte & zone</strong><em>Périmètre, hub, traces, boosts</em></span></div>
            <div className="auth-feature"><Video size={17} /><span><strong>Caméra sécurisée</strong><em>Flux GM & preuves chiffrées</em></span></div>
            <div className="auth-feature"><ShieldCheck size={17} /><span><strong>Règles anti-triche</strong><em>Anti-camping, hauteur, boucles</em></span></div>
          </div>
        </div>

        <div className="auth-radar" aria-hidden="true">
          <svg viewBox="0 0 420 420" fill="none">
            <defs>
              <radialGradient id="sweep" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#35e0ff" stopOpacity=".38" />
                <stop offset="100%" stopColor="#35e0ff" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="beam" x1="210" y1="210" x2="390" y2="210" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#35e0ff" stopOpacity=".55" />
                <stop offset="1" stopColor="#35e0ff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <circle cx="210" cy="210" r="196" stroke="rgba(255,255,255,.09)" />
            <circle cx="210" cy="210" r="150" stroke="rgba(255,255,255,.08)" strokeDasharray="3 7" />
            <circle cx="210" cy="210" r="104" stroke="rgba(255,255,255,.08)" />
            <circle cx="210" cy="210" r="56" stroke="rgba(255,90,31,.35)" strokeWidth="1.5" />
            <path d="M210 6v72M210 342v72M6 210h72M342 210h72" stroke="rgba(255,255,255,.18)" strokeWidth="1.5" />
            <g className="radar-sweep">
              <path d="M210 210 L210 14 A196 196 0 0 1 380 112 Z" fill="url(#sweep)" />
              <path d="M210 210 L398 210" stroke="url(#beam)" strokeWidth="2" />
            </g>
            <g className="radar-blip blip-a"><circle cx="296" cy="128" r="16" fill="#ff5a1f" fillOpacity=".14" /><circle cx="296" cy="128" r="6" fill="#ff5a1f" /><circle cx="296" cy="128" r="6" stroke="#ff5a1f" className="radar-ping" /></g>
            <g className="radar-blip blip-b"><circle cx="128" cy="272" r="18" fill="#35e0ff" fillOpacity=".12" /><circle cx="128" cy="272" r="5.5" fill="#35e0ff" /><circle cx="128" cy="272" r="5.5" stroke="#35e0ff" className="radar-ping ping-b" /></g>
            <g className="radar-blip blip-c"><circle cx="302" cy="290" r="14" fill="#b794ff" fillOpacity=".16" /><circle cx="302" cy="290" r="5" fill="#b794ff" /></g>
            <circle cx="210" cy="210" r="5" fill="#f3f0e8" />
            <text x="318" y="122" fill="#ff8a5c" fontSize="11" fontFamily="JetBrains Mono, monospace" fontWeight="600">CHASSEUR</text>
            <text x="58" y="306" fill="#84edff" fontSize="11" fontFamily="JetBrains Mono, monospace" fontWeight="600">CACHEUR</text>
            <text x="322" y="294" fill="#c9b3ff" fontSize="11" fontFamily="JetBrains Mono, monospace" fontWeight="600">GM</text>
          </svg>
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
            /* Separate, semantically-correct login form so password managers (Bitwarden, 1Password, Chrome, iCloud Keychain) detect and save credentials. */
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
