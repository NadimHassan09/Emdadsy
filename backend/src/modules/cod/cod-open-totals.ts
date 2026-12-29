import { CodRecordStatus, Prisma } from '@prisma/client';

import { compareCurrency } from '../../common/money/currency-totals';

type Reader = Pick<Prisma.TransactionClient, 'codRecord' | 'codAdjustment'>;
type Open = { pending: Prisma.Decimal; available: Prisma.Decimal };

/**
 * D-184: the COD on the way and the COD collected (original amount and its corrections), one figure per currency. Both
 * dashboards read it here, so they say what the COD page says (`CodRecordsService.statusCounts`).
 */
export async function openCodTotals(tx: Reader, where: Prisma.CodRecordWhereInput) {
  const rows = await tx.codRecord.groupBy({ by: ['status', 'currency'], where, _count: { _all: true }, _sum: { originalAmount: true } });
  const counts = new Map<CodRecordStatus, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + r._count._all);

  const open = rows.filter((r) => r.status === 'pending' || r.status === 'available');
  const corrections = await Promise.all(
    open.map((r) => tx.codAdjustment.aggregate({ where: { codRecord: { ...where, status: r.status, currency: r.currency } }, _sum: { amount: true } })),
  );
  const byCurrency = new Map<string, Open>();
  open.forEach((r, i) => {
    const currency = r.currency ?? 'USD';
    const sums = byCurrency.get(currency) ?? { pending: new Prisma.Decimal(0), available: new Prisma.Decimal(0) };
    sums[r.status as keyof Open] = new Prisma.Decimal(r._sum.originalAmount ?? 0).plus(corrections[i]._sum.amount ?? 0);
    byCurrency.set(currency, sums);
  });
  const none: Open = { pending: new Prisma.Decimal(0), available: new Prisma.Decimal(0) };
  return {
    count: (status: CodRecordStatus) => counts.get(status) ?? 0,
    of: (currency: string): Open => byCurrency.get(currency) ?? none,
    currencies: [...byCurrency.keys()].sort(compareCurrency),
  };
}
