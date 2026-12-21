import { OmsOrderStatus, Prisma } from '@prisma/client';

import { REMOVED_MOVEMENT_ROW_STATUS } from '../shipping/movement-entries';

/**
 * M1-01 (D-127): a failed attempt is a movement entry (a carrier event or a staff entry), never a
 * status. "With a failed attempt" is derived from the movement log of an order that is Out for
 * delivery. Legacy 'shipped' / 'failed_delivery' rows count as Out for delivery until migrated.
 */
export const OUT_FOR_DELIVERY_STATUSES: OmsOrderStatus[] = [
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.shipped,
  OmsOrderStatus.failed_delivery,
];

/**
 * A movement entry that is a failed delivery attempt. Entries classified `pre_handover` (D-016: the
 * carrier did not have the parcel yet) are not delivery attempts, so they are excluded; staff and
 * migration entries carry no classification and always count.
 *
 * Prisma cannot compare an event time to the parent order's `outForDeliveryAt` inside a relation
 * filter, so the handover classification (which is exactly "before or after handover") is used.
 */
export const FAILED_ATTEMPT_EVENT_WHERE: Prisma.CarrierShipmentEventWhereInput = {
  normalizedStatus: 'delivery_failed',
  // Owner 2026-12-11: an attempt staff removed (added by mistake) does not count.
  status: { not: REMOVED_MOVEMENT_ROW_STATUS },
  OR: [{ classification: null }, { classification: { not: 'pre_handover' } }],
};

/**
 * "With a failed attempt": out for delivery with a failed attempt, or flagged "needs follow-up" (repeated
 * contact failures, M1-03).
 *
 * P-012 (client 2026-12-21): the ONE rule for every screen and count (both portals' lists, status counts and
 * exports, and the dashboard tile). Before, clients were left out of the flagged orders (D-135 f), so the same
 * company counted 4 orders in the admin portal and 3 in the client portal.
 */
export function failedAttemptOrFollowUpWhere(): Prisma.OmsOrderWhereInput {
  return {
    status: { in: OUT_FOR_DELIVERY_STATUSES },
    OR: [{ carrierEvents: { some: FAILED_ATTEMPT_EVENT_WHERE } }, { followUpFlags: { some: { clearedAt: null } } }],
  };
}
