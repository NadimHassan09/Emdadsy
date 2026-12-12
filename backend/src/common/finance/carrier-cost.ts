import { Prisma } from '@prisma/client';

import { MoneyInput, moneyString, roundMoney, toDecimal } from '../money/money';

/**
 * FIN-0035: the one rule that says what an order's carrier cost is (internal, never shown to clients).
 * FIN-0213 (D-021, D-023): a cost in SYP keeps its SYP amount; its USD equivalent uses the rate an
 * admin entered for that shipment (SYP per 1 USD, in the same pound unit as the amount).
 * FIN-0038: margin = shipping fee charged (USD) - carrier cost (USD).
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
};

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

export function effectiveCarrierCost(row: CarrierCostRow): EffectiveCarrierCost {
  const fxRate = isBlank(row.costFxRate) ? null : toDecimal(row.costFxRate as MoneyInput).toString();
  const fxRateDate = dateOnly(row.costFxRateDate);
  const base = { fxRate, fxRateDate };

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
  const originalCurrency = isUsd(currency) ? 'USD' : (currency as string).trim().toUpperCase();
  if (originalCurrency === 'USD') {
    return { usd: originalAmount, source, originalAmount, originalCurrency, ...base, missing: null };
  }
  const usd = toUsdAtRate(amount, row.costFxRate);
  return {
    usd: usd ? usd.toFixed(2) : null,
    source,
    originalAmount,
    originalCurrency,
    ...base,
    missing: usd ? null : 'no_rate',
  };
}

/** Sum over an order's shipments of the known USD costs (each rounded first, FIN-0005). */
export function orderCarrierCost(rows: CarrierCostRow[]): { usd: string | null; missing: CarrierCostMissing | null } {
  if (rows.length === 0) return { usd: null, missing: 'no_shipment' };
  const costs = rows.map(effectiveCarrierCost);
  const known = costs.filter((c) => c.usd != null);
  if (known.length === 0) {
    return { usd: null, missing: costs.some((c) => c.missing === 'no_rate') ? 'no_rate' : 'no_cost' };
  }
  let total = new Prisma.Decimal(0);
  for (const c of known) total = total.plus(c.usd as string);
  return { usd: total.toFixed(2), missing: null };
}

/**
 * D-138 (A2.1): an order that was shipped more than once (the first parcel came back) owes the
 * carrier for every attempt. The total is the sum over ALL its shipments, active and superseded. Each
 * currency is summed on its own (never USD + SYP); the USD equivalent total is the same sum as
 * `orderCarrierCost` (each shipment converted at its own admin rate).
 */
export function orderCarrierCostTotals(rows: CarrierCostRow[]): {
  usd: string | null;
  missing: CarrierCostMissing | null;
  byCurrency: Record<string, string>;
  shipments: number;
} {
  const total = orderCarrierCost(rows);
  const sums = new Map<string, Prisma.Decimal>();
  for (const r of rows) {
    const c = effectiveCarrierCost(r);
    if (c.originalAmount == null || c.originalCurrency == null) continue;
    sums.set(c.originalCurrency, (sums.get(c.originalCurrency) ?? new Prisma.Decimal(0)).plus(c.originalAmount));
  }
  const byCurrency: Record<string, string> = {};
  for (const [cur, v] of sums) byCurrency[cur] = v.toFixed(2);
  return { usd: total.usd, missing: total.missing, byCurrency, shipments: rows.length };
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
