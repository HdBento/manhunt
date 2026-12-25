import { Crosshair, Eye, Heart, MapPin, PackageOpen, Radio, Target, X } from 'lucide-react';
import type { GameState, GeoFix, LootChest, Player, Squad } from '../lib/types';
import { formatClock, formatDistance } from '../lib/format';
import { haversineMeters } from '../lib/geo';
import { Avatar, RoleBadge } from './ui';
import { CustomEmoji } from './CustomEmoji';

export interface MapGmMarker {
  id: string;
  lat: number;
  lng: number;
  label: string;
  kind: 'objective' | 'danger' | 'safe' | 'bonus' | 'info';
  expiresAt?: number | null;
  createdByName?: string;
}

export interface MapBounty {
  id?: string;
  targetUserId: string;
  rewardCoins: number;
  expiresAt?: number | null;
  reason?: string | null;
}

export interface MapPopoverTarget {
  x: number;
  y: number;
  lat: number;
  lng: number;
  players: Player[];
  chest?: LootChest | null;
  gmMarker?: MapGmMarker | null;
  hasHub?: boolean;
}

export interface MapEntityPopoverProps {
  target: MapPopoverTarget | null;
  state: GameState;
  myFix: GeoFix | null;
  containerWidth: number;
  containerHeight: number;
  topInsetPx?: number;
  bottomInsetPx?: number;
  bounties?: MapBounty[];
  onClose: () => void;
  onCenter?: (lat: number, lng: number) => void;
  onTagPlayer?: (player: Player) => void;
  onForcePingPlayer?: (player: Player) => void;
  onRevivePlayer?: (player: Player) => void;
  onCollectChest?: (chest: LootChest) => void;
}

const GM_MARKER_META: Record<MapGmMarker['kind'], { icon: string; kindLabel: string }> = {
  objective: { icon: '🎯', kindLabel: 'Objectif GM' },
  danger: { icon: '⚠️', kindLabel: 'Zone dangereuse' },
  safe: { icon: '🛡️', kindLabel: 'Zone sûre' },
  bonus: { icon: '⭐', kindLabel: 'Point bonus' },
  info: { icon: '📌', kindLabel: 'Repère GM' },
};

/**
 * Interactive tap-to-inspect popover for single map markers, multi-player Stack Pins,
 * Loot Chests, and GM Custom Map Markers. Clamped cleanly within HUD safe margins.
 */
export function MapEntityPopover({
  target,
  state,
  myFix,
  containerWidth,
  containerHeight,
  topInsetPx = 14,
  bottomInsetPx = 20,
  bounties = [],
  onClose,
  onCenter,
  onTagPlayer,
  onForcePingPlayer,
  onRevivePlayer,
  onCollectChest,
}: MapEntityPopoverProps) {
  if (!target) return null;

  const squadById = new Map<string, Squad>((state.squads || []).map((s) => [s.id, s]));
  const me = state.me;
  const myLat = myFix?.lat ?? me.lat ?? null;
  const myLng = myFix?.lng ?? me.lng ?? null;
  const nowMs = state.serverNow || Date.now();

  const bountyByUser = new Map<string, MapBounty>();
  for (const b of bounties) {
    if (!b || !b.targetUserId) continue;
    if (b.expiresAt && b.expiresAt <= nowMs) continue;
    const prev = bountyByUser.get(b.targetUserId);
    if (!prev || b.rewardCoins > prev.rewardCoins) {
      bountyByUser.set(b.targetUserId, b);
    }
  }

  const popW = Math.min(300, Math.max(220, containerWidth - 24));
  const estH = Math.min(
    300,
    72 +
      target.players.length * 68 +
      (target.chest ? 64 : 0) +
      (target.gmMarker ? 64 : 0) +
      (target.hasHub ? 32 : 0),
  );
  const left = Math.max(12, Math.min(containerWidth - popW - 12, target.x - popW / 2));
  const preferTop = target.y - estH - 18;
  const maxTop = Math.max(topInsetPx, containerHeight - bottomInsetPx - estH - 12);
  const top =
    preferTop >= topInsetPx
      ? Math.min(preferTop, maxTop)
      : Math.max(topInsetPx, Math.min(target.y + 18, maxTop));

  const title = target.chest
    ? `Coffre ${target.chest.tier === 'epic' ? 'Épique' : target.chest.tier === 'rare' ? 'Rare' : 'Commun'}`
    : target.gmMarker
      ? GM_MARKER_META[target.gmMarker.kind]?.kindLabel || 'Repère GM'
      : target.players.length > 1
        ? `${target.players.length} joueurs ici`
        : target.players[0]?.displayName || 'Repère';

  return (
    <div
      className="map-entity-popover"
      style={{ left, top, width: popW }}
      role="dialog"
      aria-label={title}
      data-testid="map-entity-popover"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="map-popover-head">
        <div className="row gap-6 grow">
          <span className="eyebrow accent truncate">{title}</span>
        </div>
        <div className="row gap-4">
          {onCenter && (
            <button
              type="button"
              className="emoji-picker-close"
              onClick={() => onCenter(target.lat, target.lng)}
              title="Centrer ici"
              aria-label="Centrer sur ce point"
            >
              <MapPin size={14} />
            </button>
          )}
          <button
            type="button"
            className="emoji-picker-close"
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="map-popover-list">
        {target.hasHub && (
          <div className="map-popover-row">
            <span style={{ fontSize: 16 }}>🏁</span>
            <div className="grow">
              <strong className="small">{state.settings.hub.label || 'Hub de départ'}</strong>
              <div className="tiny muted">Point de départ</div>
            </div>
          </div>
        )}

        {target.gmMarker && (() => {
          const m = target.gmMarker;
          const meta = GM_MARKER_META[m.kind] || GM_MARKER_META.info;
          const dist = myLat != null && myLng != null ? haversineMeters(myLat, myLng, m.lat, m.lng) : null;
          const remainMs = m.expiresAt ? Math.max(0, m.expiresAt - nowMs) : null;
          return (
            <div className="map-popover-row" data-testid={`popover-gm-marker-${m.id}`}>
              <span style={{ fontSize: 20 }}>{meta.icon}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <strong className="small">{m.label || meta.kindLabel}</strong>
                <div className="row gap-6 wrap tiny muted mt-4">
                  <span>{meta.kindLabel}</span>
                  {dist != null && <span className="mono">à {formatDistance(dist)}</span>}
                  {remainMs != null && <span className="mono">reste {formatClock(remainMs)}</span>}
                </div>
              </div>
            </div>
          );
        })()}

        {target.chest && (() => {
          const c = target.chest;
          const dist = myLat != null && myLng != null ? haversineMeters(myLat, myLng, c.lat, c.lng) : null;
          const collectR = state.settings.chestCollectRadiusMeters || 15;
          const inRange = dist != null && dist <= collectR;
          return (
            <div className="map-popover-row">
              <CustomEmoji code=":chest:" size={26} />
              <div className="grow">
                <strong className="small">
                  {c.coinsRange[0]}–{c.coinsRange[1]} pièces
                </strong>
                <div className="tiny muted">
                  {dist != null ? `à ${formatDistance(dist)}` : 'Position coffre'}
                  {inRange ? ' · À portée !' : ` · Rayon ${collectR} m`}
                </div>
                {inRange && onCollectChest && me.role !== 'gm' && me.role !== 'spectator' && (
                  <div className="map-popover-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-gold"
                      onClick={() => {
                        onCollectChest(c);
                        onClose();
                      }}
                    >
                      <PackageOpen size={13} /> Ouvrir le coffre
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {target.players.map((p) => {
          const isSelf = p.id === me.id;
          const squad = p.squadId ? squadById.get(p.squadId) : null;
          const bounty = bountyByUser.get(p.id) || null;
          const dist =
            !isSelf && myLat != null && myLng != null && p.lat != null && p.lng != null
              ? haversineMeters(myLat, myLng, p.lat, p.lng)
              : null;
          const eff = p.activeEffects;
          const hasGhost = Boolean((eff?.ghostUntil && eff.ghostUntil > nowMs) || (p.effects?.ghostPings || 0) > 0);
          const hasShield = Boolean(eff?.shieldCharges && eff.shieldCharges > 0 && (!eff.shieldUntil || eff.shieldUntil > nowMs));
          const hasTracker = Boolean(eff?.trackerUntil && eff.trackerUntil > nowMs);
          const canTag =
            state.phase === 'active' &&
            me.role === 'seeker' &&
            p.role === 'hider' &&
            !isSelf &&
            Boolean(onTagPlayer);
          const canGmPing =
            state.phase === 'active' &&
            me.canManage &&
            p.role === 'hider' &&
            Boolean(onForcePingPlayer);
          const canGmRevive =
            state.phase === 'active' &&
            me.canManage &&
            (p.role === 'seeker' || p.role === 'spectator') &&
            !isSelf &&
            Boolean(onRevivePlayer);

          return (
            <div className="map-popover-row" key={p.id} data-testid={`popover-player-${p.username}`}>
              <Avatar
                emoji={p.emoji}
                color={p.color}
                size="sm"
                online={p.connected}
                showPresence
                avatarUrl={p.avatarUrl}
                gravatarHash={p.gravatarHash}
              />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row gap-4 wrap">
                  <strong className="small truncate">{isSelf ? `${p.displayName} (Toi)` : p.displayName}</strong>
                  <RoleBadge role={p.role} />
                </div>
                {bounty && (
                  <div className="bounty-pill mt-4" data-testid={`popover-bounty-${p.username}`}>
                    <Target size={11} />
                    <span>Prime +{bounty.rewardCoins}</span>
                    <CustomEmoji code=":coin:" size={12} />
                  </div>
                )}
                <div className="row gap-6 wrap tiny muted mt-4">
                  {squad && (
                    <span className="mono" style={{ color: squad.color }}>
                      [{squad.name}]
                    </span>
                  )}
                  {dist != null && <span className="mono">{formatDistance(dist)}</span>}
                  {p.outsideArea && <span className="danger-text">Hors zone</span>}
                  {hasGhost && <CustomEmoji code=":ghost:" size={14} />}
                  {hasShield && <CustomEmoji code=":shield:" size={14} />}
                  {hasTracker && <CustomEmoji code=":tracker:" size={14} />}
                </div>
                {(canTag || canGmPing || canGmRevive) && (
                  <div className="map-popover-actions">
                    {canTag && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onTagPlayer?.(p);
                          onClose();
                        }}
                      >
                        <Crosshair size={12} /> Toucher
                      </button>
                    )}
                    {canGmPing && (
                      <button
                        type="button"
                        className="btn btn-sm btn-surface"
                        onClick={() => {
                          onForcePingPlayer?.(p);
                          onClose();
                        }}
                      >
                        <Radio size={12} /> Ping
                      </button>
                    )}
                    {canGmRevive && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-cyan"
                        onClick={() => {
                          onRevivePlayer?.(p);
                          onClose();
                        }}
                      >
                        <Heart size={12} /> Réanimer
                      </button>
                    )}
                  </div>
                )}
              </div>
              {me.hasOmniscience && p.economy && (
                <span className="pill gold tiny" style={{ padding: '2px 6px' }}>
                  <CustomEmoji code=":coin:" size={12} /> {p.economy.coins}
                </span>
              )}
              {!p.connected && <Eye size={13} className="faint" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default MapEntityPopover;
