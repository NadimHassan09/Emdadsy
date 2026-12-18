import { OmsOrderStatus, OmsReturnStatus, Prisma } from '@prisma/client';

import { looksLikeUuid } from './express-return-resolve';

/**
 * D-144: pure helpers of the quick (whole-order) return used by the QR scan. They hold the rules,
 * so the service only reads and writes.
 */

/** The codes a scanned value may stand for: the cleaned value (last URL segment) first, then the raw text. */
export function scanCodeCandidates(rawCode: string | null | undefined): string[] {
  const trimmed = (rawCode ?? '').trim();
  if (!trimmed) return [];
  let clean = trimmed;
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    try {
      const segments = new URL(clean).pathname.split('/').filter(Boolean);
      if (segments.length > 0) clean = segments[segments.length - 1];
    } catch {
      // not a URL after all: keep the text
    }
  }
  return Array.from(new Set([clean, trimmed].filter(Boolean)));
}

/** One `where` for every candidate: a return found by its number (or id). */
export function returnCodeWhere(candidates: string[]): Prisma.OmsReturnWhereInput {
  return {
    OR: candidates.map((c) =>
      looksLikeUuid(c) ? { id: c } : { returnNumber: { equals: c, mode: 'insensitive' as const } },
    ),
  };
}

/** One `where` for every candidate: an order found by id, number, client reference or tracking number. */
export function orderCodeWhere(candidates: string[]): Prisma.OmsOrderWhereInput {
  return {
    OR: candidates.flatMap((c) => [
      ...(looksLikeUuid(c) ? [{ id: c }] : []),
      { orderNumber: { equals: c, mode: 'insensitive' as const } },
      { clientReference: { equals: c, mode: 'insensitive' as const } },
      { trackingNumber: { equals: c, mode: 'insensitive' as const } },
    ]),
  };
}

/** Same priority as before: the row matching the first candidate wins. */
export function pickByCandidate<T>(
  rows: T[],
  candidates: string[],
  keys: (row: T) => Array<string | null | undefined>,
): T | null {
  for (const c of candidates) {
    const lc = c.toLowerCase();
    const hit = rows.find((r) => keys(r).some((k) => k != null && k.toLowerCase() === lc));
    if (hit) return hit;
  }
  return rows[0] ?? null;
}

type Qty = Prisma.Decimal | number | string;

export type QuickReturnOrderLine = {
  productId: string;
  requestedQuantity: Qty;
  unitPrice: Prisma.Decimal | null;
};

export type ExistingReturnLine = {
  productId: string;
  quantity: Qty;
  status: OmsReturnStatus | string;
};

/**
 * What a whole-order quick return brings back: every ordered unit not already on an open or
 * completed return (cancelled and rejected returns do not count). Line value = unit price x qty.
 */
export function planQuickReturnLines(
  orderLines: ReadonlyArray<QuickReturnOrderLine>,
  existing: ReadonlyArray<ExistingReturnLine>,
): Array<{ productId: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal | null; lineTotal: Prisma.Decimal | null }> {
  const taken = new Map<string, Prisma.Decimal>();
  for (const l of existing) {
    if (l.status === OmsReturnStatus.cancelled || l.status === OmsReturnStatus.rejected) continue;
    taken.set(l.productId, (taken.get(l.productId) ?? new Prisma.Decimal(0)).add(l.quantity));
  }
  const out: ReturnType<typeof planQuickReturnLines> = [];
  for (const ol of orderLines) {
    const already = taken.get(ol.productId) ?? new Prisma.Decimal(0);
    const left = new Prisma.Decimal(ol.requestedQuantity).sub(already);
    // Spend what is already taken across duplicate lines of the same product.
    taken.set(ol.productId, Prisma.Decimal.max(already.sub(ol.requestedQuantity), 0));
    if (left.lte(0)) continue;
    out.push({
      productId: ol.productId,
      quantity: left,
      unitPrice: ol.unitPrice ?? null,
      lineTotal: ol.unitPrice != null ? ol.unitPrice.mul(left) : null,
    });
  }
  return out;
}

/** True when two plans bring back the same products and quantities (used to detect a concurrent change). */
export function samePlan(
  a: ReadonlyArray<{ productId: string; quantity: Prisma.Decimal }>,
  b: ReadonlyArray<{ productId: string; quantity: Prisma.Decimal }>,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((l, i) => l.productId === b[i].productId && l.quantity.equals(b[i].quantity));
}

/** Statuses an order may move from into "Return pending receipt" when its return opens (as create() does). */
export const OPENS_RETURN_PENDING: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.failed_delivery,
  OmsOrderStatus.delivered,
  OmsOrderStatus.shipped,
  OmsOrderStatus.out_for_delivery,
]);

/** Ledger key of a restocked quick-return line: the same key as the order page's receipt, so rollback finds it. */
export function quickReturnLedgerKey(omsReturnId: string, productId: string, index: number): string {
  return `return:warehouse_confirm:${omsReturnId}:line:${productId}:${index}:post`;
}
