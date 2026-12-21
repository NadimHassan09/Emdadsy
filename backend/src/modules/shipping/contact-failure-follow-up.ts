import { deliveryContactOutcome, STAFF_ENTRY_EVENT_TYPE, type StaffMovementLabelKey } from './movement-labels';

/**
 * M1-03 (D-128, D-135): contact failures notify staff; the status never changes.
 *
 * Contact-failure movement entries (from the carrier and from staff) are counted per active shipment.
 * At N (a setting, default 3, no time window) the order is flagged "needs follow-up" and every active
 * super_admin and wh_manager is notified (the D-051 audience). A "postponed by agreement" entry resets
 * the count. The flag lives in its own table; nothing here writes the order status.
 *
 * This file holds the pure rules (unit tested). The database side is contact-failure-follow-up.db.ts.
 */

/** Staff labels (M1-01b) that are a failed contact with the customer. */
export const CONTACT_FAILURE_STAFF_KEYS: readonly StaffMovementLabelKey[] = [
  'contacted_no_answer',
  'phone_off_message_sent',
  'undeliverable_phone_closed',
];

/** Staff label that resets the count ("postponed by agreement"). */
export const POSTPONED_STAFF_KEYS: readonly StaffMovementLabelKey[] = ['delivery_postponed'];

/** Carrier statuses (from the carrier vocabulary) that are a failed contact. */
export const CARRIER_CONTACT_FAILURE_STATUSES: readonly string[] = [
  'client_no_response',
  'customer_not_responding',
  'phone_off',
];

/** Carrier statuses that mean the delivery was postponed (a reset). */
export const CARRIER_POSTPONED_STATUSES: readonly string[] = ['postponed', 'postponed_delivery'];

export const DEFAULT_FOLLOW_UP_THRESHOLD = 3;
export const FOLLOW_UP_THRESHOLD_POLICY_KEY = 'contact_failure_follow_up_threshold';
export const FOLLOW_UP_THRESHOLD_MIN = 1;
export const FOLLOW_UP_THRESHOLD_MAX = 20;

/** Why a follow-up flag was cleared (stored on the flag row; the trigger writes the status ones). */
export type FollowUpClearReason = 'followed_up' | 'postponed' | 'delivered' | 'return_started' | 'status_changed';

/** One stored movement row (a CarrierShipmentEvent), as much as the rules need. */
export type ContactEventRow = {
  id: string;
  isCarrierEvent: boolean | null;
  eventType: string | null;
  normalizedStatus: string | null;
  originalCarrierStatus?: string | null;
  eventDescription?: string | null;
  notes?: string | null;
  providerCode?: string | null;
  externalEventId?: string | null;
  payloadHash?: string | null;
  classification?: string | null;
  createdAt: Date;
};

const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

/** Whether one movement row is a contact failure, a postponement (reset), or neither. */
export function contactSignal(row: ContactEventRow): 'failure' | 'postponed' | null {
  if (row.isCarrierEvent === false) {
    if (row.eventType !== STAFF_ENTRY_EVENT_TYPE) return null;
    const key = row.normalizedStatus as StaffMovementLabelKey;
    if (CONTACT_FAILURE_STAFF_KEYS.includes(key)) return 'failure';
    if (POSTPONED_STAFF_KEYS.includes(key)) return 'postponed';
    return null;
  }
  // D-016: the carrier did not have the parcel yet, so it cannot be a contact with the customer.
  if (row.classification === 'pre_handover') return null;
  const contact = deliveryContactOutcome(row.providerCode, row.originalCarrierStatus ?? row.eventType, row.eventDescription, row.notes);
  if (contact) return contact;
  const status = lower(row.originalCarrierStatus ?? row.eventType);
  if (CARRIER_CONTACT_FAILURE_STATUSES.includes(status)) return 'failure';
  if (CARRIER_POSTPONED_STATUSES.includes(status)) return 'postponed';
  return null;
}

/** The identity of one failure: the carrier's event id (or payload hash), or the staff row id. */
export function signalKey(row: ContactEventRow): string {
  if (row.isCarrierEvent === false) return `staff:${row.id}`;
  if (row.externalEventId) return `carrier:${lower(row.providerCode)}:${row.externalEventId}`;
  if (row.payloadHash) return `carrier-hash:${row.payloadHash}`;
  return `row:${row.id}`;
}

/**
 * Distinct contact failures after the reset point: the later of `resetAfter` (when the last flag was
 * cleared) and the last postponement.
 */
export function countContactFailures(
  rows: ContactEventRow[],
  resetAfter: Date | null,
): { count: number; lastPostponedAt: Date | null } {
  const sorted = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let lastPostponedAt: Date | null = null;
  for (const row of sorted) {
    if (contactSignal(row) === 'postponed') lastPostponedAt = row.createdAt;
  }
  const from = Math.max(resetAfter?.getTime() ?? -Infinity, lastPostponedAt?.getTime() ?? -Infinity);
  const keys = new Set<string>();
  for (const row of sorted) {
    if (row.createdAt.getTime() <= from) continue;
    if (contactSignal(row) === 'failure') keys.add(signalKey(row));
  }
  return { count: keys.size, lastPostponedAt };
}

/** The stored threshold, or the default when it is missing or not a whole number from 1 to 20. */
export function parseFollowUpThreshold(value: string | null | undefined): number {
  const text = (value ?? '').trim();
  if (!/^\d+$/.test(text)) return DEFAULT_FOLLOW_UP_THRESHOLD;
  const n = Number(text);
  return n >= FOLLOW_UP_THRESHOLD_MIN && n <= FOLLOW_UP_THRESHOLD_MAX ? n : DEFAULT_FOLLOW_UP_THRESHOLD;
}
