import { Prisma } from '@prisma/client';

import { recordMovementEntryInTx } from './movement-entries';
import { staffMovementLabel, STAFF_ENTRY_EVENT_TYPE } from './movement-labels';
import { checkStaffMovementEntry } from './movement-sequence';
import { loadCurrentJourneyLabels } from './movement-sequence.db';

type Tx = Prisma.TransactionClient;

export const AUTO_DELIVERED_KEY = 'delivered_successfully';

/**
 * Owner 2026-12-16 (D-141): when staff mark an order Delivered, the closing movement step "Delivered
 * successfully" is added by the system (like "Left the main warehouse" on Out for delivery). Skipped when
 * the journey is already closed (a carrier Delivered event, a return, or the step itself). A carrier
 * delivery needs no extra step: the carrier's own Delivered event is the closing step. A normal
 * staff-type entry (sourceType "system"): staff may delete it. Never changes the order status.
 */
export async function recordAutoDeliveredInTx(
  tx: Tx,
  input: { omsOrderId: string; companyId: string; outboundOrderId?: string | null; actorId?: string | null; at?: Date },
): Promise<string | null> {
  const label = staffMovementLabel(AUTO_DELIVERED_KEY)!;
  const journey = await loadCurrentJourneyLabels(tx, { id: input.omsOrderId, outboundOrderId: input.outboundOrderId ?? null });
  if (!checkStaffMovementEntry(journey.map((l) => l.key), label.key).ok) return null;

  const entry = await recordMovementEntryInTx(tx, {
    omsOrderId: input.omsOrderId,
    companyId: input.companyId,
    eventType: STAFF_ENTRY_EVENT_TYPE,
    normalizedStatus: label.key,
    label: label.ar,
    comment: null,
    sourceType: 'system',
    actorId: input.actorId ?? null,
    ...(input.at ? { eventTimestamp: input.at } : {}),
  });
  await tx.omsOrderEvent.create({
    data: {
      omsOrderId: input.omsOrderId,
      outboundOrderId: input.outboundOrderId ?? null,
      companyId: input.companyId,
      eventType: 'order.movement_entry',
      createdBy: input.actorId ?? null,
      payload: {
        labelKey: label.key,
        labelAr: label.ar,
        labelEn: label.en,
        comment: null,
        automatic: true,
        movementEntryId: entry?.id ?? null,
      } as Prisma.InputJsonValue,
    },
  });
  return entry?.id ?? null;
}
