/**
 * The update notice. The release commands on the server (ops/server: `emdad-prod publish --in <min>`,
 * `emdad-staging maintenance notice|clear|close|open`) write /maintenance.json; Nginx serves it on every
 * public host, even while the site is closed. The portals only read it: nothing in the app turns it on.
 *
 *   {"state":"none"}
 *   {"state":"scheduled","startsAt":"2026-12-06T12:30:00Z","expectedMinutes":15}
 *   {"state":"closed"}
 *
 * The countdown runs on the server's clock (the response's Date header), so a wrong computer clock
 * cannot show the wrong time.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type MaintenanceNotice =
  | { state: 'none' }
  | { state: 'closed' }
  | { state: 'scheduled'; startsAt: number; expectedMinutes: number };

export type MaintenancePhase = 'none' | 'scheduled' | 'closing' | 'closed';

/** The last minute before closing is shown as "closing". */
export const MAINTENANCE_CLOSING_SECONDS = 60;
const POLL_IDLE_MS = 60_000;
const POLL_ACTIVE_MS = 15_000;
/** In the last minute before closing (and after the time is up) the notice is read every 3 s, so an open
 * page switches to the update screen within seconds of the site closing. */
const POLL_CLOSING_MS = 3_000;
const NONE: MaintenanceNotice = { state: 'none' };

/** Anything that is not a valid notice (no file, the app page, bad JSON) means no update. */
export function parseMaintenanceNotice(text: string): MaintenanceNotice {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return NONE;
  }
  if (!raw || typeof raw !== 'object') return NONE;
  const o = raw as Record<string, unknown>;
  if (o.state === 'closed') return { state: 'closed' };
  if (o.state === 'scheduled') {
    const startsAt = typeof o.startsAt === 'string' ? Date.parse(o.startsAt) : NaN;
    const minutes = Number(o.expectedMinutes);
    if (!Number.isFinite(startsAt) || !Number.isFinite(minutes) || minutes < 0) return NONE;
    return { state: 'scheduled', startsAt, expectedMinutes: Math.max(1, Math.round(minutes)) };
  }
  return NONE;
}

export function maintenancePhase(
  notice: MaintenanceNotice,
  nowMs: number,
): { phase: MaintenancePhase; secondsLeft: number } {
  if (notice.state === 'none') return { phase: 'none', secondsLeft: 0 };
  if (notice.state === 'closed') return { phase: 'closed', secondsLeft: 0 };
  // A countdown that ended long ago was left behind (a reboot, a killed command): no update now.
  const staleAfterMs = Math.max(2 * notice.expectedMinutes, 30) * 60_000;
  if (nowMs - notice.startsAt > staleAfterMs) return { phase: 'none', secondsLeft: 0 };
  const secondsLeft = Math.max(0, Math.ceil((notice.startsAt - nowMs) / 1000));
  return { phase: secondsLeft > MAINTENANCE_CLOSING_SECONDS ? 'scheduled' : 'closing', secondsLeft };
}

/** 600 -> "10:00", 5 -> "00:05", 11109 -> "3:05:09". */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}

/**
 * Reads the notice: every minute normally, every 15 seconds while an update is announced or running,
 * and again whenever the tab comes back to the front. `finished` turns on when the notice goes back to
 * none after this page saw the site close (it now runs old code: offer a reload).
 * `closedWhileOpen` (owner 2026-12-16) turns on when the site closes while this page is open: the page must
 * go to the update screen instead of letting the person keep working in an app whose saves now fail. A page
 * that was LOADED while the site was closed came in through the private review link: it is left alone.
 */
export function useMaintenanceNotice(url = '/maintenance.json') {
  const [notice, setNotice] = useState<MaintenanceNotice>(NONE);
  const [finished, setFinished] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const offsetMs = useRef(0);
  const sawUpdate = useRef(false);
  const lastRequest = useRef(0);
  const lastStartsAt = useRef<number | null>(null);
  const firstRead = useRef(true);
  const loadedWhileOpen = useRef(false);
  const [closedWhileOpen, setClosedWhileOpen] = useState(false);

  const load = useCallback(async () => {
    const request = ++lastRequest.current;
    let next: MaintenanceNotice;
    try {
      const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (res.status >= 500) return; // keep what we know
      const serverDate = Date.parse(res.headers.get('date') ?? '');
      const body = res.ok ? await res.text() : '';
      if (request !== lastRequest.current) return; // a newer read is on its way
      if (Number.isFinite(serverDate)) offsetMs.current = serverDate - Date.now();
      next = res.ok ? parseMaintenanceNotice(body) : NONE;
    } catch {
      return; // offline or blocked: keep what we know
    }
    const serverNow = Date.now() + offsetMs.current;
    if (firstRead.current) {
      firstRead.current = false;
      loadedWhileOpen.current = next.state !== 'closed';
    }
    if (next.state === 'closed' && loadedWhileOpen.current) setClosedWhileOpen(true);
    if (next.state === 'closed' || (next.state === 'scheduled' && next.startsAt <= serverNow)) {
      sawUpdate.current = true;
      setFinished(false);
    } else if (next.state === 'scheduled') {
      lastStartsAt.current = next.startsAt;
      setFinished(false);
    } else {
      // Back to none. Offer a reload if this page saw the site close, or if its countdown ran out while
      // the tab was hidden (a sleeping laptop never polled during the update).
      const missed = lastStartsAt.current !== null && lastStartsAt.current <= serverNow;
      if (sawUpdate.current || missed) setFinished(true);
      sawUpdate.current = false;
      lastStartsAt.current = null;
    }
    setNotice(next);
    setNow(Date.now());
  }, [url]);

  // Poll, faster while something is announced, fastest around the moment of closing.
  const toClosingMs = notice.state === 'scheduled' ? notice.startsAt - (now + offsetMs.current) : Infinity;
  // Up to 30 min after the announced time (the publish may wait for a backup before closing); a countdown
  // left behind longer than that is not polled fast.
  const nearClosing = toClosingMs <= MAINTENANCE_CLOSING_SECONDS * 1000 && toClosingMs > -30 * 60_000;
  const pollMs = notice.state === 'none' ? POLL_IDLE_MS : nearClosing ? POLL_CLOSING_MS : POLL_ACTIVE_MS;
  useEffect(() => {
    const id = window.setInterval(() => void load(), pollMs);
    return () => window.clearInterval(id);
  }, [load, pollMs]);

  // First read, and a fresh one when the tab is back in front.
  useEffect(() => {
    void load();
    const onFront = () => {
      if (document.visibilityState !== 'hidden') void load();
    };
    window.addEventListener('focus', onFront);
    document.addEventListener('visibilitychange', onFront);
    return () => {
      window.removeEventListener('focus', onFront);
      document.removeEventListener('visibilitychange', onFront);
    };
  }, [load]);

  // The clock ticks only while counting down.
  useEffect(() => {
    if (notice.state !== 'scheduled') return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [notice.state]);

  const dismissFinished = useCallback(() => setFinished(false), []);

  return { notice, finished, closedWhileOpen, serverNow: now + offsetMs.current, dismissFinished };
}
