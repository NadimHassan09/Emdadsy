import { AUTO_LEFT_WAREHOUSE_KEY } from './auto-left-warehouse';
import { goesBackOnTheWay } from './movement-sequence';
import type { UnifiedShipmentMovementEvent } from './shipping-provider.interface';

/** D-186: the movement card shows the journey of the current shipment only. The rest is under "Carrier events". */

type StoredStep = {
  carrierShipmentId?: string | null;
  isCarrierEvent?: boolean | null;
  normalizedStatus?: string | null;
  eventTimestamp?: Date | null;
  processedAt?: Date | null;
  createdAt?: Date | null;
};

const timeOf = (r: StoredStep) => (r.eventTimestamp ?? r.processedAt ?? r.createdAt ?? new Date(0)).getTime();

/**
 * Drops the carrier's steps of a shipment that was replaced. When the carrier is changed the old shipment is deleted
 * and its steps lose their link, so a carrier step without a shipment never belongs to the current one.
 * Without a current shipment such steps are the order's only history and stay, except those from before the parcel
 * left the warehouse: it left with our own driver, not with that carrier.
 * A staff step without a shipment always stays.
 */
export function currentShipmentRows<R extends StoredStep>(rows: ReadonlyArray<R>, hasShipment: boolean): R[] {
  const loose = (r: R) => r.isCarrierEvent !== false && !r.carrierShipmentId;
  if (hasShipment) return rows.filter((r) => !loose(r));
  const left = rows.filter((r) => r.isCarrierEvent === false && r.normalizedStatus === AUTO_LEFT_WAREHOUSE_KEY).map(timeOf);
  const leftAt = left.length ? Math.max(...left) : null;
  return rows.filter((r) => !loose(r) || leftAt === null || timeOf(r) >= leftAt);
}

/**
 * Drops a carrier step that would take the parcel back on its way ("on its way to the city" after it arrived there):
 * the carrier reported late, the parcel did not go back. Other steps against the order stay for staff, with their
 * badge: a second "out for delivery", or a delivery after a return. `events` are newest first.
 */
export function withoutBackwardSteps(events: ReadonlyArray<UnifiedShipmentMovementEvent>): UnifiedShipmentMovementEvent[] {
  return events.filter((e, i) => {
    if (e.notAppliedReason !== 'out_of_order' || !e.labelKey) return true;
    const before = events.slice(i + 1).filter((o) => !o.recordedOnly && o.labelKey);
    return !goesBackOnTheWay(before.map((o) => o.labelKey!), e.labelKey);
  });
}
