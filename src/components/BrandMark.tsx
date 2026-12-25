import { useId } from 'react';

export interface BrandMarkProps {
  size?: number;
  animated?: boolean;
  mode?: 'idle' | 'boot' | 'pulse';
  variant?: 'framed' | 'bare';
  className?: string;
}

/**
 * Unified Manhunt v2 Tactical Emblem — "Reticle · Compass · Radar".
 * Single source of visual truth across Auth, Home header, Splash, and exported icons.
 * Sweep wedge strictly trails counterclockwise behind the leading bright cyan needle.
 */
export function BrandMark({
  size = 36,
  animated = true,
  mode = 'idle',
  variant = 'framed',
  className = '',
}: BrandMarkProps) {
  const uid = useId().replace(/:/g, '');
  const framed = variant === 'framed';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={`brand-mark ${animated ? `bm-anim bm-${mode}` : 'bm-static'} bm-${variant} ${className}`}
    >
      <defs>
        <radialGradient id={`${uid}-bg`} cx="50%" cy="46%" r="60%">
          <stop offset="0%" stopColor="#122334" />
          <stop offset="58%" stopColor="#0b111a" />
          <stop offset="100%" stopColor="#080b10" />
        </radialGradient>
        <radialGradient id={`${uid}-core`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ff7a47" stopOpacity="0.95" />
          <stop offset="65%" stopColor="#ff5a1f" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ff5a1f" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-needle`} x1="50" y1="50" x2="50" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#35e0ff" stopOpacity="0.45" />
          <stop offset="65%" stopColor="#6beeff" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#ebfdff" stopOpacity="1" />
        </linearGradient>
        <clipPath id={`${uid}-scope`}>
          <circle cx="50" cy="50" r="35.5" />
        </clipPath>
      </defs>

      {framed && (
        <>
          <rect x="2" y="2" width="96" height="96" rx="23" fill={`url(#${uid}-bg)`} />
          <rect
            x="2.75"
            y="2.75"
            width="94.5"
            height="94.5"
            rx="22.25"
            stroke="#35e0ff"
            strokeOpacity="0.22"
            strokeWidth="1.5"
          />
        </>
      )}

      {/* Subtle tactical scope backdrop */}
      <circle cx="50" cy="50" r="35.5" fill={framed ? '#070c13' : '#080e17'} fillOpacity={framed ? 0.72 : 0.85} />

      {/* Concentric range rings */}
      <circle cx="50" cy="50" r="25" stroke="#35e0ff" strokeOpacity="0.24" strokeWidth="1.2" strokeDasharray="3 4" />
      <circle cx="50" cy="50" r="14.5" stroke="#35e0ff" strokeOpacity="0.2" strokeWidth="1.1" />

      {/* Hairline inner crosshairs */}
      <g stroke="#35e0ff" strokeOpacity="0.2" strokeWidth="1.1">
        <line x1="50" y1="15" x2="50" y2="34" />
        <line x1="50" y1="66" x2="50" y2="85" />
        <line x1="15" y1="50" x2="34" y2="50" />
        <line x1="66" y1="50" x2="85" y2="50" />
      </g>

      {/* Phosphor sweep wedge strictly trailing counterclockwise behind the leading needle at 0° (12 o'clock) */}
      <g clipPath={`url(#${uid}-scope)`}>
        <g className="bm-sweep-arm">
          {/* Stepped exponential angular decay behind 0°: [-72°..0°] */}
          <path d="M50 50 L16.2 39.0 A35.5 35.5 0 0 1 24.9 24.9 Z" fill="#35e0ff" fillOpacity="0.05" />
          <path d="M50 50 L24.9 24.9 A35.5 35.5 0 0 1 35.4 17.6 Z" fill="#35e0ff" fillOpacity="0.12" />
          <path d="M50 50 L35.4 17.6 A35.5 35.5 0 0 1 44.5 14.9 Z" fill="#35e0ff" fillOpacity="0.24" />
          <path d="M50 50 L44.5 14.9 A35.5 35.5 0 0 1 50 14.5 Z" fill="#8ef2ff" fillOpacity="0.44" />
          {/* Bright leading sweep needle locked to exact 0° leading crest */}
          <line
            x1="50"
            y1="50"
            x2="50"
            y2="14.5"
            stroke={`url(#${uid}-needle)`}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="50" cy="15.2" r="2.1" fill="#eaffff" />
        </g>

        {/* NE echo blip (45° = 12.5% of clockwise cycle from 12 o'clock) */}
        <g className="bm-blip">
          <circle cx="67.5" cy="32.5" r="5.5" fill="#35e0ff" fillOpacity="0.22" />
          <circle cx="67.5" cy="32.5" r="2.4" fill="#8ef2ff" />
        </g>
      </g>

      {/* Segmented machined compass bezel (4 crisp geometric quadrant arcs — 100% deterministic in every SVG engine) */}
      <g className="bm-bezel">
        <g stroke="#ff5a1f" strokeWidth="4.2" strokeLinecap="round" fill="none">
          <path d="M58.4 13.9 A37 37 0 0 1 86.1 41.6" />
          <path d="M86.1 58.4 A37 37 0 0 1 58.4 86.1" />
          <path d="M41.6 86.1 A37 37 0 0 1 13.9 58.4" />
          <path d="M13.9 41.6 A37 37 0 0 1 41.6 13.9" />
        </g>
        {/* Cardinal compass ticks */}
        <g stroke="#f4f6fa" strokeWidth="2.4" strokeLinecap="round">
          <line x1="50" y1="79" x2="50" y2="88.5" />
          <line x1="11.5" y1="50" x2="21" y2="50" />
          <line x1="79" y1="50" x2="88.5" y2="50" />
        </g>
        {/* Sharp orange North compass chevron */}
        <path d="M50 7.5 L55.2 17.5 L50 15.2 L44.8 17.5 Z" fill="#ff7a47" />
      </g>

      {/* Center locked-on tactical target core */}
      <g className="bm-core">
        <circle cx="50" cy="50" r="10.5" fill={`url(#${uid}-core)`} />
        <circle cx="50" cy="50" r="7.5" stroke="#ff5a1f" strokeWidth="2.2" fill="#090e15" fillOpacity="0.88" />
        <circle cx="50" cy="50" r="2.9" fill="#f4f6fa" />
      </g>
    </svg>
  );
}

export const BrandLogo = BrandMark;

export function Logo({
  compact = false,
  animated = true,
  showVersion = false,
}: {
  compact?: boolean;
  animated?: boolean;
  showVersion?: boolean;
}) {
  return (
    <div className={`brand-lockup ${compact ? 'compact' : ''}`}>
      <BrandMark size={compact ? 32 : 38} animated={animated} />
      <div className="brand-text">
        <span className="brand-name">
          <span>MAN</span>
          <span className="brand-name-accent">HUNT</span>
          {showVersion && <span className="brand-v2-tag">v2</span>}
        </span>
        {!compact && <span className="brand-sub">Traque urbaine</span>}
      </div>
    </div>
  );
}

export default BrandMark;
