import { CodRecordStatus, Prisma } from '@prisma/client';

import type { OrderCurrency } from '../../common/money/order-currency';

export type CodListFilterInput = {
  companyId?: string;
  status?: CodRecordStatus;
  omsOrderId?: string;
  search?: string;
  createdFrom?: string;
  createdTo?: string;
  amountMin?: number;
  amountMax?: number;
  /** D-165: 1,000 lira is not 1,000 dollars, so an amount is compared inside one currency. Without one: dollars. */
  amountCurrency?: OrderCurrency;
};

/** Shared COD list/export filter. Auth must already resolve `companyId`. */
export function buildCodRecordWhere(query: CodListFilterInput): Prisma.CodRecordWhereInput {
  const where: Prisma.CodRecordWhereInput = {};
  if (query.companyId) where.companyId = query.companyId;
  if (query.status) where.status = query.status;
  if (query.omsOrderId) where.omsOrderId = query.omsOrderId;
  if (query.createdFrom || query.createdTo) {
    where.createdAt = {};
    if (query.createdFrom) where.createdAt.gte = new Date(query.createdFrom);
    if (query.createdTo) {
      const end = new Date(query.createdTo);
      if (query.createdTo.length <= 10) end.setUTCHours(23, 59, 59, 999);
      where.createdAt.lte = end;
    }
  }
  if (query.amountMin != null || query.amountMax != null) {
    where.currency = query.amountCurrency ?? 'USD';
    where.originalAmount = {};
    if (query.amountMin != null) where.originalAmount.gte = query.amountMin;
    if (query.amountMax != null) where.originalAmount.lte = query.amountMax;
  }
  const search = query.search?.trim();
  if (search) {
    where.OR = [
      { company: { name: { contains: search, mode: 'insensitive' } } },
      { omsOrder: { orderNumber: { contains: search, mode: 'insensitive' } } },
      { omsOrder: { recipientName: { contains: search, mode: 'insensitive' } } },
    ];
  }
  return where;
}

/** FIN-0210: the list filters without the status filter, so every status card gets a count. */
export function buildCodStatusCountWhere(query: CodListFilterInput): Prisma.CodRecordWhereInput {
  return buildCodRecordWhere({ ...query, status: undefined });
}

export type CodStatusCounts = Record<CodRecordStatus, number> & { all: number };

/** FIN-0210: groupBy rows -> one count per status (0 when absent); `all` is their sum. */
export function toCodStatusCounts(
  rows: ReadonlyArray<{ status: CodRecordStatus; _count: { _all: number } }>,
): CodStatusCounts {
  const counts = {
    all: 0,
    pending: 0,
    available: 0,
    paid_out: 0,
    returned: 0,
    invalidated: 0,
    settled: 0,
  } as CodStatusCounts;
  for (const r of rows) {
    counts[r.status] = (counts[r.status] ?? 0) + r._count._all;
    counts.all += r._count._all;
  }
  return counts;
}

/**
 * Owner 2026-12-16 (D-140): the COD pages (admin and client) show only COD whose OMS order is Delivered
 * right now. A returned, cancelled or reverted order's COD is kept in the database for finance, but is not
 * listed, counted or exported on the COD page.
 * D-159: the same for an order that became prepaid, unless its COD was already paid in a settlement.
 */
export const COD_PAGE_VISIBLE_WHERE: Prisma.CodRecordWhereInput = {
  omsOrder: { status: 'delivered' },
  status: { notIn: [CodRecordStatus.returned, CodRecordStatus.invalidated] },
  // The payment method is empty on some old orders; "not PREPAID" alone would hide them in SQL.
  OR: [
    { status: { in: [CodRecordStatus.paid_out, CodRecordStatus.settled] } },
    { omsOrder: { OR: [{ paymentMethod: null }, { paymentMethod: { not: 'PREPAID' } }] } },
  ],
};

/** D-140: the COD page's list/count/export filter = the user's filters AND "order is Delivered now". */
export function withCodPageVisibility(where: Prisma.CodRecordWhereInput): Prisma.CodRecordWhereInput {
  // The user's filters stay at the top level (the export reads `companyId` for its file name).
  const and = where.AND == null ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return { ...where, AND: [...and, COD_PAGE_VISIBLE_WHERE] };
}
