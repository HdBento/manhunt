import { Crosshair, Flag, MapPin, Navigation, Shield, Timer, Zap } from 'lucide-react';
import { RangeField, Segmented, Toggle } from '../components/ui';
import type { PickMode } from '../components/MapView';
import type { GameSettings, GeoFix } from '../lib/types';
import { formatCoords } from '../lib/format';

interface SettingsFormProps {
  settings: GameSettings;
  onChange: (patch: Record<string, unknown>) => void;
  myFix?: GeoFix | null;
  pickMode?: PickMode;
  setPickMode?: (mode: PickMode) => void;
  readOnly?: boolean;
  myId?: string;
}

export function SettingsForm({ settings: s, onChange, myFix, pickMode, setPickMode, readOnly = false, myId }: SettingsFormProps) {
  const setNum = (key: string, value: number) => { if (!readOnly) onChange({ [key]: value }); };
  const setBool = (key: string, value: boolean) => { if (!readOnly) onChange({ [key]: value }); };
  const setArea = (patch: Partial<GameSettings['playArea']>) => { if (!readOnly) onChange({ playArea: { ...s.playArea, ...patch } }); };
  const setHub = (lat: number, lng: number, label?: string) => { if (!readOnly) onChange({ hub: { lat, lng, label: label || s.hub.label || 'Hub de départ' } }); };
  const setMeeting = (lat: number, lng: number) => { if (!readOnly) onChange({ meetingPoint: { lat, lng, label: 'Point de rassemblement' } }); };

  function centerAllOnMe() {
    if (!myFix || readOnly) return;
    const label = 'Hub de départ';
    onChange({
      playArea: { ...s.playArea, centerLat: myFix.lat, centerLng: myFix.lng },
      hub: { lat: myFix.lat, lng: myFix.lng, label },
      meetingPoint: { lat: myFix.lat, lng: myFix.lng, label: 'Point de rassemblement' },
      referenceAltitudeMeters: myFix.altitude != null ? Math.round(myFix.altitude) : s.referenceAltitudeMeters,
    });
  }
  function hubOnMe() {
    if (!myFix || readOnly) return;
    onChange({
      hub: { lat: myFix.lat, lng: myFix.lng, label: s.hub.label || 'Hub de départ' },
      referenceAltitudeMeters: myFix.altitude != null ? Math.round(myFix.altitude) : s.referenceAltitudeMeters,
    });
  }
  function meetingAtHub() {
    if (readOnly) return;
    onChange({ meetingPoint: { lat: s.hub.lat, lng: s.hub.lng, label: 'Point de rassemblement' } });
  }
  const togglePick = (mode: 'hub' | 'meeting') => {
    if (readOnly || !setPickMode) return;
    setPickMode(pickMode === mode ? null : mode);
  };

  return (
    <div className={`settings-form ${readOnly ? 'read-only' : ''}`}>
      {pickMode && pickMode !== 'sim' && (
        <div className="pick-banner">
          <Crosshair size={16} />
          <span>{pickMode === 'hub' ? 'Clique sur la carte pour placer le hub de départ.' : 'Clique sur la carte pour placer le point de rassemblement.'}</span>
          <button type="button" className="btn btn-sm btn-surface" onClick={() => setPickMode?.(null)}>Annuler</button>
        </div>
      )}

      <section className="settings-section">
        <div className="settings-head"><span className="settings-ico"><Crosshair size={17} /></span><div><h4>Pings</h4><p>Ce que les chasseurs voient de chaque cacheur.</p></div></div>
        <Segmented
          options={[{ value: 'imprecise', label: 'Imprécis · zone' }, { value: 'precise', label: 'Précis · point exact' }]}
          value={s.pingMode}
          onChange={(v) => { if (!readOnly) onChange({ pingMode: v }); }}
          tone="orange"
          ariaLabel="Mode de ping"
        />
        <p className="field-hint">{s.pingMode === 'precise' ? 'Chaque ping révèle la position exacte du cacheur.' : 'Chaque ping révèle une zone floue : le cacheur reste quelque part dans le cercle.'}</p>
        <RangeField label="Fréquence des pings" value={s.pingIntervalSec} min={10} max={180} step={5} unit="s" onChange={(v) => setNum('pingIntervalSec', v)} disabled={readOnly} testId="range-ping-interval" hint="Délai entre deux pings automatiques de chaque cacheur." />
        <RangeField label="Rayon du ping imprécis" value={s.pingRadiusMeters} min={20} max={500} step={10} unit="m" onChange={(v) => setNum('pingRadiusMeters', v)} disabled={readOnly || s.pingMode === 'precise'} testId="range-ping-radius" tone="cyan" hint={s.pingMode === 'precise' ? 'Inactif en mode précis.' : 'Plus le rayon est petit, plus le ping est précis.'} />
      </section>

      <section className="settings-section">
        <div className="settings-head"><span className="settings-ico"><MapPin size={17} /></span><div><h4>Zone de jeu & points</h4><p>Périmètre autorisé, hub de départ et point de rassemblement.</p></div></div>
        <div className="zone-facts">
          <div><span className="eyebrow">Hub</span><span className="mono tiny">{formatCoords(s.hub.lat, s.hub.lng)}</span></div>
          <div><span className="eyebrow">Rassemblement</span><span className="mono tiny">{s.meetingPoint ? formatCoords(s.meetingPoint.lat, s.meetingPoint.lng) : '= hub'}</span></div>
        </div>
        <RangeField label="Périmètre de jeu (rayon)" value={s.playArea.radiusMeters} min={100} max={5000} step={50} unit="m" onChange={(v) => setArea({ radiusMeters: v })} disabled={readOnly} testId="range-play-area" hint="Toute sortie de zone est signalée au GM." />
        <div className="btn-grid">
          <button type="button" className="btn btn-sm btn-outline-cyan" onClick={centerAllOnMe} disabled={readOnly || !myFix}><Navigation size={14} /> Tout centrer sur moi</button>
          <button type="button" className="btn btn-sm btn-surface" onClick={hubOnMe} disabled={readOnly || !myFix}><Flag size={14} /> Hub = ma position</button>
          <button type="button" className={`btn btn-sm ${pickMode === 'hub' ? 'btn-primary' : 'btn-surface'}`} onClick={() => togglePick('hub')} disabled={readOnly || !setPickMode}><MapPin size={14} /> Placer le hub sur la carte</button>
          <button type="button" className={`btn btn-sm ${pickMode === 'meeting' ? 'btn-primary' : 'btn-surface'}`} onClick={() => togglePick('meeting')} disabled={readOnly || !setPickMode}><Flag size={14} /> Placer le rassemblement</button>
          <button type="button" className="btn btn-sm btn-surface" onClick={meetingAtHub} disabled={readOnly}>Rassemblement = hub</button>
        </div>
        {!myFix && <p className="field-hint">Active la localisation (ou le GPS simulé) pour centrer la zone sur toi, ou utilise les boutons « Placer sur la carte ».</p>}
      </section>

      <section className="settings-section">
        <div className="settings-head"><span className="settings-ico"><Timer size={17} /></span><div><h4>Chasse & règles</h4><p>Rythme de la manche et pouvoirs du GM.</p></div></div>
        <RangeField label="Temps de cachette" value={s.hideDurationSec} min={0} max={600} step={15} unit="s" onChange={(v) => setNum('hideDurationSec', v)} disabled={readOnly} testId="range-hide-duration" hint="0 s = les chasseurs partent immédiatement." />
        <RangeField label="Distance de tag" value={s.tagRadiusMeters} min={3} max={30} step={1} unit="m" onChange={(v) => setNum('tagRadiusMeters', v)} disabled={readOnly} testId="range-tag-radius" hint="Distance maximale vérifiée par le serveur pour toucher un cacheur." />
        <RangeField label="Limite de temps" value={s.timeLimitMin} min={0} max={180} step={15} format={(v) => v === 0 ? 'Illimité' : `${v} min`} onChange={(v) => setNum('timeLimitMin', v)} disabled={readOnly} testId="range-time-limit" hint="À l’expiration, les cacheurs gagnent. 0 = pas de limite." />
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Un cacheur peut devenir GM</div><div className="toggle-desc">1 seul GM par partie. Le cacheur qui prend le rôle quitte son équipe.</div></div><Toggle checked={s.allowHiderGm} onChange={(v) => setBool('allowHiderGm', v)} disabled={readOnly} label="Un cacheur peut devenir GM" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Caméra d’urgence</div><div className="toggle-desc">En cas de danger, demande un flux vidéo aux joueurs vers le GM.</div></div><Toggle checked={s.emergencyVideo} onChange={(v) => setBool('emergencyVideo', v)} disabled={readOnly} label="Caméra d’urgence" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Tags activés</div><div className="toggle-desc">Les chasseurs peuvent convertir les cacheurs au contact.</div></div><Toggle checked={s.seekerTaggingEnabled} onChange={(v) => setBool('seekerTaggingEnabled', v)} disabled={readOnly} label="Tags activés" /></div>
      </section>

      <section className="settings-section">
        <div className="settings-head"><span className="settings-ico"><Shield size={17} /></span><div><h4>Règles anti-triche</h4><p>Anti-camping, anti-boucles et limite de hauteur.</p></div></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Anti-camping</div><div className="toggle-desc">Immobile trop longtemps = position révélée précisément.</div></div><Toggle checked={s.noCamping} onChange={(v) => setBool('noCamping', v)} disabled={readOnly} label="Anti-camping" /></div>
        {s.noCamping && (
          <div className="sub-ranges">
            <RangeField label="Tolérance d’immobilité" value={s.campingSeconds} min={30} max={600} step={15} unit="s" onChange={(v) => setNum('campingSeconds', v)} disabled={readOnly} testId="range-camping-seconds" />
            <RangeField label="Rayon d’immobilité" value={s.campingRadiusMeters} min={5} max={50} step={5} unit="m" onChange={(v) => setNum('campingRadiusMeters', v)} disabled={readOnly} />
          </div>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Ping rétréci si on tourne en rond</div><div className="toggle-desc">Détecte les boucles : le rayon du prochain ping diminue.</div></div><Toggle checked={s.loopShrink} onChange={(v) => setBool('loopShrink', v)} disabled={readOnly} label="Ping rétréci en boucle" cyan /></div>
        {s.loopShrink && (
          <div className="sub-ranges">
            <RangeField label="Fenêtre d’analyse" value={s.loopWindowSec} min={20} max={180} step={10} unit="s" onChange={(v) => setNum('loopWindowSec', v)} disabled={readOnly} />
            <RangeField label="Rayon de boucle" value={s.loopRadiusMeters} min={10} max={100} step={5} unit="m" onChange={(v) => setNum('loopRadiusMeters', v)} disabled={readOnly} />
          </div>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Interdiction de se cacher en hauteur</div><div className="toggle-desc">L’altitude GPS au-dessus du hub est contrôlée.</div></div><Toggle checked={s.heightLimitEnabled} onChange={(v) => setBool('heightLimitEnabled', v)} disabled={readOnly} label="Limite de hauteur" cyan /></div>
        {s.heightLimitEnabled && (
          <div className="sub-ranges">
            <RangeField label="Hauteur max au-dessus du hub" value={s.maxHeightMeters} min={0} max={30} step={1} unit="m" onChange={(v) => setNum('maxHeightMeters', v)} disabled={readOnly} testId="range-max-height" hint="Nécessite une altitude GPS valide (souvent indisponible en intérieur)." />
            <div className="field">
              <label htmlFor="ref-alt">Altitude de référence (hub) en m</label>
              <input id="ref-alt" className="input" type="number" value={Math.round(s.referenceAltitudeMeters)} disabled={readOnly} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setNum('referenceAltitudeMeters', v); }} step={1} />
              <span className="field-hint">Renseignée automatiquement quand tu utilises ta position comme hub.</span>
            </div>
          </div>
        )}
      </section>

      <section className="settings-section">
        <div className="settings-head"><span className="settings-ico"><Zap size={17} /></span><div><h4>Boosts & rythme</h4><p>Bonus qui apparaissent dans le périmètre de jeu.</p></div></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Boosts activés</div><div className="toggle-desc">Cacheurs : 👻 Fantôme, 🎭 Leurre · Chasseurs : 📡 Radar, 🎯 Verrou. Ramassage au contact (12 m).</div></div><Toggle checked={s.boostsEnabled} onChange={(v) => setBool('boostsEnabled', v)} disabled={readOnly} label="Boosts activés" /></div>
        {s.boostsEnabled && (
          <div className="sub-ranges">
            <RangeField label="Intervalle d’apparition" value={s.boostIntervalSec} min={15} max={180} step={5} unit="s" onChange={(v) => setNum('boostIntervalSec', v)} disabled={readOnly} />
            <RangeField label="Durée avant disparition" value={s.boostTtlSec} min={30} max={300} step={15} unit="s" onChange={(v) => setNum('boostTtlSec', v)} disabled={readOnly} />
            <RangeField label="Boosts actifs max" value={s.maxBoosts} min={1} max={12} step={1} onChange={(v) => setNum('maxBoosts', v)} disabled={readOnly} />
          </div>
        )}
        <RangeField label="Battement de cœur (distance chasseur)" value={s.heartbeatMeters} min={10} max={100} step={5} unit="m" onChange={(v) => setNum('heartbeatMeters', v)} disabled={readOnly} hint="Les cacheurs ressentent un battement quand un chasseur entre dans ce rayon." />
        <RangeField label="Fenêtre de contestation d’un tag" value={s.contestWindowSec} min={5} max={90} step={5} unit="s" onChange={(v) => setNum('contestWindowSec', v)} disabled={readOnly} hint="Temps laissé au joueur touché pour accepter ou contester." />
        <RangeField label="Rayon du ping après boucle" value={Math.round(s.pingRadiusMeters * 0.65)} min={10} max={1000} disabled format={() => `${Math.round(s.pingRadiusMeters * 0.65)} m (-35%)`} onChange={() => {}} hint="Chaque boucle détectée multiplie le rayon par 0,65 (minimum 10 m)." />
      </section>
      {readOnly && <p className="field-hint">Seul le GM (ou l’hôte sans GM) peut modifier ces réglages.</p>}
      {myId && <span className="sr-only">Réglages de la partie pour {myId}</span>}
    </div>
  );
}
