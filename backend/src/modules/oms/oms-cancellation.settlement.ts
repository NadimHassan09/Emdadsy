/**
 * FIN-0216 / FIN-0204 / D-094: an order with a line (not removed) on a Draft or Issued settlement cannot
 * be cancelled until the admin removes that line (D-011 by analogy); on a Settled settlement never
 * (a settled COD is also locked, D-010, so `invalidateCodInTx` refuses it as well).
 *
 * The lines looked at are the same as the permanent-deletion check (D-041 item 1): lines of the OMS
 * order, of its outbound order, and of its COD. Removed lines and cancelled settlements do not count.
 */
import { Prisma } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { isLinePaid } from '../settlements/settlement-parts';

export type SettlementHold = { number: string; status: 'draft' | 'issued' | 'settled'; paid: boolean };

/** The settlement (Draft, Issued or Settled) that holds a live line of this order, if any; a paid one first (D-175). */
export async function settlementHoldingOrder(
  tx: Prisma.TransactionClient,
  order: { id: string; outboundOrderId: string | null },
): Promise<SettlementHold | null> {
  const lines = await tx.settlementLine.findMany({
    where: {
      removedAt: null,
      settlement: { status: { in: ['draft', 'issued', 'settled'] } },
      OR: [
        { sourceType: 'oms_order', sourceId: order.id },
        ...(order.outboundOrderId ? [{ sourceType: 'outbound_order', sourceId: order.outboundOrderId }] : []),
        { codRecord: { omsOrderId: order.id } },
      ],
    },
    select: { currency: true, settlement: { select: { number: true, status: true, sypPaidAt: true, usdPaidAt: true } } },
  });
  if (!lines.length) return null;
  const rank = { settled: 0, issued: 1, draft: 2 } as const;
  const sorted = lines
    .map((l) => ({ number: l.settlement.number, status: l.settlement.status as SettlementHold['status'], paid: isLinePaid(l, l.settlement) }))
    .sort((a, b) => Number(b.paid) - Number(a.paid) || rank[a.status] - rank[b.status]);
  return sorted[0];
}

/** Message for a cancel refused by a settlement (also used by the revert preview). */
export function settlementCancelMessage(s: SettlementHold): string {
  if (s.status === 'settled') {
    return (
      `This order is on the settled settlement ${s.number}, so it cannot be cancelled. / ` +
      `هذا الطلب ضمن التسوية المسددة ${s.number} ولا يمكن إلغاؤه.`
    );
  }
  if (s.paid) {
    return (
      `This order is already paid on settlement ${s.number}, so it cannot be cancelled. / ` +
      `هذا الطلب مدفوع في التسوية ${s.number} ولا يمكن إلغاؤه.`
    );
  }
  return (
    `This order is on settlement ${s.number} (${s.status}). Remove its lines from that settlement first, then cancel it. / ` +
    `هذا الطلب ضمن التسوية ${s.number}. أزل أسطره من التسوية أولاً ثم ألغِه.`
  );
}

export async function assertOrderMayBeCancelledForSettlement(
  tx: Prisma.TransactionClient,
  omsOrderId: string,
): Promise<void> {
  const order = await tx.omsOrder.findUnique({ where: { id: omsOrderId }, select: { id: true, outboundOrderId: true } });
  if (!order) return;
  const hold = await settlementHoldingOrder(tx, order);
  if (hold) throw new InvalidStateException(settlementCancelMessage(hold));
}
