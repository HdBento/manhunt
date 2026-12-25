import {
  now as clock, uuid, haversine, destination, clampToArea, round7, clamp, isLat, isLng, isFiniteNumber,
} from '../utils.js';
import {
  GameError, SHOP_BOOST_MAP, SHOP_BOOST_KINDS, resolveShopBoostDef, ROLE_LABELS,
} from '../gameConstants.js';
import { activePlayCircle, randomPointInActiveZone } from './zone.js';
import { emitTtsCue } from './ttsHelper.js';

export function createDefaultEconomy(settings, now = clock()) {
  return {
    coins: settings?.economyEnabled ? (settings.startingCoins ?? 100) : 0,
    totalCoinsEarned: settings?.economyEnabled ? (settings.startingCoins ?? 100) : 0,
    totalCoinsSpent: 0,
    chestsOpened: 0,
    nextPassiveCoinAt: null,
    inventory: [],
    cooldowns: {},
    purchasesByKind: {},
  };
}

export function createDefaultActiveEffects() {
  return {
    ghostPings: 0,
    decoyNext: false,
    ghostUntil: null,
    shieldCharges: 0,
    shieldUntil: null,
    tagImmunityUntil: null,
    jammerUntil: null,
    smokeVeilUntil: null,
    coinSurgeUntil: null,
    tagReachUntil: null,
    trackerUntil: null,
    trackerTargetId: null,
    trackerTargetIsDecoy: false,
    revealedUntil: null,
    tagStunUntil: null,
  };
}

export function ensurePlayerV2State(player, settings) {
  if (!player.economy || typeof player.economy !== 'object') {
    player.economy = createDefaultEconomy(settings);
  } else {
    player.economy.inventory = Array.isArray(player.economy.inventory) ? player.economy.inventory : [];
    player.economy.cooldowns = player.economy.cooldowns && typeof player.economy.cooldowns === 'object' ? player.economy.cooldowns : {};
    player.economy.purchasesByKind = player.economy.purchasesByKind && typeof player.economy.purchasesByKind === 'object' ? player.economy.purchasesByKind : {};
  }
  player.activeEffects = {
    ...createDefaultActiveEffects(),
    ...(player.effects || {}),
    ...(player.activeEffects || {}),
  };
  // Keep legacy player.effects synchronized with activeEffects.
  player.effects = {
    ghostPings: player.activeEffects.ghostPings || 0,
    decoyNext: !!player.activeEffects.decoyNext,
  };
}

export function coinMultiplier(player, now = clock()) {
  return (player?.activeEffects?.coinSurgeUntil && player.activeEffects.coinSurgeUntil > now) ? 2 : 1;
}

export function isGhostActive(player, now = clock()) {
  return !!(player?.activeEffects?.ghostUntil && player.activeEffects.ghostUntil > now);
}

export function isShieldActive(player, now = clock()) {
  return !!(
    player?.activeEffects?.shieldCharges > 0
    && (!player.activeEffects.shieldUntil || player.activeEffects.shieldUntil > now)
  );
}

export function isSmokeVeilActive(player, now = clock()) {
  return !!(player?.activeEffects?.smokeVeilUntil && player.activeEffects.smokeVeilUntil > now);
}

export function computeBearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2))
    - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  const brng = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return Number.isFinite(brng) ? Math.round(brng) : 0;
}

export function getJammedUntilForSeeker(game, seeker, now = clock()) {
  if (!seeker || seeker.role !== 'seeker' || seeker.lat == null || seeker.lng == null) return null;
  let maxUntil = null;
  for (const p of Object.values(game.players)) {
    if (p.role !== 'hider' || p.lat == null || p.lng == null) continue;
    const until = p.activeEffects?.jammerUntil;
    if (!until || until <= now) continue;
    if (haversine(seeker.lat, seeker.lng, p.lat, p.lng) <= 250) {
      if (maxUntil == null || until > maxUntil) maxUntil = until;
    }
  }
  return maxUntil;
}

export function awardCoins(player, baseAmount, now = clock()) {
  if (!player?.economy || baseAmount <= 0) return { gained: 0, multiplier: 1 };
  const mult = coinMultiplier(player, now);
  const gained = Math.round(baseAmount * mult);
  player.economy.coins += gained;
  player.economy.totalCoinsEarned += gained;
  return { gained, multiplier: mult };
}

export function initEconomyForMatch(game, activeNow) {
  const s = game.settings;
  const intervalMs = Math.max(10000, (s.passiveCoinsIntervalSec || 60) * 1000);
  for (const p of Object.values(game.players)) {
    p.economy = createDefaultEconomy(s, activeNow);
    p.activeEffects = createDefaultActiveEffects();
    p.effects = { ghostPings: 0, decoyNext: false };
    if (s.economyEnabled && s.passiveCoinsEnabled && (p.role === 'hider' || p.role === 'seeker')) {
      p.economy.nextPassiveCoinAt = activeNow + intervalMs;
    }
  }
  game.chests = [];
  game.decoys = [];
  game.nextChestAt = s.economyEnabled && s.chestsEnabled
    ? activeNow + Math.min(s.chestSpawnIntervalSec || 60, 20) * 1000
    : null;
}

export function tickEconomy(manager, game, now = clock()) {
  const s = game.settings;
  let dirty = false;

  // 1. Clean expired timed effects & check broken tracker locks.
  for (const p of Object.values(game.players)) {
    ensurePlayerV2State(p, s);
    const fx = p.activeEffects;
    if (fx.ghostUntil && now >= fx.ghostUntil) { fx.ghostUntil = null; dirty = true; }
    if (fx.shieldUntil && now >= fx.shieldUntil) { fx.shieldUntil = null; fx.shieldCharges = 0; dirty = true; }
    if (fx.tagImmunityUntil && now >= fx.tagImmunityUntil) { fx.tagImmunityUntil = null; dirty = true; }
    if (fx.jammerUntil && now >= fx.jammerUntil) { fx.jammerUntil = null; dirty = true; }
    if (fx.smokeVeilUntil && now >= fx.smokeVeilUntil) { fx.smokeVeilUntil = null; dirty = true; }
    if (fx.coinSurgeUntil && now >= fx.coinSurgeUntil) { fx.coinSurgeUntil = null; dirty = true; }
    if (fx.tagReachUntil && now >= fx.tagReachUntil) { fx.tagReachUntil = null; dirty = true; }
    if (fx.revealedUntil && now >= fx.revealedUntil) { fx.revealedUntil = null; dirty = true; }
    if (fx.tagStunUntil && now >= fx.tagStunUntil) { fx.tagStunUntil = null; dirty = true; }
    if (fx.trackerUntil && now >= fx.trackerUntil) {
      fx.trackerUntil = null;
      fx.trackerTargetId = null;
      fx.trackerTargetIsDecoy = false;
      dirty = true;
    }
    if (fx.trackerUntil && fx.trackerTargetId) {
      if (getJammedUntilForSeeker(game, p, now)) {
        fx.trackerUntil = null;
        fx.trackerTargetId = null;
        fx.trackerTargetIsDecoy = false;
        manager.sendNotice(game, p.id, '⚡ Brouilleur EMP : ton Traqueur a perdu le signal !', 'warning');
        dirty = true;
      } else if (!fx.trackerTargetIsDecoy) {
        const t = game.players[fx.trackerTargetId];
        if (!t || t.role !== 'hider' || isGhostActive(t, now)) {
          fx.trackerUntil = null;
          fx.trackerTargetId = null;
          manager.sendNotice(game, p.id, '🧭 Traqueur : cible perdue (Fantôme ou capturée).', 'info');
          dirty = true;
        }
      } else {
        const d = (game.decoys || []).find((x) => `decoy:${x.id}` === fx.trackerTargetId && x.expiresAt > now);
        if (!d) {
          fx.trackerUntil = null;
          fx.trackerTargetId = null;
          fx.trackerTargetIsDecoy = false;
          dirty = true;
        }
      }
    }
  }

  // 2. Passive survival coins.
  if (s.economyEnabled && s.passiveCoinsEnabled) {
    const intervalMs = Math.max(10000, (s.passiveCoinsIntervalSec || 60) * 1000);
    for (const p of Object.values(game.players)) {
      if (p.role !== 'hider' && p.role !== 'seeker') continue;
      if (p.economy.nextPassiveCoinAt == null) {
        p.economy.nextPassiveCoinAt = now + intervalMs;
        continue;
      }
      if (now >= p.economy.nextPassiveCoinAt) {
        const base = p.role === 'hider' ? (s.passiveCoinsAmount || 0) : (s.seekerPassiveCoinsAmount || 0);
        if (base > 0) {
          awardCoins(p, base, now);
          dirty = true;
        }
        p.economy.nextPassiveCoinAt = now + intervalMs;
      }
    }
  }

  // 3. Loot chests auto-spawn & expiration.
  game.chests = Array.isArray(game.chests) ? game.chests : [];
  if (s.economyEnabled && s.chestsEnabled && game.nextChestAt != null && now >= game.nextChestAt) {
    spawnLootChest(manager, game, null, {}, now);
    game.nextChestAt = now + Math.max(10, s.chestSpawnIntervalSec || 60) * 1000;
    dirty = true;
  }
  const beforeChests = game.chests.length;
  game.chests = game.chests.filter((c) => !c.collectedBy && c.expiresAt > now);
  if (game.chests.length !== beforeChests) dirty = true;

  // 4. Active decoy beacons emitting periodic false pings.
  game.decoys = Array.isArray(game.decoys) ? game.decoys : [];
  const beforeDecoys = game.decoys.length;
  const decoyIntervalMs = Math.min((s.pingIntervalSec || 45) * 1000, 20000);
  for (const d of game.decoys) {
    if (d.expiresAt <= now) continue;
    if (now >= (d.nextPingAt || 0)) {
      d.nextPingAt = now + decoyIntervalMs;
      const owner = game.players[d.ownerId];
      if (owner && owner.role === 'hider') {
        manager.createPing(game, owner, {
          kind: s.pingMode === 'precise' ? 'precise' : 'imprecise',
          lat: d.lat,
          lng: d.lng,
          radiusMeters: s.pingMode === 'precise' ? 0 : manager.effectivePingRadius(game, owner),
          reason: 'auto',
          jitter: false,
          decoy: true,
        });
        dirty = true;
      }
    }
  }
  game.decoys = game.decoys.filter((d) => d.expiresAt > now);
  if (game.decoys.length !== beforeDecoys) dirty = true;

  if (dirty) {
    game._dirty = true;
    manager.scheduleBroadcast(game);
  }
}

export function spawnLootChest(manager, game, actorId = null, opts = {}, now = clock()) {
  const s = game.settings;
  if (actorId) {
    manager.requireManager(game, actorId);
    if (game.phase !== 'active') throw new GameError('Les coffres apparaissent pendant la chasse.');
  }
  game.chests = Array.isArray(game.chests) ? game.chests : [];
  const activeCount = game.chests.filter((c) => !c.collectedBy && c.expiresAt > now).length;
  if (!actorId && activeCount >= (s.maxChests ?? 5)) return null;
  if (actorId && activeCount >= (s.maxChests ?? 5) + 10) throw new GameError('Trop de coffres actifs sur la carte.');

  let tier = ['common', 'rare', 'epic'].includes(opts.tier) ? opts.tier : null;
  if (!tier) {
    const roll = Math.random();
    tier = roll < 0.1 ? 'epic' : roll < 0.35 ? 'rare' : 'common';
  }
  const minC = Math.max(5, s.chestMinCoins ?? 25);
  const maxC = Math.max(minC, s.chestMaxCoins ?? 80);
  const tierMult = tier === 'epic' ? 1.6 : tier === 'rare' ? 1.25 : 1.0;
  const baseRoll = minC + Math.random() * (maxC - minC);
  const coinsReward = isFiniteNumber(opts.coinsReward)
    ? Math.max(0, Math.round(opts.coinsReward))
    : Math.max(minC, Math.round((baseRoll * tierMult) / 5) * 5);

  let bonusBoostKind = null;
  if (opts.bonusBoostKind !== undefined) {
    bonusBoostKind = SHOP_BOOST_KINDS.includes(opts.bonusBoostKind) ? opts.bonusBoostKind : null;
  } else if (Math.random() < (s.chestBoostDropChance ?? 0.25)) {
    bonusBoostKind = 'random';
  }

  const pos = isLat(opts.lat) && isLng(opts.lng)
    ? { lat: round7(opts.lat), lng: round7(opts.lng) }
    : randomPointInActiveZone(game, 0.88);

  const chest = {
    id: uuid(),
    tier,
    lat: pos.lat,
    lng: pos.lng,
    coinsRange: [Math.round(minC * tierMult), Math.round(maxC * tierMult)],
    coinsReward,
    bonusBoostKind,
    spawnedAt: now,
    expiresAt: now + Math.max(20, s.chestTtlSec ?? 240) * 1000,
    collectedBy: null,
    collectedAt: null,
    spawnedByGm: !!actorId,
  };
  game.chests.push(chest);

  manager.addEvent(game, {
    type: 'chest_spawn',
    message: `📦 Un coffre ${tier === 'epic' ? 'épique' : tier === 'rare' ? 'rare' : 'de ravitaillement'} est apparu sur la carte !`,
    audience: 'all',
  });
  emitTtsCue(manager, game, { cueId: 'chest_spawn', priority: 'low', audience: 'all' });

  if (actorId) {
    manager.persist(game);
    manager.broadcastNow(game);
  } else {
    manager.scheduleBroadcast(game);
  }
  return chest;
}

export function collectChestsForPlayer(manager, game, player, now = clock()) {
  const s = game.settings;
  if (!s.economyEnabled || !s.chestsEnabled) return [];
  if (!['hider', 'seeker'].includes(player.role) || player.lat == null) return [];
  const radius = Math.max(5, s.chestCollectRadiusMeters ?? 15);
  const results = [];
  for (const chest of game.chests || []) {
    if (chest.collectedBy || chest.expiresAt <= now) continue;
    if (haversine(player.lat, player.lng, chest.lat, chest.lng) <= radius) {
      results.push(openChest(manager, game, player, chest, now));
    }
  }
  return results;
}

export function collectChestManual(manager, game, userId, chestId, now = clock()) {
  if (game.phase !== 'active') throw new GameError('Les coffres s’ouvrent pendant la chasse.');
  const s = game.settings;
  if (!s.economyEnabled) throw new GameError('L’économie est désactivée dans cette partie.');
  const player = manager.requirePlayer(game, userId);
  if (!['hider', 'seeker'].includes(player.role)) throw new GameError('Seuls les cacheurs et chasseurs peuvent ouvrir des coffres.');
  if (player.lat == null || player.lng == null) throw new GameError('Position GPS requise pour ouvrir un coffre.');
  const chest = (game.chests || []).find((c) => c.id === String(chestId || '') && !c.collectedBy && c.expiresAt > now);
  if (!chest) throw new GameError('Coffre introuvable ou déjà ouvert.');
  const dist = haversine(player.lat, player.lng, chest.lat, chest.lng);
  const radius = Math.max(5, s.chestCollectRadiusMeters ?? 15);
  if (dist > radius) throw new GameError(`Trop loin du coffre (${Math.round(dist)} m, max ${radius} m).`);
  const res = openChest(manager, game, player, chest, now);
  manager.persist(game);
  manager.broadcastNow(game);
  return res;
}

function openChest(manager, game, player, chest, now) {
  ensurePlayerV2State(player, game.settings);
  chest.collectedBy = player.id;
  chest.collectedAt = now;
  const { gained, multiplier } = awardCoins(player, chest.coinsReward, now);
  player.economy.chestsOpened += 1;

  let bonusBoost = null;
  if (chest.bonusBoostKind) {
    let kind = chest.bonusBoostKind;
    if (kind === 'random') {
      const enabledEligible = SHOP_BOOST_KINDS.filter((k) => {
        const d = resolveShopBoostDef(k, game.settings, game.shopStockPurchased);
        return d && d.enabled && d.allowedRoles.includes(player.role);
      });
      const eligible = enabledEligible.length
        ? enabledEligible
        : SHOP_BOOST_KINDS.filter((k) => SHOP_BOOST_MAP[k].allowedRoles.includes(player.role));
      kind = eligible.length ? eligible[Math.floor(Math.random() * eligible.length)] : null;
    }
    const bonusDef = kind ? resolveShopBoostDef(kind, game.settings, game.shopStockPurchased) : null;
    if (bonusDef && bonusDef.allowedRoles.includes(player.role)) {
      const maxSlots = game.settings.maxInventorySlots || 4;
      if (player.economy.inventory.length < maxSlots) {
        bonusBoost = { id: uuid(), kind, acquiredAt: now, source: 'chest' };
        player.economy.inventory.push(bonusBoost);
      }
    }
  }

  manager.sendNotice(
    game,
    player.id,
    `📦 Coffre ouvert ! +${gained} 🪙${bonusBoost ? ` + ${SHOP_BOOST_MAP[bonusBoost.kind].fallbackIcon} ${SHOP_BOOST_MAP[bonusBoost.kind].label}` : ''}`,
    'success',
  );
  manager.addEvent(game, {
    type: 'chest_opened',
    message: `📦 ${player.displayName} a ouvert un coffre (+${gained} 🪙${bonusBoost ? ` et ${SHOP_BOOST_MAP[bonusBoost.kind].label}` : ''}).`,
    audience: player.role === 'hider' ? 'hiders' : 'all',
  });
  const openedPayload = {
    chestId: chest.id,
    userId: player.id,
    userName: player.displayName,
    tier: chest.tier,
    coinsGained: gained,
    bonusBoostKind: bonusBoost?.kind || null,
    lat: chest.lat,
    lng: chest.lng,
  };
  if (player.role === 'hider') {
    for (const [uid, sockets] of game.sockets || []) {
      if (!sockets || sockets.size === 0) continue;
      const member = game.players[uid];
      if (!member) continue;
      if (member.role === 'hider' || manager.hasOmniscience(game, uid)) {
        manager.sendToUser(game.id, uid, 'chest:opened', openedPayload);
      }
    }
  } else {
    manager.emitToGame(game.id, 'chest:opened', openedPayload);
  }
  emitTtsCue(manager, game, { cueId: 'chest_opened', priority: 'normal', audience: 'self', userIds: [player.id] });
  game._dirty = true;
  return { coinsGained: gained, multiplier, bonusBoost };
}

export function awardCaptureCoins(manager, game, seeker, now = clock()) {
  const s = game.settings;
  if (!s.economyEnabled || !seeker) return;
  ensurePlayerV2State(seeker, s);
  const base = s.captureRewardCoins ?? 75;
  if (base > 0) {
    const { gained } = awardCoins(seeker, base, now);
    manager.sendNotice(game, seeker.id, `🪙 +${gained} pièces pour la capture !`, 'success');
  }
  const squadBonus = s.squadCaptureBonusCoins ?? 25;
  if (squadBonus > 0 && seeker.squadId && game.squads?.[seeker.squadId]) {
    for (const mateId of game.squads[seeker.squadId].memberIds) {
      if (mateId === seeker.id) continue;
      const mate = game.players[mateId];
      if (!mate || mate.role !== 'seeker') continue;
      ensurePlayerV2State(mate, s);
      const { gained } = awardCoins(mate, squadBonus, now);
      manager.sendNotice(game, mate.id, `🪙 +${gained} pièces (bonus capture d’escouade) !`, 'success');
    }
  }
}

// ───────────────────────────── Boost Shop & Activation ─────────────────────────────

export function buyShopBoost(manager, game, userId, payload = {}, now = clock()) {
  const s = game.settings;
  if (!s.economyEnabled || !s.shopEnabled) throw new GameError('La boutique de boosts est désactivée.');
  if (s.shopOpen === false) throw new GameError('La boutique est temporairement fermée par le Game Master.');
  if (!['hiding', 'active'].includes(game.phase)) {
    throw new GameError('La boutique est ouverte pendant la cachette et la chasse.');
  }
  const player = manager.requirePlayer(game, userId);
  if (!['hider', 'seeker'].includes(player.role)) throw new GameError('Ton rôle ne peut pas acheter de boosts.');
  if (player.shopLocked) throw new GameError('Ta boutique a été verrouillée par le Game Master.');
  if (player.actionsLocked) throw new GameError('Escouade séparée : boutique verrouillée tant que vous ne vous regroupez pas.');
  ensurePlayerV2State(player, s);
  game.shopStockPurchased = game.shopStockPurchased && typeof game.shopStockPurchased === 'object' ? game.shopStockPurchased : {};

  const kind = String(payload.kind || '');
  const def = resolveShopBoostDef(kind, s, game.shopStockPurchased);
  if (!def) throw new GameError('Boost inconnu.');
  if (!def.enabled) {
    throw new GameError(`Le boost ${def.label} est désactivé dans la boutique.`);
  }
  if (!def.allowedRoles.includes(player.role)) {
    throw new GameError(`Le boost ${def.label} n’est pas disponible pour les ${ROLE_LABELS[player.role]}s.`);
  }
  const playerBought = player.economy.purchasesByKind[kind] || 0;
  if (def.maxPerPlayer !== null && playerBought >= def.maxPerPlayer) {
    throw new GameError(`Limite personnelle atteinte pour ${def.label} (${def.maxPerPlayer} achat${def.maxPerPlayer > 1 ? 's' : ''} max par joueur).`);
  }
  if (def.globalStock !== null && def.remainingGlobalStock <= 0) {
    throw new GameError(`Stock épuisé pour ${def.label} (0/${def.globalStock} restant).`);
  }

  const price = def.price;
  if (player.economy.coins < price) {
    throw new GameError(`Pièces insuffisantes (${player.economy.coins}/${price} 🪙).`);
  }

  const activateNow = payload.activateNow === true;
  if (activateNow && game.phase !== 'active') {
    throw new GameError('Tu pourras activer ce boost dès l’ouverture de la chasse (achète-le en inventaire pour le préparer).');
  }
  if (!activateNow) {
    const maxSlots = s.maxInventorySlots || 4;
    if (player.economy.inventory.length >= maxSlots) {
      throw new GameError(`Inventaire plein (${maxSlots} emplacements max). Utilise un boost d’abord.`);
    }
  } else {
    const cd = player.economy.cooldowns[kind] || 0;
    if (cd > now) {
      throw new GameError(`${def.label} en recharge (${Math.ceil((cd - now) / 1000)} s).`);
    }
  }

  let activated = false;
  if (activateNow) {
    // Apply effect before charging coins so failed activations (e.g., tracker jammed / no targets) never steal coins.
    applyBoostEffect(manager, game, player, kind, payload, now);
    player.economy.coins -= price;
    player.economy.totalCoinsSpent += price;
    activated = true;
  } else {
    player.economy.coins -= price;
    player.economy.totalCoinsSpent += price;
    player.economy.inventory.push({ id: uuid(), kind, acquiredAt: now, source: 'shop' });
    manager.sendNotice(game, player.id, `🛒 ${def.fallbackIcon} ${def.label} acheté (-${price} 🪙).`, 'success');
  }

  player.economy.purchasesByKind[kind] = playerBought + 1;
  game.shopStockPurchased[kind] = (game.shopStockPurchased[kind] || 0) + 1;

  manager.persist(game);
  manager.broadcastNow(game);
  return {
    coins: player.economy.coins,
    inventory: player.economy.inventory,
    activated,
    remainingGlobalStock: def.globalStock === null ? null : Math.max(0, def.remainingGlobalStock - 1),
  };
}

export function activateBoost(manager, game, userId, payload = {}, now = clock()) {
  if (game.phase !== 'active') throw new GameError('Les boosts s’activent pendant la chasse.');
  const player = manager.requirePlayer(game, userId);
  if (!['hider', 'seeker'].includes(player.role)) throw new GameError('Ton rôle ne peut pas activer de boosts.');
  if (player.actionsLocked) throw new GameError('Escouade séparée : activation de boosts verrouillée.');
  ensurePlayerV2State(player, game.settings);

  const inv = player.economy.inventory;
  let idx = -1;
  if (payload.itemId) idx = inv.findIndex((x) => x.id === String(payload.itemId));
  else if (payload.kind) idx = inv.findIndex((x) => x.kind === String(payload.kind));
  if (idx === -1) throw new GameError('Tu ne possèdes pas ce boost dans ton inventaire.');

  const item = inv[idx];
  const def = resolveShopBoostDef(item.kind, game.settings, game.shopStockPurchased);
  if (!def || !def.allowedRoles.includes(player.role)) {
    throw new GameError(`Le boost ${def?.label || item.kind} n’est pas utilisable avec ton rôle actuel.`);
  }
  const cd = player.economy.cooldowns[item.kind] || 0;
  if (cd > now) throw new GameError(`${def.label} en recharge (${Math.ceil((cd - now) / 1000)} s).`);

  // Apply effect before consuming inventory item so failed activations never destroy the item.
  const res = applyBoostEffect(manager, game, player, item.kind, payload, now);
  inv.splice(idx, 1);
  manager.persist(game);
  manager.broadcastNow(game);
  return res;
}

export function applyBoostEffect(manager, game, player, kind, opts = {}, now = clock()) {
  ensurePlayerV2State(player, game.settings);
  const def = resolveShopBoostDef(kind, game.settings, game.shopStockPurchased);
  if (!def) throw new GameError('Boost inconnu.');
  const fx = player.activeEffects;
  const s = game.settings;
  let expiresAt = def.durationSec > 0 ? now + def.durationSec * 1000 : null;

  if (kind === 'ghost') {
    fx.ghostUntil = Math.max(fx.ghostUntil || 0, expiresAt);
    // Break any seeker tracker currently locked onto this hider.
    for (const other of Object.values(game.players)) {
      if (other.activeEffects?.trackerTargetId === player.id) {
        other.activeEffects.trackerUntil = null;
        other.activeEffects.trackerTargetId = null;
        manager.sendNotice(game, other.id, '👻 Signal perdu : ta cible est passée en mode Fantôme !', 'warning');
      }
    }
    manager.sendNotice(game, player.id, `👻 Fantôme actif pendant ${def.durationSec} s : invisible au radar et battement coupé.`, 'success');
    manager.addEvent(game, { type: 'boost_ghost', message: `👻 ${player.displayName} a activé Fantôme.`, audience: 'hiders' });
    emitTtsCue(manager, game, { cueId: 'boost_ghost', priority: 'normal', audience: 'self', userIds: [player.id] });
  } else if (kind === 'shield') {
    fx.shieldCharges = Math.max(1, (fx.shieldCharges || 0) + 1);
    fx.shieldUntil = Math.max(fx.shieldUntil || 0, expiresAt);
    manager.sendNotice(game, player.id, `🛡️ Bouclier actif pendant ${def.durationSec} s (bloque 1 capture).`, 'success');
    manager.addEvent(game, { type: 'boost_shield', message: `🛡️ ${player.displayName} a activé un Bouclier.`, audience: 'hiders' });
    emitTtsCue(manager, game, { cueId: 'boost_shield', priority: 'normal', audience: 'self', userIds: [player.id] });
  } else if (kind === 'decoy') {
    const zone = activePlayCircle(game);
    let pos = null;
    if (isLat(opts.lat) && isLng(opts.lng) && player.lat != null) {
      const dist = haversine(player.lat, player.lng, opts.lat, opts.lng);
      if (dist <= 350) pos = clampToArea({ lat: opts.lat, lng: opts.lng }, zone, 0.94);
    }
    if (!pos) {
      if (player.lat != null && player.lng != null) {
        const offsetDist = Math.min(Math.max(100, zone.radiusMeters * 0.35), 320);
        pos = clampToArea(destination(player.lat, player.lng, Math.random() * 360, offsetDist), zone, 0.92);
      } else {
        pos = randomPointInActiveZone(game, 0.88);
      }
    }
    game.decoys = Array.isArray(game.decoys) ? game.decoys : [];
    const decoy = {
      id: uuid(),
      ownerId: player.id,
      ownerName: player.displayName,
      lat: round7(pos.lat),
      lng: round7(pos.lng),
      createdAt: now,
      expiresAt,
      nextPingAt: now + Math.min((s.pingIntervalSec || 45) * 1000, 20000),
    };
    game.decoys.push(decoy);
    // Emit an immediate believable ping from the decoy.
    manager.createPing(game, player, {
      kind: s.pingMode === 'precise' ? 'precise' : 'imprecise',
      lat: decoy.lat,
      lng: decoy.lng,
      radiusMeters: s.pingMode === 'precise' ? 0 : manager.effectivePingRadius(game, player),
      reason: 'auto',
      jitter: false,
      decoy: true,
    });
    manager.sendNotice(game, player.id, `🎭 Leurre déployé pour ${def.durationSec} s !`, 'success');
    manager.addEvent(game, { type: 'boost_decoy', message: `🎭 ${player.displayName} a déployé une balise Leurre.`, audience: 'hiders' });
    emitTtsCue(manager, game, { cueId: 'boost_decoy', priority: 'normal', audience: 'self', userIds: [player.id] });
  } else if (kind === 'jammer') {
    fx.jammerUntil = Math.max(fx.jammerUntil || 0, expiresAt);
    const affectedIds = [player.id];
    if (player.lat != null) {
      for (const other of Object.values(game.players)) {
        if (other.role !== 'seeker' || other.lat == null) continue;
        if (haversine(player.lat, player.lng, other.lat, other.lng) <= 250) {
          if (other.activeEffects?.trackerUntil) {
            other.activeEffects.trackerUntil = null;
            other.activeEffects.trackerTargetId = null;
            other.activeEffects.trackerTargetIsDecoy = false;
          }
          manager.sendNotice(game, other.id, '⚡ Brouillage EMP détecté ! Radar et Traqueur perturbés.', 'warning');
          affectedIds.push(other.id);
        }
      }
    }
    manager.sendNotice(game, player.id, `⚡ Brouilleur EMP actif pendant ${def.durationSec} s (rayon 250 m).`, 'success');
    manager.addEvent(game, { type: 'boost_jammer', message: `⚡ Brouillage EMP actif dans la zone !`, audience: 'all' });
    emitTtsCue(manager, game, { cueId: 'boost_jammer', priority: 'high', audience: 'self', userIds: affectedIds });
  } else if (kind === 'smoke_veil') {
    fx.smokeVeilUntil = Math.max(fx.smokeVeilUntil || 0, expiresAt);
    manager.sendNotice(game, player.id, `💨 Voile Fumigène actif pendant ${def.durationSec} s (pings élargis ×2).`, 'success');
    manager.addEvent(game, { type: 'boost_smoke', message: `💨 ${player.displayName} déploie un Voile Fumigène.`, audience: 'hiders' });
    emitTtsCue(manager, game, { cueId: 'boost_smoke', priority: 'normal', audience: 'self', userIds: [player.id] });
  } else if (kind === 'tracker') {
    if (getJammedUntilForSeeker(game, player, now)) {
      throw new GameError('Radar brouillé par un EMP ennemi : Traqueur impossible pour le moment.');
    }
    const candidates = [];
    for (const h of Object.values(game.players)) {
      if (h.role !== 'hider' || h.lat == null || h.lng == null || isGhostActive(h, now)) continue;
      const d = player.lat != null ? haversine(player.lat, player.lng, h.lat, h.lng) : 0;
      candidates.push({ id: h.id, isDecoy: false, dist: d, label: h.displayName });
    }
    for (const dec of game.decoys || []) {
      if (dec.expiresAt <= now) continue;
      const d = player.lat != null ? haversine(player.lat, player.lng, dec.lat, dec.lng) : 0;
      candidates.push({ id: `decoy:${dec.id}`, isDecoy: true, dist: d, label: dec.ownerName });
    }
    let chosen = null;
    if (opts.targetUserId) {
      chosen = candidates.find((c) => c.id === String(opts.targetUserId)) || null;
    }
    if (!chosen) {
      candidates.sort((a, b) => a.dist - b.dist);
      chosen = candidates[0] || null;
    }
    if (!chosen) {
      throw new GameError('Aucun cacheur détectable à verrouiller (tous hors GPS ou en Fantôme).');
    }
    fx.trackerUntil = expiresAt;
    fx.trackerTargetId = chosen.id;
    fx.trackerTargetIsDecoy = chosen.isDecoy;
    manager.sendNotice(game, player.id, `🧭 Traqueur verrouillé sur ${chosen.label} pendant ${def.durationSec} s !`, 'success');
    manager.addEvent(game, { type: 'boost_tracker', message: `🧭 ${player.displayName} a activé un Traqueur !`, audience: 'all' });
    emitTtsCue(manager, game, { cueId: 'boost_tracker', priority: 'high', audience: 'all' });
  } else if (kind === 'sonar_pulse') {
    const jammed = !!getJammedUntilForSeeker(game, player, now);
    const radius = Math.max(40, Math.round((s.pingRadiusMeters || 80) * 0.8)) + (jammed ? 60 : 0);
    let count = 0;
    for (const h of Object.values(game.players)) {
      if (h.role !== 'hider' || h.lat == null || isGhostActive(h, now)) continue;
      manager.createPing(game, h, { kind: 'imprecise', radiusMeters: radius, reason: 'sonar' });
      count += 1;
    }
    for (const dec of game.decoys || []) {
      if (dec.expiresAt <= now) continue;
      const owner = game.players[dec.ownerId];
      if (!owner) continue;
      manager.createPing(game, owner, { kind: 'imprecise', lat: dec.lat, lng: dec.lng, radiusMeters: radius, reason: 'sonar', jitter: false, decoy: true });
      count += 1;
    }
    manager.sendNotice(game, player.id, `📡 Impulsion Sonar : ${count} signal${count > 1 ? 'aux' : ''} détecté${count > 1 ? 's' : ''}${jammed ? ' (brouillé !)' : ''}.`, 'success');
    manager.addEvent(game, { type: 'boost_sonar', message: `📡 ${player.displayName} déclenche une Impulsion Sonar !`, audience: 'all' });
    emitTtsCue(manager, game, { cueId: 'boost_sonar', priority: 'high', audience: 'all' });
  } else if (kind === 'tag_reach') {
    fx.tagReachUntil = Math.max(fx.tagReachUntil || 0, expiresAt);
    manager.sendNotice(game, player.id, `🎯 Longue Portée active pendant ${def.durationSec} s (+50 % portée de tag).`, 'success');
    manager.addEvent(game, { type: 'boost_tag_reach', message: `🎯 ${player.displayName} active Longue Portée.`, audience: 'seekers' });
  } else if (kind === 'coin_surge') {
    fx.coinSurgeUntil = Math.max(fx.coinSurgeUntil || 0, expiresAt);
    manager.sendNotice(game, player.id, `🪙 Ruée vers l’Or active pendant ${def.durationSec} s (gains ×2) !`, 'success');
    emitTtsCue(manager, game, { cueId: 'boost_surge', priority: 'normal', audience: 'self', userIds: [player.id] });
  }

  // Commit cooldown & stats only after validation and effect application succeed.
  if (!opts.skipCooldown && def.cooldownSec > 0) {
    player.economy.cooldowns[kind] = now + def.cooldownSec * 1000;
  }
  player.boostsCollected += 1;
  game._dirty = true;
  return { kind, activeEffects: { ...fx }, expiresAt };
}

export function computeTrackerLock(game, seeker, isOmniscient = false, now = clock()) {
  const fx = seeker?.activeEffects;
  if (!fx?.trackerUntil || fx.trackerUntil <= now || !fx.trackerTargetId) return null;
  if (getJammedUntilForSeeker(game, seeker, now)) return null;

  let targetLat = null;
  let targetLng = null;
  let targetName = 'Signal';
  let trail = [];
  let isDecoy = !!fx.trackerTargetIsDecoy;

  if (isDecoy) {
    const dec = (game.decoys || []).find((d) => `decoy:${d.id}` === fx.trackerTargetId && d.expiresAt > now);
    if (!dec) return null;
    targetLat = dec.lat;
    targetLng = dec.lng;
    targetName = dec.ownerName;
    trail = [{ lat: dec.lat, lng: dec.lng, t: dec.createdAt }];
  } else {
    const target = game.players[fx.trackerTargetId];
    if (!target || target.role !== 'hider' || target.lat == null || isGhostActive(target, now)) return null;
    targetLat = target.lat;
    targetLng = target.lng;
    targetName = target.displayName;
    const cutoff = now - 30000;
    trail = (target.trail || []).filter((pt) => pt.t >= cutoff).slice(-20);
  }

  const dist = seeker.lat != null && seeker.lng != null
    ? Math.round(haversine(seeker.lat, seeker.lng, targetLat, targetLng))
    : 0;
  const bearingDeg = seeker.lat != null && seeker.lng != null
    ? computeBearingDeg(seeker.lat, seeker.lng, targetLat, targetLng)
    : 0;

  return {
    targetId: fx.trackerTargetId,
    targetName,
    ...(isOmniscient ? { isDecoy } : {}),
    lat: targetLat,
    lng: targetLng,
    distanceMeters: dist,
    bearingDeg,
    trail,
    expiresAt: fx.trackerUntil,
    updatedAt: now,
  };
}

export function shiftEconomyTimers(game, pauseDuration) {
  if (game.nextChestAt != null) game.nextChestAt += pauseDuration;
  for (const c of game.chests || []) {
    if (!c.collectedBy) {
      c.spawnedAt += pauseDuration;
      c.expiresAt += pauseDuration;
    }
  }
  for (const d of game.decoys || []) {
    d.createdAt += pauseDuration;
    d.expiresAt += pauseDuration;
    if (d.nextPingAt != null) d.nextPingAt += pauseDuration;
  }
  const tsFields = [
    'ghostUntil', 'shieldUntil', 'tagImmunityUntil', 'jammerUntil', 'smokeVeilUntil',
    'coinSurgeUntil', 'tagReachUntil', 'trackerUntil', 'revealedUntil', 'tagStunUntil',
  ];
  for (const p of Object.values(game.players)) {
    if (p.economy?.nextPassiveCoinAt != null) p.economy.nextPassiveCoinAt += pauseDuration;
    if (p.economy?.cooldowns) {
      for (const [k, v] of Object.entries(p.economy.cooldowns)) {
        if (typeof v === 'number') p.economy.cooldowns[k] = v + pauseDuration;
      }
    }
    if (p.activeEffects) {
      for (const field of tsFields) {
        if (p.activeEffects[field] != null) p.activeEffects[field] += pauseDuration;
      }
    }
  }
}

export function serializeChest(chest, isOmniscient) {
  return {
    id: chest.id,
    tier: chest.tier,
    lat: chest.lat,
    lng: chest.lng,
    coinsRange: chest.coinsRange,
    ...(isOmniscient ? { coinsReward: chest.coinsReward, hasBonusBoost: !!chest.bonusBoostKind } : {}),
    spawnedAt: chest.spawnedAt,
    expiresAt: chest.expiresAt,
    spawnedByGm: !!chest.spawnedByGm,
  };
}
