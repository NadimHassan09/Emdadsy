import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { useAuth } from '../../auth/AuthContext';
import {
  BUBBLE_SIZE,
  PANEL_SIZE,
  canUseAssistant,
  clampPosition,
  isTap,
  loadWidgetState,
  resolvePosition,
  saveWidgetState,
  type Point,
  type Size,
  type WidgetMode,
} from '../../lib/assistant-widget';
import { AssistantChatPanel, assistantText } from './AssistantChatPanel';

function viewportSize(): Size {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Panel size for the current mode, never larger than the viewport. */
function sizeFor(mode: WidgetMode, vp: Size): Size {
  if (mode === 'minimized') return BUBBLE_SIZE;
  if (mode === 'maximized') {
    return { width: Math.min(820, vp.width - 32), height: Math.max(240, vp.height - 32) };
  }
  return { width: Math.min(PANEL_SIZE.width, vp.width - 32), height: Math.min(PANEL_SIZE.height, vp.height - 32) };
}

/**
 * Floating AI assistant. Mounted once in the admin Layout. Hidden for unauthenticated users, viewers
 * and any role that may not use the assistant.
 */
export function AssistantWidget({ isArabic }: { isArabic: boolean }) {
  const { user } = useAuth();
  if (!user || !canUseAssistant(user.role)) return null;
  return <AssistantWidgetInner isArabic={isArabic} userId={user.id} />;
}

function AssistantWidgetInner({ isArabic, userId }: { isArabic: boolean; userId: string }) {
  const tx = assistantText(isArabic);
  const [saved] = useState(() => loadWidgetState(userId));
  const [mode, setMode] = useState<WidgetMode>(saved.mode);
  const [custom, setCustom] = useState<Point | null>(saved.position);
  const [vp, setVp] = useState<Size>(viewportSize);
  const [drag, setDrag] = useState<Point | null>(null);

  const size = sizeFor(mode, vp);
  const base = mode === 'maximized' ? resolvePosition(null, isArabic, size, vp) : resolvePosition(custom, isArabic, size, vp);
  const pos = drag ? clampPosition(drag, size, vp) : base;

  useEffect(() => {
    const onResize = () => setVp(viewportSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    saveWidgetState({ mode, position: custom }, userId);
  }, [mode, custom, userId]);

  useEffect(() => {
    if (mode === 'minimized') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMode('minimized');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode]);

  // Pointer-based drag shared by the bubble and the panel header. A press that barely moves is a tap.
  const press = useRef<{ start: Point; origin: Point; moved: boolean; id: number } | null>(null);

  const onDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== undefined && e.button > 0) return;
    press.current = {
      start: { x: e.clientX, y: e.clientY },
      origin: pos,
      moved: false,
      id: e.pointerId,
    };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* not supported */
    }
  };

  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    const here = { x: e.clientX, y: e.clientY };
    if (!p.moved && isTap(p.start, here)) return;
    p.moved = true;
    setDrag({ x: p.origin.x + (here.x - p.start.x), y: p.origin.y + (here.y - p.start.y) });
  };

  /** Returns true when the press was a tap. */
  const finishPress = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean): boolean => {
      const p = press.current;
      press.current = null;
      if (!p) return false;
      if (p.moved) {
        const here = { x: e.clientX, y: e.clientY };
        const next = clampPosition(
          { x: p.origin.x + (here.x - p.start.x), y: p.origin.y + (here.y - p.start.y) },
          size,
          vp,
        );
        if (!cancelled) setCustom(next);
        setDrag(null);
        return false;
      }
      return !cancelled;
    },
    [size, vp],
  );

  const style = { left: pos.x, top: pos.y, width: size.width, height: size.height, touchAction: 'none' as const };

  if (mode === 'minimized') {
    return (
      <button
        type="button"
        data-testid="assistant-bubble"
        aria-label={tx.title}
        title={tx.title}
        style={style}
        className="fixed z-[60] flex cursor-grab items-center justify-center rounded-full bg-cta text-xl text-white shadow-lg active:cursor-grabbing"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => {
          if (finishPress(e, false)) setMode('open');
        }}
        onPointerCancel={(e) => finishPress(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setMode('open');
          }
        }}
      >
        <span aria-hidden="true">✦</span>
      </button>
    );
  }

  return (
    <section
      data-testid="assistant-panel"
      role="dialog"
      aria-label={tx.title}
      style={{ ...style, touchAction: 'auto' }}
      className="fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-surface-card text-text-body shadow-2xl"
    >
      <header
        data-testid="assistant-header"
        style={{ touchAction: 'none' }}
        className="flex cursor-grab items-center justify-between bg-surface-card-muted px-3 py-2 active:cursor-grabbing"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => void finishPress(e, false)}
        onPointerCancel={(e) => void finishPress(e, true)}
      >
        <span className="text-sm font-semibold text-text-strong">{tx.title}</span>
        <span className="flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="rounded px-2 py-1 hover:bg-surface-hover"
            aria-label={mode === 'maximized' ? (isArabic ? 'استعادة الحجم' : 'Restore size') : isArabic ? 'تكبير' : 'Maximise'}
            onClick={() => setMode(mode === 'maximized' ? 'open' : 'maximized')}
          >
            {mode === 'maximized' ? '❐' : '▢'}
          </button>
          <button
            type="button"
            className="rounded px-2 py-1 hover:bg-surface-hover"
            aria-label={isArabic ? 'تصغير' : 'Minimise'}
            onClick={() => setMode('minimized')}
          >
            –
          </button>
        </span>
      </header>
      <AssistantChatPanel isArabic={isArabic} />
    </section>
  );
}
