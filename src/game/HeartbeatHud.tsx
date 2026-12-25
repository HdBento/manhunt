import { Heart } from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import type { HeartbeatLevel } from '../lib/types';

const LEVEL_META: Record<HeartbeatLevel, { label: string; color: string; bg: string; cycleSec: number; vignetteSpread: number; vignetteAlpha: number }> = {
  0: { label: 'Calme', color: 'var(--muted)', bg: 'var(--surface-2)', cycleSec: 0, vignetteSpread: 0, vignetteAlpha: 0 },
  1: { label: 'Détecté', color: 'var(--amber)', bg: 'var(--amber-soft)', cycleSec: 1.45, vignetteSpread: 32, vignetteAlpha: 0.16 },
  2: { label: 'Approche', color: 'var(--orange)', bg: 'var(--orange-soft)', cycleSec: 1.0, vignetteSpread: 52, vignetteAlpha: 0.26 },
  3: { label: 'PROCHE', color: 'var(--danger-2)', bg: 'var(--danger-soft)', cycleSec: 0.66, vignetteSpread: 76, vignetteAlpha: 0.38 },
  4: { label: 'DANGER IMMINENT', color: 'var(--danger-2)', bg: 'var(--danger-soft)', cycleSec: 0.44, vignetteSpread: 102, vignetteAlpha: 0.52 },
};

/**
 * Full-screen pulsing crimson radial vignette for Hiders (Levels 1–4).
 * Automatically suppressed when Ghost boost is active or reduced motion is preferred.
 */
export function HeartbeatVignette({
  level,
  suppressedByGhost = false,
}: {
  level: HeartbeatLevel;
  suppressedByGhost?: boolean;
}) {
  if (suppressedByGhost || level <= 0) return null;
  const meta = LEVEL_META[level];

  return (
    <div
      className={`heartbeat-vignette hb-level-${level}`}
      data-testid="heartbeat-vignette"
      data-level={level}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 42,
        pointerEvents: 'none',
        boxShadow: `inset 0 0 ${meta.vignetteSpread}px rgba(255, 50, 75, ${meta.vignetteAlpha}), inset 0 0 0 ${level >= 4 ? 3 : 2}px rgba(255, 64, 84, ${Math.min(0.8, meta.vignetteAlpha + 0.18)})`,
        animation: `heartVignette ${meta.cycleSec}s ease-in-out infinite`,
      }}
    />
  );
}

/**
 * Compact 4-bar proximity heartbeat meter + ECG waveform for topbar or ActionPanel.
 */
export function HeartbeatMeter({
  level,
  meters,
  suppressedByGhost = false,
  compact = false,
}: {
  level: HeartbeatLevel;
  meters: number | null;
  suppressedByGhost?: boolean;
  compact?: boolean;
}) {
  if (suppressedByGhost) {
    return (
      <div
        className={`heartbeat-meter ghost ${compact ? 'heartbeat-top compact' : ''}`}
        data-testid="heartbeat-meter"
        data-level="0"
        data-ghost="true"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          ...(compact ? { animation: 'none' } : { padding: '6px 10px', fontSize: '0.76rem' }),
          borderRadius: 99,
          background: 'var(--violet-soft)',
          border: '1px solid rgba(184, 146, 255, 0.45)',
          color: 'var(--violet)',
          fontWeight: 700,
          whiteSpace: 'nowrap',
        }}
      >
        <CustomEmoji code=":ghost:" size={compact ? 15 : 17} />
        <span>{compact ? 'Fantôme' : 'Fantôme · Indétectable'}</span>
      </div>
    );
  }

  const meta = LEVEL_META[level];

  return (
    <div
      className={`heartbeat-meter hb-level-${level} ${compact ? 'heartbeat-top compact' : ''}`}
      data-testid="heartbeat-meter"
      data-level={level}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 5 : 8,
        ...(compact ? { animation: 'none' } : { padding: '6px 10px', fontSize: '0.76rem' }),
        borderRadius: 99,
        background: meta.bg,
        border: `1px solid ${level > 0 ? meta.color : 'var(--line-strong)'}`,
        color: meta.color,
        fontWeight: 700,
        whiteSpace: 'nowrap',
      }}
    >
      <Heart
        size={compact ? 14 : 15}
        fill={level > 0 ? 'currentColor' : 'none'}
        style={level > 0 ? { animation: `heartBeat ${meta.cycleSec}s ease-in-out infinite` } : undefined}
      />

      {/* 4-bar signal intensity indicator */}
      <span className="hb-bars" style={compact ? { gap: 2, height: 12 } : { gap: 2, height: 14 }} aria-hidden="true">
        {[1, 2, 3, 4].map((bar) => (
          <i
            key={bar}
            style={{
              display: 'block',
              width: 3,
              height: 4 + bar * 2,
              borderRadius: 1.5,
              background: bar <= level ? meta.color : 'var(--line-strong)',
              opacity: bar <= level ? 1 : 0.45,
            }}
          />
        ))}
      </span>

      {!compact && (
        <svg width="34" height="14" viewBox="0 0 34 14" fill="none" aria-hidden="true">
          <path
            d={level === 0 ? 'M1 7 H33' : level <= 2 ? 'M1 7 H10 L13 3 L16 11 L19 7 H33' : 'M1 7 H6 L9 1.5 L12.5 12.5 L15.5 7 H19 L22 1.5 L25.5 12.5 L28 7 H33'}
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}

      <span className="mono">
        {level === 0
          ? (compact ? 'Calme' : 'Calme')
          : compact
            ? (meters != null ? `~${meters}m` : `Niv.${level}`)
            : `${meta.label}${meters != null ? ` · ~${meters} m` : ''}`}
      </span>
    </div>
  );
}

export default HeartbeatMeter;
