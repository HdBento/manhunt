import {
  now as clock, clamp, haversine, destination, randomPointInArea, round7, isLat, isLng, isFiniteNumber,
} from '../utils.js';
import { GameError } from '../gameConstants.js';
import { emitTtsCue } from './ttsHelper.js';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function createStaticZone(settings) {
  const pa = settings.playArea;
  const radius = settings.zoneInitialRadiusMeters > 0 ? settings.zoneInitialRadiusMeters : pa.radiusMeters;
  const circle = { centerLat: pa.centerLat, centerLng: pa.centerLng, radiusMeters: radius };
  return {
    enabled: !!settings.shrinkingZoneEnabled,
    status: 'static',
    stage: 0,
    totalStages: settings.shrinkingZoneEnabled ? settings.zoneShrinkStages : 0,
    current: { ...circle },
    stageStart: { ...circle },
    next: null,
    shrinkStartedAt: null,
    shrinkEndsAt: null,
    nextChangeAt: null,
    pausedByGm: false,
  };
}

export function initZoneForMatch(game, activeNow) {
  const s = game.settings;
  const initialR = s.zoneInitialRadiusMeters > 0 ? s.zoneInitialRadiusMeters : s.playArea.radiusMeters;
  const circle = { centerLat: s.playArea.centerLat, centerLng: s.playArea.centerLng, radiusMeters: initialR };
  if (!s.shrinkingZoneEnabled) {
    game.zone = createStaticZone(s);
    return game.zone;
  }
  const totalStages = Math.max(1, s.zoneShrinkStages || 4);
  game.zone = {
    enabled: true,
    status: 'waiting',
    stage: 0,
    totalStages,
    current: { ...circle },
    stageStart: { ...circle },
    next: null,
    shrinkStartedAt: null,
    shrinkEndsAt: null,
    nextChangeAt: activeNow + Math.max(0, s.zoneShrinkStartDelaySec || 0) * 1000,
    pausedByGm: false,
  };
  if (s.zoneShrinkStartDelaySec === 0) {
    beginNextZoneStage(null, game, activeNow, { silent: true });
  }
  return game.zone;
}

export function computeNextStageCircle(game, stage) {
  const s = game.settings;
  const z = game.zone;
  const initialR = s.zoneInitialRadiusMeters > 0 ? s.zoneInitialRadiusMeters : s.playArea.radiusMeters;
  const finalR = Math.min(s.zoneFinalRadiusMeters, Math.max(25, initialR - 25));
  const totalStages = Math.max(1, z.totalStages || s.zoneShrinkStages || 4);
  const clampedStage = clamp(stage, 1, totalStages);
  const targetRadius = Math.max(
    finalR,
    Math.round(initialR - ((initialR - finalR) * clampedStage) / totalStages),
  );

  let centerLat = z.current.centerLat;
  let centerLng = z.current.centerLng;
  if (s.zoneDriftCenter && z.current.radiusMeters > targetRadius + 5) {
    const maxShift = Math.max(0, (z.current.radiusMeters - targetRadius) * 0.85);
    const shiftDist = Math.sqrt(Math.random()) * maxShift;
    const bearing = Math.random() * 360;
    const pt = destination(z.current.centerLat, z.current.centerLng, bearing, shiftDist);
    centerLat = round7(pt.lat);
    centerLng = round7(pt.lng);
  }
  return { centerLat, centerLng, radiusMeters: targetRadius };
}

export function beginNextZoneStage(manager, game, now = clock(), { silent = false, targetRadiusMeters = null, durationSec = null } = {}) {
  const z = game.zone;
  const s = game.settings;
  if (!z) return;
  const nextStage = Math.min(z.totalStages || s.zoneShrinkStages || 4, (z.stage || 0) + 1);
  z.enabled = true;
  z.totalStages = Math.max(nextStage, z.totalStages || s.zoneShrinkStages || 4);
  z.stage = nextStage;
  z.pausedByGm = false;

  const nextCircle = computeNextStageCircle(game, nextStage);
  if (isFiniteNumber(targetRadiusMeters) && targetRadiusMeters >= 25) {
    nextCircle.radiusMeters = Math.round(clamp(targetRadiusMeters, 25, z.current.radiusMeters));
  }
  z.next = nextCircle;
  z.stageStart = { ...z.current };

  const holdMs = silent || durationSec != null ? 0 : Math.max(0, (s.zoneStageHoldSec || 0) * 1000);
  if (holdMs > 0) {
    z.status = 'warning';
    z.shrinkStartedAt = null;
    z.shrinkEndsAt = null;
    z.nextChangeAt = now + holdMs;
    if (manager) {
      manager.addEvent(game, {
        type: 'zone_warning',
        message: `⚠️ Zone phase ${z.stage}/${z.totalStages} : rétrécissement vers ${nextCircle.radiusMeters} m dans ${Math.round(holdMs / 1000)} s !`,
        audience: 'all',
      });
      emitTtsCue(manager, game, { cueId: 'zone_warning', priority: 'high', audience: 'all' });
    }
  } else {
    startZoneShrinkNow(manager, game, now, { durationSec, silent });
  }
}

export function startZoneShrinkNow(manager, game, now = clock(), { durationSec = null, silent = false } = {}) {
  const z = game.zone;
  const s = game.settings;
  if (!z || !z.next) return;
  const stages = Math.max(1, z.totalStages || s.zoneShrinkStages || 4);
  const perStageMs = durationSec != null
    ? Math.max(5000, Math.round(durationSec * 1000))
    : Math.max(10000, Math.round(((s.zoneShrinkDurationSec || 600) * 1000) / stages));
  z.status = 'shrinking';
  z.stageStart = { ...z.current };
  z.shrinkStartedAt = now;
  z.shrinkEndsAt = now + perStageMs;
  z.nextChangeAt = z.shrinkEndsAt;
  z.pausedByGm = false;
  if (manager && !silent) {
    manager.addEvent(game, {
      type: 'zone_shrinking',
      message: `🔴 La zone rétrécit (phase ${z.stage}/${z.totalStages}) vers ${z.next.radiusMeters} m !`,
      audience: 'all',
    });
    emitTtsCue(manager, game, { cueId: 'zone_shrinking', priority: 'high', audience: 'all', interrupt: true });
  }
}

export function tickZone(manager, game, now = clock()) {
  const z = game.zone;
  if (!z || !z.enabled || z.pausedByGm || z.status === 'paused' || z.status === 'static') {
    tickZonePenalties(manager, game, now);
    return;
  }

  let changed = false;

  if (z.status === 'waiting' && z.nextChangeAt != null && now >= z.nextChangeAt) {
    beginNextZoneStage(manager, game, now);
    changed = true;
  } else if (z.status === 'warning' && z.nextChangeAt != null && now >= z.nextChangeAt) {
    startZoneShrinkNow(manager, game, now);
    changed = true;
  } else if (z.status === 'shrinking' && z.next && z.shrinkStartedAt != null && z.shrinkEndsAt != null) {
    const dur = Math.max(1, z.shrinkEndsAt - z.shrinkStartedAt);
    const t = clamp((now - z.shrinkStartedAt) / dur, 0, 1);
    z.current = {
      centerLat: round7(lerp(z.stageStart.centerLat, z.next.centerLat, t)),
      centerLng: round7(lerp(z.stageStart.centerLng, z.next.centerLng, t)),
      radiusMeters: Math.round(lerp(z.stageStart.radiusMeters, z.next.radiusMeters, t)),
    };
    changed = true;

    if (now >= z.shrinkEndsAt) {
      z.current = { ...z.next };
      if (z.stage < z.totalStages) {
        beginNextZoneStage(manager, game, now);
      } else {
        z.status = 'final';
        z.next = null;
        z.shrinkStartedAt = null;
        z.shrinkEndsAt = null;
        z.nextChangeAt = null;
        manager.addEvent(game, {
          type: 'zone_final',
          message: `🔥 Zone finale atteinte (${z.current.radiusMeters} m) !`,
          audience: 'all',
        });
        emitTtsCue(manager, game, { cueId: 'zone_final', priority: 'high', audience: 'all', interrupt: true });
      }
    }
  }

  // Re-evaluate player boundaries against current zone circle.
  for (const p of Object.values(game.players)) {
    if (p.lat != null) manager.syncBoundary(game, p, now);
  }
  tickZonePenalties(manager, game, now);

  if (changed) {
    game._dirty = true;
    manager.scheduleBroadcast(game);
  }
}

export function tickZonePenalties(manager, game, now = clock()) {
  const s = game.settings;
  if (!s.shrinkingZoneEnabled) return;
  const graceMs = Math.max(0, (s.zoneOutsideGraceSec ?? 15) * 1000);
  const penalty = s.zoneOutsidePenalty || 'ping_reveal';

  for (const p of Object.values(game.players)) {
    if (!['hider', 'seeker'].includes(p.role) || p.lat == null) continue;
    if (!p.outsideArea) {
      p.outsideSince = null;
      p._outsideWarned = false;
      continue;
    }
    if (p.outsideSince == null) {
      p.outsideSince = now;
    }
    if (!p._outsideWarned) {
      p._outsideWarned = true;
      manager.sendNotice(game, p.id, `⚠️ Hors zone ! Rentre dans le cercle sous ${Math.round(graceMs / 1000)} s.`, 'warning');
    }
    if (now - p.outsideSince < graceMs) continue;

    if (penalty === 'warning') {
      if (now - (p.lastZonePenaltyAt || 0) >= 20000) {
        p.lastZonePenaltyAt = now;
        manager.sendNotice(game, p.id, '⚠️ Tu es toujours hors de la zone de sécurité !', 'danger');
        manager.addEvent(game, {
          type: 'zone_violation',
          message: `⚠️ ${p.displayName} reste hors zone !`,
          audience: 'gm',
        });
      }
    } else if (penalty === 'ping_reveal') {
      if (now - (p.lastZonePenaltyAt || 0) >= 10000) {
        p.lastZonePenaltyAt = now;
        if (p.role === 'hider') {
          manager.createPing(game, p, { kind: 'precise', radiusMeters: 0, reason: 'out_of_zone', forcePrecise: true });
          manager.sendNotice(game, p.id, '🔴 Hors zone : ta position exacte vient d’être révélée !', 'danger');
          manager.addEvent(game, {
            type: 'zone_ping',
            message: `🔴 Hors zone : position de ${p.displayName} révélée précisément !`,
            audience: 'all',
          });
          manager.scheduleBroadcast(game);
        } else {
          manager.sendNotice(game, p.id, '⚠️ Rentre dans la zone de jeu !', 'warning');
        }
      }
    } else if (penalty === 'auto_capture' && p.role === 'hider') {
      p.lastZonePenaltyAt = now;
      p.outsideSince = null;
      manager.applyCaptureConversion(game, p, now, {
        reason: 'out_of_zone',
        message: `☠️ ${p.displayName} est resté hors zone trop longtemps et a été éliminé !`,
      });
      manager.checkAutoEnd(game, now);
    }
  }
}

export function shiftZoneTimers(game, pauseDuration) {
  const z = game.zone;
  if (z) {
    if (z.shrinkStartedAt != null) z.shrinkStartedAt += pauseDuration;
    if (z.shrinkEndsAt != null) z.shrinkEndsAt += pauseDuration;
    if (z.nextChangeAt != null) z.nextChangeAt += pauseDuration;
    if (z._pausedAt != null) z._pausedAt += pauseDuration;
  }
  for (const p of Object.values(game.players)) {
    if (p.outsideSince != null) p.outsideSince += pauseDuration;
    if (p.lastZonePenaltyAt) p.lastZonePenaltyAt += pauseDuration;
  }
}

export function activePlayCircle(game) {
  if (game.zone?.current) return game.zone.current;
  return game.settings.playArea;
}

export function randomPointInActiveZone(game, factor = 0.88) {
  return randomPointInArea(activePlayCircle(game), factor);
}

export function gmMoveZone(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  const { centerLat, centerLng, radiusMeters, target = 'current' } = payload;
  if (!isLat(centerLat) || !isLng(centerLng)) throw new GameError('Coordonnées de zone invalides.');
  if (!game.zone) game.zone = createStaticZone(game.settings);
  const z = game.zone;
  const lat = round7(centerLat);
  const lng = round7(centerLng);
  const nextR = isFiniteNumber(radiusMeters) ? Math.round(clamp(radiusMeters, 25, 50000)) : null;

  if (target === 'next' && z.enabled) {
    z.next = {
      centerLat: lat,
      centerLng: lng,
      radiusMeters: nextR ?? z.next?.radiusMeters ?? Math.max(25, Math.round(z.current.radiusMeters * 0.7)),
    };
  } else {
    const r = nextR ?? z.current.radiusMeters;
    z.current = { centerLat: lat, centerLng: lng, radiusMeters: r };
    z.stageStart = { ...z.current };
    game.settings.playArea = { centerLat: lat, centerLng: lng, radiusMeters: r };
  }

  for (const p of Object.values(game.players)) {
    if (p.lat != null && game.phase !== 'lobby') manager.syncBoundary(game, p, now);
  }
  manager.addEvent(game, {
    type: 'gm_zone',
    message: `🗺️ Le GM a déplacé la zone${target === 'next' ? ' cible' : ''} (${z.current.radiusMeters} m).`,
    audience: 'all',
  });
  manager.persist(game);
  manager.broadcastNow(game);
  return z;
}

export function gmZoneControl(manager, game, actorId, payload = {}, now = clock()) {
  manager.requireManager(game, actorId);
  if (game.phase === 'ended') throw new GameError('La partie est terminée.');
  if (!game.zone) game.zone = createStaticZone(game.settings);
  const z = game.zone;
  const action = payload.action;

  if (action === 'pause_shrink') {
    if (z.status === 'shrinking' || z.status === 'warning' || z.status === 'waiting') {
      z._pausedFromStatus = z.status;
      z._pausedAt = now;
      z.pausedByGm = true;
      z.status = 'paused';
      manager.addEvent(game, { type: 'gm_zone', message: '⏸️ Le GM met le rétrécissement de la zone en pause.', audience: 'all' });
    }
  } else if (action === 'resume_shrink') {
    if (z.pausedByGm || z.status === 'paused') {
      const pauseMs = Math.max(0, now - (z._pausedAt || now));
      if (z.shrinkStartedAt != null) z.shrinkStartedAt += pauseMs;
      if (z.shrinkEndsAt != null) z.shrinkEndsAt += pauseMs;
      if (z.nextChangeAt != null) z.nextChangeAt += pauseMs;
      z.status = z._pausedFromStatus || 'waiting';
      delete z._pausedFromStatus;
      delete z._pausedAt;
      z.pausedByGm = false;
      manager.addEvent(game, { type: 'gm_zone', message: '▶️ Le GM reprend le rétrécissement de la zone.', audience: 'all' });
    }
  } else if (action === 'trigger_next_stage') {
    if (game.phase !== 'active') throw new GameError('Le rétrécissement manuel est disponible pendant la chasse.');
    z.enabled = true;
    game.settings.shrinkingZoneEnabled = true;
    if (z.status === 'warning' && z.next) {
      startZoneShrinkNow(manager, game, now, { durationSec: payload.durationSec ?? null });
    } else {
      beginNextZoneStage(manager, game, now, {
        targetRadiusMeters: payload.targetRadiusMeters ?? null,
        durationSec: payload.durationSec ?? null,
      });
    }
  } else if (action === 'reset_zone') {
    game.zone = createStaticZone(game.settings);
    if (game.phase === 'active' && game.settings.shrinkingZoneEnabled) {
      initZoneForMatch(game, now);
    }
    manager.addEvent(game, { type: 'gm_zone', message: '🔄 Le GM réinitialise la zone de jeu.', audience: 'all' });
  } else {
    throw new GameError('Action de zone invalide.');
  }

  manager.persist(game);
  manager.broadcastNow(game);
  return game.zone;
}
