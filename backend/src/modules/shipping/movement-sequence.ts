/**
 * Owner 2026-12-11 (memo item 1, shipping status workflow): staff movement entries follow the journey.
 *
 * The keys are the EMDAD label keys of movement-labels.ts (`labelForStoredRow(row).key`), so carrier
 * events and staff entries are compared on one scale. The order is the owner's Babel table:
 *
 *   1 left the main warehouse for the departure centre           (staff: left_main_warehouse)
 *   2 arrived at the departure centre                           (Babel ArrivedToHub before EnRoute, staff: arrived_departure_centre)
 *   3 on its way to the delivery city                           (Babel EnRoute, any carrier in_transit,
 *                                                                 staff: in_transit_between_governorates)
 *   4 arrived at the delivery city                              (Babel ArrivedToHub after EnRoute, D-141; staff: arrived_delivery_city)
 *   5 out for delivery with the courier                         (Babel OutForDelivery, any carrier)
 *   6 contacted the customer and agreed the delivery time       (Babel DeliveryContact, staff: contacted_delivery_agreed)
 *   7 closed: delivered, refused by the customer, or returning  (carrier delivered / return rows,
 *                                                                 staff: returned_customer_refused)
 *
 * Rules (staff entries only; carrier events are stored as they arrive):
 * - a journey step is used once, and never after a later step (no duplicates, no going back);
 * - after a closing step nothing but a custom movement can be added;
 * - contact attempts (no answer, phone off, postponed, undeliverable, failed attempt) may repeat in any
 *   order until the shipment is closed (the M1-03 follow-up flag counts those repeats, D-135);
 * - a custom (typed) movement is always allowed and never blocks anything.
 */

export type MovementSequenceStage =
  | { kind: 'ordered'; rank: number }
  | { kind: 'repeatable' }
  | { kind: 'until_closed' }
  | { kind: 'free' };

/**
 * P-010 (client 2026-12-20): the return has its own steps after the delivery leg, so each one shows once
 * (before, every return step closed the journey and the later ones were hidden as out of order):
 *   7 the shipment was stopped / refused (carrier stop or cancel after handover, staff "refused")
 *   8 a return was created
 *   9 on its way back
 *  10 returned to the sender (a carrier's own "returned": Sila sends it on refusal, and 2 Sila shipments
 *     were delivered afterwards, so it does not close the journey)
 *  11 closed: the return is received at the warehouse (Babel's hand-back), or the shipment was delivered (a
 *     delivery after a stop still shows: 5 Babel and 3 Sila shipments were delivered after all)
 * Once the return leg starts, contact attempts are refused, as when a return closed the journey.
 * Babel's arrival at the delivery point (back at the hub after a failed attempt) takes no rank and may
 * repeat at any point until the journey is closed.
 */
export const RETURN_LEG_START_RANK = 7;
export const CLOSING_RANK = 11;
/** D-186: the steps before this one are the parcel's way to the delivery city. */
const OUT_FOR_DELIVERY_RANK = 5;

/** P-010: steps that may come at any point (and repeat) until the journey is closed. */
const UNTIL_CLOSED = new Set(['babel_arrived_delivery_point']);

const ORDERED_RANK: Record<string, number> = {
  left_main_warehouse: 1,
  generic_transfer_point: 2,
  babel_arrived_departure_centre: 2,
  arrived_departure_centre: 2,
  babel_en_route: 3,
  generic_in_transit: 3,
  in_transit_between_governorates: 3,
  arrived_delivery_city: 4,
  babel_arrived_delivery_city: 4,
  babel_out_for_delivery: 5,
  generic_out_for_delivery: 5,
  babel_delivery_contact: 6,
  contacted_delivery_agreed: 6,
  babel_delivered: CLOSING_RANK,
  // D-141: the built-in "Delivered successfully" step (added automatically when the order is delivered).
  delivered_successfully: CLOSING_RANK,
  generic_delivered: CLOSING_RANK,
  // P-010: the return leg.
  returned_customer_refused: RETURN_LEG_START_RANK,
  shipment_stopped_return: RETURN_LEG_START_RANK,
  generic_return_created: 8,
  generic_returning_to_sender: 9,
  generic_returned_to_sender: 10,
  generic_returned: 10,
  babel_returned_to_warehouse: CLOSING_RANK,
};

const REPEATABLE = new Set([
  'contacted_no_answer',
  'phone_off_message_sent',
  'delivery_postponed',
  'undeliverable_phone_closed',
  'failed_attempt',
  // D-141: a carrier's failed delivery attempt repeats like the staff one.
  'generic_delivery_failed',
]);

export function movementSequenceStage(key: string | null | undefined): MovementSequenceStage {
  const k = (key ?? '').trim();
  if (k in ORDERED_RANK) return { kind: 'ordered', rank: ORDERED_RANK[k] };
  if (REPEATABLE.has(k)) return { kind: 'repeatable' };
  if (UNTIL_CLOSED.has(k)) return { kind: 'until_closed' };
  return { kind: 'free' };
}

export type MovementSequenceCheck =
  | { ok: true }
  | { ok: false; reason: 'already_used' | 'out_of_order' | 'closed'; blockingKey: string };

/**
 * May staff add `candidateKey` after the entries `existingKeys` (label keys, any order)?
 * The blocking key is the furthest step reached (the first one found at that rank).
 */
export function checkStaffMovementEntry(existingKeys: ReadonlyArray<string>, candidateKey: string): MovementSequenceCheck {
  const candidate = movementSequenceStage(candidateKey);
  if (candidate.kind === 'free') return { ok: true };

  let furthestRank = 0;
  let furthestKey = '';
  for (const key of existingKeys) {
    const stage = movementSequenceStage(key);
    if (stage.kind === 'ordered' && stage.rank > furthestRank) {
      furthestRank = stage.rank;
      furthestKey = key;
    }
  }

  if (furthestRank >= CLOSING_RANK) return { ok: false, reason: 'closed', blockingKey: furthestKey };
  if (candidate.kind === 'until_closed') return { ok: true };
  // P-010: once the return started, the delivery leg is closed (as when a return closed the journey).
  if (candidate.kind === 'ordered' && candidate.rank < RETURN_LEG_START_RANK && furthestRank >= RETURN_LEG_START_RANK) {
    return { ok: false, reason: 'closed', blockingKey: furthestKey };
  }
  // P-010: once the return started, no more contact attempts (as when a return closed the journey).
  if (candidate.kind === 'repeatable') {
    return furthestRank >= RETURN_LEG_START_RANK ? { ok: false, reason: 'closed', blockingKey: furthestKey } : { ok: true };
  }
  if (furthestRank < candidate.rank) return { ok: true };
  if (existingKeys.includes(candidateKey)) return { ok: false, reason: 'already_used', blockingKey: candidateKey };
  return { ok: false, reason: 'out_of_order', blockingKey: furthestKey };
}

/**
 * D-186: is `key` a step on the way to the delivery city that lies before a step already reached on the delivery leg?
 * (Not a repeat of the same step, not "out for delivery", nothing on the return leg.)
 */
export function goesBackOnTheWay(reachedKeys: ReadonlyArray<string>, key: string): boolean {
  const step = movementSequenceStage(key);
  if (step.kind !== 'ordered' || step.rank >= OUT_FOR_DELIVERY_RANK) return false;
  const reached = reachedKeys.map((k) => movementSequenceStage(k)).map((s) => (s.kind === 'ordered' ? s.rank : 0));
  const furthest = Math.max(0, ...reached);
  return step.rank < furthest && furthest < RETURN_LEG_START_RANK;
}

/** The check for every staff label at once (for the admin form). */
export function staffMovementAvailability(
  existingKeys: ReadonlyArray<string>,
  staffKeys: ReadonlyArray<string>,
): Record<string, MovementSequenceCheck> {
  return Object.fromEntries(staffKeys.map((k) => [k, checkStaffMovementEntry(existingKeys, k)]));
}

/**
 * D-141 (owner 2026-12-16): carrier events follow the same journey rules as staff entries. Walks the
 * movement list in time order (oldest first) and says which entries count. A staff entry always counts
 * (it was checked when it was written); a carrier event counts only when `checkStaffMovementEntry` would
 * allow it after the entries that already count: a step once, never back, nothing ordered after the
 * shipment is closed; contact attempts may repeat until it is closed; free events (shipment updates,
 * custom movements) always count. An event that does not count is kept for staff and hidden from clients.
 */
export function journeyAcceptance(items: ReadonlyArray<{ key: string; carrier: boolean }>): boolean[] {
  const accepted: string[] = [];
  return items.map((item) => {
    if (!item.carrier) {
      accepted.push(item.key);
      return true;
    }
    const ok = checkStaffMovementEntry(accepted, item.key).ok;
    if (ok) accepted.push(item.key);
    return ok;
  });
}
