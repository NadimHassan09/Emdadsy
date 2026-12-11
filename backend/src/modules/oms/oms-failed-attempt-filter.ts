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
 * M1-03 (D-135): staff see an order flagged "needs follow-up" (contact failures) under the same
 * "With a failed attempt" sub-filter. Clients never: the flag is internal.
 */
export function failedAttemptOrFollowUpWhere(): Prisma.OmsOrderWhereInput {
  return {
    status: { in: OUT_FOR_DELIVERY_STATUSES },
    OR: [{ carrierEvents: { some: FAILED_ATTEMPT_EVENT_WHERE } }, { followUpFlags: { some: { clearedAt: null } } }],
  };
}

/** Client portal users (their lists never include the internal follow-up flag). */
export function isClientPortalRole(role: string | null | undefined): boolean {
  return role === 'client_admin' || role === 'client_staff';
}

/** Out for delivery orders with at least one failed-attempt movement entry (one `some` filter). */
export function failedAttemptOrderWhere(): Prisma.OmsOrderWhereInput {
  return {
    status: { in: OUT_FOR_DELIVERY_STATUSES },
    carrierEvents: { some: FAILED_ATTEMPT_EVENT_WHERE },
  };
}
