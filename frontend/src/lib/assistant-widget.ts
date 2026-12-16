/** Pure helpers for the floating AI assistant widget (position, visibility, tap-versus-drag). */

/** Roles that may use the assistant: super admin only for now (AI Reports access is separate). */
export const ASSISTANT_ALLOWED_ROLES: readonly string[] = ['super_admin'];

export function canUseAssistant(role: string | undefined | null): boolean {
  return Boolean(role) && ASSISTANT_ALLOWED_ROLES.includes(role as string);
}

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export type WidgetMode = 'minimized' | 'open' | 'maximized';

export interface WidgetState {
  mode: WidgetMode;
  /** Top-left of the widget; null means "use the default corner". */
  position: Point | null;
}

export const EDGE_MARGIN = 16;
export const BUBBLE_SIZE: Size = { width: 56, height: 56 };
/** Phones (≤ 767px, the DS5 mobile breakpoint): the 56px bubble covered cards and the pager. */
export const BUBBLE_SIZE_MOBILE: Size = { width: 44, height: 44 };
export const MOBILE_MAX_WIDTH = 767;

/**
 * Owner 2026-12-16: on a phone the floating bubble sat exactly where the cards' action buttons are (end
 * side, in English and Arabic) and covered them. Phones have no bubble: the assistant opens from a
 * top-bar icon (Layout) as a full-screen sheet. Desktop keeps the bubble.
 */
export function isPhoneViewport(vp: Size): boolean {
  return vp.width <= MOBILE_MAX_WIDTH;
}

/** The top-bar icon opens the assistant through this window event (the widget listens for it). */
export const OPEN_ASSISTANT_EVENT = 'emdad:assistant-open';
export function openAssistant(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_ASSISTANT_EVENT));
}

/** The bubble's size on this viewport. */
export function bubbleSizeFor(vp: Size): Size {
  return vp.width <= MOBILE_MAX_WIDTH ? BUBBLE_SIZE_MOBILE : BUBBLE_SIZE;
}
export const PANEL_SIZE: Size = { width: 380, height: 560 };
/** Pointer movement (px) above which a press is a drag/scroll, not a tap. */
export const TAP_MOVE_TOLERANCE = 6;

export function clampPosition(p: Point, size: Size, viewport: Size, margin = EDGE_MARGIN): Point {
  const maxX = Math.max(0, viewport.width - size.width - margin);
  const maxY = Math.max(0, viewport.height - size.height - margin);
  const minX = Math.min(margin, maxX);
  const minY = Math.min(margin, maxY);
  return {
    x: Math.min(Math.max(p.x, minX), maxX),
    y: Math.min(Math.max(p.y, minY), maxY),
  };
}

/** Bottom corner opposite the sidebar: bottom-right in English, bottom-left in Arabic (RTL). */
export function defaultPosition(isArabic: boolean, size: Size, viewport: Size, margin = EDGE_MARGIN): Point {
  const x = isArabic ? margin : viewport.width - size.width - margin;
  const y = viewport.height - size.height - margin;
  return clampPosition({ x, y }, size, viewport, margin);
}

export function resolvePosition(
  saved: Point | null,
  isArabic: boolean,
  size: Size,
  viewport: Size,
): Point {
  return saved ? clampPosition(saved, size, viewport) : defaultPosition(isArabic, size, viewport);
}

export function storageKeyFor(userId?: string | null): string {
  return `assistant-widget:${userId ? userId : 'anon'}`;
}

export function loadWidgetState(userId?: string | null, storage?: Pick<Storage, 'getItem'>): WidgetState {
  const fallback: WidgetState = { mode: 'minimized', position: null };
  try {
    const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    const raw = s?.getItem(storageKeyFor(userId));
    if (!raw) return fallback;
    const v = JSON.parse(raw) as Partial<WidgetState>;
    const mode: WidgetMode =
      v.mode === 'open' || v.mode === 'maximized' || v.mode === 'minimized' ? v.mode : 'minimized';
    const p = v.position;
    const position =
      p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)
        ? { x: p.x, y: p.y }
        : null;
    return { mode, position };
  } catch {
    return fallback;
  }
}

export function saveWidgetState(
  state: WidgetState,
  userId?: string | null,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const s = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    s?.setItem(storageKeyFor(userId), JSON.stringify(state));
  } catch {
    /* storage full or blocked: the widget still works */
  }
}

/** A press is a tap only if the pointer barely moved (so a scroll or drag never triggers an action). */
export function isTap(start: Point, end: Point, tolerance = TAP_MOVE_TOLERANCE): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) <= tolerance;
}
