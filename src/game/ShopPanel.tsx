import { useMemo, useState } from 'react';
import { Backpack, Clock, Crosshair, Lock, MapPin, Settings2, ShoppingBag, Sparkles, Store, Zap } from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { EmptyState, Segmented } from '../components/ui';
import { isCustomEmojiShortcode } from '../lib/emojis';
import { formatClock } from '../lib/format';
import { SHOP_BOOST_MAP } from '../lib/presets';
import type { PlayerActiveEffects, ShopBoostDef, ShopBoostKind } from '../lib/types';
import { toast } from '../store/toast';
import { useGame } from './context';

type ShopFilter = 'role' | 'all' | 'inventory';

function activeRemainingMs(kind: string, eff: PlayerActiveEffects | undefined, nowMs: number): number {
  if (!eff) return 0;
  switch (kind) {
    case 'ghost': return eff.ghostUntil ? Math.max(0, eff.ghostUntil - nowMs) : 0;
    case 'shield': return eff.shieldCharges > 0 && eff.shieldUntil ? Math.max(0, eff.shieldUntil - nowMs) : 0;
    case 'jammer': return eff.jammerUntil ? Math.max(0, eff.jammerUntil - nowMs) : 0;
    case 'smoke_veil': return eff.smokeVeilUntil ? Math.max(0, eff.smokeVeilUntil - nowMs) : 0;
    case 'tracker': return eff.trackerUntil ? Math.max(0, eff.trackerUntil - nowMs) : 0;
    case 'tag_reach': return eff.tagReachUntil ? Math.max(0, eff.tagReachUntil - nowMs) : 0;
    case 'coin_surge': return eff.coinSurgeUntil ? Math.max(0, eff.coinSurgeUntil - nowMs) : 0;
    default: return 0;
  }
}

function renderBoostVisual(shortcode: unknown, fallbackIcon: unknown, size: number) {
  if (typeof shortcode === 'string' && isCustomEmojiShortcode(shortcode)) {
    return <CustomEmoji code={shortcode} size={size} />;
  }
  const ico = typeof fallbackIcon === 'string' && fallbackIcon.trim() ? fallbackIcon.trim() : '⚡';
  return (
    <span aria-hidden="true" style={{ fontSize: Math.round(size * 0.78), lineHeight: 1 }}>
      {ico}
    </span>
  );
}

function safeBoostLabel(kind: string, def?: Partial<ShopBoostDef> | null): string {
  if (def?.label && typeof def.label === 'string') return def.label;
  const known = SHOP_BOOST_MAP[kind as ShopBoostKind];
  if (known?.label) return known.label;
  return String(kind || 'Boost')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function ShopPanel() {
  const { state, serverNow, online, shopCatalog, shop, setPickMode, openTab } = useGame();
  const me = state.me;
  const s = state.settings;
  const economy = me.economy;
  const eff = me.activeEffects;
  const role = me.role;
  const phase = state.phase;

  const [filter, setFilter] = useState<ShopFilter>('role');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [trackerTargetId, setTrackerTargetId] = useState<string>('');

  const hiders = useMemo(() => state.players.filter((p) => p.role === 'hider'), [state.players]);
  const inventory = economy?.inventory || [];
  const coins = economy?.coins ?? 0;
  const cooldowns = economy?.cooldowns || {};
  const purchasesByKind = economy?.purchasesByKind || {};
  const maxSlots = s.maxInventorySlots || 4;
  const shopClosed = s.shopOpen === false;
  const shopLocked = Boolean(me.shopLocked);
  const isPlayableBuyer = role === 'hider' || role === 'seeker';
  const canBuyNow =
    isPlayableBuyer &&
    (phase === 'active' || phase === 'hiding') &&
    online &&
    !me.actionsLocked &&
    !shopClosed &&
    !shopLocked;
  const canActivateNow = isPlayableBuyer && phase === 'active' && online && !me.actionsLocked;

  const passiveRate = role === 'seeker' ? s.seekerPassiveCoinsAmount : s.passiveCoinsAmount;
  const coinSurgeMs = activeRemainingMs('coin_surge', eff, serverNow);
  const nextPassiveMs = economy?.nextPassiveCoinAt ? Math.max(0, economy.nextPassiveCoinAt - serverNow) : null;

  const catalogByKind = useMemo(() => {
    const map = new Map<string, ShopBoostDef>();
    for (const item of shopCatalog) {
      if (item && item.kind) map.set(String(item.kind), item);
    }
    return map;
  }, [shopCatalog]);

  const enabledCount = useMemo(
    () => shopCatalog.filter((b) => b && b.enabled !== false).length,
    [shopCatalog],
  );

  const visibleBoosts = useMemo(() => {
    const safeList = (shopCatalog || []).filter((b): b is ShopBoostDef => Boolean(b && b.kind));
    if (filter === 'all') return safeList;
    if (filter === 'role' && isPlayableBuyer) {
      return safeList.filter(
        (b) => b.enabled !== false && Array.isArray(b.allowedRoles) && b.allowedRoles.includes(role as 'hider' | 'seeker'),
      );
    }
    return safeList.filter((b) => b.enabled !== false);
  }, [shopCatalog, filter, isPlayableBuyer, role]);

  if (!s.economyEnabled || !s.shopEnabled) {
    return (
      <EmptyState icon={<ShoppingBag size={24} />} title="Boutique désactivée">
        L’économie ou la boutique tactique est désactivée pour cette manche.
        {me.canManage && (
          <div className="mt-12">
            <button type="button" className="btn btn-sm btn-surface" onClick={() => openTab('reglages')}>
              <Settings2 size={14} /> Activer dans les réglages
            </button>
          </div>
        )}
      </EmptyState>
    );
  }

  async function handleBuy(b: ShopBoostDef, activateNow: boolean) {
    const key = `buy-${b.kind}-${activateNow ? 'now' : 'inv'}`;
    setBusyKey(key);
    try {
      const opts: { activateNow?: boolean; targetUserId?: string } = { activateNow };
      if (activateNow && b.kind === 'tracker' && trackerTargetId) {
        opts.targetUserId = trackerTargetId;
      }
      await shop.buyBoost(b.kind, opts);
      const label = safeBoostLabel(String(b.kind), b);
      toast(
        activateNow ? `⚡ ${label} acheté et activé !` : `🎒 ${label} ajouté à ton inventaire.`,
        'success',
      );
    } catch (err: any) {
      toast(err?.message || 'Achat impossible.', 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleActivateItem(itemId: string, kind: ShopBoostKind) {
    setBusyKey(`act-${itemId}`);
    try {
      const opts: { itemId: string; kind: ShopBoostKind; targetUserId?: string } = { itemId, kind };
      if (kind === 'tracker' && trackerTargetId) opts.targetUserId = trackerTargetId;
      await shop.activateBoost(opts);
      const def = catalogByKind.get(String(kind)) || SHOP_BOOST_MAP[kind as ShopBoostKind];
      toast(`⚡ ${safeBoostLabel(String(kind), def)} activé !`, 'success');
    } catch (err: any) {
      toast(err?.message || 'Activation impossible.', 'danger');
    } finally {
      setBusyKey(null);
    }
  }

  function triggerDecoyMapPick() {
    setPickMode('decoy');
    toast('Touche la carte (≤ 300 m) pour placer ton leurre !', 'info');
  }

  return (
    <div className="shop-panel col gap-10" data-testid="shop-panel">
      {/* Shop Closed / Locked Banners */}
      {shopClosed && (
        <div className="shop-status-banner closed" role="status" data-testid="shop-closed-banner">
          <Store size={16} style={{ flex: 'none' }} />
          <div className="grow">
            <strong>Boutique fermée par le GM</strong>
            <div className="tiny muted">Les nouveaux achats sont suspendus. Ton inventaire reste utilisable.</div>
          </div>
          {me.canManage && (
            <button type="button" className="btn btn-sm btn-surface" onClick={() => openTab('gm')}>
              Ouvrir (GM)
            </button>
          )}
        </div>
      )}

      {!shopClosed && shopLocked && (
        <div className="shop-status-banner locked" role="alert" data-testid="shop-locked-banner">
          <Lock size={16} style={{ flex: 'none' }} />
          <div className="grow">
            <strong>Accès boutique verrouillé par le GM</strong>
            <div className="tiny muted">Tu ne peux plus acheter de boosts tant que le GM maintient ce verrou.</div>
          </div>
        </div>
      )}

      {/* Wallet & Income Header */}
      <section className="card tight" style={{ borderColor: 'color-mix(in srgb, var(--coin) 36%, transparent)' }}>
        <div className="row between gap-8 wrap">
          <div className="row gap-10">
            <CustomEmoji code=":coin:" size={30} />
            <div>
              <div className="eyebrow" style={{ color: 'var(--coin-text)' }}>// Portefeuille</div>
              <div className="row gap-6">
                <strong className="mono" style={{ fontSize: '1.45rem', lineHeight: 1.1 }} data-testid="shop-coins">{coins}</strong>
                <span className="small muted">pièces</span>
                {coinSurgeMs > 0 && (
                  <span className="pill amber">×2 · {Math.ceil(coinSurgeMs / 1000)}s</span>
                )}
              </div>
            </div>
          </div>

          <div className="row gap-6 wrap">
            {isPlayableBuyer && s.passiveCoinsEnabled && passiveRate > 0 && (
              <span className="pill" title="Revenu passif de survie">
                +{coinSurgeMs > 0 ? passiveRate * 2 : passiveRate} / {s.passiveCoinsIntervalSec}s
                {phase === 'active' && nextPassiveMs != null ? ` (${formatClock(nextPassiveMs)})` : ''}
              </span>
            )}
            {isPlayableBuyer && (
              <span className="pill cyan">
                <Backpack size={12} /> {inventory.length}/{maxSlots}
              </span>
            )}
          </div>
        </div>

        {me.actionsLocked && (
          <div className="row gap-8 mt-8" style={{ padding: '7px 9px', borderRadius: 9, background: 'var(--danger-soft)', color: 'var(--danger-2)', fontSize: '0.78rem' }}>
            <Lock size={14} />
            <span>Escouade séparée : la boutique et l’activation de boosts sont verrouillées jusqu’au regroupement.</span>
          </div>
        )}

        {!isPlayableBuyer && (
          <div className="tiny muted mt-8">
            Aperçu du catalogue : seuls les cacheurs et chasseurs achètent des boosts.{me.canManage ? ' En tant que GM, tu peux personnaliser la boutique ou offrir des boosts depuis la Console GM.' : ''}
          </div>
        )}
      </section>

      {/* Filter Tabs */}
      <Segmented<ShopFilter>
        size="sm"
        value={filter}
        onChange={setFilter}
        tone="orange"
        ariaLabel="Filtrer la boutique"
        options={[
          { value: 'role', label: isPlayableBuyer ? 'Mon rôle' : `Actifs (${enabledCount})` },
          { value: 'all', label: `Tous (${shopCatalog.length})` },
          { value: 'inventory', label: `Sac (${inventory.length})` },
        ]}
      />

      {/* Quick Inventory Strip */}
      {isPlayableBuyer && inventory.length > 0 && (
        <section className="card tight" data-testid="shop-inventory">
          <div className="row between mb-8">
            <div className="eyebrow accent">// Inventaire prêt · {inventory.length}/{maxSlots}</div>
            <span className="tiny muted">1 clic pour activer</span>
          </div>
          <div className="col gap-6">
            {inventory.map((item) => {
              const def = catalogByKind.get(String(item.kind)) || SHOP_BOOST_MAP[item.kind as ShopBoostKind];
              const cdMs = cooldowns[item.kind] ? Math.max(0, cooldowns[item.kind]! - serverNow) : 0;
              const actMs = activeRemainingMs(String(item.kind), eff, serverNow);
              return (
                <div
                  key={item.id}
                  className="row between gap-8 wrap"
                  style={{ padding: '7px 9px', borderRadius: 10, background: 'var(--bg-deep)', border: '1px solid var(--line)' }}
                  data-testid={`inv-item-${item.kind}`}
                >
                  <div className="row gap-8 grow" style={{ minWidth: 0 }}>
                    {renderBoostVisual(def?.emojiShortcode, def?.fallbackIcon, 22)}
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="row gap-6">
                        <strong className="small truncate">{safeBoostLabel(String(item.kind), def)}</strong>
                        <span className="pill" style={{ padding: '1px 5px', fontSize: '0.6rem' }}>
                          {item.source === 'chest' ? 'Coffre' : item.source === 'gm' ? 'GM' : 'Acheté'}
                        </span>
                      </div>
                      <div className="tiny muted truncate">{def?.shortDesc || 'Boost tactique'}</div>
                    </div>
                  </div>
                  <div className="row gap-6">
                    {item.kind === 'decoy' && canActivateNow && cdMs === 0 && (
                      <button type="button" className="btn btn-sm btn-surface" onClick={triggerDecoyMapPick} title="Placer sur la carte">
                        <MapPin size={13} /> Carte
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!canActivateNow || cdMs > 0 || actMs > 0 || busyKey === `act-${item.id}`}
                      onClick={() => handleActivateItem(item.id, item.kind)}
                      data-testid={`activate-inv-${item.kind}`}
                    >
                      <Zap size={13} /> {actMs > 0 ? `${Math.ceil(actMs / 1000)}s` : cdMs > 0 ? `Rech. ${Math.ceil(cdMs / 1000)}s` : 'Activer'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {filter === 'inventory' && inventory.length === 0 && (
        <EmptyState icon={<Backpack size={22} />} title="Inventaire vide">
          Achète un boost ci-dessous ou ouvre un coffre doré sur la carte pour stocker des boosts tactiques.
        </EmptyState>
      )}

      {/* Tactical Boost Catalog Grid */}
      {filter !== 'inventory' && visibleBoosts.length === 0 && (
        <EmptyState icon={<ShoppingBag size={22} />} title="Aucun boost disponible">
          Aucun boost n’est actuellement activé pour ton rôle.
        </EmptyState>
      )}

      {filter !== 'inventory' && visibleBoosts.length > 0 && (
        <div className="shop-grid">
          {visibleBoosts.map((b) => {
            const kindKey = String(b.kind);
            const fallbackDef = SHOP_BOOST_MAP[b.kind as ShopBoostKind];
            const label = safeBoostLabel(kindKey, b);
            const shortDesc = b.shortDesc || fallbackDef?.shortDesc || 'Boost tactique';
            const allowedRoles = Array.isArray(b.allowedRoles) ? b.allowedRoles : [];
            const isEnabled = b.enabled !== false;
            const roleAllowed = isPlayableBuyer && allowedRoles.includes(role as 'hider' | 'seeker');
            const actMs = activeRemainingMs(kindKey, eff, serverNow);
            const cdMs = cooldowns[b.kind] ? Math.max(0, cooldowns[b.kind]! - serverNow) : 0;
            const price = Number.isFinite(Number(b.price)) ? Number(b.price) : 0;
            const durationSec = Number.isFinite(Number(b.durationSec)) ? Number(b.durationSec) : 0;
            const cooldownSec = Number.isFinite(Number(b.cooldownSec)) ? Number(b.cooldownSec) : 0;
            const canAfford = coins >= price;
            const invFull = inventory.length >= maxSlots;
            const boughtByMe = Number(purchasesByKind[b.kind] || 0);
            const playerLimitReached = b.maxPerPlayer != null && boughtByMe >= b.maxPerPlayer;
            const remainingStock = b.globalStock != null ? (b.remainingGlobalStock ?? b.globalStock) : null;
            const outOfStock = remainingStock !== null && remainingStock <= 0;
            const roleLabel =
              allowedRoles.length >= 2
                ? 'Tous'
                : allowedRoles[0] === 'hider'
                  ? 'Cacheur'
                  : allowedRoles[0] === 'seeker'
                    ? 'Chasseur'
                    : 'Aucun';
            const roleTone =
              allowedRoles.length >= 2
                ? 'amber'
                : allowedRoles[0] === 'hider'
                  ? 'cyan'
                  : allowedRoles[0] === 'seeker'
                    ? 'orange'
                    : '';

            return (
              <div
                key={kindKey}
                className={`shop-card ${actMs > 0 ? 'active-boost' : ''} ${!isEnabled || outOfStock || playerLimitReached || (roleAllowed && !canAfford && actMs === 0) ? 'cant-afford' : ''}`}
                data-testid={`shop-card-${kindKey}`}
                style={{
                  justifyContent: 'space-between',
                  opacity: !isEnabled ? 0.52 : isPlayableBuyer && !roleAllowed ? 0.62 : undefined,
                }}
              >
                <div className="col gap-6">
                  <div className="row between gap-6">
                    <span className="shop-card-icon">
                      {renderBoostVisual(b.emojiShortcode ?? fallbackDef?.emojiShortcode, b.fallbackIcon ?? fallbackDef?.fallbackIcon, 26)}
                    </span>
                    <div className="col gap-4" style={{ alignItems: 'flex-end' }}>
                      <span className={`pill ${roleTone}`} style={{ padding: '2px 6px', fontSize: '0.62rem' }}>
                        {roleLabel}
                      </span>
                      {!isEnabled && (
                        <span className="pill danger" style={{ padding: '1px 5px', fontSize: '0.58rem' }}>
                          Désactivé
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <strong className="small" style={{ display: 'block' }}>{label}</strong>
                    <p className="tiny muted mt-4" style={{ lineHeight: 1.35 }}>{shortDesc}</p>
                  </div>

                  <div className="row gap-6 wrap tiny faint mono">
                    <span><Clock size={10} /> {durationSec > 0 ? `${durationSec}s` : 'Instantané'}</span>
                    <span>· rech. {cooldownSec}s</span>
                  </div>

                  {(b.globalStock != null || b.maxPerPlayer != null) && (
                    <div className="row gap-4 wrap" data-testid={`shop-stock-${kindKey}`}>
                      {b.globalStock != null && (
                        <span
                          className={`pill ${outOfStock ? 'danger' : 'cyan'}`}
                          style={{ padding: '1px 6px', fontSize: '0.6rem' }}
                        >
                          Stock {remainingStock}/{b.globalStock}
                        </span>
                      )}
                      {b.maxPerPlayer != null && (
                        <span
                          className={`pill ${playerLimitReached ? 'danger' : ''}`}
                          style={{ padding: '1px 6px', fontSize: '0.6rem' }}
                        >
                          Max {isPlayableBuyer ? `${boughtByMe}/` : ''}{b.maxPerPlayer}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Optional target selector for Tracker */}
                  {b.kind === 'tracker' && isEnabled && role === 'seeker' && hiders.length > 0 && (
                    <select
                      className="select"
                      style={{ minHeight: 30, padding: '3px 24px 3px 8px', fontSize: '0.72rem' }}
                      value={trackerTargetId}
                      onChange={(e) => setTrackerTargetId(e.target.value)}
                      aria-label="Cible du traqueur"
                    >
                      <option value="">Cible : plus proche</option>
                      {hiders.map((h) => (
                        <option key={h.id} value={h.id}>{h.displayName}</option>
                      ))}
                    </select>
                  )}

                  {/* Optional map placement for Decoy */}
                  {b.kind === 'decoy' && isEnabled && !shopClosed && !shopLocked && role === 'hider' && phase === 'active' && (
                    <button type="button" className="btn btn-sm btn-ghost" style={{ justifyContent: 'flex-start', padding: '4px 6px', fontSize: '0.72rem' }} onClick={triggerDecoyMapPick}>
                      <MapPin size={12} /> Placer le leurre sur la carte
                    </button>
                  )}
                </div>

                {/* Smart CTA */}
                <div className="col gap-4 mt-4">
                  {!isEnabled ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Désactivé par le GM
                    </button>
                  ) : actMs > 0 ? (
                    <button type="button" className="btn btn-sm btn-cyan btn-block" disabled>
                      <Sparkles size={13} /> Actif · {Math.ceil(actMs / 1000)}s
                    </button>
                  ) : cdMs > 0 ? (
                    <button type="button" className="btn btn-sm btn-surface btn-block" disabled>
                      <Clock size={13} /> Recharge · {Math.ceil(cdMs / 1000)}s
                    </button>
                  ) : shopClosed ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Boutique fermée
                    </button>
                  ) : shopLocked ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Accès verrouillé
                    </button>
                  ) : outOfStock ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Stock épuisé
                    </button>
                  ) : playerLimitReached ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Limite atteinte ({b.maxPerPlayer})
                    </button>
                  ) : !roleAllowed ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      {isPlayableBuyer ? `Réservé : ${roleLabel}` : `${price} 🪙`}
                    </button>
                  ) : !canAfford ? (
                    <button type="button" className="btn btn-sm btn-ghost btn-block" disabled>
                      Manque {price - coins} 🪙
                    </button>
                  ) : phase === 'active' ? (
                    <div className="row gap-4">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary grow"
                        disabled={!canBuyNow || busyKey === `buy-${kindKey}-now`}
                        onClick={() => handleBuy(b, true)}
                        data-testid={`shop-buy-now-${kindKey}`}
                      >
                        <Zap size={13} /> {price} 🪙
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-surface"
                        title={invFull ? 'Inventaire plein' : 'Acheter et stocker'}
                        disabled={!canBuyNow || invFull || busyKey === `buy-${kindKey}-inv`}
                        onClick={() => handleBuy(b, false)}
                        data-testid={`shop-buy-store-${kindKey}`}
                      >
                        <Backpack size={13} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-surface btn-block"
                      disabled={!canBuyNow || invFull || busyKey === `buy-${kindKey}-inv`}
                      onClick={() => handleBuy(b, false)}
                      data-testid={`shop-buy-store-${kindKey}`}
                    >
                      <Crosshair size={13} /> {invFull ? 'Sac plein' : phase === 'hiding' ? `Stocker · ${price} 🪙` : `${price} 🪙 (en chasse)`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
