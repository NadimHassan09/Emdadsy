import { BABEL_RETURNED_TO_WAREHOUSE_LABEL, CARRIER_STOPPED_RETURN_LABEL } from '../../shipping/movement-labels';
import { scrubCarrierNames } from './client-carrier-scrub';

/**
 * M2-02a: the "latest movement" a client sees in the Orders table.
 * - The carrier's latest event, cleaned of carrier names (never its location: it can name a hub).
 * - P-010 (client 2026-12-20): when the event has an EMDAD label, the label is shown, never the carrier's
 *   own wording (a carrier "تم إلغاء الشحنة" after the parcel left us is "تم إيقاف الشحنة وتحديدها كمرتجع").
 * - P-010: a carrier cancel staff must still review is shown as a stopped return only when it is one
 *   (after the parcel left us, not lost/damaged, not an unconfirmed cancel); otherwise the order status.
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
    labelKey?: string | null;
    labelAr?: string | null;
    /** P-010: staff still have to review this event. */
    needsReview?: boolean | null;
    /** P-010: a lost/damaged or unconfirmed carrier cancel (never a stopped return). */
    cancelKeepsLabel?: boolean | null;
  } | null;
};

const USELESS_CODES = new Set(['', 'unknown']);

/**
 * P-010: order statuses where the parcel is with the carrier or coming back. A carrier cancel then is a
 * stopped return. Delivered/completed are left out: a cancel after delivery is for staff to review.
 */
const LEFT_US_STATUSES = new Set(['shipped', 'out_for_delivery', 'failed_delivery', 'return_pending_receipt', 'returned']);

/**
 * P-010: only the return steps the client asked for are shown by their EMDAD label; one row cannot be
 * named from the history (arrival stages), so every other event keeps the cleaned carrier text.
 */
const CLIENT_LABEL_KEYS = new Set([CARRIER_STOPPED_RETURN_LABEL.key, BABEL_RETURNED_TO_WAREHOUSE_LABEL.key]);

/** P-010: the status code each client label stands for (the Orders table colours the dot by it). */
const LABEL_CODE: Record<string, string> = {
  [CARRIER_STOPPED_RETURN_LABEL.ar]: 'return_created',
  [BABEL_RETURNED_TO_WAREHOUSE_LABEL.ar]: 'returned_to_sender',
};

function isStoppedReturn(item: ListItemInput): boolean {
  return LEFT_US_STATUSES.has(item.status) && !item.lastCarrierEvent?.cancelKeepsLabel;
}

/**
 * P-010 (Neon round 4): a carrier cancel flagged for review that is not a stopped return (after delivery,
 * lost/damaged, or not confirmed) is not shown; every other event is shown as before, flagged or not.
 */
function hiddenForReview(item: ListItemInput): boolean {
  const ev = item.lastCarrierEvent;
  return Boolean(ev?.needsReview) && ev?.labelKey === 'generic_cancelled' && !isStoppedReturn(item);
}

function labelText(item: ListItemInput): string | null {
  const ev = item.lastCarrierEvent;
  const key = (ev?.labelKey ?? '').trim();
  if (!key || !ev?.labelAr) return null;
  if (key === 'generic_cancelled') return isStoppedReturn(item) ? CARRIER_STOPPED_RETURN_LABEL.ar : null;
  return CLIENT_LABEL_KEYS.has(key) ? ev.labelAr : null;
}

export function clientLatestMovement(item: ListItemInput): ClientLatestMovement {
  const ev = item.lastCarrierEvent;
  if (ev && !hiddenForReview(item)) {
    const code = (ev.normalizedStatus ?? '').trim().toLowerCase();
    const label = labelText(item);
    // The dot's colour follows the label, never the carrier's "cancelled" code (Neon round 3).
    if (label) return { source: 'carrier', text: label, code: LABEL_CODE[label] ?? (code || null), at: ev.at ?? null };
    const text = scrubCarrierNames(ev.description);
    if (text) return { source: 'carrier', text, code: code || null, at: ev.at ?? null };
    if (!USELESS_CODES.has(code)) return { source: 'carrier', text: null, code, at: ev.at ?? null };
  }
  return { source: 'status', status: item.status, at: item.statusChangedAt ?? null };
}
