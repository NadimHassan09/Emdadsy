import { Prisma } from '@prisma/client';

/**
 * What a return movement points to. The ledger stores every return as `return_order`, but the id can
 * be an online-order return (oms_returns) or a warehouse return (return_orders), and each kind has its
 * own page and number.
 */
export type ReturnReference = {
  source: 'oms' | 'warehouse';
  number: string;
  omsOrderId: string | null;
  omsOrderNumber: string | null;
};

type ReferenceRow = { referenceType: string; referenceId: string };
type ReturnTables = Pick<Prisma.TransactionClient, 'omsReturn' | 'returnOrder'>;

/** Return number and order number by reference id, for the return rows among `rows`. */
export async function loadReturnReferences(
  db: ReturnTables,
  rows: readonly ReferenceRow[],
): Promise<Map<string, ReturnReference>> {
  const ids = [
    ...new Set(rows.filter((r) => r.referenceType === 'return_order').map((r) => r.referenceId)),
  ];
  const found = new Map<string, ReturnReference>();
  if (ids.length === 0) return found;

  const omsOrder = { select: { id: true, orderNumber: true } } as const;
  const [warehouseReturns, omsReturns] = await Promise.all([
    db.returnOrder.findMany({
      where: { id: { in: ids } },
      select: { id: true, orderNumber: true, omsReturn: { select: { omsOrder } } },
    }),
    db.omsReturn.findMany({
      where: { id: { in: ids } },
      select: { id: true, returnNumber: true, omsOrder },
    }),
  ]);

  for (const r of warehouseReturns) {
    found.set(r.id, {
      source: 'warehouse',
      number: r.orderNumber,
      omsOrderId: r.omsReturn?.omsOrder.id ?? null,
      omsOrderNumber: r.omsReturn?.omsOrder.orderNumber ?? null,
    });
  }
  for (const r of omsReturns) {
    found.set(r.id, {
      source: 'oms',
      number: r.returnNumber,
      omsOrderId: r.omsOrder.id,
      omsOrderNumber: r.omsOrder.orderNumber,
    });
  }
  return found;
}
