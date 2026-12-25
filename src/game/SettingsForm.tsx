import { useState } from 'react';
import {
  ChevronDown, ChevronUp, Coins, Crosshair, Flag, Heart, MapPin, Navigation,
  Radar, RotateCcw, ShoppingBag, Shrink, Timer, Users, Volume2, Zap,
} from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { RangeField, Segmented, Toggle } from '../components/ui';
import { formatCoords } from '../lib/format';
import { buildSettingsForPreset, GAME_PRESETS, SHOP_BOOST_DEFAULTS } from '../lib/presets';
import type {
  CaptureMode,
  GameSettings,
  GeoFix,
  PickMode,
  PresetId,
  SeparationPenaltyMode,
  ShopBoostKind,
  ShopBoostOverride,
  ShopPresetId,
  TtsLang,
  TtsVoiceGender,
  ZoneOutsidePenaltyMode,
} from '../lib/types';

interface SettingsFormProps {
  settings: GameSettings;
  onChange: (patch: Record<string, unknown>) => void;
  onApplyPreset?: (presetId: PresetId) => void;
  myFix?: GeoFix | null;
  pickMode?: PickMode;
  setPickMode?: (mode: PickMode) => void;
  readOnly?: boolean;
  myId?: string;
}

type SectionKey = 'start' | 'zone' | 'economy' | 'shop' | 'squads' | 'radar' | 'roles';

const SHOP_PRESET_BUTTONS: { id: ShopPresetId; label: string; patch: Partial<GameSettings> }[] = [
  {
    id: 'full',
    label: 'Complet',
    patch: { shopOpen: true, shopPriceMultiplier: 1, boostPrices: {}, shopConfig: {} },
  },
  {
    id: 'stealth_only',
    label: 'Furtif',
    patch: {
      shopOpen: true,
      shopPriceMultiplier: 1,
      shopConfig: {
        ghost: { enabled: true },
        decoy: { enabled: true },
        smoke_veil: { enabled: true },
        coin_surge: { enabled: true },
        shield: { enabled: false },
        jammer: { enabled: false },
        tracker: { enabled: false },
        sonar_pulse: { enabled: false },
        tag_reach: { enabled: false },
      },
    },
  },
  {
    id: 'no_tracker',
    label: 'Sans Traqueur',
    patch: {
      shopOpen: true,
      shopConfig: {
        ghost: { enabled: true },
        shield: { enabled: true },
        decoy: { enabled: true },
        jammer: { enabled: true },
        smoke_veil: { enabled: true },
        tracker: { enabled: false },
        sonar_pulse: { enabled: true },
        tag_reach: { enabled: true },
        coin_surge: { enabled: true },
      },
    },
  },
  {
    id: 'flash_sale',
    label: 'Solde −50%',
    patch: { shopOpen: true, shopPriceMultiplier: 0.5, boostPrices: {} },
  },
  {
    id: 'hardcore',
    label: 'Hardcore',
    patch: {
      shopOpen: true,
      shopPriceMultiplier: 1.5,
      boostPrices: {},
      shopConfig: {
        ghost: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
        shield: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
        decoy: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
        jammer: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
        smoke_veil: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
        tracker: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
        sonar_pulse: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
        tag_reach: { enabled: true, maxPerPlayer: 1, globalStock: 2 },
        coin_surge: { enabled: true, maxPerPlayer: 1, globalStock: 3 },
      },
    },
  },
];

function formatSecOrMin(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${m} min` : `${m}m ${rem}s`;
}

function SettingsAccordion({
  id,
  open,
  onToggle,
  icon,
  title,
  summary,
  children,
}: {
  id: SectionKey;
  open: boolean;
  onToggle: () => void;
  icon: React.ReactNode;
  title: string;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <section className="settings-section" data-testid={`settings-section-${id}`}>
      <button
        type="button"
        className="settings-head"
        onClick={onToggle}
        aria-expanded={open}
        style={{ width: '100%', textAlign: 'left', alignItems: 'center', cursor: 'pointer' }}
      >
        <span className="settings-ico">{icon}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <h4>{title}</h4>
          <p className="truncate">{summary}</p>
        </div>
        <span className="muted" style={{ flex: 'none' }}>{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
      </button>
      {open && <div className="col gap-10 mt-4">{children}</div>}
    </section>
  );
}

export function SettingsForm({
  settings: s,
  onChange,
  onApplyPreset,
  myFix,
  pickMode,
  setPickMode,
  readOnly = false,
  myId,
}: SettingsFormProps) {
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    start: true,
    zone: s.shrinkingZoneEnabled,
    economy: s.economyEnabled,
    shop: false,
    squads: s.hunterGroupNoSplit || s.hiderGroupNoSplit,
    radar: false,
    roles: false,
  });
  const [expandedBoost, setExpandedBoost] = useState<ShopBoostKind | null>(null);

  const toggleSection = (key: SectionKey) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const setNum = (key: string, value: number) => { if (!readOnly) onChange({ [key]: value, presetId: 'custom' }); };
  const setBool = (key: string, value: boolean) => { if (!readOnly) onChange({ [key]: value, presetId: 'custom' }); };
  const setField = (patch: Record<string, unknown>) => { if (!readOnly) onChange({ ...patch, presetId: 'custom' }); };
  const setArea = (patch: Partial<GameSettings['playArea']>) => {
    if (!readOnly) onChange({ playArea: { ...s.playArea, ...patch } });
  };

  function centerAllOnMe() {
    if (!myFix || readOnly) return;
    onChange({
      playArea: { ...s.playArea, centerLat: myFix.lat, centerLng: myFix.lng },
      hub: { lat: myFix.lat, lng: myFix.lng, label: 'Hub de départ' },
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

  const togglePick = (mode: 'hub' | 'center' | 'meeting') => {
    if (readOnly || !setPickMode) return;
    setPickMode(pickMode === mode ? null : mode);
  };

  function selectPreset(id: PresetId) {
    if (readOnly) return;
    if (onApplyPreset) onApplyPreset(id);
    else onChange(buildSettingsForPreset(id, s));
  }

  const derivedThresholds: [number, number, number, number] = s.heartbeatThresholds || [
    s.heartbeatMeters,
    Math.max(4, Math.round(s.heartbeatMeters * 0.65)),
    Math.max(4, Math.round(s.heartbeatMeters * 0.35)),
    Math.max(4, Math.round(s.heartbeatMeters * 0.17)),
  ];

  function updateThreshold(index: number, raw: number) {
    if (readOnly || !Number.isFinite(raw)) return;
    const next: [number, number, number, number] = [...derivedThresholds] as [number, number, number, number];
    next[index] = Math.max(5, Math.min(300, Math.round(raw)));
    next.sort((a, b) => b - a);
    setField({ heartbeatThresholds: next, heartbeatMeters: next[0] });
  }

  const pickHint: Record<string, string> = {
    hub: 'Clique sur la carte pour placer le hub de départ.',
    center: 'Clique sur la carte pour recentrer la zone de jeu.',
    meeting: 'Clique sur la carte pour placer le point de rassemblement.',
    zone: 'Clique sur la carte pour déplacer le centre de la zone active.',
    chest: 'Clique sur la carte pour larguer un coffre.',
    decoy: 'Clique sur la carte pour déployer ton leurre.',
    marker: 'Clique sur la carte pour placer une balise tactique GM.',
  };

  function updateBoostOverride(kind: ShopBoostKind, patch: Partial<ShopBoostOverride> | null) {
    if (readOnly) return;
    if (patch === null) {
      onChange({ shopConfig: { [kind]: null }, boostPrices: { [kind]: null }, presetId: 'custom' });
      return;
    }
    const prevAll = s.shopConfig || {};
    const prevItem = prevAll[kind] || {};
    const extra: Record<string, unknown> = {};
    if ('price' in patch && patch.price === null) {
      extra.boostPrices = { [kind]: null };
    }
    onChange({
      ...extra,
      shopConfig: {
        ...prevAll,
        [kind]: { ...prevItem, ...patch },
      },
      presetId: 'custom',
    });
  }

  function applyShopPreset(preset: (typeof SHOP_PRESET_BUTTONS)[number]) {
    if (readOnly) return;
    const clearPrices = Object.fromEntries(SHOP_BOOST_DEFAULTS.map((b) => [b.kind, null]));
    if (preset.id === 'full') {
      onChange({
        shopOpen: true,
        shopPriceMultiplier: 1,
        boostPrices: clearPrices,
        shopConfig: null,
        presetId: 'custom',
      });
      return;
    }
    if (preset.id === 'stealth_only' || preset.id === 'hardcore') {
      const fullConfig: Record<string, unknown> = {};
      for (const b of SHOP_BOOST_DEFAULTS) {
        const presetItem = preset.patch.shopConfig?.[b.kind] || {};
        fullConfig[b.kind] = {
          enabled: presetItem.enabled ?? true,
          price: null,
          durationSec: null,
          cooldownSec: null,
          allowedRoles: null,
          maxPerPlayer: presetItem.maxPerPlayer ?? null,
          globalStock: presetItem.globalStock ?? null,
        };
      }
      onChange({
        shopOpen: preset.patch.shopOpen ?? true,
        shopPriceMultiplier: preset.patch.shopPriceMultiplier ?? 1,
        ...(preset.id === 'hardcore' ? { boostPrices: clearPrices } : {}),
        shopConfig: fullConfig,
        presetId: 'custom',
      });
      return;
    }
    if (preset.id === 'flash_sale') {
      onChange({
        shopOpen: true,
        shopPriceMultiplier: 0.5,
        boostPrices: clearPrices,
        shopConfig: Object.fromEntries(SHOP_BOOST_DEFAULTS.map((b) => [b.kind, { price: null }])),
        presetId: 'custom',
      });
      return;
    }
    onChange({ ...preset.patch, presetId: 'custom' });
  }

  return (
    <div className={`settings-form ${readOnly ? 'read-only' : ''}`} data-testid="settings-form">
      {pickMode && pickMode !== 'sim' && (
        <div className="pick-banner">
          <Crosshair size={16} />
          <span>{pickHint[pickMode] || 'Clique sur la carte pour choisir un emplacement.'}</span>
          <button type="button" className="btn btn-sm btn-surface" onClick={() => setPickMode?.(null)}>Annuler</button>
        </div>
      )}

      {/* Quick Presets Strip */}
      {!readOnly && (
        <div className="col gap-8">
          <div className="row between">
            <span className="eyebrow accent">// Préréglages rapides</span>
            <span className="tiny muted">1 clic · conserve ta zone</span>
          </div>
          <div className="preset-strip">
            {GAME_PRESETS.map((p) => {
              const active = s.presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`preset-card ${active ? 'active' : ''}`}
                  data-testid={`preset-${p.id}`}
                  onClick={() => selectPreset(p.id)}
                >
                  <div className="preset-card-title">
                    <CustomEmoji code={p.emoji} size={20} />
                    <span className="truncate">{p.label}</span>
                  </div>
                  <div className="preset-card-chips">
                    {p.chips.map((c) => (
                      <span key={c} className="preset-chip">{c}</span>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 1. Start Timer, Match Flow & Map Zone */}
      <SettingsAccordion
        id="start"
        open={openSections.start}
        onToggle={() => toggleSection('start')}
        icon={<Timer size={16} />}
        title="Départ, Temps & Terrain"
        summary={`Décompte ${s.countdownSec}s · Cachette ${formatSecOrMin(s.hideDurationSec)} · Rayon ${s.playArea.radiusMeters} m`}
      >
        <RangeField
          label="Timer de départ (compte à rebours)"
          value={s.countdownSec}
          min={0}
          max={30}
          step={1}
          unit="s"
          format={(v) => (v === 0 ? 'Aucun' : `${v} s`)}
          onChange={(v) => setNum('countdownSec', v)}
          disabled={readOnly}
          testId="range-countdown"
          hint="Décompte synchrone (ex. 5–15 s) avant le début de la manche."
        />
        <RangeField
          label="Avance des cacheurs (headstart)"
          value={s.hideDurationSec}
          min={0}
          max={600}
          step={15}
          format={(v) => (v === 0 ? 'Départ immédiat' : formatSecOrMin(v))}
          onChange={(v) => setNum('hideDurationSec', v)}
          disabled={readOnly}
          testId="range-hide-duration"
          tone="cyan"
          hint="Les chasseurs patientent au hub pendant que les cacheurs se dispersent."
        />
        <RangeField
          label="Alerte départ anticipé chasseurs"
          value={s.seekerHubWarningMeters}
          min={0}
          max={120}
          step={5}
          format={(v) => (v === 0 ? 'Désactivé' : `${v} m du hub`)}
          onChange={(v) => setNum('seekerHubWarningMeters', v)}
          disabled={readOnly}
          hint="Prévient le GM si un chasseur quitte le hub pendant l’avance des cacheurs."
        />
        <RangeField
          label="Durée max de la manche"
          value={s.timeLimitMin}
          min={0}
          max={180}
          step={5}
          format={(v) => (v === 0 ? 'Illimité' : `${v} min`)}
          onChange={(v) => setNum('timeLimitMin', v)}
          disabled={readOnly}
          testId="range-time-limit"
          hint="À l’expiration, les cacheurs survivants gagnent."
        />
        <div className="field">
          <label>Quand un cacheur est capturé</label>
          <Segmented<CaptureMode>
            options={[
              { value: 'convert_seeker', label: 'Devient chasseur' },
              { value: 'eliminate_spectator', label: 'Devient spectateur' },
            ]}
            value={s.captureMode}
            onChange={(v) => setField({ captureMode: v })}
            tone="orange"
            ariaLabel="Mode de capture"
          />
        </div>

        <div className="divider" />

        <div className="zone-facts">
          <div><span className="eyebrow">Hub</span><span className="mono tiny">{formatCoords(s.hub.lat, s.hub.lng)}</span></div>
          <div><span className="eyebrow">Centre zone</span><span className="mono tiny">{formatCoords(s.playArea.centerLat, s.playArea.centerLng)}</span></div>
        </div>
        <RangeField
          label="Rayon initial de la zone"
          value={s.playArea.radiusMeters}
          min={100}
          max={5000}
          step={50}
          unit="m"
          onChange={(v) => setArea({ radiusMeters: v })}
          disabled={readOnly}
          testId="range-play-area"
        />
        <div className="btn-grid">
          <button type="button" className="btn btn-sm btn-outline-cyan" onClick={centerAllOnMe} disabled={readOnly || !myFix}><Navigation size={14} /> Tout centrer sur moi</button>
          <button type="button" className="btn btn-sm btn-surface" onClick={hubOnMe} disabled={readOnly || !myFix}><Flag size={14} /> Hub = ma position</button>
          <button type="button" className={`btn btn-sm ${pickMode === 'hub' ? 'btn-primary' : 'btn-surface'}`} onClick={() => togglePick('hub')} disabled={readOnly || !setPickMode}><MapPin size={14} /> Placer le hub</button>
          <button type="button" className={`btn btn-sm ${pickMode === 'center' ? 'btn-primary' : 'btn-surface'}`} onClick={() => togglePick('center')} disabled={readOnly || !setPickMode}><Crosshair size={14} /> Placer le centre</button>
          <button type="button" className={`btn btn-sm ${pickMode === 'meeting' ? 'btn-primary' : 'btn-surface'}`} onClick={() => togglePick('meeting')} disabled={readOnly || !setPickMode}><Flag size={14} /> Placer rassemblement</button>
          <button type="button" className="btn btn-sm btn-surface" onClick={meetingAtHub} disabled={readOnly}>Rassemblement = hub</button>
        </div>
      </SettingsAccordion>

      {/* 2. Shrinking Play Zone */}
      <SettingsAccordion
        id="zone"
        open={openSections.zone}
        onToggle={() => toggleSection('zone')}
        icon={<Shrink size={16} />}
        title="Zone qui rétrécit"
        summary={s.shrinkingZoneEnabled ? `${s.playArea.radiusMeters} m → ${s.zoneFinalRadiusMeters} m en ${s.zoneShrinkStages} paliers` : 'Désactivée (zone fixe)'}
      >
        <div className="toggle-row">
          <div className="toggle-text">
            <div className="toggle-title">Activer la réduction de zone</div>
            <div className="toggle-desc">Le cercle sûr se referme progressivement style Battle Royale.</div>
          </div>
          <Toggle checked={s.shrinkingZoneEnabled} onChange={(v) => setBool('shrinkingZoneEnabled', v)} disabled={readOnly} label="Activer la réduction de zone" />
        </div>
        {s.shrinkingZoneEnabled && (
          <div className="sub-ranges">
            <RangeField label="Rayon final" value={Math.min(s.zoneFinalRadiusMeters, Math.max(25, s.playArea.radiusMeters - 25))} min={25} max={Math.max(50, s.playArea.radiusMeters - 25)} step={25} unit="m" onChange={(v) => setNum('zoneFinalRadiusMeters', v)} disabled={readOnly} testId="range-zone-final" />
            <RangeField label="Délai avant 1er rétrécissement" value={s.zoneShrinkStartDelaySec} min={0} max={900} step={30} format={formatSecOrMin} onChange={(v) => setNum('zoneShrinkStartDelaySec', v)} disabled={readOnly} />
            <RangeField label="Durée totale de réduction" value={s.zoneShrinkDurationSec} min={60} max={1800} step={60} format={formatSecOrMin} onChange={(v) => setNum('zoneShrinkDurationSec', v)} disabled={readOnly} />
            <RangeField label="Nombre de paliers" value={s.zoneShrinkStages} min={1} max={8} step={1} onChange={(v) => setNum('zoneShrinkStages', v)} disabled={readOnly} />
            <RangeField label="Pause d’annonce par palier" value={s.zoneStageHoldSec} min={0} max={180} step={15} format={formatSecOrMin} onChange={(v) => setNum('zoneStageHoldSec', v)} disabled={readOnly} hint="Affiche le prochain cercle blanc pointillé avant la fermeture." />
            <div className="toggle-row">
              <div className="toggle-text">
                <div className="toggle-title">Décalage dynamique du centre</div>
                <div className="toggle-desc">Chaque nouveau cercle se déplace aléatoirement à l’intérieur du précédent.</div>
              </div>
              <Toggle checked={s.zoneDriftCenter} onChange={(v) => setBool('zoneDriftCenter', v)} disabled={readOnly} cyan label="Décalage du centre" />
            </div>
            <RangeField label="Grâce hors zone" value={s.zoneOutsideGraceSec} min={0} max={60} step={5} unit="s" onChange={(v) => setNum('zoneOutsideGraceSec', v)} disabled={readOnly} />
            <div className="field">
              <label>Sanction hors zone</label>
              <Segmented<ZoneOutsidePenaltyMode>
                options={[
                  { value: 'warning', label: 'Alerte' },
                  { value: 'ping_reveal', label: 'Ping précis' },
                  { value: 'auto_capture', label: 'Capture auto' },
                ]}
                value={s.zoneOutsidePenalty}
                onChange={(v) => setField({ zoneOutsidePenalty: v })}
                tone="orange"
                ariaLabel="Sanction hors zone"
              />
            </div>
          </div>
        )}
      </SettingsAccordion>

      {/* 3. Economy, Loot Chests & Boost Shop */}
      <SettingsAccordion
        id="economy"
        open={openSections.economy}
        onToggle={() => toggleSection('economy')}
        icon={<Coins size={16} />}
        title="Économie, Coffres & Boutique"
        summary={s.economyEnabled ? `${s.startingCoins} 🪙 départ · +${s.passiveCoinsAmount}/${formatSecOrMin(s.passiveCoinsIntervalSec)}${s.chestsEnabled ? ` · ${s.maxChests} coffres` : ''}` : 'Désactivée'}
      >
        <div className="toggle-row">
          <div className="toggle-text">
            <div className="toggle-title">Économie de pièces</div>
            <div className="toggle-desc">Pièces de survie, récompenses de capture, coffres au sol et boutique tactique.</div>
          </div>
          <Toggle checked={s.economyEnabled} onChange={(v) => setBool('economyEnabled', v)} disabled={readOnly} label="Économie de pièces" />
        </div>
        {s.economyEnabled && (
          <div className="sub-ranges">
            <div className="toggle-row">
              <div className="toggle-text"><div className="toggle-title">Boutique de boosts activée</div><div className="toggle-desc">Fantôme, Bouclier, Leurre, Traqueur, Sonar, Brouilleur, Fumigène…</div></div>
              <Toggle checked={s.shopEnabled} onChange={(v) => setBool('shopEnabled', v)} disabled={readOnly} cyan label="Boutique activée" />
            </div>
            <RangeField label="Pièces de départ" value={s.startingCoins} min={0} max={500} step={10} unit="🪙" onChange={(v) => setNum('startingCoins', v)} disabled={readOnly} testId="range-starting-coins" />
            <div className="toggle-row">
              <div className="toggle-text"><div className="toggle-title">Revenu passif de survie</div><div className="toggle-desc">Distribue automatiquement des pièces toutes les X secondes.</div></div>
              <Toggle checked={s.passiveCoinsEnabled} onChange={(v) => setBool('passiveCoinsEnabled', v)} disabled={readOnly} label="Revenu passif" />
            </div>
            {s.passiveCoinsEnabled && (
              <>
                <RangeField label="Pièces / intervalle (cacheurs)" value={s.passiveCoinsAmount} min={0} max={100} step={5} unit="🪙" onChange={(v) => setNum('passiveCoinsAmount', v)} disabled={readOnly} />
                <RangeField label="Pièces / intervalle (chasseurs)" value={s.seekerPassiveCoinsAmount} min={0} max={100} step={5} unit="🪙" onChange={(v) => setNum('seekerPassiveCoinsAmount', v)} disabled={readOnly} />
                <RangeField label="Intervalle de gain passif" value={s.passiveCoinsIntervalSec} min={15} max={300} step={15} format={formatSecOrMin} onChange={(v) => setNum('passiveCoinsIntervalSec', v)} disabled={readOnly} />
              </>
            )}
            <RangeField label="Prime de capture" value={s.captureRewardCoins} min={0} max={300} step={10} unit="🪙" onChange={(v) => setNum('captureRewardCoins', v)} disabled={readOnly} />
            <RangeField label="Bonus d’escouade par capture" value={s.squadCaptureBonusCoins} min={0} max={150} step={5} unit="🪙" onChange={(v) => setNum('squadCaptureBonusCoins', v)} disabled={readOnly} />
            <RangeField label="Multiplicateur de prix boutique" value={s.shopPriceMultiplier} min={0.5} max={2.5} step={0.25} format={(v) => `×${v.toFixed(2)}`} onChange={(v) => setNum('shopPriceMultiplier', v)} disabled={readOnly} />
            <RangeField label="Emplacements d’inventaire" value={s.maxInventorySlots} min={1} max={8} step={1} onChange={(v) => setNum('maxInventorySlots', v)} disabled={readOnly} />

            <div className="divider" />
            <div className="toggle-row">
              <div className="toggle-text"><div className="toggle-title">Coffres de ravitaillement sur la carte</div><div className="toggle-desc">Coffres dorés à ramasser contenant des pièces et parfois un boost bonus.</div></div>
              <Toggle checked={s.chestsEnabled} onChange={(v) => setBool('chestsEnabled', v)} disabled={readOnly} cyan label="Coffres sur la carte" />
            </div>
            {s.chestsEnabled && (
              <>
                <RangeField label="Intervalle d’apparition" value={s.chestSpawnIntervalSec} min={15} max={240} step={15} format={formatSecOrMin} onChange={(v) => setNum('chestSpawnIntervalSec', v)} disabled={readOnly} />
                <RangeField label="Coffres max simultanés" value={s.maxChests} min={1} max={15} step={1} onChange={(v) => setNum('maxChests', v)} disabled={readOnly} />
                <RangeField label="Gain minimum par coffre" value={s.chestMinCoins} min={5} max={200} step={5} unit="🪙" onChange={(v) => setNum('chestMinCoins', v)} disabled={readOnly} />
                <RangeField label="Gain maximum par coffre" value={Math.max(s.chestMinCoins, s.chestMaxCoins)} min={s.chestMinCoins} max={400} step={5} unit="🪙" onChange={(v) => setNum('chestMaxCoins', v)} disabled={readOnly} />
                <RangeField label="Rayon d’ouverture" value={s.chestCollectRadiusMeters} min={5} max={40} step={1} unit="m" onChange={(v) => setNum('chestCollectRadiusMeters', v)} disabled={readOnly} />
                <RangeField label="Chance de boost bonus" value={Math.round(s.chestBoostDropChance * 100)} min={0} max={100} step={5} unit="%" onChange={(v) => setNum('chestBoostDropChance', v / 100)} disabled={readOnly} />
              </>
            )}
          </div>
        )}
      </SettingsAccordion>

      {/* 3b. Shop Customization */}
      {s.economyEnabled && s.shopEnabled && (
        <SettingsAccordion
          id="shop"
          open={openSections.shop}
          onToggle={() => toggleSection('shop')}
          icon={<ShoppingBag size={16} />}
          title="Personnalisation de la Boutique"
          summary={`${s.shopOpen === false ? 'Fermée' : 'Ouverte'} · ×${(s.shopPriceMultiplier ?? 1).toFixed(2)} · ${SHOP_BOOST_DEFAULTS.filter((b) => s.shopConfig?.[b.kind]?.enabled !== false).length}/${SHOP_BOOST_DEFAULTS.length} boosts`}
        >
          <div className="toggle-row">
            <div className="toggle-text">
              <div className="toggle-title">Boutique ouverte aux achats</div>
              <div className="toggle-desc">Tu peux fermer ou rouvrir la boutique en direct à tout moment.</div>
            </div>
            <Toggle checked={s.shopOpen !== false} onChange={(v) => setBool('shopOpen', v)} disabled={readOnly} cyan label="Boutique ouverte" />
          </div>

          {!readOnly && (
            <div className="col gap-6">
              <span className="tiny muted">Préréglages boutique rapides :</span>
              <div className="row gap-4 wrap">
                {SHOP_PRESET_BUTTONS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="pill"
                    style={{ cursor: 'pointer', padding: '4px 9px' }}
                    onClick={() => applyShopPreset(preset)}
                    data-testid={`settings-shop-preset-${preset.id}`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="col gap-6">
            {SHOP_BOOST_DEFAULTS.map((b) => {
              const cfg = s.shopConfig?.[b.kind] || {};
              const isEnabled = cfg.enabled !== false;
              const isOpen = expandedBoost === b.kind;
              const mult = s.shopPriceMultiplier ?? 1;
              const defaultPrice = Math.max(5, Math.round((b.basePrice * mult) / 5) * 5);
              const effPrice = typeof cfg.price === 'number' ? cfg.price : (s.boostPrices?.[b.kind] ?? defaultPrice);
              const effDuration = typeof cfg.durationSec === 'number' ? cfg.durationSec : b.durationSec;
              const effCooldown = typeof cfg.cooldownSec === 'number' ? cfg.cooldownSec : b.cooldownSec;
              const effRoles = Array.isArray(cfg.allowedRoles) ? cfg.allowedRoles : b.allowedRoles;
              const roleVal: 'hider' | 'seeker' | 'both' =
                effRoles.length >= 2 ? 'both' : effRoles[0] === 'seeker' ? 'seeker' : 'hider';

              return (
                <div key={b.kind} className={`shop-custom-row ${!isEnabled ? 'disabled' : ''}`} data-testid={`settings-boost-row-${b.kind}`}>
                  <div className="row between gap-8">
                    <button
                      type="button"
                      className="row gap-8 grow"
                      style={{ textAlign: 'left', minWidth: 0, cursor: 'pointer' }}
                      onClick={() => setExpandedBoost(isOpen ? null : b.kind)}
                    >
                      <CustomEmoji code={b.emojiShortcode} size={20} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <strong className="small truncate" style={{ display: 'block' }}>{b.label}</strong>
                        <span className="tiny muted mono">
                          {effPrice} 🪙 · {effDuration}s · rech. {effCooldown}s
                          {cfg.maxPerPlayer != null ? ` · max ${cfg.maxPerPlayer}/j` : ''}
                          {cfg.globalStock != null ? ` · stock ${cfg.globalStock}` : ''}
                        </span>
                      </div>
                      <span className="muted">{isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</span>
                    </button>
                    <Toggle
                      checked={isEnabled}
                      onChange={(v) => updateBoostOverride(b.kind, { enabled: v })}
                      disabled={readOnly}
                      cyan
                      label={`Activer ${b.label}`}
                    />
                  </div>

                  {isOpen && (
                    <div className="shop-custom-fields">
                      <div className="shop-custom-grid">
                        <label className="col gap-2">
                          <span className="tiny muted">Prix (🪙)</span>
                          <input
                            type="number"
                            className="input mono"
                            min={0}
                            max={10000}
                            step={5}
                            disabled={readOnly}
                            value={effPrice}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) updateBoostOverride(b.kind, { price: Math.max(0, Math.round(v)) });
                            }}
                          />
                        </label>
                        <label className="col gap-2">
                          <span className="tiny muted">Durée (s)</span>
                          <input
                            type="number"
                            className="input mono"
                            min={0}
                            max={600}
                            step={5}
                            disabled={readOnly}
                            value={effDuration}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) updateBoostOverride(b.kind, { durationSec: Math.max(0, Math.round(v)) });
                            }}
                          />
                        </label>
                        <label className="col gap-2">
                          <span className="tiny muted">Recharge (s)</span>
                          <input
                            type="number"
                            className="input mono"
                            min={0}
                            max={600}
                            step={5}
                            disabled={readOnly}
                            value={effCooldown}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) updateBoostOverride(b.kind, { cooldownSec: Math.max(0, Math.round(v)) });
                            }}
                          />
                        </label>
                        <label className="col gap-2">
                          <span className="tiny muted">Max / joueur</span>
                          <input
                            type="number"
                            className="input mono"
                            min={0}
                            max={100}
                            placeholder="∞"
                            disabled={readOnly}
                            value={cfg.maxPerPlayer ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              updateBoostOverride(b.kind, { maxPerPlayer: raw === '' ? null : Math.max(0, Math.round(Number(raw) || 0)) });
                            }}
                          />
                        </label>
                        <label className="col gap-2">
                          <span className="tiny muted">Stock global</span>
                          <input
                            type="number"
                            className="input mono"
                            min={0}
                            max={1000}
                            placeholder="∞"
                            disabled={readOnly}
                            value={cfg.globalStock ?? ''}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              updateBoostOverride(b.kind, { globalStock: raw === '' ? null : Math.max(0, Math.round(Number(raw) || 0)) });
                            }}
                          />
                        </label>
                        <div className="col gap-2" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            disabled={readOnly}
                            onClick={() => updateBoostOverride(b.kind, null)}
                          >
                            <RotateCcw size={12} /> Défaut
                          </button>
                        </div>
                      </div>
                      <div className="field">
                        <label>Rôles autorisés</label>
                        <Segmented<'hider' | 'seeker' | 'both'>
                          size="sm"
                          value={roleVal}
                          onChange={(r) => {
                            const roles: ('hider' | 'seeker')[] = r === 'both' ? ['hider', 'seeker'] : [r];
                            updateBoostOverride(b.kind, { allowedRoles: roles });
                          }}
                          options={[
                            { value: 'hider', label: 'Cacheur', disabled: readOnly },
                            { value: 'seeker', label: 'Chasseur', disabled: readOnly },
                            { value: 'both', label: 'Tous', disabled: readOnly },
                          ]}
                          tone="cyan"
                          ariaLabel={`Rôles autorisés pour ${b.label}`}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </SettingsAccordion>
      )}

      {/* 4. Squads & No-Separation Rule */}
      <SettingsAccordion
        id="squads"
        open={openSections.squads}
        onToggle={() => toggleSection('squads')}
        icon={<Users size={16} />}
        title="Escouades & Non-Séparation"
        summary={s.hunterGroupNoSplit || s.hiderGroupNoSplit ? `Max ${s.groupMaxSeparationMeters} m · grâce ${s.groupSeparationGraceSec} s` : `Taille max ${s.maxSquadSize} · libre`}
      >
        <RangeField label="Taille max d’une escouade" value={s.maxSquadSize} min={2} max={10} step={1} unit="joueurs" onChange={(v) => setNum('maxSquadSize', v)} disabled={readOnly} />
        <div className="toggle-row">
          <div className="toggle-text">
            <div className="toggle-title">Empêcher la séparation des chasseurs</div>
            <div className="toggle-desc">Les chasseurs d’une même escouade doivent rester proches pendant la traque.</div>
          </div>
          <Toggle checked={s.hunterGroupNoSplit} onChange={(v) => setBool('hunterGroupNoSplit', v)} disabled={readOnly} label="Non-séparation chasseurs" />
        </div>
        <div className="toggle-row">
          <div className="toggle-text">
            <div className="toggle-title">Empêcher la séparation des cacheurs</div>
            <div className="toggle-desc">Les cacheurs d’une même escouade doivent rester groupés.</div>
          </div>
          <Toggle checked={s.hiderGroupNoSplit} onChange={(v) => setBool('hiderGroupNoSplit', v)} disabled={readOnly} cyan label="Non-séparation cacheurs" />
        </div>
        {(s.hunterGroupNoSplit || s.hiderGroupNoSplit) && (
          <div className="sub-ranges">
            <RangeField label="Distance max entre coéquipiers" value={s.groupMaxSeparationMeters} min={10} max={150} step={5} unit="m" onChange={(v) => setNum('groupMaxSeparationMeters', v)} disabled={readOnly} testId="range-max-sep" />
            <RangeField label="Délai de grâce pour se regrouper" value={s.groupSeparationGraceSec} min={5} max={90} step={5} unit="s" onChange={(v) => setNum('groupSeparationGraceSec', v)} disabled={readOnly} />
            <div className="field">
              <label>Mode de pénalité</label>
              <Segmented<SeparationPenaltyMode>
                options={[
                  { value: 'warning', label: 'Alerte' },
                  { value: 'ping_reveal', label: 'Ping précis' },
                  { value: 'capture_lock', label: 'Blocage tag' },
                ]}
                value={s.groupSeparationPenalty}
                onChange={(v) => setField({ groupSeparationPenalty: v })}
                tone="orange"
                ariaLabel="Pénalité de séparation"
              />
              <span className="field-hint">« Blocage tag » empêche une escouade de chasseurs séparée de capturer et révèle les cacheurs séparés.</span>
            </div>
          </div>
        )}
      </SettingsAccordion>

      {/* 5. Pings, Heartbeat & Anti-Cheat */}
      <SettingsAccordion
        id="radar"
        open={openSections.radar}
        onToggle={() => toggleSection('radar')}
        icon={<Radar size={16} />}
        title="Pings, Cœur & Anti-Triche"
        summary={`${s.pingMode === 'precise' ? 'Précis' : `${s.pingRadiusMeters} m`} / ${s.pingIntervalSec} s · Cœur ${s.heartbeatMeters} m · Tag ${s.tagRadiusMeters} m`}
      >
        <Segmented
          options={[{ value: 'imprecise', label: 'Imprécis · zone' }, { value: 'precise', label: 'Précis · point exact' }]}
          value={s.pingMode}
          onChange={(v) => setField({ pingMode: v })}
          tone="orange"
          ariaLabel="Mode de ping"
        />
        <RangeField label="Fréquence des pings" value={s.pingIntervalSec} min={10} max={180} step={5} unit="s" onChange={(v) => setNum('pingIntervalSec', v)} disabled={readOnly} testId="range-ping-interval" />
        <RangeField label="Rayon du ping imprécis" value={s.pingRadiusMeters} min={20} max={500} step={10} unit="m" onChange={(v) => setNum('pingRadiusMeters', v)} disabled={readOnly || s.pingMode === 'precise'} testId="range-ping-radius" tone="cyan" />

        <div className="divider" />
        <div className="toggle-row">
          <div className="toggle-text">
            <div className="toggle-title"><Heart size={13} style={{ verticalAlign: '-2px' }} /> Battement de cœur multi-niveaux (0–4)</div>
            <div className="toggle-desc">Alerte progressive quand un chasseur approche (masquée par le boost Fantôme).</div>
          </div>
          <Toggle checked={s.heartbeatEnabled} onChange={(v) => setBool('heartbeatEnabled', v)} disabled={readOnly} label="Battement de cœur" />
        </div>
        {s.heartbeatEnabled && (
          <div className="sub-ranges">
            <RangeField label="Portée maximale (niveau 1)" value={s.heartbeatMeters} min={15} max={200} step={5} unit="m" onChange={(v) => setField({ heartbeatMeters: v, heartbeatThresholds: null })} disabled={readOnly} />
            <div className="col gap-6">
              <span className="tiny muted">Seuils personnalisés (mètres, niveaux 1 → 4) :</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {(['Niv 1', 'Niv 2', 'Niv 3', 'Niv 4'] as const).map((lbl, idx) => (
                  <div key={lbl} className="col gap-2">
                    <span className="tiny faint mono">{lbl}</span>
                    <input
                      type="number"
                      className="input mono"
                      style={{ minHeight: 34, padding: '4px 6px', fontSize: '0.8rem' }}
                      value={derivedThresholds[idx]}
                      min={5}
                      max={300}
                      disabled={readOnly}
                      onChange={(e) => updateThreshold(idx, Number(e.target.value))}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="divider" />
        <RangeField label="Distance de tag" value={s.tagRadiusMeters} min={3} max={30} step={1} unit="m" onChange={(v) => setNum('tagRadiusMeters', v)} disabled={readOnly} testId="range-tag-radius" />
        <RangeField label="Fenêtre de contestation" value={s.contestWindowSec} min={5} max={90} step={5} unit="s" onChange={(v) => setNum('contestWindowSec', v)} disabled={readOnly} />
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Tags activés</div><div className="toggle-desc">Les chasseurs peuvent capturer les cacheurs au contact.</div></div><Toggle checked={s.seekerTaggingEnabled} onChange={(v) => setBool('seekerTaggingEnabled', v)} disabled={readOnly} label="Tags activés" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Anti-camping</div><div className="toggle-desc">Immobile trop longtemps = position révélée précisément.</div></div><Toggle checked={s.noCamping} onChange={(v) => setBool('noCamping', v)} disabled={readOnly} label="Anti-camping" /></div>
        {s.noCamping && (
          <div className="sub-ranges">
            <RangeField label="Tolérance d’immobilité" value={s.campingSeconds} min={30} max={600} step={15} unit="s" onChange={(v) => setNum('campingSeconds', v)} disabled={readOnly} testId="range-camping-seconds" />
            <RangeField label="Rayon d’immobilité" value={s.campingRadiusMeters} min={5} max={50} step={5} unit="m" onChange={(v) => setNum('campingRadiusMeters', v)} disabled={readOnly} />
          </div>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Ping rétréci en boucle</div><div className="toggle-desc">Tourner en rond réduit le rayon du prochain ping (×0,65).</div></div><Toggle checked={s.loopShrink} onChange={(v) => setBool('loopShrink', v)} disabled={readOnly} cyan label="Anti-boucle" /></div>
        {s.loopShrink && (
          <div className="sub-ranges">
            <RangeField label="Fenêtre d’analyse" value={s.loopWindowSec} min={20} max={180} step={10} unit="s" onChange={(v) => setNum('loopWindowSec', v)} disabled={readOnly} />
            <RangeField label="Rayon de boucle" value={s.loopRadiusMeters} min={10} max={100} step={5} unit="m" onChange={(v) => setNum('loopRadiusMeters', v)} disabled={readOnly} />
          </div>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Limite de hauteur</div><div className="toggle-desc">Contrôle l’altitude GPS au-dessus du hub.</div></div><Toggle checked={s.heightLimitEnabled} onChange={(v) => setBool('heightLimitEnabled', v)} disabled={readOnly} cyan label="Limite de hauteur" /></div>
        {s.heightLimitEnabled && (
          <div className="sub-ranges">
            <RangeField label="Hauteur max au-dessus du hub" value={s.maxHeightMeters} min={0} max={30} step={1} unit="m" onChange={(v) => setNum('maxHeightMeters', v)} disabled={readOnly} testId="range-max-height" />
            <div className="field">
              <label htmlFor="ref-alt">Altitude de référence (hub) en m</label>
              <input id="ref-alt" className="input" type="number" value={Math.round(s.referenceAltitudeMeters)} disabled={readOnly} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setNum('referenceAltitudeMeters', v); }} step={1} />
            </div>
          </div>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title"><Zap size={13} style={{ verticalAlign: '-2px' }} /> Boosts classiques au sol</div><div className="toggle-desc">Apparition gratuite sur la carte (en plus ou à la place de la boutique).</div></div><Toggle checked={s.boostsEnabled} onChange={(v) => setBool('boostsEnabled', v)} disabled={readOnly} label="Boosts classiques" /></div>
        {s.boostsEnabled && (
          <div className="sub-ranges">
            <RangeField label="Intervalle d’apparition" value={s.boostIntervalSec} min={15} max={180} step={5} unit="s" onChange={(v) => setNum('boostIntervalSec', v)} disabled={readOnly} />
            <RangeField label="Durée avant disparition" value={s.boostTtlSec} min={30} max={300} step={15} unit="s" onChange={(v) => setNum('boostTtlSec', v)} disabled={readOnly} />
            <RangeField label="Boosts actifs max" value={s.maxBoosts} min={1} max={12} step={1} onChange={(v) => setNum('maxBoosts', v)} disabled={readOnly} />
          </div>
        )}
      </SettingsAccordion>

      {/* 6. Roles, Fair-play & Speechify TTS */}
      <SettingsAccordion
        id="roles"
        open={openSections.roles}
        onToggle={() => toggleSection('roles')}
        icon={<Volume2 size={16} />}
        title="Rôles, Sécurité & Voix Speechify"
        summary={`Voix ${s.ttsAnnouncementsEnabled ? `${(s.ttsLang || 'fr').toUpperCase()} · ${s.ttsVoiceGender === 'male' ? 'H' : 'F'}` : 'Off'} · Caméra urgence ${s.emergencyVideo ? 'On' : 'Off'}`}
      >
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Annonces vocales (Speechify)</div><div className="toggle-desc">Voix dramatique pour décompte, chasse, zone, captures, coffres et annonces GM.</div></div><Toggle checked={s.ttsAnnouncementsEnabled} onChange={(v) => setBool('ttsAnnouncementsEnabled', v)} disabled={readOnly} cyan label="Annonces vocales" /></div>
        {s.ttsAnnouncementsEnabled && (
          <>
            <div className="field">
              <label>Langue de l’annonceur</label>
              <Segmented<TtsLang>
                options={[
                  { value: 'fr', label: 'Français', disabled: readOnly },
                  { value: 'en', label: 'English', disabled: readOnly },
                  { value: 'zh', label: '中文', disabled: readOnly },
                ]}
                value={s.ttsLang || 'fr'}
                onChange={(v) => setField({ ttsLang: v })}
                tone="cyan"
                ariaLabel="Langue Speechify"
              />
            </div>
            <div className="field">
              <label>Voix par défaut de la manche</label>
              <Segmented<TtsVoiceGender>
                options={[
                  { value: 'female', label: 'Féminine (Geffen)', disabled: readOnly },
                  { value: 'male', label: 'Masculine (Wyatt)', disabled: readOnly },
                ]}
                value={s.ttsVoiceGender || 'female'}
                onChange={(v) => setField({ ttsVoiceGender: v })}
                tone="violet"
                ariaLabel="Voix Speechify"
              />
            </div>
          </>
        )}
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Un cacheur peut devenir GM</div><div className="toggle-desc">1 seul GM max par partie.</div></div><Toggle checked={s.allowHiderGm} onChange={(v) => setBool('allowHiderGm', v)} disabled={readOnly} label="Cacheur peut devenir GM" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Omniscience de l’hôte joueur (sans GM)</div><div className="toggle-desc">Désactivé par défaut pour le fair-play : l’hôte gère la partie sans voir le GPS adverse.</div></div><Toggle checked={s.hostOmniscience} onChange={(v) => setBool('hostOmniscience', v)} disabled={readOnly} label="Omniscience hôte" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Vision totale pour les spectateurs</div><div className="toggle-desc">Désactivé par défaut pour éviter la triche en direct.</div></div><Toggle checked={s.spectatorFullVision} onChange={(v) => setBool('spectatorFullVision', v)} disabled={readOnly} label="Vision spectateurs" /></div>
        <div className="toggle-row"><div className="toggle-text"><div className="toggle-title">Caméra d’urgence</div><div className="toggle-desc">En cas de danger, demande un flux vidéo aux joueurs vers le GM.</div></div><Toggle checked={s.emergencyVideo} onChange={(v) => setBool('emergencyVideo', v)} disabled={readOnly} label="Caméra d’urgence" /></div>
      </SettingsAccordion>

      {readOnly && <p className="field-hint">Seul le GM (ou l’hôte sans GM) peut modifier ces réglages.</p>}
      {myId && <span className="sr-only">Réglages de la partie pour {myId}</span>}
    </div>
  );
}
