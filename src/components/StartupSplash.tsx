import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BrandMark } from './BrandMark';
import { TacticalRadar } from './TacticalRadar';

const SESSION_BOOT_KEY = 'mh_boot_seen';
const SKIP_STORAGE_KEY = 'mh_skip_splash';

export interface StartupSplashProps {
  /** Keeps the telemetry indicator pulsing gently if auth/profile is still hydrating. */
  loading?: boolean;
  /** Optional callback invoked once the splash finishes exiting. */
  onDone?: () => void;
  /** Force showing splash regardless of sessionStorage (useful in tests/previews). */
  force?: boolean;
}

function shouldShowInitially(force?: boolean): boolean {
  if (force) return true;
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('boot') === '1') return true;
    if (localStorage.getItem(SKIP_STORAGE_KEY) === '1') return false;
    if (sessionStorage.getItem(SESSION_BOOT_KEY) === '1') return false;
  } catch {
    /* ignore storage errors in restricted WebViews */
  }
  return true;
}

const TELEMETRY_STEPS = [
  'CALIBRATION RADAR…',
  'LIAISON GPS & BALISES…',
  'SYSTÈME PRÊT',
];

/**
 * Seamless ~1.2s animated startup launch overlay.
 * Matches native Android 12+ SplashScreen & iOS LaunchScreen center emblem geometry
 * on #080b10 background for zero-jump handoff, runs non-blocking over mounted App.
 */
export function StartupSplash({ loading = false, onDone, force = false }: StartupSplashProps) {
  const [visible, setVisible] = useState(() => shouldShowInitially(force));
  const [exiting, setExiting] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [minElapsed, setMinElapsed] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const reducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const dismiss = useCallback(() => {
    setExiting((prev) => {
      if (prev) return prev;
      try {
        sessionStorage.setItem(SESSION_BOOT_KEY, '1');
      } catch {
        /* ignore */
      }
      window.setTimeout(() => {
        setVisible(false);
        onDoneRef.current?.();
      }, reducedMotion ? 90 : 250);
      return true;
    });
  }, [reducedMotion]);

  // Sequence timers (non-blocking: ~1050ms normal, ~320ms reduced motion)
  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      setStepIdx(2);
      const t = window.setTimeout(() => setMinElapsed(true), 320);
      return () => window.clearTimeout(t);
    }
    const t1 = window.setTimeout(() => setStepIdx(1), 360);
    const t2 = window.setTimeout(() => setStepIdx(2), 760);
    const t3 = window.setTimeout(() => setMinElapsed(true), 1020);
    // Hard safety cap so splash can never hang even if network stalls
    const tMax = window.setTimeout(() => dismiss(), 2400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(tMax);
    };
  }, [visible, reducedMotion, dismiss]);

  // Dismiss once minimum animation completes AND app finished initial profile load
  useEffect(() => {
    if (!visible || exiting) return;
    if (minElapsed && !loading) dismiss();
  }, [visible, exiting, minElapsed, loading, dismiss]);

  // Escape / Space instant skip
  useEffect(() => {
    if (!visible || exiting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        if (!loading) dismiss();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, exiting, loading, dismiss]);

  if (!visible) return null;

  const statusText = loading && minElapsed ? 'SYNCHRO PROFIL…' : TELEMETRY_STEPS[stepIdx];

  return createPortal(
    <div
      className={`startup-splash ${exiting ? 'exiting' : ''} ${reducedMotion ? 'reduced' : ''}`}
      data-testid="startup-splash"
      role="status"
      aria-label="Démarrage de Manhunt"
      onClick={() => {
        if (!loading) dismiss();
      }}
    >
      <div className="splash-grid-bg" aria-hidden="true" />

      <div className="splash-center">
        <div className="splash-emblem-ring">
          <div className="splash-radar-wrap" aria-hidden="true">
            <TacticalRadar variant="splash" periodSec={1.35} showLabels={false} />
          </div>
          <span className="splash-pulse-wave w1" />
          <span className="splash-pulse-wave w2" />
          <BrandMark size={124} animated={!reducedMotion} mode="boot" variant="bare" />
        </div>

        <div className="splash-wordmark" aria-hidden="true">
          <span className="splash-word-man">MAN</span>
          <span className="splash-word-hunt">HUNT</span>
          <span className="splash-word-v2">V2</span>
        </div>

        <div className="splash-bar-track" aria-hidden="true">
          <div className={`splash-bar-fill step-${stepIdx}`} />
        </div>

        <div className="splash-telemetry mono">
          <span className="splash-dot" />
          <span>{statusText}</span>
        </div>
      </div>

      {!loading && <span className="splash-skip-hint mono">Toucher pour passer</span>}
    </div>,
    document.body,
  );
}

export const SplashScreen = StartupSplash;
export default StartupSplash;
