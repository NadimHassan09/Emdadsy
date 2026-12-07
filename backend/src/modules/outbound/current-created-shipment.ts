import { CarrierShipmentStatus } from '@prisma/client';

/**
 * D-138: the carrier shipment that is the order's current assignment: created and not superseded.
 * A shipment superseded by "Rollback to Ready to Ship" (ship again) is history: it never blocks
 * choosing the shipping method again and never counts as "sent" for the new attempt.
 */
export function currentCreatedShipment<T extends { status: CarrierShipmentStatus | string; supersededAt?: Date | null }>(
  shipments: readonly T[] | null | undefined,
): T | undefined {
  return (shipments ?? []).find((s) => s.status === CarrierShipmentStatus.created && !s.supersededAt);
}
