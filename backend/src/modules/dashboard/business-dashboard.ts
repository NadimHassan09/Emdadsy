/**
 * Owner 2026-12-08: the single admin dashboard (orders and money). Pure calculations only.
 */
import { Prisma } from '@prisma/client';

import { effectiveCarrierCost, CarrierCostRow } from '../../common/finance/carrier-cost';
import { feesInDollars, type LineMoney } from '../settlements/settlement-lira';
import { omsNavStatusBucket } from '../oms/oms-operational-stage';

export type StatusRow = { status: string; n: bigint | number };
export type ClientStatusRow = StatusRow & { company_id: string; name: string };
export type StatusCounts = { total: number; byStatus: Record<string, number> };

export function countByStatus(rows: StatusRow[], bucket: (s: string) => string = (s) => s): StatusCounts {
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    const key = bucket(r.status);
    byStatus[key] = (byStatus[key] ?? 0) + Number(r.n);
    total += Number(r.n);
  }
  return { total, byStatus };
}

/** Percentage with one decimal; null when there is nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part * 1000) / whole) / 10 : null;
}

/** success = delivered / (delivered + returned); return rate is the rest. */
export function deliveryRates(delivered: number, returned: number) {
  const closed = delivered + returned;
  return {
    delivered,
    returned,
    successRate: percent(delivered, closed),
    returnRate: percent(returned, closed),
  };
}

/** OMS counts use the same status buckets as the OMS orders list, so a card matches the list it opens. */
export function omsSummary(rows: ClientStatusRow[]) {
  const perClient = new Map<string, { name: string; rows: StatusRow[] }>();
  for (const r of rows) {
    const c = perClient.get(r.company_id) ?? { name: r.name, rows: [] };
    c.rows.push(r);
    perClient.set(r.company_id, c);
  }
  const orders = countByStatus(rows, omsNavStatusBucket);
  const clients = [...perClient.entries()]
    .map(([companyId, c]) => {
      const counts = countByStatus(c.rows, omsNavStatusBucket);
      return {
        companyId,
        name: c.name,
        total: counts.total,
        ...deliveryRates(counts.byStatus.delivered ?? 0, counts.byStatus.returned ?? 0),
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { orders, delivery: deliveryRates(orders.byStatus.delivered ?? 0, orders.byStatus.returned ?? 0), clients };
}

export type FeeSums = {
  subscription: Prisma.Decimal | null;
  fulfillment: Prisma.Decimal | null;
  shipping: Prisma.Decimal | null;
  cod_fee: Prisma.Decimal | null;
  carrier_cost: Prisma.Decimal | null;
  missing_cost: bigint | number;
};

/** A line in SYP with the rate of its settlement. */
export type LiraFeeLine = Omit<LineMoney, 'codAmount'> & {
  draft: boolean;
  newSypPerUsd: Prisma.Decimal;
  /** Always in dollars (D-183). */
  carrierCost: Prisma.Decimal | null;
  shipped: boolean;
};

/** D-184: the dollar sums plus the SYP lines in dollars, each at the rate of its own settlement: what its page says. */
export function withLiraFees(row: FeeSums | undefined, lines: LiraFeeLine[]): FeeSums {
  const sums: FeeSums = {
    subscription: dec(row?.subscription),
    fulfillment: dec(row?.fulfillment),
    shipping: dec(row?.shipping),
    cod_fee: dec(row?.cod_fee),
    carrier_cost: dec(row?.carrier_cost),
    missing_cost: Number(row?.missing_cost ?? 0),
  };
  for (const line of lines) {
    const fees = feesInDollars(line, line.newSypPerUsd);
    sums.subscription = dec(sums.subscription).plus(fees.subscription);
    sums.fulfillment = dec(sums.fulfillment).plus(fees.packing);
    sums.shipping = dec(sums.shipping).plus(fees.shipping);
    sums.cod_fee = dec(sums.cod_fee).plus(fees.codFee);
    sums.carrier_cost = dec(sums.carrier_cost).plus(line.carrierCost ?? 0);
    if (line.shipped && line.shippingFee.gt(0) && line.carrierCost === null) sums.missing_cost = Number(sums.missing_cost) + 1;
  }
  return sums;
}

const dec = (v: Prisma.Decimal | null | undefined) => new Prisma.Decimal(v ?? 0);

/** Profit = client fees (subscription + fulfillment + shipping + COD fee) - carrier cost. */
export function profitSummary(row: FeeSums | undefined) {
  const subscription = dec(row?.subscription);
  const fulfillment = dec(row?.fulfillment);
  const shipping = dec(row?.shipping);
  const codFee = dec(row?.cod_fee);
  const carrierCost = dec(row?.carrier_cost);
  const fees = subscription.plus(fulfillment).plus(shipping).plus(codFee);
  return {
    subscription: subscription.toFixed(2),
    fulfillment: fulfillment.toFixed(2),
    shipping: shipping.toFixed(2),
    codFee: codFee.toFixed(2),
    fees: fees.toFixed(2),
    carrierCost: carrierCost.toFixed(2),
    profit: fees.minus(carrierCost).toFixed(2),
    /** Shipped lines with a shipping fee but no carrier cost: the profit is too high by that cost. */
    linesMissingCarrierCost: Number(row?.missing_cost ?? 0),
  };
}

/** Unpaid carrier costs, one total per original currency. Currencies are never added together. */
export function unpaidByCurrency(rows: CarrierCostRow[]) {
  const totals = new Map<string, { amount: Prisma.Decimal; count: number }>();
  let withoutCost = 0;
  for (const row of rows) {
    const cost = effectiveCarrierCost(row);
    if (cost.originalAmount == null || cost.originalCurrency == null) {
      withoutCost += 1;
      continue;
    }
    const t = totals.get(cost.originalCurrency) ?? { amount: new Prisma.Decimal(0), count: 0 };
    totals.set(cost.originalCurrency, { amount: t.amount.plus(cost.originalAmount), count: t.count + 1 });
  }
  return {
    totals: [...totals.entries()]
      .sort(([a], [b]) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
      .map(([currency, t]) => ({ currency, amount: t.amount.toFixed(2), count: t.count })),
    withoutCost,
  };
}
