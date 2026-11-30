import { Prisma } from '@prisma/client';

import { convertMoney, normalizeCurrency } from '../../common/money/currency';

/** Platform rate: 1 USD = usdToOldSypRate OLD Syrian pounds (1 new SYP = 100 old). */
export type FxRate = { usdToOldSypRate: number; source: string; at: Date };

export type CarrierCostUsd =
  | {
      usd: string;
      originalAmount: string;
      originalCurrency: string;
      rateSource: string | null;
      rateAt: Date | null;
      usdToOldSypRate: string | null;
    }
  | { usd: null; missingRate: true; originalAmount: string; originalCurrency: string }
  | { usd: null; missingCost: true };

/**
 * A carrier cost in USD for Imdad's internal margin view. The original amount and currency,
 * and the rate used (value, source, time), are kept beside the USD value.
 * A pound cost without a rate is flagged, never turned into $0.
 */
export function carrierCostInUsd(
  cost: { amount: Prisma.Decimal.Value | null; currency: string | null } | null,
  fx: FxRate | null,
): CarrierCostUsd {
  if (!cost || cost.amount == null) return { usd: null, missingCost: true };
  const originalCurrency = normalizeCurrency(cost.currency);
  const originalAmount = new Prisma.Decimal(cost.amount).toFixed(2);
  if (originalCurrency === 'USD') {
    return { usd: originalAmount, originalAmount, originalCurrency, rateSource: null, rateAt: null, usdToOldSypRate: null };
  }
  const usd = fx ? convertMoney(cost.amount, originalCurrency, 'USD', fx.usdToOldSypRate) : null;
  if (usd == null) return { usd: null, missingRate: true, originalAmount, originalCurrency };
  return {
    usd: usd.toDecimalPlaces(2).toFixed(2),
    originalAmount,
    originalCurrency,
    rateSource: fx!.source,
    rateAt: fx!.at,
    usdToOldSypRate: String(fx!.usdToOldSypRate),
  };
}
