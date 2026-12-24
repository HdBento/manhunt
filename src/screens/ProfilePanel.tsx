import { useEffect, useRef, useState } from 'react';
import {
  Apple, Check, Download, Gamepad2, ImagePlus, Info, LogOut, Moon, Server, Smartphone, Save, Sun, Trash2, Vibrate, Volume2, WifiOff,
} from 'lucide-react';
import { Avatar, Modal, Toggle } from '../components/ui';
import { ServerSettingsModal } from './AuthScreen';
import { deleteAvatar, getServerUrl, isNativeApp, uploadAvatar } from '../lib/api';
import { AVATAR_ACCEPT, AVATAR_MAX_BYTES, isSupportedAvatarType } from '../lib/avatar';
import { AVATAR_COLORS, AVATAR_EMOJIS } from '../lib/types';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';
import { playPingSound, playTauntSound } from '../lib/sound';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function ProfilePanel() {
  const user = useAuth((s) => s.user);
  const stats = useAuth((s) => s.stats);
  const updateProfile = useAuth((s) => s.updateProfile);
  const setUser = useAuth((s) => s.setUser);
  const logout = useAuth((s) => s.logout);
  const prefs = usePrefs();
  const native = isNativeApp();

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [emoji, setEmoji] = useState(user?.emoji || '🎯');
  const [color, setColor] = useState(user?.color || '#ff5a1f');
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [serverOpen, setServerOpen] = useState(false);
  const [iosOpen, setIosOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  const isIOS = typeof navigator !== 'undefined' && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const standalone = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true);

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName);
    setEmail(user.email || '');
    setEmoji(user.emoji);
    setColor(user.color);
  }, [user]);

  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallEvent(e as BeforeInstallPromptEvent); setInstalled(false); };
    const onInstalled = () => { setInstalled(true); setInstallEvent(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const dirty = !!user && (displayName.trim() !== user.displayName || (email.trim().toLowerCase()) !== (user.email || '') || emoji !== user.emoji || color !== user.color);

  async function save() {
    if (!displayName.trim()) { toast('Le nom affiché ne peut pas être vide.', 'warning'); return; }
    setSaving(true);
    try {
      await updateProfile({ displayName: displayName.trim(), emoji, color, email: email.trim() });
      toast('Profil mis à jour.', 'success');
    } catch (err: any) { toast(err?.message || 'Enregistrement impossible.', 'danger'); }
    finally { setSaving(false); }
  }

  async function installPwa() {
    if (installEvent) {
      try {
        await installEvent.prompt();
        const choice = await installEvent.userChoice;
        if (choice.outcome === 'accepted') { setInstalled(true); setInstallEvent(null); }
      } catch { /* ignore */ }
      setInstallOpen(false);
    } else {
      setInstallOpen(true);
    }
  }

  async function onAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupportedAvatarType(file)) { toast('Format non pris en charge : choisis un PNG, un GIF (animé accepté), un JPEG ou un WebP.', 'warning'); return; }
    if (file.size > AVATAR_MAX_BYTES) { toast('Image trop lourde : 5 Mo maximum.', 'warning'); return; }
    setAvatarBusy(true);
    try {
      const updated = await uploadAvatar(file, file.name);
      setUser(updated);
      toast(file.type === 'image/gif' ? 'Photo de profil mise à jour (GIF animé conservé).' : 'Photo de profil mise à jour.', 'success');
    } catch (err: any) { toast(err?.message || 'Import de l’image impossible.', 'danger'); }
    finally { setAvatarBusy(false); }
  }

  async function removeAvatar() {
    setAvatarBusy(true);
    try {
      const updated = await deleteAvatar();
      setUser(updated);
      toast('Photo de profil retirée.', 'info');
    } catch (err: any) { toast(err?.message || 'Suppression impossible.', 'danger'); }
    finally { setAvatarBusy(false); }
  }

  const avatarSource = user?.avatarUrl ? 'uploaded' : user?.gravatarHash ? 'gravatar' : 'basic';

  function testSound(kind: 'ping' | 'taunt') {
    if (!prefs.sound) { toast('Active d’abord les sons.', 'info'); return; }
    if (kind === 'ping') playPingSound(); else playTauntSound('😂');
  }

  return (
    <div className="panel profile-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow accent">// Agent</span>
          <h2>Profil & réglages</h2>
          <p className="muted small mt-4">Ton identité de traque, tes préférences d’affichage et l’application mobile.</p>
        </div>
        <span className="pill violet"><Gamepad2 size={13} /> {stats?.gamesPlayed ?? 0} partie{(stats?.gamesPlayed ?? 0) > 1 ? 's' : ''} jouée{(stats?.gamesPlayed ?? 0) > 1 ? 's' : ''}</span>
      </div>

      <div className="profile-grid">
        <section className="card col gap-16">
          <div className="row gap-16">
            <Avatar emoji={emoji} color={color} size="xl" online showPresence avatarUrl={user?.avatarUrl} gravatarHash={user?.gravatarHash} />
            <div className="grow">
              <div className="eyebrow">// Identité</div>
              <h3 className="mt-4">{displayName || user?.displayName}</h3>
              <div className="small muted mono">@{user?.username}</div>
              <div className="row gap-6 wrap mt-8">
                <span className={`pill ${avatarSource === 'uploaded' ? 'cyan' : avatarSource === 'gravatar' ? 'lime' : ''}`}>
                  {avatarSource === 'uploaded' ? 'Photo importée' : avatarSource === 'gravatar' ? 'Gravatar auto' : 'Avatar de base'}
                </span>
                {avatarSource === 'basic' && <span className="tiny muted">Ajoute un e-mail ou importe une image</span>}
              </div>
            </div>
          </div>
          <div className="avatar-upload-box">
            <div className="row gap-8 wrap">
              <button type="button" className="btn btn-sm btn-outline-cyan" onClick={() => avatarInputRef.current?.click()} disabled={avatarBusy} data-testid="avatar-upload-btn">
                {avatarBusy ? <span className="spinner" /> : <ImagePlus size={15} />} {user?.avatarUrl ? 'Changer la photo' : 'Importer une photo'}
              </button>
              {user?.avatarUrl && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={removeAvatar} disabled={avatarBusy} data-testid="avatar-remove-btn"><Trash2 size={14} /> Retirer</button>
              )}
              <input ref={avatarInputRef} type="file" accept={AVATAR_ACCEPT} className="sr-only" onChange={onAvatarFile} data-testid="avatar-file-input" />
            </div>
            <div className="tiny muted mt-8">PNG, <strong>GIF animé</strong>, JPEG ou WebP · 5 Mo max. Priorité : photo importée → Gravatar (si ton e-mail en a un) → avatar de base.</div>
          </div>
          <div className="field">
            <label htmlFor="profile-display">Nom affiché</label>
            <input id="profile-display" className="input" name="nickname" autoComplete="nickname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={24} data-testid="profile-display-input" />
          </div>
          <div className="field">
            <label htmlFor="profile-email">E-mail <span className="faint">(optionnel · Gravatar)</span></label>
            <input id="profile-email" className="input" name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="toi@exemple.fr" maxLength={254} data-testid="profile-email-input" />
            <span className="field-hint">Jamais affiché aux autres joueurs. Si aucune photo n’est importée, ton avatar Gravatar est utilisé s’il existe ; sinon ton avatar de base (emoji + couleur).</span>
          </div>
          <div className="field">
            <label>Avatar</label>
            <div className="emoji-grid">
              {AVATAR_EMOJIS.map((e) => (
                <button type="button" key={e} className={`emoji-pick ${emoji === e ? 'on' : ''}`} onClick={() => setEmoji(e)} aria-label={`Avatar ${e}`} aria-pressed={emoji === e}>{e}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Couleur de signature</label>
            <div className="color-row">
              {AVATAR_COLORS.map((c) => (
                <button type="button" key={c} className={`color-pick ${color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`Couleur ${c}`} aria-pressed={color === c}>{color === c && <Check size={14} />}</button>
              ))}
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-cut" onClick={save} disabled={!dirty || saving} data-testid="profile-save">
            {saving ? <span className="spinner light" /> : <Save size={17} />} Enregistrer le profil
          </button>
        </section>

        <div className="col gap-16">
          <section className="card">
            <div className="eyebrow accent mb-8">// Affichage & sons</div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico">{prefs.theme === 'night' ? <Moon size={18} /> : <Sun size={18} />}</span>
                <div><div className="toggle-title">Mode nuit</div><div className="toggle-desc">Ambiance rouge sombre, carte tamisée, moins de lumière en pleine nuit.</div></div>
              </div>
              <Toggle checked={prefs.theme === 'night'} onChange={() => prefs.toggleTheme()} label="Mode nuit" />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico"><Volume2 size={18} /></span>
                <div><div className="toggle-title">Sons du jeu</div><div className="toggle-desc">Taunts, pings, alertes et battements de cœur.</div></div>
              </div>
              <div className="row gap-8">
                <button type="button" className="btn btn-sm btn-ghost hide-mobile" onClick={() => testSound('ping')}>Tester</button>
                <Toggle checked={prefs.sound} onChange={(v) => prefs.setPref('sound', v)} label="Sons du jeu" />
              </div>
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico"><Vibrate size={18} /></span>
                <div><div className="toggle-title">Vibrations</div><div className="toggle-desc">Battements de cœur et alertes en haptique (Android).</div></div>
              </div>
              <Toggle checked={prefs.haptics} onChange={(v) => { prefs.setPref('haptics', v); if (v) navigator.vibrate?.(40); }} label="Vibrations" />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico"><WifiOff size={18} /></span>
                <div><div className="toggle-title">Tracés sur la carte</div><div className="toggle-desc">Affiche les traces de parcours pendant la partie (et à la fin).</div></div>
              </div>
              <Toggle checked={prefs.showTrails} onChange={(v) => prefs.setPref('showTrails', v)} label="Tracés sur la carte" cyan />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico"><Info size={18} /></span>
                <div><div className="toggle-title">Caméra auto en urgence</div><div className="toggle-desc">Lors d’une pause danger, tente d’activer le flux vidéo vers le GM.</div></div>
              </div>
              <Toggle checked={prefs.autoStream} onChange={(v) => prefs.setPref('autoStream', v)} label="Caméra auto en urgence" />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-12">
                <span className="pref-ico"><Smartphone size={18} /></span>
                <div><div className="toggle-title">GPS simulé (démo)</div><div className="toggle-desc">Pour tester sans bouger : clique sur la carte en jeu pour déplacer ton personnage.</div></div>
              </div>
              <Toggle checked={prefs.simulator} onChange={(v) => prefs.setPref('simulator', v)} label="GPS simulé" />
            </div>
          </section>

          <section className="card">
            <div className="eyebrow accent mb-8">// Application</div>
            <div className="install-row">
              <div className="row gap-12 grow">
                <span className="pref-ico"><Download size={18} /></span>
                <div><strong className="small">Installer Manhunt</strong><div className="tiny muted">{native ? 'Application native installée.' : standalone || installed ? 'Application installée ✓' : 'Web app hors-ligne, Android APK et iOS.'}</div></div>
              </div>
              {!native && <button type="button" className="btn btn-sm btn-cyan" onClick={installPwa} disabled={standalone || installed}>{installed || standalone ? 'Installée' : 'Installer'}</button>}
            </div>
            <div className="divider" />
            <div className="col gap-8">
              <div className="row between">
                <div className="row gap-10"><span className="pref-ico"><Smartphone size={18} /></span><div><strong className="small">Android · APK</strong><div className="tiny muted">Signé, installable hors Play Store.</div></div></div>
                <a className="btn btn-sm btn-surface" href={`${getServerUrl()}/downloads/Manhunt-Android-v1.0.0.apk`} download><Download size={14} /> APK</a>
              </div>
              <div className="row between">
                <div className="row gap-10"><span className="pref-ico"><Apple size={18} /></span><div><strong className="small">iPhone · PWA ou sideload</strong><div className="tiny muted">Ajout à l’écran d’accueil ou IPA non signé + AltStore.</div></div></div>
                <button type="button" className="btn btn-sm btn-surface" onClick={() => setIosOpen(true)}><Info size={14} /> Guide</button>
              </div>
            </div>
            <div className="divider" />
            <div className="row between gap-12">
              <div className="row gap-10 grow" style={{ minWidth: 0 }}>
                <span className="pref-ico"><Server size={18} /></span>
                <div className="grow" style={{ minWidth: 0 }}><strong className="small">Serveur</strong><div className="tiny muted mono truncate">{getServerUrl() || 'Non configuré'}</div></div>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setServerOpen(true)}>Configurer</button>
            </div>
          </section>

          <section className="card tight row between">
            <div><strong className="small">Quitter la session</strong><div className="tiny muted">Tes données de jeu restent sur le serveur.</div></div>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { logout(); toast('À bientôt dans la traque.', 'info'); }} data-testid="logout-btn"><LogOut size={15} /> Déconnexion</button>
          </section>
        </div>
      </div>

      <ServerSettingsModal open={serverOpen} onClose={() => setServerOpen(false)} onChanged={() => { useAuth.getState().loadMe().catch(() => {}); }} />

      <Modal open={iosOpen} onClose={() => setIosOpen(false)} eyebrow="// iPhone" title="Installer sur iPhone" size="narrow" footer={<button type="button" className="btn btn-primary" onClick={() => setIosOpen(false)}>Compris</button>}>
        <div className="guide-steps">
          <div className="guide-step"><span className="mono cyan">01</span><div><strong>Le plus simple — PWA (recommandé)</strong><p>Ouvre l’adresse du serveur dans <strong>Safari</strong>, touche <strong>Partager</strong> puis <strong>« Sur l’écran d’accueil »</strong>. L’app fonctionne en plein écran, avec carte hors-ligne, caméra et notifications de partie.</p></div></div>
          <div className="guide-step"><span className="mono cyan">02</span><div><strong>Sideload sans compte développeur à 99 $</strong><p>Récupère l’IPA non signé <code>Manhunt-iOS-unsigned.ipa</code> (build GitHub Actions macOS ou Xcode), puis installe-le avec <strong>AltStore</strong> ou <strong>SideStore</strong> et ton identifiant Apple gratuit. À renouveler tous les 7 jours.</p></div></div>
          <div className="guide-step"><span className="mono cyan">03</span><div><strong>Depuis un Mac</strong><p>Ouvre <code>ios/App/App.xcodeproj</code>, choisis ton équipe personnelle (Apple ID gratuit) et lance l’app sur ton iPhone. L’identifiant de bundle doit être unique.</p></div></div>
          <p className="field-hint">Guide complet : <code>docs/NATIVE.md</code> dans le projet.</p>
        </div>
      </Modal>

      <Modal open={installOpen} onClose={() => setInstallOpen(false)} eyebrow="// Installation" title="Installer l’application" size="narrow" footer={<button type="button" className="btn btn-primary" onClick={() => setInstallOpen(false)}>Fermer</button>}>
        <div className="guide-steps">
          {isIOS ? (
            <div className="guide-step"><span className="mono cyan">iOS</span><div><strong>Safari → Partager → Sur l’écran d’accueil</strong><p>L’app s’ouvre ensuite en plein écran, comme une application native.</p></div></div>
          ) : (
            <>
              <div className="guide-step"><span className="mono cyan">01</span><div><strong>Chrome / Edge / Android</strong><p>Menu du navigateur → <strong>Installer l’application</strong> (ou l’icône d’installation dans la barre d’adresse).</p></div></div>
              <div className="guide-step"><span className="mono cyan">02</span><div><strong>APK Android</strong><p>Tu peux aussi télécharger l’APK signé depuis la section Application.</p></div></div>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
