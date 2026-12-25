import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';

export type SheetSnap = 'collapsed' | 'peek' | 'expanded';

export interface GameBottomSheetProps {
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  onVisibleHeightChange?: (px: number) => void;
  collapsedSummary?: ReactNode;
  header?: ReactNode;
  children: ReactNode;
  landscape?: boolean;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}

interface DragState {
  pointerId: number;
  startY: number;
  startVisibleH: number;
  currentVisibleH: number;
  lastY: number;
  lastT: number;
  vy: number; // px/ms, positive = dragging DOWN
  moved: boolean;
}

const COLLAPSED_H = 88;

function computeDetents(viewportH: number): Record<SheetSnap, number> {
  const expanded = Math.max(320, Math.round(viewportH - 56));
  const peek = Math.round(Math.min(Math.max(296, viewportH * 0.44), Math.min(440, expanded - 72)));
  const collapsed = Math.min(COLLAPSED_H, Math.max(76, peek - 80));
  return { collapsed, peek, expanded };
}

/**
 * One-hand friendly 3-snap draggable bottom sheet over a full-bleed 100dvh map.
 * Drives `--sheet-h` (actual visible height) harmonized with `src/styles/game.css`
 * so `.sheet-body` always matches the exact onscreen area in collapsed/peek/expanded.
 * - Swipe DOWN collapses drawer to expand map fullscreen (~80%+ viewport).
 * - Swipe UP expands controls / shop / chat / GM workspace.
 * - Adapts into a collapsible left side-drawer on short landscape phones.
 */
export function GameBottomSheet({
  snap,
  onSnapChange,
  onVisibleHeightChange,
  collapsedSummary,
  header,
  children,
  landscape = false,
  scrollRef: externalScrollRef,
}: GameBottomSheetProps) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = externalScrollRef || internalScrollRef;
  const dragRef = useRef<DragState | null>(null);
  const contentDragReadyRef = useRef(false);
  const windowCleanupRef = useRef<(() => void) | null>(null);

  const [viewportH, setViewportH] = useState(() =>
    typeof window !== 'undefined' ? (window.visualViewport?.height || window.innerHeight) : 800,
  );
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Track viewport & soft-keyboard inset via visualViewport.
  useEffect(() => {
    const update = () => {
      const vv = window.visualViewport;
      const fullH = window.innerHeight;
      const visH = vv ? vv.height : fullH;
      setViewportH(visH);
      const kb = Math.max(0, Math.round(fullH - visH - (vv?.offsetTop || 0)));
      setKeyboardOffset(kb > 90 ? kb : 0);
      if (kb > 120 && snap !== 'expanded' && !landscape) {
        onSnapChange('expanded');
      }
    };
    update();
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, [landscape, onSnapChange, snap]);

  // Clean up any window drag listeners on unmount.
  useEffect(() => () => {
    windowCleanupRef.current?.();
    windowCleanupRef.current = null;
  }, []);

  const detents = computeDetents(viewportH);
  const targetVisibleH = detents[snap];

  const notifyHeight = useCallback((visibleH: number) => {
    onVisibleHeightChange?.(landscape ? 0 : Math.round(visibleH));
  }, [landscape, onVisibleHeightChange]);

  const applySheetHeight = useCallback((visibleH: number) => {
    if (!sheetRef.current || landscape) return;
    const clampedH = Math.max(56, Math.round(visibleH));
    sheetRef.current.style.setProperty('--sheet-h', `${clampedH}px`);
    sheetRef.current.style.setProperty('--sheet-y', '0px');
  }, [landscape]);

  // Sync CSS variables when snap or viewport changes (outside active drag).
  useEffect(() => {
    if (dragRef.current) return;
    applySheetHeight(targetVisibleH);
    notifyHeight(targetVisibleH);
  }, [targetVisibleH, applySheetHeight, notifyHeight]);

  function clampWithRubberBand(rawVisibleH: number): number {
    if (rawVisibleH < detents.collapsed) {
      return detents.collapsed - (detents.collapsed - rawVisibleH) * 0.26;
    }
    if (rawVisibleH > detents.expanded) {
      return detents.expanded + (rawVisibleH - detents.expanded) * 0.22;
    }
    return rawVisibleH;
  }

  function detachWindowDrag() {
    windowCleanupRef.current?.();
    windowCleanupRef.current = null;
  }

  function moveDrag(pointerId: number, clientY: number) {
    const d = dragRef.current;
    if (!d || d.pointerId !== pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    const dy = clientY - d.lastY;
    d.vy = d.vy * 0.45 + (dy / dt) * 0.55;
    d.lastY = clientY;
    d.lastT = now;

    const totalDy = clientY - d.startY;
    if (Math.abs(totalDy) > 6) d.moved = true;

    const nextVisibleH = clampWithRubberBand(d.startVisibleH - totalDy);
    d.currentVisibleH = nextVisibleH;
    applySheetHeight(nextVisibleH);
    notifyHeight(Math.max(detents.collapsed, Math.min(detents.expanded, nextVisibleH)));
  }

  function endDrag(pointerId: number, isCancel = false) {
    const d = dragRef.current;
    if (!d || d.pointerId !== pointerId) return;
    dragRef.current = null;
    contentDragReadyRef.current = false;
    detachWindowDrag();
    setDragging(false);

    if (isCancel) {
      applySheetHeight(targetVisibleH);
      notifyHeight(targetVisibleH);
      return;
    }

    // Tap shortcut on handle toggles collapsed <-> peek (or expanded -> peek).
    if (!d.moved) {
      const next: SheetSnap = snap === 'collapsed' ? 'peek' : 'collapsed';
      const resolved = snap === 'expanded' ? 'peek' : next;
      onSnapChange(resolved);
      return;
    }

    const vy = d.vy;
    let resolved: SheetSnap = snap;
    if (vy > 1.1) {
      resolved = 'collapsed';
    } else if (vy > 0.42) {
      resolved = snap === 'expanded' ? 'peek' : 'collapsed';
    } else if (vy < -1.1) {
      resolved = 'expanded';
    } else if (vy < -0.42) {
      resolved = snap === 'collapsed' ? 'peek' : 'expanded';
    } else {
      const h = d.currentVisibleH;
      const midLow = (detents.collapsed + detents.peek) / 2;
      const midHigh = (detents.peek + detents.expanded) / 2;
      const bias = d.lastY > d.startY ? 26 : -26;
      if (h - bias < midLow) resolved = 'collapsed';
      else if (h - bias > midHigh) resolved = 'expanded';
      else resolved = 'peek';
    }

    applySheetHeight(detents[resolved]);
    notifyHeight(detents[resolved]);
    onSnapChange(resolved);
  }

  function startDrag(pointerId: number, clientY: number, captureEl?: HTMLElement | null) {
    if (landscape) return;
    detachWindowDrag();
    dragRef.current = {
      pointerId,
      startY: clientY,
      startVisibleH: targetVisibleH,
      currentVisibleH: targetVisibleH,
      lastY: clientY,
      lastT: performance.now(),
      vy: 0,
      moved: false,
    };
    setDragging(true);
    try { captureEl?.setPointerCapture(pointerId); } catch { /* ignore */ }

    const onWinMove = (ev: PointerEvent) => moveDrag(ev.pointerId, ev.clientY);
    const onWinUp = (ev: PointerEvent) => endDrag(ev.pointerId, false);
    const onWinCancel = (ev: PointerEvent) => endDrag(ev.pointerId, true);
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinCancel);
    windowCleanupRef.current = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinCancel);
    };
  }

  // Handle pointer listener (move/up/cancel tracked globally on window during drag).
  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    startDrag(e.pointerId, e.clientY, e.currentTarget);
  };

  // Scroll-top pull-down handoff inside sheet body.
  const onBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (landscape || e.pointerType === 'mouse') return;
    const sc = bodyScrollRef.current;
    if (sc && sc.scrollTop <= 2) {
      contentDragReadyRef.current = true;
      (sc as any)._pullStartY = e.clientY;
      (sc as any)._pullPointerId = e.pointerId;
    } else {
      contentDragReadyRef.current = false;
    }
  };
  const onBodyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) return;
    if (!contentDragReadyRef.current) return;
    const sc = bodyScrollRef.current as any;
    if (!sc || sc._pullPointerId !== e.pointerId) return;
    const dy = e.clientY - (sc._pullStartY ?? e.clientY);
    if (dy > 14 && sc.scrollTop <= 1) {
      contentDragReadyRef.current = false;
      startDrag(e.pointerId, e.clientY, null);
    } else if (dy < -8) {
      contentDragReadyRef.current = false;
    }
  };
  const onBodyPointerUp = () => {
    contentDragReadyRef.current = false;
  };

  const sheetStyle: CSSProperties = landscape
    ? {}
    : ({
        '--sheet-h': `${Math.round(targetVisibleH)}px`,
        '--sheet-max-h': `${detents.expanded}px`,
        '--sheet-y': '0px',
        bottom: `${keyboardOffset}px`,
      } as CSSProperties);

  const openInLandscape = snap !== 'collapsed';

  return (
    <>
      {!landscape && snap === 'expanded' && (
        <div
          className="sheet-backdrop-sliver"
          onClick={() => onSnapChange('peek')}
          aria-hidden="true"
          style={{ position: 'fixed', inset: 0, zIndex: 510, background: 'var(--scrim)' }}
        />
      )}
      <section
        ref={sheetRef}
        className={`game-bottom-sheet sheet-snap-${snap} ${dragging ? '' : 'sheet-animating'}`}
        data-testid="game-bottom-sheet"
        data-snap={snap}
        style={sheetStyle}
      >
        {landscape && (
          <button
            type="button"
            className="sheet-landscape-tab"
            onClick={() => onSnapChange(openInLandscape ? 'collapsed' : 'peek')}
            aria-label={openInLandscape ? 'Masquer le panneau' : 'Ouvrir le panneau'}
            style={{
              position: 'absolute',
              right: -32,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 32,
              height: 58,
              borderRadius: '0 12px 12px 0',
              background: 'var(--sheet-bg)',
              border: '1px solid var(--line-strong)',
              borderLeft: 0,
              color: 'var(--text)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            {openInLandscape ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>
        )}

        {!landscape && (
          <div
            className="sheet-handle-area"
            data-testid="sheet-drag-handle"
            onPointerDown={onHandlePointerDown}
          >
            <span className="sheet-handle-pill" aria-hidden="true" />
            {snap === 'collapsed' && (
              <div className="sheet-collapsed-bar">
                <div className="grow" style={{ minWidth: 0 }}>{collapsedSummary}</div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 32, height: 32, flex: 'none' }}
                  onClick={(e) => { e.stopPropagation(); onSnapChange('peek'); }}
                  aria-label="Déplier le tiroir"
                >
                  <ChevronUp size={17} />
                </button>
              </div>
            )}
          </div>
        )}

        {(landscape ? openInLandscape : snap !== 'collapsed') && (
          <>
            {header}
            <div
              ref={bodyScrollRef}
              className="sheet-body panel-scroll"
              onPointerDown={onBodyPointerDown}
              onPointerMove={onBodyPointerMove}
              onPointerUp={onBodyPointerUp}
              onPointerCancel={onBodyPointerUp}
            >
              {children}
            </div>
          </>
        )}
      </section>
    </>
  );
}

export default GameBottomSheet;
