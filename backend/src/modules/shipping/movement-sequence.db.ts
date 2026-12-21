import { Prisma } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';
import { isNotAppliedRowStatus, stoppedReturnLabels } from './movement-events';
import { cancelKeepsItsLabel } from './carrier-event-classification';
import { labelForStoredRow, resolveArrivalLabels, type MovementLabel } from './movement-labels';
import { checkStaffMovementEntry, journeyAcceptance, type MovementSequenceCheck } from './movement-sequence';
import { ACTIVE_CARRIER_SHIPMENT_WHERE } from './shipping-lifecycle.util';

type Db = Prisma.TransactionClient;

/**
 * Order events after which the shipment journey starts again: a reverted delivery, a return rolled
 * back to Out for delivery or Ready to ship, an undone return receipt. Rows before the latest one
 * do not block new entries.
 */
export const MOVEMENT_RESTART_EVENT_TYPES = [
  'oms.delivery_reverted',
  'return.rollback_to_out_for_delivery',
  'return.rollback_to_ready_to_ship',
  'return.undo_confirmed',
] as const;

/**
 * The labels of the order's current journey: the rows of its active shipment (or of no shipment, for
 * manual shipping), the same scope as the M1-03 follow-up count, written after the latest restart.
 * Carrier rows that were stored but not applied are left out.
 */
export async function loadCurrentJourneyLabels(
  db: Db,
  order: { id: string; outboundOrderId?: string | null },
): Promise<MovementLabel[]> {
  const shipment = order.outboundOrderId
    ? await db.carrierShipment.findFirst({
        where: { outboundOrderId: order.outboundOrderId, ...ACTIVE_CARRIER_SHIPMENT_WHERE },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
    : null;
  const restart = await db.omsOrderEvent.findFirst({
    where: { omsOrderId: order.id, eventType: { in: [...MOVEMENT_RESTART_EVENT_TYPES] } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const rows = await db.carrierShipmentEvent.findMany({
    where: {
      omsOrderId: order.id,
      carrierShipmentId: shipment?.id ?? null,
      status: { not: REMOVED_MOVEMENT_ROW_STATUS },
      ...(restart ? { createdAt: { gt: restart.createdAt } } : {}),
    },
    select: {
      eventTimestamp: true,
      createdAt: true,
      providerCode: true,
      eventType: true,
      normalizedStatus: true,
      originalCarrierStatus: true,
      eventDescription: true,
      isCarrierEvent: true,
      status: true,
      // P-010: a lost/damaged or unconfirmed carrier cancel is not a stopped return.
      notes: true,
      classificationReason: true,
    },
  });
  // A carrier event that was stored but not applied (switch off, order cancelled, superseded) is not
  // part of the journey: the client does not see it either.
  // D-141: time order (event time, else when it was stored), so a Babel arrival after "on its way"
  // counts as the delivery city.
  const at = (r: { eventTimestamp?: Date | null; createdAt?: Date | null }) =>
    (r.eventTimestamp ?? r.createdAt ?? new Date(0)).getTime();
  const ordered = (rows ?? []).filter((row) => !isNotAppliedRowStatus(row.status)).sort((a, b) => at(a) - at(b));
  // P-010: the same names as the timeline (a carrier cancel after the parcel left us is a stopped return).
  const labels = resolveArrivalLabels(
    stoppedReturnLabels(
      ordered.map((row) => labelForStoredRow(row)),
      ordered.map((row) => row.isCarrierEvent !== false),
      ordered.map((row) =>
        cancelKeepsItsLabel({
          text: [row.eventDescription, row.originalCarrierStatus, row.notes].filter(Boolean).join(' '),
          classificationReason: row.classificationReason,
        }),
      ),
    ),
  );
  // D-141: a carrier event against the journey rules does not count (the timeline hides it too).
  const ok = journeyAcceptance(labels.map((l, i) => ({ key: l.key, carrier: ordered[i].isCarrierEvent !== false })));
  return labels.filter((_, i) => ok[i]);
}

function refusalMessage(check: Exclude<MovementSequenceCheck, { ok: true }>, candidate: string, labels: MovementLabel[]) {
  const blocking = labels.find((l) => l.key === check.blockingKey)?.en ?? check.blockingKey;
  if (check.reason === 'closed') {
    return `The shipment movement is closed by "${blocking}". Only a custom movement can be added now.`;
  }
  if (check.reason === 'already_used') {
    return `"${candidate}" is already in the shipment movement. This step can be added once.`;
  }
  return `"${candidate}" cannot be added after "${blocking}": it is not a later step of the journey.`;
}

/** Refuses (409) a staff entry that would repeat a journey step, go back, or follow a closing step. */
export async function assertStaffMovementAllowedInTx(
  db: Db,
  order: { id: string; outboundOrderId?: string | null },
  candidate: MovementLabel,
): Promise<void> {
  const labels = await loadCurrentJourneyLabels(db, order);
  const check = checkStaffMovementEntry(
    labels.map((l) => l.key),
    candidate.key,
  );
  if (!check.ok) throw new InvalidStateException(refusalMessage(check, candidate.en, labels));
}
