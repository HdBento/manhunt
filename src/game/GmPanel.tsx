import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, Check, ChevronDown, ChevronUp, Coins, Crown, Eye, FastForward, Flag, Gift,
  Heart, Lock, MapPin, Megaphone, MicOff, Package, Pause, Play, Radio, RefreshCw, RotateCcw,
  Settings2, ShieldAlert, ShoppingBag, Shrink, Sliders, Sparkles, Tag, Target, Trash2, Trophy,
  Unlock, UserMinus, Users, Video, Volume2, VolumeX, Zap,
} from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { Avatar, EmptyState, Modal, RoleBadge, Segmented, Toggle } from '../components/ui';
import { isCustomEmojiShortcode } from '../lib/emojis';
import { formatClock, formatRelative } from '../lib/format';
import { SHOP_BOOST_DEFAULTS, SHOP_BOOST_MAP } from '../lib/presets';
import type {
  CaptureMode,
  ChestTier,
  GmMarkerKind,
  IncomingStream,
  PingKind,
  Role,
  SeparationPenaltyMode,
  ShopBoostDef,
  ShopBoostKind,
  ShopBoostOverride,
  ShopPresetId,
  TtsLang,
  TtsVoiceGender,
} from '../lib/types';
import { toast } from '../store/toast';
import { useGame } from './context';

const PRESET_ANNOUNCEMENTS = [
  { label: 'Zone', text: 'Attention agents ! La zone de sécurité va se refermer !', tone: 'warning' as const },
  { label: 'Dernière min', text: 'Dernière minute de chasse ! Donnez tout !', tone: 'danger' as const },
  { label: 'Escouades', text: 'Rappel : restez groupés avec votre escouade !', tone: 'info' as const },
  { label: 'Coffre épique', text: 'Un coffre de ravitaillement épique vient d’être largué dans la zone !', tone: 'success' as const },
];

const SHOP_PRESETS: { id: ShopPresetId; label: string }[] = [
  { id: 'full', label: 'Complet' },
  { id: 'stealth_only', label: 'Furtif' },
  { id: 'no_tracker', label: 'Sans Traqueur' },
  { id: 'flash_sale', label: 'Solde −50%' },
  { id: 'hardcore', label: 'Hardcore' },
];

const MARKER_KINDS: { value: GmMarkerKind; label: string; icon: string }[] = [
  { value: 'objective', label: 'Objectif', icon: '🎯' },
  { value: 'danger', label: 'Danger', icon: '⚠️' },
  { value: 'safe', label: 'Zone Sûre', icon: '🛡️' },
  { value: 'bonus', label: 'Bonus', icon: '⭐' },
  { value: 'info', label: 'Info', icon: '📌' },
];

function LiveStreamTile({
  streamKey,
  stream,
  muted,
  onToggleMute,
}: {
  streamKey: string;
  stream: IncomingStream;
  muted: boolean;
  onToggleMute: () => void;
}) {
  const { getChunks, streamTick, now } = useGame();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSeqRef = useRef(-1);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    const chunks = getChunks(streamKey);
    const fresh = chunks.filter((c) => c.seq > lastSeqRef.current);
    if (!fresh.length) return;
    const latest = fresh[fresh.length - 1];
    lastSeqRef.current = latest.seq;
    const url = URL.createObjectURL(latest.blob);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
    const v = videoRef.current;
    if (v) { v.src = url; v.muted = muted; v.play().catch(() => {}); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamTick, streamKey]);

  useEffect(() => { if (videoRef.current) videoRef.current.muted = muted; }, [muted]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const fresh = now - stream.lastAt < 7000;
  const isLive = stream.active && fresh;
  return (
    <div className={`stream-tile ${isLive ? 'live' : 'ended'} kind-${stream.kind}`} data-testid="stream-tile">
      <div className="stream-video-wrap">
        <video ref={videoRef} className="stream-video" playsInline autoPlay muted />
        {!stream.active && <div className="stream-offline">Flux terminé</div>}
        <span className={`pill ${isLive ? 'danger live' : ''} stream-badge`}>{stream.kind === 'emergency' ? '🆘 Urgence' : 'Direct GM'}</span>
      </div>
      <div className="stream-foot">
        <Avatar emoji={stream.fromEmoji} color={stream.fromColor} size="sm" avatarUrl={stream.fromAvatarUrl} gravatarHash={stream.fromGravatarHash} />
        <div className="grow"><strong className="small truncate">{stream.fromName}</strong><div className="tiny muted">{isLive ? 'En direct' : formatRelative(stream.lastAt, now)}</div></div>
        <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={onToggleMute} aria-label={muted ? 'Activer le son du flux' : 'Couper le son du flux'}>
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
      </div>
    </div>
  );
}

type GmSubDrawer = null | 'zone' | 'chests' | 'announce' | 'cameras';
type GmConsoleTab = null | 'shop' | 'rules' | 'bounties' | 'bulk';

interface BoostEditDraft {
  price: string;
  durationSec: string;
  cooldownSec: string;
  roleMode: 'hider' | 'seeker' | 'both';
  maxPerPlayer: string;
  globalStock: string;
}

export function GmPanel() {
  const {
    state,
    now,
    serverNow,
    act,
    online,
    streams,
    openTab,
    setPickMode,
    shopCatalog,
    gm: gmActions,
    markerDraft,
    setMarkerDraft,
  } = useGame();
  const me = state.me;
  const s = state.settings;
  const phase = state.phase;
  const zone = state.zone;
  const squads = state.squads || [];
  const chests = state.chests || [];
  const bounties = state.bounties || [];
  const gmMarkers = state.gmMarkers || [];

  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [drawer, setDrawer] = useState<GmSubDrawer>(null);
  const [consoleTab, setConsoleTab] = useState<GmConsoleTab>(null);
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const [grantKind, setGrantKind] = useState<ShopBoostKind>('ghost');
  const [chestTier, setChestTier] = useState<ChestTier>('rare');
  const [kickConfirmId, setKickConfirmId] = useState<string | null>(null);

  // Speechify Announcement composer state (with trilingual + gender selectors)
  const [annText, setAnnText] = useState('');
  const [annAudience, setAnnAudience] = useState<'all' | 'hiders' | 'seekers'>('all');
  const [annTone, setAnnTone] = useState<'info' | 'warning' | 'danger' | 'success'>('warning');
  const [annSpeak, setAnnSpeak] = useState(true);
  const [annLang, setAnnLang] = useState<TtsLang>(s.ttsLang || 'fr');
  const [annGender, setAnnGender] = useState<TtsVoiceGender>(s.ttsVoiceGender || 'female');

  // Shop Live Editor state
  const [editingBoost, setEditingBoost] = useState<ShopBoostKind | null>(null);
  const [boostDraft, setBoostDraft] = useState<BoostEditDraft>({
    price: '80',
    durationSec: '45',
    cooldownSec: '90',
    roleMode: 'hider',
    maxPerPlayer: '',
    globalStock: '',
  });

  // Live Rules Hot-Editor draft synced with server settings
  const [rulesDraft, setRulesDraft] = useState({
    pingMode: s.pingMode as PingKind,
    pingIntervalSec: s.pingIntervalSec,
    pingRadiusMeters: s.pingRadiusMeters,
    passiveCoinsEnabled: s.passiveCoinsEnabled,
    passiveCoinsAmount: s.passiveCoinsAmount,
    seekerPassiveCoinsAmount: s.seekerPassiveCoinsAmount,
    passiveCoinsIntervalSec: s.passiveCoinsIntervalSec,
    captureRewardCoins: s.captureRewardCoins,
    chestsEnabled: s.chestsEnabled,
    chestSpawnIntervalSec: s.chestSpawnIntervalSec,
    maxChests: s.maxChests,
    tagRadiusMeters: s.tagRadiusMeters,
    captureMode: s.captureMode as CaptureMode,
    heartbeatMeters: s.heartbeatMeters,
    hunterGroupNoSplit: s.hunterGroupNoSplit,
    hiderGroupNoSplit: s.hiderGroupNoSplit,
    groupMaxSeparationMeters: s.groupMaxSeparationMeters,
    groupSeparationPenalty: s.groupSeparationPenalty as SeparationPenaltyMode,
  });

  useEffect(() => {
    setRulesDraft({
      pingMode: s.pingMode,
      pingIntervalSec: s.pingIntervalSec,
      pingRadiusMeters: s.pingRadiusMeters,
      passiveCoinsEnabled: s.passiveCoinsEnabled,
      passiveCoinsAmount: s.passiveCoinsAmount,
      seekerPassiveCoinsAmount: s.seekerPassiveCoinsAmount,
      passiveCoinsIntervalSec: s.passiveCoinsIntervalSec,
      captureRewardCoins: s.captureRewardCoins,
      chestsEnabled: s.chestsEnabled,
      chestSpawnIntervalSec: s.chestSpawnIntervalSec,
      maxChests: s.maxChests,
      tagRadiusMeters: s.tagRadiusMeters,
      captureMode: s.captureMode,
      heartbeatMeters: s.heartbeatMeters,
      hunterGroupNoSplit: s.hunterGroupNoSplit,
      hiderGroupNoSplit: s.hiderGroupNoSplit,
      groupMaxSeparationMeters: s.groupMaxSeparationMeters,
      groupSeparationPenalty: s.groupSeparationPenalty,
    });
  }, [
    s.pingMode, s.pingIntervalSec, s.pingRadiusMeters, s.passiveCoinsEnabled,
    s.passiveCoinsAmount, s.seekerPassiveCoinsAmount, s.passiveCoinsIntervalSec,
    s.captureRewardCoins, s.chestsEnabled, s.chestSpawnIntervalSec, s.maxChests,
    s.tagRadiusMeters, s.captureMode, s.heartbeatMeters, s.hunterGroupNoSplit,
    s.hiderGroupNoSplit, s.groupMaxSeparationMeters, s.groupSeparationPenalty,
  ]);

  // Bounty composer state
  const [bountyTargetId, setBountyTargetId] = useState<string>('');
  const [bountyReward, setBountyReward] = useState<number>(100);
  const [bountyDurationSec, setBountyDurationSec] = useState<number>(0);

  // End game modal
  const [endOpen, setEndOpen] = useState(false);
  const [winner, setWinner] = useState<'seekers' | 'hiders' | 'draw'>('draw');
  const [endMessage, setEndMessage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const hiders = state.players.filter((p) => p.role === 'hider');
  const seekers = state.players.filter((p) => p.role === 'seeker');
  const contested = state.tags.filter((t) => t.status === 'contested');
  const bountyByUserId = useMemo(() => new Map(bounties.map((b) => [b.targetUserId, b])), [bounties]);
  const streamList = useMemo(
    () => Object.entries(streams)
      .filter(([, st]) => st.active || (st.lastAt > 0 && now - st.lastAt < 5000))
      .sort((a, b) => Number(b[1].active) - Number(a[1].active) || b[1].lastAt - a[1].lastAt),
    [streams, now],
  );
  const activeStreamsCount = streamList.filter(([, st]) => st.active).length;
  const revealRemainingMs = state.revealAllUntil ? Math.max(0, state.revealAllUntil - serverNow) : 0;

  if (!me.canManage) {
    return (
      <EmptyState icon={<ShieldAlert size={22} />} title="Réservé au Game Master">
        Seul le GM (ou l’hôte tant qu’aucun GM n’est désigné) peut utiliser cette console.
      </EmptyState>
    );
  }

  async function run(key: string, fn: () => Promise<unknown>, okMsg?: string) {
    setBusy(key);
    try {
      await fn();
      if (okMsg) toast(okMsg, 'success');
    } catch (err: any) {
      toast(err?.message || 'Action impossible.', 'danger');
    } finally {
      setBusy(null);
    }
  }

  async function finish() {
    setBusy('end');
    try {
      await act('game:end', { winner, message: endMessage.trim() || undefined });
      setEndOpen(false);
      toast('Partie terminée. Les tracés sont affichés.', 'success');
    } catch (err: any) {
      toast(err?.message || 'Impossible de terminer.', 'danger');
    } finally {
      setBusy(null);
    }
  }

  async function sendAnnouncement(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = annText.trim();
    if (!clean) { toast('Écris un message d’annonce.', 'warning'); return; }
    await run('announce', async () => {
      await gmActions.announce(clean, {
        audience: annAudience,
        tone: annTone,
        speak: annSpeak,
        lang: annLang,
        gender: annGender,
      });
      setAnnText('');
    }, annSpeak ? `Annonce diffusée + lue (${annLang.toUpperCase()} · ${annGender === 'male' ? 'Wyatt' : 'Geffen'}) !` : 'Annonce diffusée aux joueurs !');
  }

  function openBoostEditor(b: ShopBoostDef) {
    if (editingBoost === b.kind) {
      setEditingBoost(null);
      return;
    }
    const roles = Array.isArray(b.allowedRoles) ? b.allowedRoles : [];
    const roleMode: 'hider' | 'seeker' | 'both' =
      roles.length >= 2 ? 'both' : roles[0] === 'seeker' ? 'seeker' : 'hider';
    setBoostDraft({
      price: String(b.price ?? 0),
      durationSec: String(b.durationSec ?? 0),
      cooldownSec: String(b.cooldownSec ?? 0),
      roleMode,
      maxPerPlayer: b.maxPerPlayer != null ? String(b.maxPerPlayer) : '',
      globalStock: b.globalStock != null ? String(b.globalStock) : '',
    });
    setEditingBoost(b.kind);
  }

  async function commitBoostEdit(kind: ShopBoostKind) {
    const allowedRoles: ('hider' | 'seeker')[] =
      boostDraft.roleMode === 'both' ? ['hider', 'seeker'] : [boostDraft.roleMode];
    const override: ShopBoostOverride = {
      price: Math.max(0, Math.round(Number(boostDraft.price) || 0)),
      durationSec: Math.max(0, Math.round(Number(boostDraft.durationSec) || 0)),
      cooldownSec: Math.max(0, Math.round(Number(boostDraft.cooldownSec) || 0)),
      allowedRoles,
      maxPerPlayer: boostDraft.maxPerPlayer.trim() === '' ? null : Math.max(0, Math.round(Number(boostDraft.maxPerPlayer) || 0)),
      globalStock: boostDraft.globalStock.trim() === '' ? null : Math.max(0, Math.round(Number(boostDraft.globalStock) || 0)),
    };
    await run(`shop-edit-${kind}`, async () => {
      await gmActions.updateShop({ shopConfig: { [kind]: override } });
      setEditingBoost(null);
    }, `Boost ${SHOP_BOOST_MAP[kind]?.label || kind} mis à jour en direct !`);
  }

  async function commitLiveRules() {
    await run('live-rules', async () => {
      await gmActions.updateRules({ ...rulesDraft });
    }, 'Règles appliquées en direct !');
  }

  const timerTarget: 'countdown' | 'hide' | 'match' =
    phase === 'countdown' ? 'countdown' : phase === 'hiding' ? 'hide' : 'match';
  const timerTargetLabel =
    timerTarget === 'countdown' ? 'Décompte' : timerTarget === 'hide' ? 'Cachette' : 'Manche';
  const isDedicatedGm = me.role === 'gm';
  const effectiveBountyTarget = bountyTargetId && hiders.some((h) => h.id === bountyTargetId)
    ? bountyTargetId
    : (hiders[0]?.id || '');

  return (
    <div className="gm-panel gm-dock" data-testid="gm-panel">
      {/* Header Role Badge (Dedicated GM vs Playing Host) */}
      <section className="card tight" style={{ borderColor: isDedicatedGm ? 'color-mix(in srgb, var(--gm) 42%, transparent)' : 'color-mix(in srgb, var(--coin) 42%, transparent)' }}>
        <div className="row between gap-8 wrap">
          <div className="row gap-8">
            <CustomEmoji code=":crown:" size={24} />
            <div>
              <div className="eyebrow" style={{ color: isDedicatedGm ? 'var(--gm-text)' : 'var(--coin-text)' }}>
                {isDedicatedGm ? '// Console Game Master' : '// Contrôles Hôte (sans GM)'}
              </div>
              <div className="tiny muted mt-2">
                {isDedicatedGm
                  ? 'Contrôle total : rythme, boutique, règles, primes, balises et voix.'
                  : me.hasOmniscience
                    ? 'Omniscience hôte active.'
                    : 'Fair-play : tu gères la partie sans voir le GPS adverse.'}
              </div>
            </div>
          </div>
          <div className="row gap-6">
            <span className="pill cyan">{hiders.length} C</span>
            <span className="pill orange">{seekers.length} CH</span>
          </div>
        </div>
      </section>

      {/* Pinned Match Pace & Timer Controls */}
      <section className="card tight" data-testid="gm-pace-bar">
        <div className="eyebrow accent mb-8">// Rythme & Chronos</div>
        {phase === 'ended' ? (
          <div className="col gap-8">
            <p className="small muted">La manche est terminée. Rouvre le salon pour lancer une revanche avec les mêmes équipes.</p>
            <button
              type="button"
              className="btn btn-primary btn-block btn-cut"
              onClick={() => run('reset', () => act('game:reset'), 'Salon rouvert pour la revanche !')}
              disabled={busy === 'reset' || !online}
              data-testid="gm-rematch"
            >
              <RotateCcw size={17} /> Rouvrir le salon (Revanche)
            </button>
          </div>
        ) : (
          <div className="col gap-8">
            <div className="gm-pace-bar">
              {phase === 'paused_danger' ? (
                <button
                  type="button"
                  className="btn btn-sm btn-primary grow"
                  onClick={() => run('resume', () => gmActions.resume(), 'La partie reprend !')}
                  disabled={!online || busy === 'resume'}
                  data-testid="gm-resume-btn"
                >
                  <Play size={15} /> Reprendre
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger grow"
                  onClick={() => run('pause', () => gmActions.pause({ reason: 'Pause décidée par le GM' }), 'Partie mise en pause.')}
                  disabled={phase === 'lobby' || !online || busy === 'pause'}
                  data-testid="gm-pause-btn"
                >
                  <Pause size={15} /> Pause
                </button>
              )}

              {(phase === 'countdown' || phase === 'hiding') && (
                <button
                  type="button"
                  className="btn btn-sm btn-cyan grow"
                  onClick={() => run('skip', () => gmActions.skipPhase(), phase === 'countdown' ? 'Décompte passé !' : 'Chasseurs lâchés !')}
                  disabled={!online || busy === 'skip'}
                  data-testid="gm-skip-phase"
                >
                  <FastForward size={15} /> Passer {phase === 'countdown' ? 'décompte' : 'cachette'}
                </button>
              )}

              <button
                type="button"
                className="btn btn-sm btn-outline-danger"
                onClick={() => { setWinner('draw'); setEndMessage(''); setEndOpen(true); }}
                disabled={phase === 'lobby' || !online}
                data-testid="gm-end-open"
              >
                <Trophy size={14} /> Terminer
              </button>
            </div>

            {(phase === 'countdown' || phase === 'hiding' || phase === 'active') && (
              <div className="row between gap-6 wrap" style={{ padding: '7px 9px', borderRadius: 10, background: 'var(--bg-deep)', border: '1px solid var(--line)' }}>
                <span className="tiny muted mono">Chrono · {timerTargetLabel}</span>
                <div className="row gap-4 wrap">
                  {[
                    { label: '−1m', delta: -60 },
                    { label: '−15s', delta: -15 },
                    { label: '+15s', delta: 15 },
                    { label: '+1m', delta: 60 },
                    ...(timerTarget !== 'countdown' ? [{ label: '+5m', delta: 300 }] : []),
                  ].map((b) => (
                    <button
                      key={b.label}
                      type="button"
                      className="btn btn-sm btn-surface"
                      style={{ minHeight: 28, padding: '3px 7px', fontSize: '0.72rem' }}
                      disabled={!online || busy === `t-${b.delta}`}
                      onClick={() => run(`t-${b.delta}`, () => gmActions.adjustTimer(timerTarget, b.delta), `Chrono ajusté (${b.label}).`)}
                      data-testid={`gm-timer-${b.delta}`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Urgent Tag Contests */}
      {contested.length > 0 && (
        <section className="card tight gm-contests">
          <div className="eyebrow accent mb-8">// Contestations à arbitrer · {contested.length}</div>
          {contested.map((t) => (
            <div className="contest-row" key={t.id}>
              <div className="small"><strong>{t.targetName}</strong> conteste le tag de <strong>{t.seekerName}</strong> (à {t.distance} m).</div>
              {t.contestReason && <div className="tiny muted">« {t.contestReason} »</div>}
              <div className="row gap-8 mt-8">
                <button type="button" className="btn btn-sm btn-primary grow" onClick={() => run(`u-${t.id}`, () => act('tag:resolve', { tagId: t.id, uphold: true }), 'Tag validé : capture confirmée.')} disabled={!online}>
                  <Check size={14} /> Valider
                </button>
                <button type="button" className="btn btn-sm btn-ghost grow" onClick={() => run(`r-${t.id}`, () => act('tag:resolve', { tagId: t.id, uphold: false }), 'Tag refusé : le joueur reste cacheur.')} disabled={!online}>
                  <RotateCcw size={14} /> Refuser
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* v2.1 Ultimate GM / Host Live Command Console (4 sections) */}
      {phase !== 'ended' && (
        <section className="card tight" data-testid="gm-live-console">
          <div className="row between gap-6 mb-8">
            <div className="eyebrow accent">// Contrôles en Direct v2.1</div>
            <div className="row gap-4">
              {s.shopOpen === false && <span className="pill amber" style={{ padding: '1px 6px', fontSize: '0.6rem' }}>Boutique off</span>}
              {bounties.length > 0 && <span className="pill amber" style={{ padding: '1px 6px', fontSize: '0.6rem' }}>🎯 {bounties.length}</span>}
              {gmMarkers.length > 0 && <span className="pill violet" style={{ padding: '1px 6px', fontSize: '0.6rem' }}>📍 {gmMarkers.length}</span>}
            </div>
          </div>

          <div className="gm-console-tabs">
            <button
              type="button"
              className={`btn btn-sm ${consoleTab === 'shop' ? 'btn-primary' : 'btn-surface'}`}
              onClick={() => setConsoleTab((t) => (t === 'shop' ? null : 'shop'))}
              data-testid="gm-tab-shop"
            >
              <ShoppingBag size={14} /> Boutique Live
            </button>
            <button
              type="button"
              className={`btn btn-sm ${consoleTab === 'rules' ? 'btn-cyan' : 'btn-surface'}`}
              onClick={() => setConsoleTab((t) => (t === 'rules' ? null : 'rules'))}
              data-testid="gm-tab-rules"
            >
              <Sliders size={14} /> Règles en Direct
            </button>
            <button
              type="button"
              className={`btn btn-sm ${consoleTab === 'bounties' ? 'btn-outline-violet' : 'btn-surface'}`}
              onClick={() => setConsoleTab((t) => (t === 'bounties' ? null : 'bounties'))}
              data-testid="gm-tab-bounties"
            >
              <Target size={14} /> Primes & Balises
            </button>
            <button
              type="button"
              className={`btn btn-sm ${consoleTab === 'bulk' ? 'btn-outline-orange' : 'btn-surface'}`}
              onClick={() => setConsoleTab((t) => (t === 'bulk' ? null : 'bulk'))}
              data-testid="gm-tab-bulk"
            >
              <Users size={14} /> Actions de Masse
            </button>
          </div>

          {/* Section 1: Boutique Live */}
          {consoleTab === 'shop' && (
            <div className="gm-subcard mt-10" data-testid="gm-live-shop">
              <div className="row between gap-8">
                <div>
                  <strong className="small">Boutique ouverte</strong>
                  <div className="tiny muted">Ferme ou rouvre les achats en 1 clic.</div>
                </div>
                <Toggle
                  checked={s.shopOpen !== false}
                  disabled={!online || busy === 'shop-open'}
                  onChange={(nextOpen) =>
                    run('shop-open', () => gmActions.updateShop({ shopOpen: nextOpen }), nextOpen ? 'Boutique rouverte !' : 'Boutique fermée.')
                  }
                  cyan
                  label="Boutique ouverte"
                />
              </div>

              <div className="col gap-6">
                <span className="tiny muted">Multiplicateur de prix (Solde / Inflation) :</span>
                <div className="row gap-4 wrap">
                  {[
                    { v: 0.5, lbl: '0.5× Solde' },
                    { v: 1, lbl: '1× Normal' },
                    { v: 1.5, lbl: '1.5×' },
                    { v: 2, lbl: '2×' },
                  ].map((m) => (
                    <button
                      key={m.v}
                      type="button"
                      className={`btn btn-sm ${Math.abs((s.shopPriceMultiplier ?? 1) - m.v) < 0.05 ? 'btn-primary' : 'btn-surface'}`}
                      style={{ minHeight: 28, padding: '3px 8px', fontSize: '0.72rem' }}
                      disabled={!online || busy === `mult-${m.v}`}
                      onClick={() => run(`mult-${m.v}`, () => gmActions.updateShop({ shopPriceMultiplier: m.v }), `Prix boutique ×${m.v} !`)}
                      data-testid={`gm-shop-mult-${m.v}`}
                    >
                      {m.lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="col gap-6">
                <div className="row between gap-6">
                  <span className="tiny muted">Préréglages 1 clic :</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ minHeight: 26, padding: '2px 7px', fontSize: '0.7rem' }}
                    disabled={!online || busy === 'shop-reset-stock'}
                    onClick={() => run('shop-reset-stock', () => gmActions.updateShop({ resetStock: true }), 'Stocks boutique réinitialisés !')}
                    data-testid="gm-shop-reset-stock"
                  >
                    <RotateCcw size={12} /> Reset stock
                  </button>
                </div>
                <div className="row gap-4 wrap">
                  {SHOP_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="pill"
                      style={{ cursor: 'pointer', padding: '4px 8px' }}
                      disabled={!online || busy === `sp-${preset.id}`}
                      onClick={() => run(`sp-${preset.id}`, () => gmActions.updateShop({ shopPreset: preset.id }), `Boutique : ${preset.label} !`)}
                      data-testid={`gm-shop-preset-${preset.id}`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="col gap-6">
                <span className="tiny muted">Catalogue en direct ({shopCatalog.filter((b) => b.enabled !== false).length}/{shopCatalog.length} actifs) :</span>
                {shopCatalog.map((b) => {
                  const isEnabled = b.enabled !== false;
                  const isEditing = editingBoost === b.kind;
                  const roles = Array.isArray(b.allowedRoles) ? b.allowedRoles : [];
                  const roleShort = roles.length >= 2 ? 'Tous' : roles[0] === 'seeker' ? 'CH' : roles[0] === 'hider' ? 'C' : '—';
                  const hasShortcode = typeof b.emojiShortcode === 'string' && isCustomEmojiShortcode(b.emojiShortcode);
                  return (
                    <div key={b.kind} className={`shop-custom-row ${!isEnabled ? 'disabled' : ''}`} data-testid={`gm-shop-item-${b.kind}`}>
                      <div className="row between gap-6">
                        <button
                          type="button"
                          className="row gap-6 grow"
                          style={{ textAlign: 'left', minWidth: 0, cursor: 'pointer' }}
                          onClick={() => openBoostEditor(b)}
                        >
                          {hasShortcode ? <CustomEmoji code={b.emojiShortcode} size={18} /> : <span>{b.fallbackIcon || '⚡'}</span>}
                          <div className="grow" style={{ minWidth: 0 }}>
                            <strong className="small truncate" style={{ display: 'block' }}>{b.label || b.kind}</strong>
                            <span className="tiny muted mono">
                              {b.price}🪙 · {b.durationSec}s/{b.cooldownSec}s · {roleShort}
                              {b.globalStock != null ? ` · st.${b.remainingGlobalStock ?? b.globalStock}/${b.globalStock}` : ''}
                              {b.maxPerPlayer != null ? ` · max ${b.maxPerPlayer}` : ''}
                            </span>
                          </div>
                          <span className="muted">{isEditing ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</span>
                        </button>
                        <Toggle
                          checked={isEnabled}
                          disabled={!online || busy === `st-${b.kind}`}
                          onChange={(next) =>
                            run(
                              `st-${b.kind}`,
                              () => gmActions.updateShop({ shopConfig: { [b.kind]: { enabled: next } } }),
                              `${b.label || b.kind} ${next ? 'activé' : 'désactivé'}.`,
                            )
                          }
                          cyan
                          label={`Activer ${b.label || b.kind}`}
                        />
                      </div>

                      {isEditing && (
                        <div className="shop-custom-fields">
                          <div className="shop-custom-grid">
                            <label className="col gap-2">
                              <span className="tiny muted">Prix 🪙</span>
                              <input type="number" className="input mono" min={0} max={10000} step={5} value={boostDraft.price} onChange={(e) => setBoostDraft((d) => ({ ...d, price: e.target.value }))} />
                            </label>
                            <label className="col gap-2">
                              <span className="tiny muted">Durée s</span>
                              <input type="number" className="input mono" min={0} max={600} step={5} value={boostDraft.durationSec} onChange={(e) => setBoostDraft((d) => ({ ...d, durationSec: e.target.value }))} />
                            </label>
                            <label className="col gap-2">
                              <span className="tiny muted">Rech. s</span>
                              <input type="number" className="input mono" min={0} max={600} step={5} value={boostDraft.cooldownSec} onChange={(e) => setBoostDraft((d) => ({ ...d, cooldownSec: e.target.value }))} />
                            </label>
                            <label className="col gap-2">
                              <span className="tiny muted">Max / j</span>
                              <input type="number" className="input mono" min={0} max={100} placeholder="∞" value={boostDraft.maxPerPlayer} onChange={(e) => setBoostDraft((d) => ({ ...d, maxPerPlayer: e.target.value }))} />
                            </label>
                            <label className="col gap-2">
                              <span className="tiny muted">Stock</span>
                              <input type="number" className="input mono" min={0} max={1000} placeholder="∞" value={boostDraft.globalStock} onChange={(e) => setBoostDraft((d) => ({ ...d, globalStock: e.target.value }))} />
                            </label>
                          </div>
                          <Segmented<'hider' | 'seeker' | 'both'>
                            size="sm"
                            value={boostDraft.roleMode}
                            onChange={(r) => setBoostDraft((d) => ({ ...d, roleMode: r }))}
                            tone="cyan"
                            ariaLabel="Rôles autorisés"
                            options={[
                              { value: 'hider', label: 'Cacheur' },
                              { value: 'seeker', label: 'Chasseur' },
                              { value: 'both', label: 'Tous' },
                            ]}
                          />
                          <div className="row gap-6">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary grow"
                              disabled={!online || busy === `shop-edit-${b.kind}`}
                              onClick={() => commitBoostEdit(b.kind)}
                              data-testid={`gm-shop-save-${b.kind}`}
                            >
                              <Check size={13} /> Appliquer
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              disabled={!online}
                              onClick={() => run(`shop-rst-${b.kind}`, async () => { await gmActions.updateShop({ shopConfig: { [b.kind]: null } }); setEditingBoost(null); }, 'Boost réinitialisé.')}
                            >
                              Défaut
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Section 2: Règles en Direct */}
          {consoleTab === 'rules' && (
            <div className="gm-subcard mt-10" data-testid="gm-live-rules">
              <div className="eyebrow cyan">// Règles en Direct (sans redémarrer)</div>

              <div className="field">
                <label>Mode de ping</label>
                <Segmented<PingKind>
                  size="sm"
                  value={rulesDraft.pingMode}
                  onChange={(v) => setRulesDraft((r) => ({ ...r, pingMode: v }))}
                  tone="orange"
                  ariaLabel="Mode de ping en direct"
                  options={[
                    { value: 'imprecise', label: 'Imprécis' },
                    { value: 'precise', label: 'Précis' },
                  ]}
                />
              </div>

              <div className="gm-rules-grid">
                <label className="col gap-2">
                  <span className="tiny muted">Intervalle ping (s)</span>
                  <input type="number" className="input mono" min={3} max={600} value={rulesDraft.pingIntervalSec} onChange={(e) => setRulesDraft((r) => ({ ...r, pingIntervalSec: Number(e.target.value) || 10 }))} data-testid="gm-rule-ping-interval" />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Rayon ping (m)</span>
                  <input type="number" className="input mono" min={10} max={1000} value={rulesDraft.pingRadiusMeters} onChange={(e) => setRulesDraft((r) => ({ ...r, pingRadiusMeters: Number(e.target.value) || 20 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Passif cacheurs (🪙)</span>
                  <input type="number" className="input mono" min={0} max={1000} value={rulesDraft.passiveCoinsAmount} onChange={(e) => setRulesDraft((r) => ({ ...r, passiveCoinsAmount: Number(e.target.value) || 0 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Passif chasseurs (🪙)</span>
                  <input type="number" className="input mono" min={0} max={1000} value={rulesDraft.seekerPassiveCoinsAmount} onChange={(e) => setRulesDraft((r) => ({ ...r, seekerPassiveCoinsAmount: Number(e.target.value) || 0 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Intervalle passif (s)</span>
                  <input type="number" className="input mono" min={10} max={600} value={rulesDraft.passiveCoinsIntervalSec} onChange={(e) => setRulesDraft((r) => ({ ...r, passiveCoinsIntervalSec: Number(e.target.value) || 30 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Prime capture (🪙)</span>
                  <input type="number" className="input mono" min={0} max={5000} value={rulesDraft.captureRewardCoins} onChange={(e) => setRulesDraft((r) => ({ ...r, captureRewardCoins: Number(e.target.value) || 0 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Spawn coffres (s)</span>
                  <input type="number" className="input mono" min={10} max={600} value={rulesDraft.chestSpawnIntervalSec} onChange={(e) => setRulesDraft((r) => ({ ...r, chestSpawnIntervalSec: Number(e.target.value) || 30 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Coffres max</span>
                  <input type="number" className="input mono" min={0} max={30} value={rulesDraft.maxChests} onChange={(e) => setRulesDraft((r) => ({ ...r, maxChests: Number(e.target.value) || 0 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Distance tag (m)</span>
                  <input type="number" className="input mono" min={3} max={50} value={rulesDraft.tagRadiusMeters} onChange={(e) => setRulesDraft((r) => ({ ...r, tagRadiusMeters: Number(e.target.value) || 10 }))} />
                </label>
                <label className="col gap-2">
                  <span className="tiny muted">Portée cœur (m)</span>
                  <input type="number" className="input mono" min={10} max={300} value={rulesDraft.heartbeatMeters} onChange={(e) => setRulesDraft((r) => ({ ...r, heartbeatMeters: Number(e.target.value) || 35 }))} />
                </label>
              </div>

              <div className="row between gap-8">
                <span className="small">Revenu passif actif</span>
                <Toggle checked={rulesDraft.passiveCoinsEnabled} onChange={(v) => setRulesDraft((r) => ({ ...r, passiveCoinsEnabled: v }))} label="Revenu passif" />
              </div>
              <div className="row between gap-8">
                <span className="small">Coffres auto actifs</span>
                <Toggle checked={rulesDraft.chestsEnabled} onChange={(v) => setRulesDraft((r) => ({ ...r, chestsEnabled: v }))} cyan label="Coffres actifs" />
              </div>

              <div className="field">
                <label>Mode de capture</label>
                <Segmented<CaptureMode>
                  size="sm"
                  value={rulesDraft.captureMode}
                  onChange={(v) => setRulesDraft((r) => ({ ...r, captureMode: v }))}
                  tone="orange"
                  ariaLabel="Mode de capture"
                  options={[
                    { value: 'convert_seeker', label: 'Devient chasseur' },
                    { value: 'eliminate_spectator', label: 'Spectateur' },
                  ]}
                />
              </div>

              <div className="row between gap-8">
                <span className="small">Non-séparation chasseurs</span>
                <Toggle checked={rulesDraft.hunterGroupNoSplit} onChange={(v) => setRulesDraft((r) => ({ ...r, hunterGroupNoSplit: v }))} label="Non-séparation chasseurs" />
              </div>
              <div className="row between gap-8">
                <span className="small">Non-séparation cacheurs</span>
                <Toggle checked={rulesDraft.hiderGroupNoSplit} onChange={(v) => setRulesDraft((r) => ({ ...r, hiderGroupNoSplit: v }))} cyan label="Non-séparation cacheurs" />
              </div>
              {(rulesDraft.hunterGroupNoSplit || rulesDraft.hiderGroupNoSplit) && (
                <div className="col gap-6">
                  <label className="row between gap-8">
                    <span className="tiny muted">Distance max escouade (m)</span>
                    <input type="number" className="input mono" style={{ width: 92, minHeight: 30, padding: '3px 7px' }} min={10} max={300} value={rulesDraft.groupMaxSeparationMeters} onChange={(e) => setRulesDraft((r) => ({ ...r, groupMaxSeparationMeters: Number(e.target.value) || 35 }))} />
                  </label>
                  <Segmented<SeparationPenaltyMode>
                    size="sm"
                    value={rulesDraft.groupSeparationPenalty}
                    onChange={(v) => setRulesDraft((r) => ({ ...r, groupSeparationPenalty: v }))}
                    tone="orange"
                    ariaLabel="Pénalité séparation"
                    options={[
                      { value: 'warning', label: 'Alerte' },
                      { value: 'ping_reveal', label: 'Ping' },
                      { value: 'capture_lock', label: 'Blocage' },
                    ]}
                  />
                </div>
              )}

              <button
                type="button"
                className="btn btn-sm btn-primary btn-block"
                disabled={!online || busy === 'live-rules'}
                onClick={commitLiveRules}
                data-testid="gm-rules-apply"
              >
                <Check size={14} /> Appliquer les règles en direct
              </button>
            </div>
          )}

          {/* Section 3: Primes & Balises Carte */}
          {consoleTab === 'bounties' && (
            <div className="gm-subcard mt-10" data-testid="gm-live-bounties-markers">
              {/* Bounties */}
              <div className="eyebrow" style={{ color: 'var(--coin-text)' }}>// Primes sur les cacheurs ({bounties.length})</div>
              {hiders.length === 0 ? (
                <div className="tiny muted">Aucun cacheur actif sur lequel placer une prime.</div>
              ) : (
                <div className="col gap-6">
                  <div className="row gap-6 wrap">
                    <select
                      className="select grow"
                      style={{ minHeight: 33, padding: '4px 26px 4px 8px', fontSize: '0.78rem' }}
                      value={effectiveBountyTarget}
                      onChange={(e) => setBountyTargetId(e.target.value)}
                      aria-label="Cacheur cible de la prime"
                    >
                      {hiders.map((h) => (
                        <option key={h.id} value={h.id}>{h.displayName}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      className="input mono"
                      style={{ width: 84, minHeight: 33, padding: '4px 8px', fontSize: '0.78rem' }}
                      min={10}
                      max={5000}
                      step={25}
                      value={bountyReward}
                      onChange={(e) => setBountyReward(Math.max(10, Number(e.target.value) || 50))}
                      aria-label="Montant de la prime en pièces"
                    />
                  </div>
                  <div className="row between gap-6 wrap">
                    <div className="row gap-4">
                      {[50, 100, 200].map((amt) => (
                        <button key={amt} type="button" className={`pill ${bountyReward === amt ? 'amber' : ''}`} style={{ cursor: 'pointer', padding: '3px 7px' }} onClick={() => setBountyReward(amt)}>
                          +{amt} 🪙
                        </button>
                      ))}
                    </div>
                    <select
                      className="select"
                      style={{ minHeight: 28, padding: '2px 24px 2px 7px', fontSize: '0.72rem', width: 'auto' }}
                      value={bountyDurationSec}
                      onChange={(e) => setBountyDurationSec(Number(e.target.value))}
                      aria-label="Durée de la prime"
                    >
                      <option value={0}>Durée : manche</option>
                      <option value={120}>2 min</option>
                      <option value={300}>5 min</option>
                      <option value={600}>10 min</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary btn-block"
                    disabled={!online || !effectiveBountyTarget || !['hiding', 'active'].includes(phase) || busy === 'set-bounty'}
                    onClick={() =>
                      run(
                        'set-bounty',
                        () => gmActions.setBounty({
                          targetUserId: effectiveBountyTarget,
                          rewardCoins: bountyReward,
                          durationSec: bountyDurationSec > 0 ? bountyDurationSec : undefined,
                        }),
                        `Prime de +${bountyReward} 🪙 activée !`,
                      )
                    }
                    data-testid="gm-bounty-submit"
                  >
                    <Target size={14} /> Placer prime (+{bountyReward} 🪙)
                  </button>
                </div>
              )}

              {bounties.length > 0 && (
                <div className="col gap-4">
                  {bounties.map((b) => (
                    <div key={b.id} className="gm-item-pill-row">
                      <div className="grow" style={{ minWidth: 0 }}>
                        <strong className="small truncate">🎯 {b.targetName || 'Cacheur'} · +{b.rewardCoins} 🪙</strong>
                        {b.expiresAt && (
                          <div className="tiny muted mono">reste {formatClock(Math.max(0, b.expiresAt - serverNow))}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={!online}
                        onClick={() => run(`clr-b-${b.id}`, () => gmActions.setBounty({ targetUserId: b.targetUserId, clear: true }), 'Prime retirée.')}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  {bounties.length > 1 && (
                    <button type="button" className="btn btn-sm btn-outline-danger" disabled={!online} onClick={() => run('clr-b-all', () => gmActions.setBounty({ clear: true }), 'Toutes les primes retirées.')}>
                      Retirer toutes les primes
                    </button>
                  )}
                </div>
              )}

              <div className="divider" />

              {/* Custom Tactical Map Markers */}
              <div className="eyebrow" style={{ color: 'var(--gm-text)' }}>// Balises tactiques carte ({gmMarkers.length})</div>
              <input
                className="input"
                style={{ minHeight: 34, padding: '5px 9px', fontSize: '0.8rem' }}
                maxLength={60}
                value={markerDraft.label}
                onChange={(e) => setMarkerDraft({ ...markerDraft, label: e.target.value })}
                placeholder="ex. Point d’extraction, Zone piégée…"
                data-testid="gm-marker-label-input"
              />
              <div className="row gap-4 wrap">
                {MARKER_KINDS.map((mk) => (
                  <button
                    key={mk.value}
                    type="button"
                    className={`pill ${markerDraft.kind === mk.value ? 'violet' : ''}`}
                    style={{ cursor: 'pointer', padding: '4px 8px' }}
                    onClick={() => setMarkerDraft({ ...markerDraft, kind: mk.value })}
                    data-testid={`gm-marker-kind-${mk.value}`}
                  >
                    {mk.icon} {mk.label}
                  </button>
                ))}
              </div>
              <div className="row gap-6 wrap">
                <Segmented<'all' | 'hiders' | 'seekers'>
                  size="sm"
                  value={markerDraft.audience}
                  onChange={(a) => setMarkerDraft({ ...markerDraft, audience: a })}
                  ariaLabel="Visibilité de la balise"
                  options={[
                    { value: 'all', label: 'Tous' },
                    { value: 'hiders', label: 'Cacheurs' },
                    { value: 'seekers', label: 'Chasseurs' },
                  ]}
                />
                <select
                  className="select"
                  style={{ minHeight: 30, padding: '3px 24px 3px 8px', fontSize: '0.73rem', width: 'auto' }}
                  value={markerDraft.ttlSec ?? 0}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setMarkerDraft({ ...markerDraft, ttlSec: v > 0 ? v : null });
                  }}
                  aria-label="Durée de la balise"
                >
                  <option value={0}>Permanent</option>
                  <option value={120}>2 min</option>
                  <option value={300}>5 min</option>
                  <option value={600}>10 min</option>
                </select>
              </div>
              <div className="row gap-6 wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-cyan grow"
                  disabled={!online}
                  onClick={() => {
                    setPickMode('marker');
                    toast('Touche la carte pour poser la balise tactique !', 'info');
                  }}
                  data-testid="gm-marker-pick-btn"
                >
                  <MapPin size={14} /> Poser sur la carte
                </button>
                {gmMarkers.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    disabled={!online || busy === 'clr-markers'}
                    onClick={() => run('clr-markers', () => gmActions.clearMarkers('all'), 'Toutes les balises effacées.')}
                    data-testid="gm-markers-clear"
                  >
                    <Trash2 size={13} /> Effacer ({gmMarkers.length})
                  </button>
                )}
              </div>

              {gmMarkers.length > 0 && (
                <div className="col gap-4">
                  {gmMarkers.map((m) => {
                    const meta = MARKER_KINDS.find((k) => k.value === m.kind);
                    return (
                      <div key={m.id} className="gm-item-pill-row">
                        <div className="grow" style={{ minWidth: 0 }}>
                          <strong className="small truncate">{meta?.icon || '📌'} {m.label}</strong>
                          <div className="tiny muted">
                            {m.audience === 'all' ? 'Tous' : m.audience === 'hiders' ? 'Cacheurs' : 'Chasseurs'}
                            {m.expiresAt ? ` · ${formatClock(Math.max(0, m.expiresAt - serverNow))}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={!online}
                          onClick={() => run(`rm-m-${m.id}`, () => gmActions.removeMarker(m.id), 'Balise supprimée.')}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Section 4: Actions de Masse */}
          {consoleTab === 'bulk' && (
            <div className="gm-subcard mt-10" data-testid="gm-live-bulk">
              <div className="eyebrow accent">// Actions de Masse sur les Équipes</div>
              <div className="col gap-6">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-cyan btn-block"
                  disabled={!online || phase !== 'active' || busy === 'bulk-revive'}
                  onClick={() => run('bulk-revive', () => gmActions.bulkAction({ action: 'revive_all', shieldSec: 10 }), 'Tous les cacheurs éliminés ont été réanimés (+10s immunité) !')}
                  data-testid="gm-bulk-revive-all"
                >
                  <Heart size={14} /> Réanimer tous les cacheurs (+10s)
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-orange btn-block"
                  disabled={!online || busy === 'bulk-swap'}
                  onClick={() => run('bulk-swap', () => gmActions.bulkAction({ action: 'swap_teams' }), 'Équipes inversées : cacheurs ↔ chasseurs !')}
                  data-testid="gm-bulk-swap-teams"
                >
                  <RefreshCw size={14} /> Inverser les équipes (C ↔ CH)
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-surface btn-block"
                  disabled={!online || phase !== 'active' || busy === 'bulk-ping'}
                  onClick={() => run('bulk-ping', () => gmActions.bulkAction({ action: 'ping_hiders' }), 'Tous les cacheurs ont été pinglés !')}
                  data-testid="gm-bulk-ping-hiders"
                >
                  <Radio size={14} /> Ping tous les cacheurs
                </button>
              </div>
              <div className="tiny muted">Astuce : déplie un joueur ci-dessous pour le ping ciblé, la prime rapide ou le verrouillage de sa boutique.</div>
            </div>
          )}
        </section>
      )}

      {/* World, Zone, Chests & Speechify Broadcast Command Grid */}
      {phase !== 'ended' && (
        <section className="card tight">
          <div className="eyebrow accent mb-8">// Terrain, Radar & Voix</div>
          <div className="gm-tools-grid">
            <button
              type="button"
              className="btn btn-sm btn-surface"
              onClick={() => run('forceAll', () => act('ping:force'), 'Ping général forcé !')}
              disabled={phase !== 'active' || !online || busy === 'forceAll'}
              data-testid="gm-force-ping-all"
            >
              <Radio size={14} /> Ping général
            </button>
            <button
              type="button"
              className={`btn btn-sm ${revealRemainingMs > 0 ? 'btn-primary' : 'btn-surface'}`}
              onClick={() => run('reveal', () => gmActions.revealAll(revealRemainingMs > 0 ? 0 : 15), revealRemainingMs > 0 ? 'Révélation arrêtée.' : 'Tous les joueurs révélés 15 s !')}
              disabled={phase !== 'active' || !online || busy === 'reveal'}
              data-testid="gm-reveal-all"
            >
              <Eye size={14} /> {revealRemainingMs > 0 ? `Révélé (${Math.ceil(revealRemainingMs / 1000)}s)` : 'Révéler tous (15s)'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${drawer === 'zone' ? 'btn-cyan' : 'btn-surface'}`}
              onClick={() => setDrawer((d) => (d === 'zone' ? null : 'zone'))}
              data-testid="gm-drawer-zone"
            >
              <Shrink size={14} /> Zone ({zone ? `${Math.round(zone.current.radiusMeters)}m` : `${s.playArea.radiusMeters}m`})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${drawer === 'chests' ? 'btn-cyan' : 'btn-surface'}`}
              onClick={() => setDrawer((d) => (d === 'chests' ? null : 'chests'))}
              data-testid="gm-drawer-chests"
            >
              <Package size={14} /> Coffres ({chests.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${drawer === 'announce' ? 'btn-primary' : 'btn-surface'}`}
              onClick={() => setDrawer((d) => (d === 'announce' ? null : 'announce'))}
              data-testid="gm-drawer-announce"
            >
              <Megaphone size={14} /> Annonce Speechify
            </button>
            <button
              type="button"
              className={`btn btn-sm ${drawer === 'cameras' ? 'btn-outline-violet' : 'btn-surface'}`}
              onClick={() => setDrawer((d) => (d === 'cameras' ? null : 'cameras'))}
              data-testid="gm-drawer-cameras"
            >
              <Video size={14} /> Caméras ({activeStreamsCount})
            </button>
          </div>

          <div className="row gap-6 mt-8 wrap">
            {s.boostsEnabled && phase === 'active' && (
              <>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => run('boost-hider', () => act('boost:spawn', { targetRole: 'hider' }), 'Boost cacheur largué.')} disabled={!online}>
                  <Gift size={13} /> +Boost cacheur
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => run('boost-seeker', () => act('boost:spawn', { targetRole: 'seeker' }), 'Boost chasseur largué.')} disabled={!online}>
                  <Gift size={13} /> +Boost chasseur
                </button>
              </>
            )}
            <button type="button" className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => openTab('reglages')}>
              <Settings2 size={13} /> Tous les réglages
            </button>
          </div>

          {/* Sub-Drawer: Zone Controls */}
          {drawer === 'zone' && (
            <div className="gm-subcard mt-10" data-testid="gm-zone-controls">
              <div className="row between">
                <span className="eyebrow cyan">// Contrôle de la zone</span>
                {zone && <span className="pill">{zone.status} · palier {zone.stage}/{zone.totalStages}</span>}
              </div>
              <div className="row gap-6 wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-surface grow"
                  disabled={!online || phase !== 'active'}
                  onClick={() => run('z-toggle', () => gmActions.zoneControl(zone?.pausedByGm ? 'resume_shrink' : 'pause_shrink'), zone?.pausedByGm ? 'Réduction reprise !' : 'Réduction en pause.')}
                >
                  {zone?.pausedByGm ? <><Play size={13} /> Reprendre réduction</> : <><Pause size={13} /> Pause réduction</>}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary grow"
                  disabled={!online || phase !== 'active'}
                  onClick={() => run('z-next', () => gmActions.zoneControl('trigger_next_stage'), 'Palier suivant déclenché !')}
                >
                  <Shrink size={13} /> Déclencher palier
                </button>
              </div>
              <div className="row gap-6 wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-cyan grow"
                  disabled={!online}
                  onClick={() => { setPickMode('zone'); toast('Clique sur la carte pour déplacer le centre de la zone.', 'info'); }}
                >
                  <MapPin size={13} /> Déplacer sur la carte
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={!online}
                  onClick={() => run('z-reset', () => gmActions.zoneControl('reset_zone'), 'Zone réinitialisée.')}
                >
                  <RotateCcw size={13} /> Réinitialiser
                </button>
              </div>
            </div>
          )}

          {/* Sub-Drawer: Chests Controls */}
          {drawer === 'chests' && (
            <div className="gm-subcard mt-10" data-testid="gm-chest-controls">
              <div className="row between">
                <span className="eyebrow" style={{ color: 'var(--coin-text)' }}>// Coffres de ravitaillement · {chests.length}</span>
                <Segmented<ChestTier>
                  size="sm"
                  value={chestTier}
                  onChange={setChestTier}
                  tone="orange"
                  ariaLabel="Rareté du coffre"
                  options={[
                    { value: 'common', label: 'Commun' },
                    { value: 'rare', label: 'Rare' },
                    { value: 'epic', label: 'Épique' },
                  ]}
                />
              </div>
              <div className="row gap-6 wrap">
                <button
                  type="button"
                  className="btn btn-sm btn-primary grow"
                  disabled={!online || phase !== 'active' || busy === 'chest-spawn'}
                  onClick={() => run('chest-spawn', () => gmActions.spawnChest({ tier: chestTier }), `Coffre ${chestTier} largué dans la zone !`)}
                  data-testid="gm-spawn-chest"
                >
                  <Package size={14} /> Spawn aléatoire
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-cyan grow"
                  disabled={!online || phase !== 'active'}
                  onClick={() => { setPickMode('chest'); toast('Touche la carte pour placer un coffre.', 'info'); }}
                >
                  <MapPin size={14} /> Placer sur carte
                </button>
                {chests.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger"
                    disabled={!online || busy === 'chest-clear'}
                    onClick={() => run('chest-clear', () => gmActions.removeChest({ all: true }), 'Tous les coffres supprimés.')}
                  >
                    <Trash2 size={14} /> Vider
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Sub-Drawer: Broadcast Alert & Speechify TTS (FR / EN / 中文 + F / M) */}
          {drawer === 'announce' && (
            <form onSubmit={sendAnnouncement} className="gm-subcard mt-10" data-testid="gm-announce-form">
              <div className="eyebrow accent">// Annonce globale + Voix Speechify</div>
              <div className="row gap-4 wrap">
                {PRESET_ANNOUNCEMENTS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="pill"
                    style={{ cursor: 'pointer', padding: '4px 8px' }}
                    onClick={() => { setAnnText(p.text); setAnnTone(p.tone); }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <textarea
                className="textarea"
                rows={2}
                maxLength={240}
                value={annText}
                onChange={(e) => setAnnText(e.target.value)}
                placeholder="Message dramatique diffusé à l’écran et lu par Speechify…"
                data-testid="gm-announce-input"
              />
              <div className="row gap-6 wrap">
                <Segmented<'all' | 'hiders' | 'seekers'>
                  size="sm"
                  value={annAudience}
                  onChange={setAnnAudience}
                  ariaLabel="Destinataires"
                  options={[
                    { value: 'all', label: 'Tous' },
                    { value: 'hiders', label: 'Cacheurs' },
                    { value: 'seekers', label: 'Chasseurs' },
                  ]}
                />
                <select
                  className="select"
                  style={{ minHeight: 32, padding: '4px 26px 4px 8px', fontSize: '0.76rem', width: 'auto' }}
                  value={annTone}
                  onChange={(e) => setAnnTone(e.target.value as any)}
                  aria-label="Ton de l’alerte"
                >
                  <option value="info">Info</option>
                  <option value="warning">Alerte</option>
                  <option value="danger">Danger</option>
                  <option value="success">Succès</option>
                </select>
              </div>
              <div className="row between gap-8">
                <div className="row gap-6">
                  <Volume2 size={14} className="cyan" />
                  <span className="small">Lire à voix haute (Speechify)</span>
                </div>
                <Toggle checked={annSpeak} onChange={setAnnSpeak} cyan label="Lire avec Speechify" />
              </div>
              {annSpeak && (
                <div className="row gap-6 wrap" data-testid="gm-announce-voice-controls">
                  <Segmented<TtsLang>
                    size="sm"
                    value={annLang}
                    onChange={setAnnLang}
                    tone="cyan"
                    ariaLabel="Langue de l’annonce vocale"
                    options={[
                      { value: 'fr', label: 'FR' },
                      { value: 'en', label: 'EN' },
                      { value: 'zh', label: '中文' },
                    ]}
                  />
                  <Segmented<TtsVoiceGender>
                    size="sm"
                    value={annGender}
                    onChange={setAnnGender}
                    tone="violet"
                    ariaLabel="Voix de l’annonce vocale"
                    options={[
                      { value: 'female', label: 'F · Geffen' },
                      { value: 'male', label: 'H · Wyatt' },
                    ]}
                  />
                </div>
              )}
              <button type="submit" className="btn btn-sm btn-primary btn-block" disabled={!online || !annText.trim() || busy === 'announce'} data-testid="gm-announce-send">
                <Megaphone size={14} /> Diffuser l’annonce
              </button>
            </form>
          )}

          {/* Sub-Drawer: Live Camera Streams */}
          {drawer === 'cameras' && (
            <div className="gm-subcard mt-10">
              <button
                type="button"
                className="btn btn-sm btn-outline-cyan btn-block"
                onClick={() => run('req', () => act('gm:request-video'), 'Demande de caméra envoyée aux joueurs.')}
                disabled={!online || phase === 'lobby' || busy === 'req'}
                data-testid="gm-request-video"
              >
                <Camera size={15} /> Demander les caméras aux joueurs
              </button>
              {streamList.length === 0 ? (
                <div className="stream-empty small muted">
                  <Video size={18} />
                  <span>Aucun flux actif. Les joueurs peuvent activer « Flux GM en direct » ou la caméra d’urgence se lance sur alerte danger.</span>
                </div>
              ) : (
                <div className="stream-grid">
                  {streamList.map(([key, st]) => (
                    <LiveStreamTile
                      key={key}
                      streamKey={key}
                      stream={st}
                      muted={muted[key] ?? true}
                      onToggleMute={() => setMuted((m) => ({ ...m, [key]: !(m[key] ?? true) }))}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Priority Player & Economy Controls Roster */}
      {phase !== 'ended' && (
        <section className="card tight" data-testid="gm-player-roster">
          <div className="row between gap-6 wrap mb-8">
            <div className="eyebrow accent">// Gestion des joueurs · {state.players.length}</div>
            {s.economyEnabled && (
              <div className="row gap-4 wrap">
                <button type="button" className="pill amber" style={{ cursor: 'pointer', padding: '3px 7px' }} disabled={!online} onClick={() => run('c-all', () => gmActions.adjustCoins('all', 50, 'Bonus GM'), '+50 🪙 à tous !')}>
                  +50 Tous
                </button>
                <button type="button" className="pill" style={{ cursor: 'pointer', padding: '3px 7px' }} disabled={!online} onClick={() => run('cb-all', () => gmActions.clearBoosts('all', { clearActive: true }), 'Effets actifs purgés.')}>
                  Purger effets
                </button>
              </div>
            )}
          </div>

          <div className="col gap-6">
            {state.players.map((p) => {
              const isOpen = expandedPlayerId === p.id;
              const isMe = p.id === me.id;
              const squad = squads.find((sq) => sq.id === p.squadId) || null;
              const activeBounty = bountyByUserId.get(p.id) || null;
              return (
                <div
                  key={p.id}
                  className="gm-roster-row col gap-6"
                  style={{
                    padding: '7px 9px',
                    borderRadius: 11,
                    background: 'var(--bg-deep)',
                    border: `1px solid ${isOpen ? 'var(--line-strong)' : 'var(--line)'}`,
                  }}
                >
                  <button
                    type="button"
                    className="row between gap-8"
                    style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
                    onClick={() => { setExpandedPlayerId(isOpen ? null : p.id); setKickConfirmId(null); }}
                    data-testid={`gm-player-row-${p.username}`}
                  >
                    <Avatar emoji={p.emoji} color={p.color} size="sm" online={p.connected} showPresence avatarUrl={p.avatarUrl} gravatarHash={p.gravatarHash} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="row gap-6 wrap">
                        <strong className="small truncate">{p.displayName}</strong>
                        <RoleBadge role={p.role} />
                        {squad && <span className="tiny muted">[{squad.name}]</span>}
                        {activeBounty && <span className="pill amber" style={{ padding: '1px 5px', fontSize: '0.6rem' }}>🎯+{activeBounty.rewardCoins}</span>}
                        {p.shopLocked && <span className="pill danger" style={{ padding: '1px 5px', fontSize: '0.6rem' }}>shop off</span>}
                        {p.chatMuted && <span className="pill danger" style={{ padding: '1px 5px', fontSize: '0.6rem' }}>chat off</span>}
                        {p.voiceMuted && <span className="pill danger" style={{ padding: '1px 5px', fontSize: '0.6rem' }}>mic off</span>}
                      </div>
                      <div className="tiny muted row gap-8 wrap mt-2">
                        {p.economy && <span>🪙 {p.economy.coins}</span>}
                        {p.outsideArea && <span style={{ color: 'var(--coin-text)' }}>hors zone</span>}
                        {p.camping?.flagged && <span style={{ color: 'var(--danger-2)' }}>a campé</span>}
                        {!p.connected && <span>déconnecté</span>}
                      </div>
                    </div>
                    <span className="muted">{isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
                  </button>

                  {isOpen && (
                    <div className="col gap-8 pt-4" style={{ borderTop: '1px dashed var(--line)', paddingTop: 8 }}>
                      {/* Role + Squad row */}
                      <div className="row gap-6 wrap">
                        <select
                          className="select grow"
                          style={{ minHeight: 32, padding: '4px 26px 4px 8px', fontSize: '0.76rem' }}
                          value={p.role}
                          disabled={!online || (p.role === 'gm' && isMe)}
                          aria-label={`Changer le rôle de ${p.displayName}`}
                          onChange={(e) => run(`role-${p.id}`, () => gmActions.setPlayerRole(p.id, e.target.value as Role), `Rôle de ${p.displayName} mis à jour.`)}
                        >
                          <option value="hider">Cacheur</option>
                          <option value="seeker">Chasseur</option>
                          <option value="spectator">Spectateur</option>
                          <option value="gm">Game Master</option>
                        </select>

                        {squads.length > 0 && p.role !== 'gm' && (
                          <select
                            className="select grow"
                            style={{ minHeight: 32, padding: '4px 26px 4px 8px', fontSize: '0.76rem' }}
                            value={p.squadId || ''}
                            disabled={!online}
                            aria-label={`Escouade de ${p.displayName}`}
                            onChange={(e) => run(`sq-${p.id}`, () => gmActions.assignSquad(p.id, e.target.value || null), 'Escouade mise à jour.')}
                          >
                            <option value="">Sans escouade</option>
                            {squads.map((sq) => <option key={sq.id} value={sq.id}>{sq.name}</option>)}
                          </select>
                        )}
                      </div>

                      {/* Active match vital actions (Targeted Ping / Bounty / Capture / Revive / Transfer GM) */}
                      <div className="row gap-6 wrap">
                        {phase === 'active' && p.role === 'hider' && (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-surface grow"
                              disabled={!online}
                              onClick={() => run(`fp-${p.id}`, () => gmActions.bulkAction({ action: 'ping_player', userId: p.id }), `Ping ciblé sur ${p.displayName}.`)}
                            >
                              <Eye size={13} /> Ping ciblé
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-orange grow"
                              disabled={!online}
                              onClick={() => run(`cap-${p.id}`, () => gmActions.capture(p.id, 'Capture décidée par le GM'), `${p.displayName} capturé !`)}
                            >
                              <Tag size={13} /> Capturer
                            </button>
                          </>
                        )}
                        {['hiding', 'active'].includes(phase) && p.role === 'hider' && (
                          <button
                            type="button"
                            className={`btn btn-sm ${activeBounty ? 'btn-danger' : 'btn-surface'}`}
                            disabled={!online}
                            onClick={() =>
                              run(
                                `bty-${p.id}`,
                                () => activeBounty
                                  ? gmActions.setBounty({ targetUserId: p.id, clear: true })
                                  : gmActions.setBounty({ targetUserId: p.id, rewardCoins: 100 }),
                                activeBounty ? `Prime retirée sur ${p.displayName}.` : `Prime +100 🪙 placée sur ${p.displayName} !`,
                              )
                            }
                          >
                            <Target size={13} /> {activeBounty ? 'Retirer prime' : 'Prime 🪙'}
                          </button>
                        )}
                        {phase === 'active' && (p.role === 'seeker' || p.role === 'spectator') && (
                          <button type="button" className="btn btn-sm btn-outline-cyan grow" disabled={!online} onClick={() => run(`rev-${p.id}`, () => gmActions.revive(p.id, 10), `${p.displayName} réanimé (bouclier 10s) !`)}>
                            <Heart size={13} /> Réanimer (+10s bouclier)
                          </button>
                        )}
                        {isDedicatedGm && !isMe && (
                          <button type="button" className="btn btn-sm btn-outline-violet" disabled={!online} onClick={() => run(`tr-${p.id}`, () => gmActions.transferGm(p.id, 'spectator'), `GM transféré à ${p.displayName}.`)}>
                            <Crown size={13} /> Transférer GM
                          </button>
                        )}
                      </div>

                      {/* Economy, Boost Grant & Shop Lock */}
                      {s.economyEnabled && p.role !== 'gm' && (
                        <div className="col gap-6">
                          <div className="row gap-4 wrap">
                            <span className="tiny muted row gap-4"><Coins size={12} /> Pièces :</span>
                            {[-25, 25, 100].map((d) => (
                              <button
                                key={d}
                                type="button"
                                className="btn btn-sm btn-surface"
                                style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.72rem' }}
                                disabled={!online}
                                onClick={() => run(`coins-${p.id}-${d}`, () => gmActions.adjustCoins(p.id, d), `${d > 0 ? `+${d}` : d} 🪙 → ${p.displayName}`)}
                              >
                                {d > 0 ? `+${d}` : d} 🪙
                              </button>
                            ))}
                            <button
                              type="button"
                              className={`btn btn-sm ${p.shopLocked ? 'btn-danger' : 'btn-ghost'}`}
                              style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.72rem', marginLeft: 'auto' }}
                              disabled={!online}
                              onClick={() =>
                                run(
                                  `slk-${p.id}`,
                                  () => gmActions.bulkAction({ action: 'lock_shop_player', userId: p.id, locked: !p.shopLocked }),
                                  p.shopLocked ? `Boutique débloquée pour ${p.displayName}.` : `Boutique bloquée pour ${p.displayName}.`,
                                )
                              }
                              data-testid={`gm-lock-shop-${p.username}`}
                            >
                              {p.shopLocked ? <><Unlock size={12} /> Débloquer boutique</> : <><Lock size={12} /> Bloquer boutique</>}
                            </button>
                          </div>
                          <div className="row gap-4 wrap">
                            <select
                              className="select grow"
                              style={{ minHeight: 30, padding: '3px 24px 3px 8px', fontSize: '0.73rem' }}
                              value={grantKind}
                              onChange={(e) => setGrantKind(e.target.value as ShopBoostKind)}
                              aria-label="Boost à offrir"
                            >
                              {SHOP_BOOST_DEFAULTS.map((b) => <option key={b.kind} value={b.kind}>{b.fallbackIcon} {b.label}</option>)}
                            </select>
                            <button type="button" className="btn btn-sm btn-cyan" disabled={!online} onClick={() => run(`gb-${p.id}`, () => gmActions.grantBoost(p.id, grantKind, { activateNow: false }), `Boost offert à ${p.displayName}.`)}>
                              <Zap size={12} /> Offrir
                            </button>
                            <button type="button" className="btn btn-sm btn-ghost" disabled={!online} onClick={() => run(`cb-${p.id}`, () => gmActions.clearBoosts(p.id, { clearActive: true, clearInventory: true }), `Boosts de ${p.displayName} purgés.`)}>
                              Purger
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Moderation (Mute / Kick) */}
                      {!isMe && (
                        <div className="row gap-6 wrap">
                          <button
                            type="button"
                            className={`btn btn-sm grow ${p.chatMuted ? 'btn-danger' : 'btn-ghost'}`}
                            disabled={!online}
                            onClick={() => run(`mc-${p.id}`, () => gmActions.mute(p.id, { chatMuted: !p.chatMuted }), p.chatMuted ? 'Chat réactivé.' : `${p.displayName} muté en chat.`)}
                          >
                            {p.chatMuted ? 'Réactiver chat' : 'Mute chat'}
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm grow ${p.voiceMuted ? 'btn-danger' : 'btn-ghost'}`}
                            disabled={!online}
                            onClick={() => run(`mv-${p.id}`, () => gmActions.mute(p.id, { voiceMuted: !p.voiceMuted }), p.voiceMuted ? 'Micro réactivé.' : `Micro de ${p.displayName} coupé.`)}
                          >
                            <MicOff size={13} /> {p.voiceMuted ? 'Unmute vocal' : 'Mute vocal'}
                          </button>
                          {kickConfirmId === p.id ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={!online}
                              onClick={() => run(`k-${p.id}`, async () => { await gmActions.kick(p.id, 'Exclu par le GM.'); setKickConfirmId(null); }, `${p.displayName} exclu.`)}
                            >
                              Confirmer exclusion
                            </button>
                          ) : (
                            <button type="button" className="btn btn-sm btn-outline-danger" disabled={!online} onClick={() => setKickConfirmId(p.id)}>
                              <UserMinus size={13} /> Exclure
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Status Summary */}
      <section className="card tight gm-status-card">
        <div className="eyebrow accent mb-8">// Télémétrie manche</div>
        <div className="gm-status-grid">
          <div><span className="eyebrow">Cacheurs</span><strong className="mono cyan">{hiders.length}</strong></div>
          <div><span className="eyebrow">Chasseurs</span><strong className="mono orange">{seekers.length}</strong></div>
          <div><span className="eyebrow">Coffres</span><strong className="mono" style={{ color: 'var(--coin-text)' }}>{chests.length}</strong></div>
          <div><span className="eyebrow">Pings</span><strong className="mono">{state.pings.length}</strong></div>
        </div>
        {zone?.nextChangeAt && zone.enabled && (
          <div className="tiny muted mt-8">
            <Sparkles size={11} /> Prochain changement de zone dans <strong className="mono">{formatClock(Math.max(0, zone.nextChangeAt - serverNow))}</strong>
          </div>
        )}
      </section>

      {/* End Game Modal */}
      <Modal
        open={endOpen}
        onClose={() => { if (busy !== 'end') setEndOpen(false); }}
        eyebrow="// Fin de partie"
        title="Terminer la manche"
        size="narrow"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEndOpen(false)} disabled={busy === 'end'}>Annuler</button>
            <button type="button" className="btn btn-danger btn-cut" onClick={finish} disabled={busy === 'end'} data-testid="gm-end-confirm">
              {busy === 'end' ? <span className="spinner light" /> : <Flag size={17} />} Terminer & afficher les tracés
            </button>
          </>
        )}
      >
        <div className="col gap-16">
          <div className="field">
            <label>Issue de la partie</label>
            <Segmented
              options={[{ value: 'seekers', label: 'Chasseurs' }, { value: 'hiders', label: 'Cacheurs' }, { value: 'draw', label: 'Égalité' }]}
              value={winner}
              onChange={setWinner}
              tone="orange"
              ariaLabel="Vainqueur"
            />
          </div>
          <div className="field">
            <label htmlFor="end-message">Message de fin <span className="faint">(optionnel)</span></label>
            <input id="end-message" className="input" value={endMessage} onChange={(e) => setEndMessage(e.target.value)} placeholder="ex. Belle cachette dans le parc !" maxLength={200} />
          </div>
          <p className="field-hint">Toutes les positions et tous les tracés seront révélés sur la carte. La partie rejoindra l’historique de chaque joueur.</p>
        </div>
      </Modal>
    </div>
  );
}
