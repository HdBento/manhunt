import { AlertTriangle, Navigation2 } from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { bearingDeg, formatClock, formatDistance } from '../lib/format';
import { haversineMeters } from '../lib/geo';
import type { GeoFix, Phase, ZoneOutsidePenaltyMode, ZoneState } from '../lib/types';

export interface ZoneHudProps {
  zone: ZoneState | undefined;
  phase: Phase;
  serverNow: number;
  outsideArea?: boolean;
  outsideSince?: number | null;
  outsideGraceSec?: number;
  outsidePenalty?: ZoneOutsidePenaltyMode;
  myFix: GeoFix | null;
  myLat?: number | null;
  myLng?: number | null;
}

export function ZoneHud({
  zone,
  phase,
  serverNow,
  outsideArea = false,
  outsideSince = null,
  outsideGraceSec = 15,
  outsidePenalty = 'ping_reveal',
  myFix,
  myLat,
  myLng,
}: ZoneHudProps) {
  if (!zone) return null;
  const activePhase = phase === 'hiding' || phase === 'active';

  const curRadius = Math.round(zone.current.radiusMeters);
  const nextRadius = zone.next ? Math.round(zone.next.radiusMeters) : null;
  const timeLeft = zone.nextChangeAt ? Math.max(0, zone.nextChangeAt - serverNow) : null;
  const shrinkProgress =
    zone.status === 'shrinking' && zone.shrinkStartedAt && zone.shrinkEndsAt && zone.shrinkEndsAt > zone.shrinkStartedAt
      ? Math.max(0, Math.min(100, ((serverNow - zone.shrinkStartedAt) / (zone.shrinkEndsAt - zone.shrinkStartedAt)) * 100))
      : null;

  const lat = myFix?.lat ?? myLat ?? null;
  const lng = myFix?.lng ?? myLng ?? null;
  let returnDistMeters: number | null = null;
  let arrowDeg: number | null = null;
  if (outsideArea && lat != null && lng != null) {
    const distFromCenter = haversineMeters(lat, lng, zone.current.centerLat, zone.current.centerLng);
    returnDistMeters = Math.max(1, Math.round(distFromCenter - zone.current.radiusMeters));
    const targetBearing = bearingDeg(lat, lng, zone.current.centerLat, zone.current.centerLng);
    arrowDeg = myFix?.heading != null ? ((targetBearing - myFix.heading + 360) % 360) : targetBearing;
  }

  const graceLeftMs = outsideSince != null ? Math.max(0, outsideGraceSec * 1000 - (serverNow - outsideSince)) : null;
  const penaltyTriggered = outsideArea && graceLeftMs === 0;

  const showZonePill = zone.enabled && activePhase;
  const showOutsideStrip = outsideArea && activePhase;

  if (!showZonePill && !showOutsideStrip) return null;

  const penaltyLabel =
    outsidePenalty === 'auto_capture'
      ? 'Capture imminente !'
      : outsidePenalty === 'ping_reveal'
        ? 'Position révélée !'
        : 'Rentre dans la zone !';

  return (
    <>
      {showZonePill && (
        <div
          className={`zone-hud-pill ${zone.status === 'shrinking' ? 'shrinking' : zone.status === 'warning' ? 'warning' : ''}`}
          data-testid="zone-hud-pill"
          style={{ flexDirection: 'column', alignItems: 'stretch', borderRadius: 12, gap: 4 }}
        >
          <div className="row gap-6" style={{ alignItems: 'center' }}>
            <CustomEmoji code=":zone:" size={15} />
            <span className="truncate">
              {zone.status === 'shrinking'
                ? `RÉDUCTION ${zone.stage}/${zone.totalStages} · ${curRadius} m`
                : zone.status === 'warning'
                  ? `Zone ${zone.stage}/${zone.totalStages} · ${curRadius} m${nextRadius ? ` → ${nextRadius} m` : ''}${timeLeft != null ? ` · ${formatClock(timeLeft)}` : ''}`
                  : zone.status === 'final'
                    ? `Zone finale · ${curRadius} m`
                    : zone.status === 'paused'
                      ? `Zone en pause · ${curRadius} m`
                      : `Zone ${curRadius} m${timeLeft != null ? ` · palier dans ${formatClock(timeLeft)}` : ''}`}
            </span>
          </div>
          {shrinkProgress != null && (
            <div style={{ width: '100%', height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.2)', overflow: 'hidden' }}>
              <div style={{ width: `${shrinkProgress}%`, height: '100%', background: '#ffffff', transition: 'width 400ms linear' }} />
            </div>
          )}
        </div>
      )}

      {showOutsideStrip && (
        <div className="out-of-zone-banner" data-testid="zone-outside-banner" role="alert">
          <AlertTriangle size={16} style={{ flex: 'none' }} />
          <span className="truncate">
            HORS ZONE — {penaltyTriggered ? penaltyLabel : graceLeftMs != null ? `Reviens dans ${formatClock(graceLeftMs)}` : 'Reviens dans le cercle'}
          </span>
          {returnDistMeters != null && (
            <span className="mono row gap-4" style={{ flex: 'none' }}>
              {arrowDeg != null && (
                <span className="ooz-arrow" style={{ transform: `rotate(${arrowDeg}deg)` }}>
                  <Navigation2 size={13} />
                </span>
              )}
              {formatDistance(returnDistMeters)}
            </span>
          )}
        </div>
      )}
    </>
  );
}

export default ZoneHud;
