/**
 * D-170 (2026-12-28): the COD of an order that was already paid to the shop as a returned order.
 *
 * The order came back and went on a settlement with its fees only. Once that settlement is paid, the line can
 * never change, and an order has one live line, so a later delivery had nowhere to put its COD. The COD now
 * goes on the shop's next settlement as a correction line of the paid line. It carries the COD record, so
 * paying it settles and locks that COD, and only the COD and its fee: the other fees were charged before.
 *
 * Never offered: an order whose paid line already carries a COD amount (paid before D-170 without the link)
 * or was paid as delivered (a later switch to COD is a difference, D-151). Offered but left to staff: an order
 * that got a correction in the shop's favour, because that may have been this COD.
 */
import { Prisma } from '@prisma/client';

import type { EligibleItem } from './eligibility-source';
import { PAID_LINE } from './settlement-parts';

type Db = Pick<Prisma.TransactionClient, 'settlementLine' | 'orderEditCorrection'>;

/** Flag of an item the builder leaves to staff: its COD may have been paid by hand already. */
export const COD_CORRECTED_BEFORE = 'cod_corrected_before';

/** The line paid the fees of a returned order and no COD. */
export function paidWithoutCod(line: { codRecordId: string | null; codAmount: Prisma.Decimal; ruleSnapshot: Prisma.JsonValue | null }): boolean {
  const basis = (line.ruleSnapshot as { eligibility?: unknown } | null)?.eligibility;
  return line.codRecordId === null && line.codAmount.isZero() && basis === 'oms_returned';
}

/** The correction line that pays such a COD (no other correction line has a COD record). */
export function isLateCodLine(line: { lineType: string; codRecordId?: string | null }): boolean {
  return line.lineType === 'correction' && !!line.codRecordId;
}

export const lateCodReason = (settlementNumber: string) =>
  `Delivered after its return. ${settlementNumber} charged its other fees.`;

/**
 * Items whose order was paid as a returned order become its COD and COD fee only (`lateCod`); every other
 * item stays as it is.
 */
export async function withLateCod(db: Db, companyId: string, items: EligibleItem[]): Promise<EligibleItem[]> {
  const ids = items.filter((i) => i.sourceType === 'oms_order' && i.codRecordId).map((i) => i.sourceId);
  if (!ids.length) return items;
  const lines = await db.settlementLine.findMany({
    where: { companyId, sourceType: 'oms_order', sourceId: { in: ids }, removedAt: null, ...PAID_LINE },
    select: {
      id: true,
      sourceId: true,
      codRecordId: true,
      codAmount: true,
      ruleSnapshot: true,
      settlement: { select: { number: true } },
      // Typed by staff: the corrections of an order edit (D-151) have a source.
      corrections: { where: { removedAt: null, codRecordId: null, correctionSourceId: null, adjustment: { gt: 0 } }, select: { id: true }, take: 1 },
    },
  });
  const paid = new Map(lines.filter(paidWithoutCod).map((l) => [l.sourceId, l]));
  if (!paid.size) return items;
  const edits = await db.orderEditCorrection.groupBy({
    by: ['sourceId'],
    where: { companyId, sourceId: { in: ids }, kind: 'cod' },
    _sum: { difference: true },
  });
  const editedInFavour = new Set(edits.filter((e) => e._sum.difference?.gt(0)).map((e) => e.sourceId));
  return items.map((item) => {
    const line = item.sourceType === 'oms_order' && item.codRecordId ? paid.get(item.sourceId) : undefined;
    if (!line) return item;
    const flags = Array.isArray(item.ruleSnapshot.flags) ? (item.ruleSnapshot.flags as unknown[]) : [];
    const corrected = line.corrections.length > 0 || editedInFavour.has(item.sourceId);
    return {
      ...item,
      fulfillmentFee: 0,
      shippingFee: 0,
      carrierCost: null,
      carrierCostLira: undefined,
      ruleSnapshot: { ...item.ruleSnapshot, flags: corrected ? [...flags, COD_CORRECTED_BEFORE] : flags },
      lateCod: { paidLineId: line.id, settlementNumber: line.settlement.number },
    };
  });
}
