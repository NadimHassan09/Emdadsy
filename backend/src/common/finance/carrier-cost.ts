import { Prisma } from '@prisma/client';

import { MoneyInput, moneyString, roundMoney, toDecimal } from '../money/money';
import { liraToUsd, parseOrderCurrency, storedCurrency } from '../money/order-currency';

/**
 * FIN-0035: the one rule that says what an order's carrier cost is (internal, never shown to clients).
 * FIN-0213 (D-021, D-023): a cost in SYP keeps its SYP amount; its USD equivalent uses the rate an
 * admin entered for that shipment (SYP per 1 USD, in the same pound unit as the amount).
 * FIN-0038: margin = shipping fee charged (USD) - carrier cost (USD).
 * D-183: SYP and SYP_NEW of a carrier are the same new lira. Without a rate typed for that shipment its dollars are
 * counted at the rate of the settlement, and before a settlement at today's rate, as an estimate.
 */
export type CarrierCostSource = 'manual' | 'carrier';
/** no_currency: a fee with no stated currency is never counted as dollars (owner 2026-12-12). */
export type CarrierCostMissing = 'no_cost' | 'no_rate' | 'no_shipment' | 'no_currency';

export type CarrierCostRow = {
  shippingCost?: MoneyInput | null;
  currency?: string | null;
  manualCostAmount?: MoneyInput | null;
  manualCostCurrency?: string | null;
  costFxRate?: MoneyInput | null;
  costFxRateDate?: Date | string | null;
  /** Older manual overrides were kept here as `carrierCostUsd` (read only). */
  rawResultMeta?: unknown;
};

export type EffectiveCarrierCost = {
  /** USD equivalent, 2 decimals; null when unknown (never 0 by default). */
  usd: string | null;
  source: CarrierCostSource | null;
  originalAmount: string | null;
  originalCurrency: string | null;
  fxRate: string | null;
  fxRateDate: string | null;
  missing: CarrierCostMissing | null;
  /** D-183: the dollars are counted at today's rate; the settlement may use another one. */
  estimated: boolean;
};

/** D-183: the rate for a lira cost that has none of its own. `estimate`: no settlement has fixed it yet. */
export type CostRate = { newSypPerUsd: Prisma.Decimal | null; estimate: boolean };
const NO_RATE: CostRate = { newSypPerUsd: null, estimate: false };

const isBlank = (v: unknown) => v === null || v === undefined || v === '';

/** USD, or no currency at all (carriers that only quote USD), is USD. */
export function isUsd(currency: string | null | undefined): boolean {
  const c = (currency ?? '').trim().toUpperCase();
  return c === '' || c === 'USD';
}

/** amount / rate, half-up to 2 decimals; null without a positive rate. */
export function toUsdAtRate(amount: MoneyInput, rate: MoneyInput | null | undefined): Prisma.Decimal | null {
  if (isBlank(rate)) return null;
  const r = toDecimal(rate as MoneyInput);
  if (!r.isFinite() || r.lte(0)) return null;
  return roundMoney(toDecimal(amount).div(r));
}

function legacyManualUsd(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const raw = (meta as Record<string, unknown>).carrierCostUsd;
  if (isBlank(raw)) return null;
  const d = new Prisma.Decimal(String(raw));
  return d.isFinite() ? moneyString(d) : null;
}

function dateOnly(v: Date | string | null | undefined): string | null {
  if (isBlank(v)) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function effectiveCarrierCost(row: CarrierCostRow, at: CostRate = NO_RATE): EffectiveCarrierCost {
  const fxRate = isBlank(row.costFxRate) ? null : toDecimal(row.costFxRate as MoneyInput).toString();
  const fxRateDate = dateOnly(row.costFxRateDate);
  const base = { fxRate, fxRateDate, estimated: false };

  let source: CarrierCostSource;
  let amount: MoneyInput;
  let currency: string | null;
  if (!isBlank(row.manualCostAmount)) {
    source = 'manual';
    amount = row.manualCostAmount as MoneyInput;
    currency = row.manualCostCurrency ?? 'USD';
  } else {
    const legacy = legacyManualUsd(row.rawResultMeta);
    if (legacy != null) {
      return { usd: legacy, source: 'manual', originalAmount: legacy, originalCurrency: 'USD', ...base, missing: null };
    }
    if (isBlank(row.shippingCost)) {
      return { usd: null, source: null, originalAmount: null, originalCurrency: null, ...base, missing: 'no_cost' };
    }
    source = 'carrier';
    amount = row.shippingCost as MoneyInput;
    currency = row.currency ?? null;
  }

  const originalAmount = moneyString(amount);
  if (source === 'carrier' && isBlank(currency?.trim())) {
    // Owner 2026-12-12: a carrier fee whose currency nobody stated is not dollars. Shown as missing.
    return { usd: null, source, originalAmount, originalCurrency: null, ...base, missing: 'no_currency' };
  }
  const originalCurrency = isUsd(currency) ? 'USD' : (parseOrderCurrency(currency) ?? (currency as string).trim().toUpperCase());
  if (originalCurrency === 'USD') {
    return { usd: originalAmount, source, originalAmount, originalCurrency, ...base, missing: null };
  }
  const own = toUsdAtRate(amount, row.costFxRate);
  if (!own && originalCurrency === 'SYP_NEW' && at.newSypPerUsd) {
    const usd = liraToUsd(amount, at.newSypPerUsd).toFixed(2);
    return { usd, source, originalAmount, originalCurrency, fxRate: at.newSypPerUsd.toString(), fxRateDate: null, missing: null, estimated: at.estimate };
  }
  return {
    usd: own ? own.toFixed(2) : null,
    source,
    originalAmount,
    originalCurrency,
    ...base,
    missing: own ? null : 'no_rate',
  };
}

/** D-183: what an order's shipments cost: the known dollars, and the lira that still waits for the rate of the settlement. */
export type CarrierCostParts = { usd: string | null; lira: string | null };

export function carrierCostParts(rows: CarrierCostRow[]): CarrierCostParts {
  const costs = rows.map((r) => effectiveCarrierCost(r));
  const sum = (amounts: Array<string | null>) =>
    amounts.length ? amounts.reduce((t, a) => t.plus(a as string), new Prisma.Decimal(0)).toFixed(2) : null;
  return {
    usd: sum(costs.filter((c) => c.usd != null).map((c) => c.usd)),
    lira: sum(costs.filter((c) => c.missing === 'no_rate' && c.originalCurrency === 'SYP_NEW').map((c) => c.originalAmount)),
  };
}

/** Those parts as one dollar amount. Without a rate only the known dollars; null when there are none. */
export function costInUsd({ usd, lira }: CarrierCostParts, newSypPerUsd: Prisma.Decimal | null): string | null {
  if (lira === null || !newSypPerUsd) return usd;
  return liraToUsd(lira, newSypPerUsd).plus(usd ?? 0).toFixed(2);
}

/** Sum over an order's shipments of the known USD costs (each rounded first, FIN-0005), and of its lira at one rate. */
export function orderCarrierCost(rows: CarrierCostRow[], at: CostRate = NO_RATE): { usd: string | null; missing: CarrierCostMissing | null } {
  if (rows.length === 0) return { usd: null, missing: 'no_shipment' };
  const usd = costInUsd(carrierCostParts(rows), at.newSypPerUsd);
  if (usd !== null) return { usd, missing: null };
  return { usd, missing: rows.some((r) => effectiveCarrierCost(r).missing === 'no_rate') ? 'no_rate' : 'no_cost' };
}

/**
 * D-138 (A2.1): an order that was shipped more than once (the first parcel came back) owes the
 * carrier for every attempt. The total is the sum over ALL its shipments, active and superseded. Each
 * currency is summed on its own (never USD + SYP); the USD equivalent total is the same sum as
 * `orderCarrierCost` (each shipment converted at its own admin rate).
 */
export function orderCarrierCostTotals(rows: CarrierCostRow[], at: CostRate = NO_RATE): {
  usd: string | null;
  missing: CarrierCostMissing | null;
  byCurrency: Record<string, string>;
  shipments: number;
  estimated: boolean;
} {
  const total = orderCarrierCost(rows, at);
  const sums = new Map<string, Prisma.Decimal>();
  for (const r of rows) {
    const c = effectiveCarrierCost(r);
    if (c.originalAmount == null || c.originalCurrency == null) continue;
    sums.set(c.originalCurrency, (sums.get(c.originalCurrency) ?? new Prisma.Decimal(0)).plus(c.originalAmount));
  }
  const byCurrency: Record<string, string> = {};
  for (const [cur, v] of sums) byCurrency[cur] = v.toFixed(2);
  return { usd: total.usd, missing: total.missing, byCurrency, shipments: rows.length, estimated: rows.some((r) => effectiveCarrierCost(r, at).estimated) };
}

export type ShippingMargin = { feeUsd: string; costUsd: string | null; margin: string | null; loss: boolean };

/** FIN-0038: admin only. No carrier cost means no margin (never a margin equal to the fee). */
export function shippingMargin(feeUsd: MoneyInput | null | undefined, costUsd: MoneyInput | null | undefined): ShippingMargin {
  const fee = roundMoney(feeUsd);
  if (isBlank(costUsd)) return { feeUsd: fee.toFixed(2), costUsd: null, margin: null, loss: false };
  const cost = roundMoney(costUsd);
  const margin = fee.minus(cost);
  return { feeUsd: fee.toFixed(2), costUsd: cost.toFixed(2), margin: margin.toFixed(2), loss: margin.lt(0) };
}

type ProfitLine = { currency?: string | null; shippingFee: Prisma.Decimal; shippingFeeUsd?: Prisma.Decimal | null; carrierCost: Prisma.Decimal | null };

/**
 * D-183: what is left of the shipping fee of a settlement line, in dollars. The fee of a lira line is the dollar price
 * behind it; one typed in lira is divided by the settlement's rate. Null: not known (no carrier cost, or no rate).
 */
export function lineProfitUsd(line: ProfitLine, newSypPerUsd: Prisma.Decimal | null): { feeUsd: string; costUsd: string; marginUsd: string } | null {
  if (line.carrierCost === null) return null;
  const lira = storedCurrency(line.currency) !== 'USD';
  if (lira && !newSypPerUsd) return null;
  const fee = lira ? (line.shippingFeeUsd ?? liraToUsd(line.shippingFee, newSypPerUsd!)) : line.shippingFee;
  return { feeUsd: fee.toFixed(2), costUsd: line.carrierCost.toFixed(2), marginUsd: fee.minus(line.carrierCost).toFixed(2) };
}
