import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { useAuth } from '../../auth/AuthContext';
import {
  bubbleSizeFor,
  PANEL_SIZE,
  canUseAssistant,
  clampPosition,
  isPhoneViewport,
  isTap,
  OPEN_ASSISTANT_EVENT,
  loadWidgetState,
  resolvePosition,
  saveWidgetState,
  type Point,
  type Size,
  type WidgetMode,
} from '../../lib/assistant-widget';
import { Icon, IconButton } from '@ds5';
import { AssistantChatPanel, assistantText } from './AssistantChatPanel';

function viewportSize(): Size {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Panel size for the current mode, never larger than the viewport. */
function sizeFor(mode: WidgetMode, vp: Size): Size {
  if (mode === 'minimized') return bubbleSizeFor(vp);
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
  // A phone never starts with the assistant covering the page: it opens only from the top-bar icon.
  const [mode, setMode] = useState<WidgetMode>(() => (isPhoneViewport(viewportSize()) ? 'minimized' : saved.mode));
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

  const phone = isPhoneViewport(vp);
  // The top-bar icon (phones) opens the assistant.
  useEffect(() => {
    const onOpen = () => setMode('open');
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpen);
  }, []);
  // The full-screen sheet holds the screen: the page behind it does not scroll.
  useEffect(() => {
    if (!phone || mode === 'minimized') return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [phone, mode]);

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

  if (phone) {
    // Phones: no floating bubble (the top bar has the icon); open = a full-screen sheet.
    if (mode === 'minimized') return null;
    return (
      <section
        data-testid="assistant-panel"
        role="dialog"
        aria-modal="true"
        aria-label={tx.title}
        className="ed-assist ed-assist-sheet ed-scope"
      >
        <header data-testid="assistant-header" className="ed-assist-head">
          <span className="ed-assist-mark" aria-hidden="true">
            <Icon name="sparkles" />
          </span>
          <span className="ed-assist-title">
            <b>{tx.title}</b>
            <span>{tx.subtitle}</span>
          </span>
          <IconButton icon="x" label={isArabic ? 'إغلاق' : 'Close'} onClick={() => setMode('minimized')} />
        </header>
        <AssistantChatPanel isArabic={isArabic} />
      </section>
    );
  }

  if (mode === 'minimized') {
    return (
      <button
        type="button"
        data-testid="assistant-bubble"
        aria-label={tx.title}
        title={tx.title}
        style={style}
        className="ed-assist-bubble ed-scope"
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
        <Icon name="sparkles" size={18} />
      </button>
    );
  }

  return (
    <section
      data-testid="assistant-panel"
      role="dialog"
      aria-label={tx.title}
      style={{ ...style, touchAction: 'auto' }}
      className="ed-assist ed-scope"
    >
      <header
        data-testid="assistant-header"
        style={{ touchAction: 'none' }}
        className="ed-assist-head"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={(e) => void finishPress(e, false)}
        onPointerCancel={(e) => void finishPress(e, true)}
      >
        <span className="ed-assist-mark" aria-hidden="true">
          <Icon name="sparkles" />
        </span>
        <span className="ed-assist-title">
          <b>{tx.title}</b>
          <span>{tx.subtitle}</span>
        </span>
        <span style={{ display: 'flex', gap: 2 }} onPointerDown={(e) => e.stopPropagation()}>
          <IconButton
            size="sm"
            icon={mode === 'maximized' ? 'minimize' : 'maximize'}
            label={mode === 'maximized' ? (isArabic ? 'استعادة الحجم' : 'Restore size') : isArabic ? 'تكبير' : 'Maximise'}
            onClick={() => setMode(mode === 'maximized' ? 'open' : 'maximized')}
          />
          <IconButton size="sm" icon="minus" label={isArabic ? 'تصغير' : 'Minimise'} onClick={() => setMode('minimized')} />
        </span>
      </header>
      <AssistantChatPanel isArabic={isArabic} />
    </section>
  );
}
