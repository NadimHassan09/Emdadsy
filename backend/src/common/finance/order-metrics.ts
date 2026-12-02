import { Prisma } from '@prisma/client';

/**
 * FIN-0012 (D-005): the one way to measure an order for billing.
 * weight = sum(product weight x quantity), units = sum(quantity). Lines whose product has no weight
 * add nothing to the weight and are reported, so the caller can flag them (FIN-0009).
 */
export type MetricLine = {
  productId: string;
  quantity: Prisma.Decimal.Value | null | undefined;
  productWeightKg: Prisma.Decimal.Value | null | undefined;
};

export type OrderBillableMetrics = {
  weightKg: Prisma.Decimal;
  units: Prisma.Decimal;
  /** Number of distinct product lines (kept for the current fee until FIN-0063). */
  skuLines: number;
  productsWithoutWeight: string[];
};

const ZERO = new Prisma.Decimal(0);

export function orderBillableMetrics(lines: MetricLine[]): OrderBillableMetrics {
  let weightKg = ZERO;
  let units = ZERO;
  const missing = new Set<string>();
  for (const l of lines) {
    const qty = l.quantity == null ? ZERO : new Prisma.Decimal(l.quantity);
    units = units.plus(qty);
    const w = l.productWeightKg == null ? null : new Prisma.Decimal(l.productWeightKg);
    if (!w || w.lte(0)) missing.add(l.productId);
    else weightKg = weightKg.plus(w.times(qty));
  }
  return {
    weightKg: weightKg.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
    units,
    skuLines: lines.length,
    productsWithoutWeight: [...missing],
  };
}
