import { useEffect, useMemo, useRef } from 'react';

export interface RadarBlip {
  id: string;
  /** Normalized radial distance from center (0.12 .. 0.88). */
  radius: number;
  /** Azimuth in degrees clockwise from 12 o'clock (0..359). */
  angleDeg: number;
  role: 'hunter' | 'hider' | 'gm' | 'chest';
  label?: string;
}

export interface TacticalRadarProps {
  variant?: 'hero' | 'ambient' | 'splash';
  periodSec?: number;
  blips?: RadarBlip[];
  showLabels?: boolean;
  showCompassTicks?: boolean;
  className?: string;
}

const DEFAULT_HERO_BLIPS: RadarBlip[] = [
  { id: 'hunter', radius: 0.62, angleDeg: 42, role: 'hunter', label: 'CHASSEUR' },
  { id: 'hider', radius: 0.68, angleDeg: 228, role: 'hider', label: 'CACHEUR' },
  { id: 'gm', radius: 0.56, angleDeg: 142, role: 'gm', label: 'GM' },
  { id: 'chest', radius: 0.44, angleDeg: 312, role: 'chest', label: 'COFFRE' },
];

const DEFAULT_AMBIENT_BLIPS: RadarBlip[] = [
  { id: 'a1', radius: 0.64, angleDeg: 46, role: 'hunter' },
  { id: 'a2', radius: 0.62, angleDeg: 224, role: 'hider' },
  { id: 'a3', radius: 0.58, angleDeg: 138, role: 'gm' },
];

const DEFAULT_SPLASH_BLIPS: RadarBlip[] = [
  { id: 's1', radius: 0.6, angleDeg: 58, role: 'hider' },
  { id: 's2', radius: 0.72, angleDeg: 185, role: 'hunter' },
  { id: 's3', radius: 0.52, angleDeg: 300, role: 'chest' },
];

const ROLE_COLORS: Record<RadarBlip['role'], { hex: string; rgb: string }> = {
  hunter: { hex: '#ff682e', rgb: '255, 104, 46' },
  hider: { hex: '#3ce2ff', rgb: '60, 226, 255' },
  gm: { hex: '#b892ff', rgb: '184, 146, 255' },
  chest: { hex: '#ffd04d', rgb: '255, 208, 77' },
};

const TWO_PI = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

/**
 * Realistic High-DPI Canvas2D Plan Position Indicator (PPI) Radar.
 *
 * Physics & geometry guarantee:
 * - Sweeps clockwise at angular velocity ω = 2π / periodSec.
 * - Leading bright luminous sweep needle sits at exact θ_lead (0° lag).
 * - Phosphor afterglow wedge trails strictly COUNTERCLOCKWISE behind θ_lead
 *   (conic gradient stops 0.72 -> 1.0, zero detachment or leading gap!).
 * - Target blips ignite brightly at the exact instant θ_lead crosses their azimuth,
 *   emitting an expanding sonar ring and decaying with exponential phosphor persistence.
 */
export function TacticalRadar({
  variant = 'hero',
  periodSec,
  blips,
  showLabels = variant === 'hero',
  showCompassTicks = variant !== 'splash',
  className = '',
}: TacticalRadarProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const period = periodSec ?? (variant === 'hero' ? 4.8 : variant === 'splash' ? 1.4 : 6.4);
  const activeBlips = useMemo(
    () =>
      blips ??
      (variant === 'hero'
        ? DEFAULT_HERO_BLIPS
        : variant === 'splash'
          ? DEFAULT_SPLASH_BLIPS
          : DEFAULT_AMBIENT_BLIPS),
    [blips, variant],
  );

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 320;
    let height = 320;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let inView = true;
    let rafId = 0;
    const startTs = performance.now();
    // Initial start angle (~32°) so first paint immediately shows active sweep & illuminated blips
    const initialTheta = 52 * DEG2RAD;

    function resize() {
      if (!wrap || !canvas) return;
      const rect = wrap.getBoundingClientRect();
      const side = Math.max(120, Math.round(Math.min(rect.width || 320, rect.height || rect.width || 320)));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = side;
      height = side;
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
      canvas.style.width = `${side}px`;
      canvas.style.height = `${side}px`;
    }

    function drawFrame(nowMs: number) {
      if (!ctx) return;
      const elapsedSec = reducedMotion ? 0 : (nowMs - startTs) / 1000;
      const omega = TWO_PI / period;
      // θ_lead measured clockwise from 12 o'clock (0..2π)
      const thetaLead = (initialTheta + elapsedSec * omega) % TWO_PI;
      // Canvas2D angle 0 is 3 o'clock -> subtract π/2
      const canvasAngle = thetaLead - Math.PI / 2;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const pad = showCompassTicks ? Math.max(12, width * 0.055) : Math.max(6, width * 0.025);
      const R = Math.max(24, Math.min(cx, cy) - pad);

      // 1. Scope circular backdrop & clip
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TWO_PI);
      const bgGrad = ctx.createRadialGradient(cx, cy, R * 0.04, cx, cy, R);
      if (variant === 'ambient') {
        bgGrad.addColorStop(0, 'rgba(22, 46, 62, 0.34)');
        bgGrad.addColorStop(0.65, 'rgba(9, 18, 28, 0.24)');
        bgGrad.addColorStop(1, 'rgba(6, 11, 18, 0.05)');
      } else if (variant === 'splash') {
        bgGrad.addColorStop(0, 'rgba(24, 58, 76, 0.28)');
        bgGrad.addColorStop(0.7, 'rgba(8, 15, 24, 0.16)');
        bgGrad.addColorStop(1, 'rgba(8, 11, 16, 0)');
      } else {
        bgGrad.addColorStop(0, '#102331');
        bgGrad.addColorStop(0.55, '#09131d');
        bgGrad.addColorStop(1, '#060a10');
      }
      ctx.fillStyle = bgGrad;
      ctx.fill();
      ctx.clip();

      // Concentric range rings (25%, 50%, 75%, 100%)
      const ringFracs = [0.25, 0.5, 0.75, 0.995];
      for (let i = 0; i < ringFracs.length; i++) {
        ctx.beginPath();
        ctx.setLineDash(i === 1 ? [4, 6] : []);
        ctx.arc(cx, cy, R * ringFracs[i], 0, TWO_PI);
        ctx.strokeStyle =
          i === 0
            ? 'rgba(255, 104, 46, 0.28)'
            : i === 3
              ? 'rgba(60, 226, 255, 0.34)'
              : 'rgba(60, 226, 255, 0.15)';
        ctx.lineWidth = i === 3 ? 1.4 : 1;
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Polar crosshairs + 30° radial spokes
      ctx.strokeStyle = 'rgba(60, 226, 255, 0.09)';
      ctx.lineWidth = 1;
      for (let deg = 0; deg < 180; deg += 30) {
        const a = deg * DEG2RAD;
        const dx = Math.sin(a) * R;
        const dy = -Math.cos(a) * R;
        ctx.beginPath();
        ctx.moveTo(cx - dx, cy - dy);
        ctx.lineTo(cx + dx, cy + dy);
        ctx.strokeStyle = deg % 90 === 0 ? 'rgba(60, 226, 255, 0.17)' : 'rgba(60, 226, 255, 0.065)';
        ctx.stroke();
      }

      // 2. Phosphor Sweep Trail — strictly COUNTERCLOCKWISE behind canvasAngle!
      // In createConicGradient(startAngle, cx, cy), stop 0.0 is startAngle going clockwise;
      // therefore stops 0.72..1.0 occupy [-100.8° .. 0°] behind the leading needle!
      const trailPeak = variant === 'ambient' ? 0.34 : variant === 'splash' ? 0.42 : 0.48;
      if (typeof ctx.createConicGradient === 'function') {
        const sweepGrad = ctx.createConicGradient(canvasAngle, cx, cy);
        sweepGrad.addColorStop(0.0, 'rgba(60, 226, 255, 0)');
        sweepGrad.addColorStop(0.71, 'rgba(60, 226, 255, 0)');
        sweepGrad.addColorStop(0.80, `rgba(60, 226, 255, ${(trailPeak * 0.10).toFixed(3)})`);
        sweepGrad.addColorStop(0.89, `rgba(60, 226, 255, ${(trailPeak * 0.30).toFixed(3)})`);
        sweepGrad.addColorStop(0.96, `rgba(92, 236, 255, ${(trailPeak * 0.68).toFixed(3)})`);
        sweepGrad.addColorStop(0.996, `rgba(175, 248, 255, ${trailPeak.toFixed(3)})`);
        sweepGrad.addColorStop(1.0, `rgba(215, 253, 255, ${(trailPeak * 1.05).toFixed(3)})`);
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TWO_PI);
        ctx.fillStyle = sweepGrad;
        ctx.fill();
      } else {
        // Multi-slice fallback for older Canvas2D implementations
        const slices = 24;
        const arcSpan = 95 * DEG2RAD;
        for (let s = 0; s < slices; s++) {
          const frac = s / slices; // 0 = faint tail, 1 = bright leading edge
          const a0 = canvasAngle - arcSpan * (1 - frac);
          const a1 = canvasAngle - arcSpan * (1 - (s + 1) / slices);
          const alpha = trailPeak * Math.pow(frac, 2.7);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, R, a0, a1);
          ctx.closePath();
          ctx.fillStyle = `rgba(60, 226, 255, ${alpha.toFixed(3)})`;
          ctx.fill();
        }
      }

      // 3. Azimuth-Synchronized Decaying Blips & Sonar Ripples
      const tau = Math.max(1.2, period * 0.45);
      for (const blip of activeBlips) {
        const beta = blip.angleDeg * DEG2RAD;
        const bx = cx + Math.sin(beta) * R * blip.radius;
        const by = cy - Math.cos(beta) * R * blip.radius;
        const color = ROLE_COLORS[blip.role];

        // Angular lag behind the needle (0 when needle just crossed, increasing clockwise)
        const lagRad = (thetaLead - beta + TWO_PI) % TWO_PI;
        const sinceHitSec = lagRad / omega;
        const persistence = reducedMotion ? 0.85 : 0.24 + 0.76 * Math.exp(-sinceHitSec / tau);

        // Expanding sonar ring right after beam hit (first 1.15s)
        if (!reducedMotion && sinceHitSec < 1.15) {
          const p = sinceHitSec / 1.15;
          const ringR = 4 + p * (R * 0.16);
          const ringAlpha = 0.82 * Math.pow(1 - p, 1.9);
          ctx.beginPath();
          ctx.arc(bx, by, ringR, 0, TWO_PI);
          ctx.strokeStyle = `rgba(${color.rgb}, ${ringAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        // Soft phosphor glow halo
        const haloR = (variant === 'hero' ? 14 : 11) * (0.7 + persistence * 0.55);
        const halo = ctx.createRadialGradient(bx, by, 1, bx, by, haloR);
        halo.addColorStop(0, `rgba(${color.rgb}, ${(0.52 * persistence).toFixed(3)})`);
        halo.addColorStop(1, `rgba(${color.rgb}, 0)`);
        ctx.beginPath();
        ctx.arc(bx, by, haloR, 0, TWO_PI);
        ctx.fillStyle = halo;
        ctx.fill();

        // Crisp blip dot + white excitation flash on direct beam strike
        const dotR = variant === 'hero' ? 4.4 : 3.6;
        ctx.beginPath();
        ctx.arc(bx, by, dotR, 0, TWO_PI);
        ctx.fillStyle = `rgba(${color.rgb}, ${Math.min(1, persistence + 0.12).toFixed(3)})`;
        ctx.fill();

        if (!reducedMotion && sinceHitSec < 0.22) {
          const flash = 1 - sinceHitSec / 0.22;
          ctx.beginPath();
          ctx.arc(bx, by, dotR * 0.65, 0, TWO_PI);
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.92 * flash).toFixed(3)})`;
          ctx.fill();
        }

        // Optional clean callsign tag (stays strictly inside scope clip)
        if (showLabels && blip.label && width >= 220) {
          ctx.save();
          ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, monospace';
          const textW = ctx.measureText(blip.label).width;
          const pillW = textW + 12;
          const pillH = 17;
          const onRight = bx < cx + R * 0.32;
          let lx = onRight ? bx + 9 : bx - 9 - pillW;
          let ly = by - pillH / 2;
          // Keep label inside circular bounds cleanly
          lx = Math.max(cx - R + 10, Math.min(cx + R - pillW - 10, lx));
          ly = Math.max(cy - R + 10, Math.min(cy + R - pillH - 10, ly));

          ctx.globalAlpha = 0.45 + 0.55 * persistence;
          ctx.fillStyle = 'rgba(7, 11, 17, 0.88)';
          ctx.strokeStyle = `rgba(${color.rgb}, ${(0.45 + 0.45 * persistence).toFixed(3)})`;
          ctx.lineWidth = 1;
          roundRect(ctx, lx, ly, pillW, pillH, 8.5);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = color.hex;
          ctx.textBaseline = 'middle';
          ctx.fillText(blip.label, lx + 6, ly + pillH / 2 + 0.5);
          ctx.restore();
        }
      }

      // 4. Leading Bright Sweep Needle — LOCKED at exact θ_lead (0° crest on top of trail!)
      const nx = cx + Math.sin(thetaLead) * R;
      const ny = cy - Math.cos(thetaLead) * R;

      // Soft bloom pass
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(nx, ny);
      ctx.strokeStyle = variant === 'ambient' ? 'rgba(60, 226, 255, 0.22)' : 'rgba(60, 226, 255, 0.36)';
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Razor-sharp luminous core needle (brightens toward outer rim!)
      const needleGrad = ctx.createLinearGradient(cx, cy, nx, ny);
      needleGrad.addColorStop(0, 'rgba(60, 226, 255, 0.55)');
      needleGrad.addColorStop(0.65, 'rgba(130, 240, 255, 0.94)');
      needleGrad.addColorStop(1, 'rgba(235, 253, 255, 1)');
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(nx, ny);
      ctx.strokeStyle = needleGrad;
      ctx.lineWidth = 1.9;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Specular tip spark riding the outer bezel
      ctx.beginPath();
      ctx.arc(cx + Math.sin(thetaLead) * (R - 1.5), cy - Math.cos(thetaLead) * (R - 1.5), 2.4, 0, TWO_PI);
      ctx.fillStyle = '#eaffff';
      ctx.fill();

      // Subtle inner edge glass vignette
      if (variant === 'hero') {
        const vig = ctx.createRadialGradient(cx, cy, R * 0.72, cx, cy, R);
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, 'rgba(2, 5, 10, 0.48)');
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TWO_PI);
        ctx.fillStyle = vig;
        ctx.fill();
      }
      ctx.restore(); // end scope clip

      // 5. Center Origin Hub
      ctx.beginPath();
      ctx.arc(cx, cy, 7.5, 0, TWO_PI);
      ctx.fillStyle = 'rgba(60, 226, 255, 0.16)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2, 0, TWO_PI);
      ctx.fillStyle = '#f4f6fa';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#070c13';
      ctx.stroke();

      // 6. Outer Tactical Compass Bezel & Degree Ticks
      if (showCompassTicks) {
        for (let deg = 0; deg < 360; deg += 15) {
          const a = deg * DEG2RAD;
          const isCardinal = deg % 90 === 0;
          const isMajor = deg % 30 === 0;
          const tickLen = isCardinal ? 6 : isMajor ? 4 : 2.2;
          const r0 = R + 2;
          const r1 = r0 + tickLen;
          ctx.beginPath();
          ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
          ctx.lineTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1);
          ctx.strokeStyle =
            deg === 0
              ? '#ff682e'
              : isCardinal
                ? 'rgba(244, 246, 250, 0.65)'
                : isMajor
                  ? 'rgba(60, 226, 255, 0.34)'
                  : 'rgba(60, 226, 255, 0.16)';
          ctx.lineWidth = isCardinal ? 1.8 : 1;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    resize();
    drawFrame(performance.now());

    const ro = new ResizeObserver(() => {
      resize();
      if (reducedMotion || !inView) drawFrame(performance.now());
    });
    ro.observe(wrap);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = entries[0]?.isIntersecting ?? true;
              if (inView && !reducedMotion && !rafId && !document.hidden) {
                rafId = requestAnimationFrame(loop);
              }
            },
            { threshold: 0.02 },
          )
        : null;
    io?.observe(wrap);

    function loop(ts: number) {
      rafId = 0;
      if (!inView || document.hidden || reducedMotion) return;
      drawFrame(ts);
      rafId = requestAnimationFrame(loop);
    }

    const onVis = () => {
      if (!document.hidden && inView && !reducedMotion && !rafId) {
        rafId = requestAnimationFrame(loop);
      }
    };
    document.addEventListener('visibilitychange', onVis);

    if (!reducedMotion) {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [period, activeBlips, variant, showLabels, showCompassTicks]);

  return (
    <div
      ref={wrapRef}
      className={`tactical-radar radar-${variant} ${className}`}
      data-testid={`tactical-radar-${variant}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="tactical-radar-canvas" />
    </div>
  );
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export const RadarWidget = TacticalRadar;
export default TacticalRadar;
