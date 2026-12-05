import { OmsOrderStatus, Prisma } from '@prisma/client';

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
  OR: [{ classification: null }, { classification: { not: 'pre_handover' } }],
};

/** Out for delivery orders with at least one failed-attempt movement entry (one `some` filter). */
export function failedAttemptOrderWhere(): Prisma.OmsOrderWhereInput {
  return {
    status: { in: OUT_FOR_DELIVERY_STATUSES },
    carrierEvents: { some: FAILED_ATTEMPT_EVENT_WHERE },
  };
}
