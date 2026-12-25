import { useEffect, useRef, useState } from 'react';
import { FastForward, Volume2 } from 'lucide-react';
import { CustomEmoji } from '../components/CustomEmoji';
import { triggerVibration } from '../lib/haptics';
import { playCountdownTickSound } from '../lib/sound';
import type { TtsPlaybackState } from '../lib/ttsClient';
import type { Phase, Role } from '../lib/types';

export interface CountdownOverlayProps {
  phase: Phase;
  countdownEndsAt: number | null | undefined;
  countdownTotalSec: number;
  serverNow: number;
  role: Role;
  canManage: boolean;
  activeTts?: TtsPlaybackState | null;
  onSkip?: () => void;
}

const ROLE_BRIEF: Record<Role, { title: string; subtitle: string; color: string; emoji: string }> = {
  hider: {
    title: 'CACHEUR — PRÉPARE TA FUITE !',
    subtitle: 'Planifie ton itinéraire dès le signal de départ.',
    color: 'var(--hider)',
    emoji: ':hider:',
  },
  seeker: {
    title: 'CHASSEUR — ATTENDS LE SIGNAL !',
    subtitle: 'Prépare-toi au hub, la traque va bientôt commencer.',
    color: 'var(--hunter)',
    emoji: ':hunter:',
  },
  gm: {
    title: 'GAME MASTER — DÉPLOIEMENT',
    subtitle: 'Supervise la mise en place de tous les joueurs.',
    color: 'var(--gm)',
    emoji: ':crown:',
  },
  spectator: {
    title: 'SPECTATEUR — PRÊT',
    subtitle: 'La partie démarre dans quelques secondes.',
    color: 'var(--muted)',
    emoji: ':eye:',
  },
};

export function CountdownOverlay({
  phase,
  countdownEndsAt,
  countdownTotalSec,
  serverNow,
  role,
  canManage,
  activeTts,
  onSkip,
}: CountdownOverlayProps) {
  const [showGo, setShowGo] = useState(false);
  const prevPhaseRef = useRef<Phase>(phase);
  const lastSecRef = useRef<number | null>(null);

  const leftMs = phase === 'countdown' && countdownEndsAt ? Math.max(0, countdownEndsAt - serverNow) : 0;
  const totalMs = Math.max(1000, (countdownTotalSec || 5) * 1000);
  const sec = Math.ceil(leftMs / 1000);

  // Brief "GO!" flash right after countdown finishes.
  useEffect(() => {
    if (prevPhaseRef.current === 'countdown' && (phase === 'hiding' || phase === 'active')) {
      setShowGo(true);
      playCountdownTickSound(true);
      triggerVibration('countdown');
      const t = window.setTimeout(() => setShowGo(false), 1100);
      prevPhaseRef.current = phase;
      return () => window.clearTimeout(t);
    }
    prevPhaseRef.current = phase;
  }, [phase]);

  // Audio/haptic tick on each second change during countdown.
  useEffect(() => {
    if (phase !== 'countdown' || sec <= 0) {
      lastSecRef.current = null;
      return;
    }
    if (lastSecRef.current !== sec) {
      lastSecRef.current = sec;
      if (sec <= 5) {
        playCountdownTickSound(false);
        triggerVibration('countdown');
      }
    }
  }, [phase, sec]);

  if (phase !== 'countdown' && !showGo) return null;

  const progress = phase === 'countdown' ? Math.max(0, Math.min(1, leftMs / totalMs)) : 0;
  const radius = 66;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);
  const brief = ROLE_BRIEF[role] || ROLE_BRIEF.hider;

  return (
    <div
      className={`countdown-overlay ${showGo ? 'is-go' : ''}`}
      data-testid="countdown-overlay"
      role="status"
      aria-live="assertive"
    >
      <div className="countdown-ring-box">
        <svg className="countdown-ring-svg" width="158" height="158" viewBox="0 0 158 158">
          <circle cx="79" cy="79" r={radius} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="6" />
          <circle
            cx="79"
            cy="79"
            r={radius}
            fill="none"
            stroke={showGo ? 'var(--squad)' : brief.color}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 220ms linear' }}
          />
        </svg>
        <span key={showGo ? 'go' : sec} className="countdown-num" style={showGo ? { color: 'var(--squad)', fontSize: '3.6rem' } : undefined}>
          {showGo ? 'GO!' : Math.max(1, sec)}
        </span>
      </div>

      <div className={`countdown-mission ${role === 'seeker' ? 'seeker' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <CustomEmoji code={brief.emoji} size={20} />
        <span>{brief.title}</span>
      </div>

      {activeTts?.speaking && (
        <div className="pill cyan" style={{ background: 'var(--hud-bg)', backdropFilter: 'blur(8px)', padding: '5px 11px' }}>
          <Volume2 size={13} /> Annonceur vocal en cours…
        </div>
      )}

      {canManage && phase === 'countdown' && onSkip && (
        <button
          type="button"
          className="btn btn-sm btn-surface"
          style={{ pointerEvents: 'auto' }}
          onClick={onSkip}
          data-testid="countdown-skip-btn"
        >
          <FastForward size={14} /> Passer le décompte
        </button>
      )}
    </div>
  );
}

export default CountdownOverlay;
