import { scrubCarrierNames } from './client-carrier-scrub';

/**
 * M2-02a: the "latest movement" a client sees in the Orders table.
 * - The carrier's latest event, cleaned of carrier names (never its location: it can name a hub).
 * - An event with only a status code returns the code; the portal translates it.
 * - No event, an "unknown" code, or text that was only a brand → the order's own status and
 *   the date it reached it.
 */
export type ClientLatestMovement =
  | { source: 'carrier'; text: string | null; code: string | null; at: Date | string | null }
  | { source: 'status'; status: string; at: Date | string | null };

type ListItemInput = {
  status: string;
  statusChangedAt?: Date | string | null;
  lastCarrierEvent?: {
    description?: string | null;
    normalizedStatus?: string | null;
    at?: Date | string | null;
  } | null;
};

const USELESS_CODES = new Set(['', 'unknown']);

export function clientLatestMovement(item: ListItemInput): ClientLatestMovement {
  const ev = item.lastCarrierEvent;
  if (ev) {
    const text = scrubCarrierNames(ev.description);
    const code = (ev.normalizedStatus ?? '').trim().toLowerCase();
    if (text) return { source: 'carrier', text, code: code || null, at: ev.at ?? null };
    if (!USELESS_CODES.has(code)) return { source: 'carrier', text: null, code, at: ev.at ?? null };
  }
  return { source: 'status', status: item.status, at: item.statusChangedAt ?? null };
}
