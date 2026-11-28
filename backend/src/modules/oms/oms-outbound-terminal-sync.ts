import { OutboundOrderStatus, Prisma } from '@prisma/client';

export type OmsTerminalEvent = 'delivered' | 'returned' | 'delivery_reverted';

/**
 * Outbound status the linked outbound must take when the OMS order reaches a terminal
 * commercial state (D-048 / RG-035). Returns null when no change is needed/allowed.
 */
export function outboundStatusForOmsTerminal(
  event: OmsTerminalEvent,
  current: OutboundOrderStatus,
): OutboundOrderStatus | null {
  const S = OutboundOrderStatus;
  switch (event) {
    case 'delivered':
      return current === S.shipped || current === S.out_for_delivery ? S.delivered : null;
    case 'returned':
      return current === S.shipped || current === S.out_for_delivery || current === S.delivered
        ? S.returned
        : null;
    case 'delivery_reverted':
      return current === S.delivered ? S.shipped : null;
    default:
      return null;
  }
}

/** Applies the mapping to the linked outbound inside the caller's transaction. */
export async function syncOutboundOnOmsTerminal(
  tx: Prisma.TransactionClient,
  outboundOrderId: string | null | undefined,
  event: OmsTerminalEvent,
  at: Date = new Date(),
): Promise<OutboundOrderStatus | null> {
  if (!outboundOrderId) return null;
  const ob = await tx.outboundOrder.findUnique({
    where: { id: outboundOrderId },
    select: { status: true },
  });
  if (!ob) return null;
  const next = outboundStatusForOmsTerminal(event, ob.status);
  if (!next) return null;
  await tx.outboundOrder.update({
    where: { id: outboundOrderId },
    data: {
      status: next,
      ...(next === OutboundOrderStatus.delivered ? { deliveredAt: at } : {}),
      ...(next === OutboundOrderStatus.returned ? { returnedAt: at } : {}),
    },
  });
  return next;
}
