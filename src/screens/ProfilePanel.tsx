import { useEffect, useRef, useState } from 'react';
import {
  Apple, Check, ChevronDown, ChevronUp, Download, Gamepad2, Heart, ImagePlus, Info, Layers, LogOut, Map as MapIcon,
  Mic, Moon, Play, RotateCcw, Save, Server, Smartphone, Sun, Trash2, Vibrate, Volume2, WifiOff,
} from 'lucide-react';
import { Avatar, Modal, RangeField, Segmented, Toggle } from '../components/ui';
import { ServerSettingsModal } from './AuthScreen';
import { deleteAvatar, getServerUrl, isNativeApp, uploadAvatar } from '../lib/api';
import { AVATAR_ACCEPT, AVATAR_MAX_BYTES, isSupportedAvatarType } from '../lib/avatar';
import {
  resolvePatternForEvent,
  supportsNativeHaptics,
  supportsWebVibration,
  testPattern,
  VIBRATION_EVENT_META,
  VIBRATION_PRESET_OPTIONS,
} from '../lib/haptics';
import {
  clearOfflineTiles,
  downloadOfflineArea,
  getOfflineCacheStats,
  type OfflineCacheStats,
  type OfflineDownloadProgress,
} from '../lib/offlineMap';
import { playPingSound } from '../lib/sound';
import { previewTtsCue } from '../lib/ttsClient';
import {
  AVATAR_COLORS,
  AVATAR_EMOJIS,
  type MapLabelMode,
  type MapTileStyle,
  type Theme,
  type TtsLang,
  type TtsVoiceGender,
  type VibrationEventKey,
  type VibrationIntensity,
  type VibrationPreset,
} from '../lib/types';
import { useAuth } from '../store/auth';
import { usePrefs } from '../store/prefs';
import { toast } from '../store/toast';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function PulseBarPreview({ patternMs, pulsing }: { patternMs: number[]; pulsing: boolean }) {
  const total = Math.max(1, patternMs.reduce((a, b) => a + b, 0));
  return (
    <div
      className={`vib-pulse-bar ${pulsing ? 'pulsing' : ''}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 3,
        height: 16,
        padding: '2px 6px',
        borderRadius: 8,
        background: 'var(--bg-deep)',
        border: '1px solid var(--line)',
        minWidth: 96,
        flex: '1 1 110px',
      }}
      aria-label={`Motif : ${patternMs.join(' / ')} ms`}
    >
      {patternMs.map((ms, idx) => {
        const isOn = idx % 2 === 0;
        const pct = Math.max(8, Math.round((ms / total) * 100));
        return (
          <span
            key={idx}
            style={{
              width: `${pct}%`,
              height: isOn ? 10 : 4,
              borderRadius: 3,
              background: isOn ? (pulsing ? 'var(--orange)' : 'var(--cyan)') : 'var(--line-strong)',
              opacity: isOn ? 1 : 0.45,
              transition: 'background 0.15s ease',
            }}
          />
        );
      })}
    </div>
  );
}

function CustomRhythmPad({
  patternMs,
  onSave,
}: {
  patternMs: number[];
  onSave: (next: number[]) => void;
}) {
  const [taps, setTaps] = useState<number[]>([]);
  const lastTapRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => () => { if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current); }, []);

  function recordTap() {
    const now = performance.now();
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    const nextTaps = lastTapRef.current == null || now - lastTapRef.current > 1200 ? [now] : [...taps, now].slice(0, 4);
    lastTapRef.current = now;
    setTaps(nextTaps);
    testPattern([45]);

    if (nextTaps.length >= 2) {
      const built: number[] = [];
      for (let i = 0; i < nextTaps.length; i++) {
        built.push(55);
        if (i < nextTaps.length - 1) {
          const gap = Math.max(30, Math.min(500, Math.round(nextTaps[i + 1] - nextTaps[i] - 55)));
          built.push(gap);
        }
      }
      onSave(built.slice(0, 8));
    } else {
      onSave([75]);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTaps([]);
      lastTapRef.current = null;
    }, 1500);
  }

  return (
    <div className="row gap-8 wrap mt-8" style={{ alignItems: 'center' }}>
      <button type="button" className="btn btn-sm btn-outline-cyan" onClick={recordTap} data-testid="vib-tap-pad">
        <Vibrate size={14} /> Taper le rythme ({taps.length}/4)
      </button>
      <span className="mono tiny muted">{patternMs.join(' · ')} ms</span>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setTaps([]); lastTapRef.current = null; onSave([60, 50, 110]); }}>
        Défaut
      </button>
    </div>
  );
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
  const [hapticsExpanded, setHapticsExpanded] = useState(true);
  const [pulsingKey, setPulsingKey] = useState<string | null>(null);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [offlineStats, setOfflineStats] = useState<OfflineCacheStats | null>(null);
  const [offlineProgress, setOfflineProgress] = useState<OfflineDownloadProgress | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    getOfflineCacheStats().then(setOfflineStats).catch(() => {});
    return () => { offlineAbortRef.current?.abort(); };
  }, []);

  const isIOS = typeof navigator !== 'undefined' && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
  const standalone = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true);
  const webVibSupported = supportsWebVibration();
  const nativeHapticsSupported = supportsNativeHaptics();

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

  function testAnnouncer() {
    if (!prefs.audio.sound || !prefs.audio.ttsEnabled) {
      toast('Active les sons et les annonces vocales pour tester.', 'info');
      return;
    }
    const lang: TtsLang = prefs.audio.ttsLang || 'fr';
    const gender: TtsVoiceGender = prefs.audio.ttsGender || 'female';
    const sampleText = lang === 'en'
      ? 'Hunt started! Hunters are now released.'
      : lang === 'zh'
        ? '追捕开始！猎人已出发！'
        : 'La chasse est ouverte ! Chasseurs, déployez-vous !';
    setTtsBusy(true);
    try {
      previewTtsCue('hunt_start', sampleText, lang, gender);
    } finally {
      window.setTimeout(() => setTtsBusy(false), 350);
    }
  }

  async function downloadOfflineNearMe() {
    offlineAbortRef.current?.abort();
    const ctrl = new AbortController();
    offlineAbortRef.current = ctrl;
    let centerLat = offlineStats?.savedAreas[0]?.centerLat ?? 48.8566;
    let centerLng = offlineStats?.savedAreas[0]?.centerLng ?? 2.3522;
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      await new Promise<void>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            centerLat = pos.coords.latitude;
            centerLng = pos.coords.longitude;
            resolve();
          },
          () => resolve(),
          { timeout: 3500, maximumAge: 60000 },
        );
      });
    }
    try {
      const res = await downloadOfflineArea({
        centerLat,
        centerLng,
        radiusMeters: 900,
        tileStyle: prefs.map.tileStyle,
        label: 'Ma position',
        signal: ctrl.signal,
        onProgress: setOfflineProgress,
      });
      const stats = await getOfflineCacheStats();
      setOfflineStats(stats);
      if (!res.cancelled) {
        toast(`Carte hors-ligne enregistrée (${res.done - res.failed} tuiles).`, 'success');
      }
    } catch (err: any) {
      toast(err?.message || 'Téléchargement hors-ligne impossible.', 'danger');
    } finally {
      if (offlineAbortRef.current === ctrl) offlineAbortRef.current = null;
      window.setTimeout(() => {
        setOfflineProgress((cur) => (cur?.stage === 'done' || cur?.stage === 'cancelled' ? null : cur));
      }, 2200);
    }
  }

  async function clearOfflineCache() {
    await clearOfflineTiles();
    setOfflineStats(await getOfflineCacheStats());
    toast('Cache de carte hors-ligne vidé.', 'info');
  }

  function runVibrationTest(eventKey: VibrationEventKey) {
    const pat = resolvePatternForEvent(eventKey, prefs.vibration.intensity === 'off' ? 'medium' : prefs.vibration.intensity);
    testPattern(pat);
    setPulsingKey(eventKey);
    window.setTimeout(() => setPulsingKey((cur) => (cur === eventKey ? null : cur)), 650);
  }

  const avatarSource = user?.avatarUrl ? 'uploaded' : user?.gravatarHash ? 'gravatar' : 'basic';
  const normalizedMapStyle: 'google_light' | 'google_night' | 'google_hybrid' =
    prefs.map.tileStyle === 'google_light' || prefs.map.tileStyle === 'esri_light'
      ? 'google_light'
      : prefs.map.tileStyle === 'google_satellite' || prefs.map.tileStyle === 'google_hybrid'
        ? 'google_hybrid'
        : 'google_night';

  return (
    <div className="panel profile-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow accent">// Agent</span>
          <h2>Profil & réglages</h2>
          <p className="muted small mt-4">Ton identité de traque, thèmes Clair/Sombre, carte Google, voix Speechify et vibrations sur mesure.</p>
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
            <div className="tiny muted mt-8">PNG, <strong>GIF animé</strong>, JPEG ou WebP · 5 Mo max. Priorité : photo importée → Gravatar → avatar de base.</div>
          </div>
          <div className="field">
            <label htmlFor="profile-display">Nom affiché</label>
            <input id="profile-display" className="input" name="nickname" autoComplete="nickname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={24} data-testid="profile-display-input" />
          </div>
          <div className="field">
            <label htmlFor="profile-email">E-mail <span className="faint">(optionnel · Gravatar)</span></label>
            <input id="profile-email" className="input" name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="toi@exemple.fr" maxLength={254} data-testid="profile-email-input" />
            <span className="field-hint">Jamais affiché aux autres joueurs.</span>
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
          {/* 1. Themes & Appearance */}
          <section className="card col gap-12">
            <div className="eyebrow accent">// Apparence & thème</div>
            <div className="field" data-testid="theme-selector">
              <label>Mode visuel</label>
              <Segmented<Theme>
                options={[
                  { value: 'dark', label: 'Sombre', icon: <Moon size={14} /> },
                  { value: 'light', label: 'Clair', icon: <Sun size={14} /> },
                  { value: 'night', label: 'Nuit furtive' },
                ]}
                value={prefs.theme}
                onChange={(t) => prefs.setTheme(t)}
                tone="orange"
                ariaLabel="Sélection du thème"
              />
            </div>
            <div className="toggle-row">
              <div className="toggle-text">
                <div className="toggle-title">Suivre le thème système</div>
                <div className="toggle-desc">Bascule automatiquement Clair / Sombre selon les réglages de ton appareil.</div>
              </div>
              <Toggle checked={prefs.followSystemTheme} onChange={(v) => prefs.setFollowSystemTheme(v)} label="Suivre le thème système" cyan />
            </div>
          </section>

          {/* 2. Map Preferences */}
          <section className="card col gap-12">
            <div className="eyebrow accent">// Carte & lisibilité</div>
            <div className="field" data-testid="map-style-selector">
              <label>Style de carte par défaut</label>
              <Segmented<'google_light' | 'google_night' | 'google_hybrid'>
                options={[
                  { value: 'google_light', label: 'Google Clair', icon: <Sun size={13} /> },
                  { value: 'google_night', label: 'Google Nuit', icon: <Moon size={13} /> },
                  { value: 'google_hybrid', label: 'Satellite', icon: <Layers size={13} /> },
                ]}
                value={normalizedMapStyle}
                onChange={(s: MapTileStyle) => prefs.setMapTileStyle(s)}
                tone="cyan"
                ariaLabel="Style de carte"
              />
              <span className="field-hint">Bascule automatiquement vers Esri si les tuiles Google sont indisponibles.</span>
            </div>
            <div className="field">
              <label>Étiquettes sur la carte</label>
              <Segmented<MapLabelMode>
                options={[
                  { value: 'smart', label: 'Auto (anti-chevauchement)' },
                  { value: 'all', label: 'Toutes' },
                  { value: 'compact', label: 'Icônes' },
                ]}
                value={prefs.map.labelMode}
                onChange={(m) => prefs.setMapPref('labelMode', m)}
                ariaLabel="Densité des étiquettes carte"
              />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><MapIcon size={17} /></span>
                <div><div className="toggle-title">Adapter la carte au thème</div><div className="toggle-desc">Passe en Google Clair en mode clair et Google Nuit en mode sombre (conserve Satellite).</div></div>
              </div>
              <Toggle checked={prefs.map.autoFollowTheme} onChange={(v) => prefs.setMapPref('autoFollowTheme', v)} label="Adapter la carte au thème" cyan />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><Layers size={17} /></span>
                <div><div className="toggle-title">Carte 3D (bâtiments & relief)</div><div className="toggle-desc">Affiche les bâtiments extrudés en 3D et l’inclinaison tactique.</div></div>
              </div>
              <Toggle checked={prefs.map.enable3D} onChange={(v) => prefs.setMapPref('enable3D', v)} label="Carte 3D" cyan />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><WifiOff size={17} /></span>
                <div><div className="toggle-title">Tracés & zoom fluide (LOD)</div><div className="toggle-desc">Affiche les parcours et adapte les marqueurs quand tu dézoomes.</div></div>
              </div>
              <div className="row gap-8">
                <Toggle checked={prefs.map.showTrails} onChange={(v) => prefs.setMapPref('showTrails', v)} label="Tracés sur la carte" cyan />
                <Toggle checked={prefs.map.smoothZoomLod} onChange={(v) => prefs.setMapPref('smoothZoomLod', v)} label="Zoom fluide LOD" />
              </div>
            </div>

            <div className="divider" />
            <div className="col gap-8" data-testid="profile-offline-map">
              <div className="row between gap-8 wrap">
                <div>
                  <strong className="small">Carte hors-ligne</strong>
                  <div className="tiny muted mono">
                    {offlineStats
                      ? `${offlineStats.cachedTileCount} tuiles en cache · ${offlineStats.estimatedMb} Mo`
                      : 'Inspection du cache…'}
                  </div>
                </div>
                <div className="row gap-6">
                  {offlineProgress && (offlineProgress.stage === 'resolving' || offlineProgress.stage === 'downloading') ? (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => offlineAbortRef.current?.abort()}>
                      Annuler ({offlineProgress.pct}%)
                    </button>
                  ) : (
                    <button type="button" className="btn btn-sm btn-outline-cyan" onClick={downloadOfflineNearMe} data-testid="profile-offline-download">
                      <Download size={13} /> Pré-charger ma zone
                    </button>
                  )}
                  {(offlineStats?.cachedTileCount ?? 0) > 0 && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={clearOfflineCache} data-testid="profile-offline-clear">
                      <Trash2 size={13} /> Vider
                    </button>
                  )}
                </div>
              </div>
              {offlineProgress && (
                <div className="offline-progress-track">
                  <div className="offline-progress-fill" style={{ width: `${offlineProgress.pct}%` }} />
                </div>
              )}
            </div>
          </section>

          {/* 3. Speechify Voice Lines & Audio */}
          <section className="card col gap-12">
            <div className="row between gap-8">
              <div className="eyebrow accent">// Voix Speechify & audio</div>
              <div className="row gap-6">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => playPingSound()}>Tester son</button>
                <button type="button" className="btn btn-sm btn-outline-cyan" onClick={testAnnouncer} disabled={ttsBusy} data-testid="test-tts-btn">
                  {ttsBusy ? <span className="spinner" /> : <Mic size={14} />} Tester l’annonceur
                </button>
              </div>
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><Volume2 size={17} /></span>
                <div><div className="toggle-title">Sons du jeu</div><div className="toggle-desc">Taunts, pings, coffres, boosts et alertes.</div></div>
              </div>
              <Toggle checked={prefs.audio.sound} onChange={(v) => prefs.setAudioPref('sound', v)} label="Sons du jeu" />
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><Mic size={17} /></span>
                <div><div className="toggle-title">Annonces vocales (Speechify)</div><div className="toggle-desc">Décompte, réduction de zone, captures, boosts et annonces GM parlées.</div></div>
              </div>
              <Toggle checked={prefs.audio.ttsEnabled} onChange={(v) => prefs.setAudioPref('ttsEnabled', v)} label="Annonces vocales Speechify" cyan />
            </div>
            {prefs.audio.ttsEnabled && (
              <>
                <div className="field" data-testid="tts-lang-selector">
                  <label>Langue de l’annonceur</label>
                  <Segmented<TtsLang>
                    size="sm"
                    options={[
                      { value: 'fr', label: 'Français' },
                      { value: 'en', label: 'English' },
                      { value: 'zh', label: '中文' },
                    ]}
                    value={prefs.audio.ttsLang || 'fr'}
                    onChange={(l) => prefs.setAudioPref('ttsLang', l)}
                    tone="cyan"
                    ariaLabel="Langue TTS"
                  />
                </div>
                <div className="field" data-testid="tts-gender-selector">
                  <label>Voix de l’annonceur</label>
                  <Segmented<TtsVoiceGender>
                    size="sm"
                    options={[
                      { value: 'female', label: 'Voix féminine (Geffen)' },
                      { value: 'male', label: 'Voix masculine (Wyatt)' },
                    ]}
                    value={prefs.audio.ttsGender || 'female'}
                    onChange={(g) => prefs.setAudioPref('ttsGender', g)}
                    tone="violet"
                    ariaLabel="Voix TTS"
                  />
                </div>
              </>
            )}
            <RangeField
              label="Volume annonces vocales"
              value={Math.round(prefs.audio.ttsVolume * 100)}
              min={0}
              max={100}
              step={5}
              unit="%"
              tone="cyan"
              disabled={!prefs.audio.sound || !prefs.audio.ttsEnabled}
              onChange={(v) => prefs.setAudioPref('ttsVolume', v / 100)}
            />
            <RangeField
              label="Volume effets sonores"
              value={Math.round(prefs.audio.sfxVolume * 100)}
              min={0}
              max={100}
              step={5}
              unit="%"
              disabled={!prefs.audio.sound}
              onChange={(v) => prefs.setAudioPref('sfxVolume', v / 100)}
            />
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><Heart size={17} /></span>
                <div><div className="toggle-title">Audio battement de cœur</div><div className="toggle-desc">Battements réalistes progressifs quand un chasseur approche (coupé sous Fantôme).</div></div>
              </div>
              <Toggle checked={prefs.audio.heartbeatSound} onChange={(v) => prefs.setAudioPref('heartbeatSound', v)} label="Audio battement de cœur" />
            </div>
          </section>

          {/* 4. Custom Vibrations & Haptics */}
          <section className="card col gap-12" data-testid="haptics-settings">
            <div className="row between gap-8">
              <div className="eyebrow accent">// Vibrations & haptique</div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { prefs.resetVibrations(); toast('Motifs de vibration réinitialisés.', 'info'); }}>
                <RotateCcw size={13} /> Défaut
              </button>
            </div>
            <div className="toggle-row">
              <div className="toggle-text row gap-10">
                <span className="pref-ico"><Vibrate size={17} /></span>
                <div><div className="toggle-title">Vibrations actives</div><div className="toggle-desc">Alertes tactiles personnalisables par événement.</div></div>
              </div>
              <Toggle checked={prefs.vibration.master} onChange={(v) => { prefs.setVibrationMaster(v); if (v) testPattern([40]); }} label="Vibrations actives" />
            </div>
            <div className="field">
              <label>Intensité globale</label>
              <Segmented<VibrationIntensity>
                size="sm"
                options={[
                  { value: 'off', label: 'Off' },
                  { value: 'light', label: 'Discret' },
                  { value: 'medium', label: 'Standard' },
                  { value: 'strong', label: 'Fort' },
                ]}
                value={prefs.vibration.intensity}
                onChange={(i) => { prefs.setVibrationIntensity(i); if (i !== 'off') testPattern([45, 45, 45], i); }}
                tone="orange"
                ariaLabel="Intensité des vibrations"
              />
            </div>

            {!webVibSupported && !nativeHapticsSupported && (
              <div className="card tight row gap-8" style={{ background: 'var(--amber-soft)', borderColor: 'rgba(255, 200, 61, 0.35)' }}>
                <Info size={15} className="amber" />
                <span className="tiny">Sur Safari / iOS Web, les vibrations navigateur sont bloquées par Apple : l’aperçu visuel reste actif, ainsi que les sons et l’app native.</span>
              </div>
            )}

            <button
              type="button"
              className="row between btn btn-sm btn-surface"
              onClick={() => setHapticsExpanded((v) => !v)}
              aria-expanded={hapticsExpanded}
            >
              <span>Personnaliser par événement ({VIBRATION_EVENT_META.length})</span>
              {hapticsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {hapticsExpanded && (
              <div className="col gap-10">
                {VIBRATION_EVENT_META.map((meta) => {
                  const ev = prefs.vibration.events[meta.key];
                  const resolvedPattern = resolvePatternForEvent(meta.key, prefs.vibration.intensity === 'off' ? 'medium' : prefs.vibration.intensity);
                  return (
                    <div key={meta.key} className="card tight col gap-8" style={{ background: 'var(--bg-deep)' }} data-testid={`vib-event-${meta.key}`}>
                      <div className="row between gap-8">
                        <div className="grow">
                          <strong className="small">{meta.label}</strong>
                          <div className="tiny muted">{meta.description}</div>
                        </div>
                        <Toggle
                          checked={ev.enabled}
                          onChange={(v) => prefs.setVibrationEvent(meta.key, { enabled: v })}
                          label={`Vibration ${meta.label}`}
                          cyan
                        />
                      </div>
                      {ev.enabled && (
                        <>
                          <div className="row gap-6 wrap">
                            {VIBRATION_PRESET_OPTIONS.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                className={`pill ${ev.preset === opt.id ? 'orange' : ''}`}
                                style={{ cursor: 'pointer', padding: '4px 9px', fontSize: '0.72rem' }}
                                onClick={() => {
                                  prefs.setVibrationEvent(meta.key, { preset: opt.id as VibrationPreset });
                                  testPattern(opt.id === 'custom' ? (ev.customPatternMs || opt.previewMs) : opt.previewMs);
                                }}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                          <div className="row gap-8 wrap" style={{ alignItems: 'center' }}>
                            <PulseBarPreview patternMs={resolvedPattern} pulsing={pulsingKey === meta.key} />
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => runVibrationTest(meta.key)}>
                              <Play size={13} /> Tester
                            </button>
                          </div>
                          {ev.preset === 'custom' && (
                            <CustomRhythmPad
                              patternMs={ev.customPatternMs?.length ? ev.customPatternMs : [60, 50, 110]}
                              onSave={(pat) => prefs.setVibrationEvent(meta.key, { customPatternMs: pat })}
                            />
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 5. Other Gameplay Prefs */}
          <section className="card">
            <div className="eyebrow accent mb-8">// Options de terrain</div>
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

          {/* 6. App Install & Server */}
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
                <a className="btn btn-sm btn-surface" href={`${getServerUrl()}/downloads/Manhunt-Android-v2.0.0.apk`} download><Download size={14} /> APK</a>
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
          <div className="guide-step"><span className="mono cyan">01</span><div><strong>Le plus simple — PWA (recommandé)</strong><p>Ouvre l’adresse du serveur dans <strong>Safari</strong>, touche <strong>Partager</strong> puis <strong>« Sur l’écran d’accueil »</strong>.</p></div></div>
          <div className="guide-step"><span className="mono cyan">02</span><div><strong>Sideload sans compte développeur</strong><p>Installe <code>Manhunt-iOS-unsigned.ipa</code> via <strong>AltStore</strong> ou <strong>SideStore</strong>.</p></div></div>
        </div>
      </Modal>

      <Modal open={installOpen} onClose={() => setInstallOpen(false)} eyebrow="// Installation" title="Installer l’application" size="narrow" footer={<button type="button" className="btn btn-primary" onClick={() => setInstallOpen(false)}>Compris</button>}>
        <div className="guide-steps">
          {isIOS ? (
            <div className="guide-step"><span className="mono cyan">iOS</span><div><strong>Safari → Partager → Sur l’écran d’accueil</strong><p>L’app s’ouvre en plein écran, comme une application native.</p></div></div>
          ) : (
            <div className="guide-step"><span className="mono cyan">01</span><div><strong>Chrome / Edge / Android</strong><p>Menu du navigateur → <strong>Installer l’application</strong> ou télécharge l’APK Android.</p></div></div>
          )}
        </div>
      </Modal>
    </div>
  );
}
