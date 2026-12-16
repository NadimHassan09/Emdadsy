/**
 * Owner 2026-12-16: after a release nobody has to press anything — an open page moves to the new
 * version by itself. Used by the update banner (the site is back after an update) and by the
 * new-version check (/version.json) in both portals.
 *
 * A page reloads as soon as it is SAFE, so nobody loses what they are typing:
 *   - at once when the tab is in the background (nobody is looking at it);
 *   - otherwise when nobody has typed or clicked for AUTO_RELOAD_IDLE_MS, no text field has the focus and
 *     no form dialog is open.
 *
 * Never a loop: one automatic reload per reason (e.g. per new build) within AUTO_RELOAD_GUARD_MS. If the
 * page is still old after that (a cache, a release that was rolled back), it shows a button instead.
 */
import { useEffect, useRef, useState } from 'react';

export const AUTO_RELOAD_IDLE_MS = 5_000;
export const AUTO_RELOAD_GUARD_MS = 5 * 60_000;
const GUARD_KEY = 'emdad:auto-reload';
const NON_TEXT_INPUTS = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);

/** Someone is in the middle of something: typing in a field, or a form dialog is open. */
export function pageIsBusy(doc: Document = document): boolean {
  const el = doc.activeElement as HTMLElement | null;
  if (el && el !== doc.body) {
    const tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
    if (tag === 'INPUT' && !NON_TEXT_INPUTS.has((el as HTMLInputElement).type)) return true;
  }
  // Our own update notices mark themselves with data-auto-reload and never hold a reload back.
  return Boolean(doc.querySelector('[role="dialog"][aria-modal="true"]:not([data-auto-reload]), dialog[open]:not([data-auto-reload])'));
}

export function safeToReload(doc: Document, lastActivityAt: number, now: number): boolean {
  if (doc.visibilityState === 'hidden') return true;
  return !pageIsBusy(doc) && now - lastActivityAt >= AUTO_RELOAD_IDLE_MS;
}

function readGuard(storage: Storage | undefined): Record<string, number> {
  try {
    const raw = storage?.getItem(GUARD_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** True when this page already reloaded itself for `reason` a short while ago (so it must not again). */
export function autoReloadSpent(reason: string, now: number, storage: Storage | undefined = safeSession()): boolean {
  const at = readGuard(storage)[reason];
  return typeof at === 'number' && now - at < AUTO_RELOAD_GUARD_MS;
}

export function recordAutoReload(reason: string, now: number, storage: Storage | undefined = safeSession()): void {
  try {
    const guard = readGuard(storage);
    for (const [k, at] of Object.entries(guard)) if (now - at >= AUTO_RELOAD_GUARD_MS) delete guard[k];
    guard[reason] = now;
    storage?.setItem(GUARD_KEY, JSON.stringify(guard));
  } catch {
    /* private mode / storage blocked: the reload still happens once per page life */
  }
}

function safeSession(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

export type AutoReloadState = 'off' | 'waiting' | 'spent';

/**
 * While `active`, reloads the page as soon as it is safe (see above). Returns 'waiting' while it waits
 * for the person to finish, and 'spent' when it already reloaded for this reason recently (show a button).
 */
export function useAutoReload(
  active: boolean,
  reason: string,
  reload: () => void = () => window.location.reload(),
): AutoReloadState {
  const [state, setState] = useState<AutoReloadState>('off');
  const lastActivity = useRef(Date.now());
  const done = useRef(false);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!active) {
      setState('off');
      return undefined;
    }
    if (autoReloadSpent(reason, Date.now())) {
      setState('spent');
      return undefined;
    }
    setState('waiting');
    done.current = false;
    // Whatever the person did just before this started counts as activity: give them the idle time.
    lastActivity.current = Date.now();

    const tryReload = () => {
      if (done.current) return;
      const now = Date.now();
      if (!safeToReload(document, lastActivity.current, now)) return;
      done.current = true;
      recordAutoReload(reason, now);
      reloadRef.current();
    };
    const onActivity = () => {
      lastActivity.current = Date.now();
    };
    const activity = ['keydown', 'pointerdown', 'input'] as const;
    for (const type of activity) window.addEventListener(type, onActivity, true);
    document.addEventListener('visibilitychange', tryReload);
    const id = window.setInterval(tryReload, 1_000);
    tryReload();
    return () => {
      for (const type of activity) window.removeEventListener(type, onActivity, true);
      document.removeEventListener('visibilitychange', tryReload);
      window.clearInterval(id);
    };
  }, [active, reason]);

  return state;
}
