/**
 * Currency conversion for shipping rate comparison.
 *
 * The callers pass the managed rate (Carriers, Exchange rate). A recommendation never compares raw
 * cross-currency numbers: without a rate, dollars and lira are not ranked against each other.
 */

import { currencyFamily, normalizeCurrency } from '../../common/money/currency';
import { carrierSypUnit, rateForCarrierUnit, type SypUnit } from './carrier-currency';

export type ComparisonCurrency = 'USD';

export type FxRateSnapshot = {
  /** Units of SYP per 1 USD */
  usdToSypRate: number;
  source: string;
  timestamp: string; // ISO
  expiresAt?: string;
};

export const FX_SOURCE_ENV = 'env:USD_TO_SYP_RATE';
/** No rate is known. Prices in dollars and in lira are then not compared; no built-in rate stands in (D-168). */
export const FX_SOURCE_NONE = 'none';

function rateFromEnv(env: NodeJS.ProcessEnv): number {
  const parsed = Number(env.USD_TO_SYP_RATE);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** The rate for a comparison that was not given the managed one: the environment's, or none (0). */
export function getFxRateSnapshot(
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): FxRateSnapshot {
  const rate = rateFromEnv(env);
  return {
    usdToSypRate: rate,
    source: rate ? FX_SOURCE_ENV : FX_SOURCE_NONE,
    timestamp: now.toISOString(),
  };
}

/**
 * Normalize a money amount to USD for cross-currency comparison.
 * Lira (always the new one, D-160) needs the rate: NaN without one. Unknown currencies are treated as USD.
 */
export function toComparableUsd(
  amount: number,
  currency: string | undefined,
  snapshot: FxRateSnapshot,
  /** Pound unit of the amount; omitted means the new one. */
  sypUnit?: SypUnit | null,
): number {
  if (!Number.isFinite(amount)) return Infinity;
  if (normalizeCurrency(currency) === 'USD') return amount;
  const rate = snapshot.usdToSypRate;
  return rate > 0 ? amount / rateForCarrierUnit(rate, sypUnit ?? 'new') : NaN;
}

/**
 * Numbers that rank these costs: dollars when the rate is known, the amounts themselves when all of them are in one
 * currency, and null when dollars and lira cannot be compared because there is no rate.
 */
export function rankingValues(costs: Array<{ amount: number; currency: string }>, snapshot: FxRateSnapshot): number[] | null {
  if (snapshot.usdToSypRate > 0) return costs.map((c) => toComparableUsd(c.amount, c.currency, snapshot));
  return new Set(costs.map((c) => currencyFamily(c.currency))).size > 1 ? null : costs.map((c) => c.amount);
}

/**
 * Final payable shipping cost from a quote option.
 * Prefer an explicit total when present; otherwise use price + currency.
 * Never invent VAT/COD/insurance fees absent from the quote payload.
 */
export function effectiveComparableCost(input: {
  price: number;
  currency: string;
  /** Optional multi-currency amounts from the provider. */
  prices?: Array<{ price: number; currency: string }>;
  /** Preferred currency when prices[] has multiple options. */
  preferredCurrency?: string | null;
}): { amount: number; currency: string } {
  const preferred = input.preferredCurrency?.trim().toUpperCase() || null;
  if (input.prices && input.prices.length > 0) {
    if (preferred) {
      const match = input.prices.find(
        (p) => p.currency?.toUpperCase() === preferred && Number.isFinite(p.price),
      );
      if (match) {
        return { amount: match.price, currency: match.currency.toUpperCase() };
      }
    }
    const first = input.prices.find((p) => Number.isFinite(p.price));
    if (first) {
      return { amount: first.price, currency: (first.currency || 'USD').toUpperCase() };
    }
  }
  return {
    amount: input.price,
    currency: (input.currency || 'USD').toUpperCase(),
  };
}

export function comparableValueUsd(
  input: {
    price: number;
    currency: string;
    prices?: Array<{ price: number; currency: string }>;
    preferredCurrency?: string | null;
    sypUnit?: SypUnit | null;
    providerCode?: string | null;
  },
  snapshot: FxRateSnapshot,
): number {
  const cost = effectiveComparableCost(input);
  return toComparableUsd(
    cost.amount,
    cost.currency,
    snapshot,
    input.sypUnit ?? carrierSypUnit(input.providerCode),
  );
}
