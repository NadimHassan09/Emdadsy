import type { NormalizedTrackingStatus } from '../../shipping-provider.interface';

/**
 * Joud runs on the Olivery platform and sends its status codes (no webhook, no public documentation). The
 * list is from a public Olivery integration; `waiting`, `in_branch`, `in_progress`, `delivered` and
 * `money_received` were also seen in our own production. A code whose meaning is not certain stays
 * `unknown`. The old word patterns read `out_for_delivery` and `returned_delivered` as delivered, because
 * "deliver" was tested first.
 */
export const JOUD_STATUS_CODES: Readonly<Record<string, NormalizedTrackingStatus>> = {
  // Not with the courier yet.
  waiting: 'unknown',
  picking_up: 'unknown',
  ready_for_dispatch: 'unknown',
  // With Joud, between branches.
  picked_up: 'in_transit',
  in_branch: 'in_transit',
  to_branch: 'in_transit',
  // On the way to the customer.
  in_progress: 'out_for_delivery',
  out_for_delivery: 'out_for_delivery',
  delivered: 'delivered',
  delivered_stuck: 'delivered',
  delivered_partial: 'delivered',
  // The customer did not take it.
  rejected: 'delivery_failed',
  rejected_partial: 'delivery_failed',
  rejected_after_arrival: 'delivery_failed',
  undelivered: 'delivery_failed',
  // No status of their own (a new appointment, a problem, no answer).
  reschedule: 'unknown',
  stuck: 'unknown',
  no_answer: 'unknown',
  replacement: 'unknown',
  // The cash after the delivery: it says nothing about where the parcel is.
  money_received: 'unknown',
  money_in: 'unknown',
  money_out: 'unknown',
  money_out_to_branch: 'unknown',
  paid: 'unknown',
  completed: 'unknown',
  delivery_fee_after_rejection: 'unknown',
  // Coming back, then back with the sender: never a delivery.
  ready_for_return: 'returning_to_sender',
  returned_in_progress: 'returning_to_sender',
  returned_in_progress_to_branch: 'returning_to_sender',
  branch_returned: 'returning_to_sender',
  returned_delivered: 'returned_to_sender',
  completed_returned: 'returned_to_sender',
  canceled: 'cancelled',
  cancelled: 'cancelled',
  deleted: 'unknown',
};

export function joudStatusFromCode(raw: string | null | undefined): NormalizedTrackingStatus | null {
  const key = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return Object.prototype.hasOwnProperty.call(JOUD_STATUS_CODES, key) ? JOUD_STATUS_CODES[key] : null;
}
