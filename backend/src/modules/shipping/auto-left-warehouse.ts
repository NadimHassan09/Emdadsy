import { Prisma } from '@prisma/client';

import { recordMovementEntryInTx } from './movement-entries';
import { staffMovementLabel, STAFF_ENTRY_EVENT_TYPE } from './movement-labels';
import { checkStaffMovementEntry } from './movement-sequence';
import { loadCurrentJourneyLabels } from './movement-sequence.db';

type Tx = Prisma.TransactionClient;

export const AUTO_LEFT_WAREHOUSE_KEY = 'left_main_warehouse';

/**
 * Owner 2026-12-12: an order on Out for delivery has left the warehouse, so the first movement step
 * "Left the main warehouse for the departure centre" is added by the system when the order moves from
 * Ready to ship (or an earlier preparation status) to Out for delivery. It is a normal staff-type entry
 * (sourceType "system"), so staff and admins can delete it. Skipped when the journey already has the
 * step or a later one (it never repeats a step or goes back). Never changes the order status.
 *
 * Returns the new movement row id, or null when nothing was written.
 */
export async function recordAutoLeftWarehouseInTx(
  tx: Tx,
  input: { omsOrderId: string; companyId: string; outboundOrderId?: string | null; actorId?: string | null },
): Promise<string | null> {
  const label = staffMovementLabel(AUTO_LEFT_WAREHOUSE_KEY)!;
  const journey = await loadCurrentJourneyLabels(tx, { id: input.omsOrderId, outboundOrderId: input.outboundOrderId ?? null });
  const check = checkStaffMovementEntry(
    journey.map((l) => l.key),
    label.key,
  );
  if (!check.ok) return null;

  const entry = await recordMovementEntryInTx(tx, {
    omsOrderId: input.omsOrderId,
    companyId: input.companyId,
    eventType: STAFF_ENTRY_EVENT_TYPE,
    normalizedStatus: label.key,
    label: label.ar,
    comment: null,
    sourceType: 'system',
    actorId: input.actorId ?? null,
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
