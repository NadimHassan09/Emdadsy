/** Dashboard shipping fee calculator: input shaping and comparison only. Prices come from the server. */
import { normalizeCurrency } from './money';
import { toComparableUsd, type SypUnit } from './shipping-compare';

/** Total volume in m³ from one piece's dimensions in cm; null until all three are positive. */
export function volumeFromDimensions(lengthCm: number, widthCm: number, heightCm: number, pieces: number): number | null {
  if (![lengthCm, widthCm, heightCm].every((v) => Number.isFinite(v) && v > 0)) return null;
  return Number(((lengthCm * widthCm * heightCm * Math.max(1, pieces)) / 1_000_000).toFixed(6));
}

/** The total weight split evenly over the cartons; none for a single piece. */
export function evenParts(totalWeightKg: number, pieces: number): Array<{ weight: number }> | undefined {
  if (!Number.isInteger(pieces) || pieces < 2 || !(totalWeightKg > 0)) return undefined;
  return Array.from({ length: pieces }, () => ({ weight: Number((totalWeightKg / pieces).toFixed(3)) }));
}

export type FeeComparison = {
  /** USD value of the carrier price; null without a rate. */
  priceUsd: number | null;
  /** Our fee expressed in the carrier price's currency. */
  ourInPriceCurrency: number | null;
  /** Our fee minus the carrier price, in the carrier price's currency (negative = we lose). */
  difference: number | null;
  differenceUsd: number | null;
};

export function compareFees(
  carrier: { price: number; currency: string; sypUnit?: SypUnit | null },
  ours: { amount: number; currency: string } | null,
  usdToSypRate: number | null,
): FeeComparison {
  /** USD per 1 unit; null when a pound has no rate (never a default rate). */
  const usdPerUnit = (currency: string, unit?: SypUnit | null) => {
    if (normalizeCurrency(currency) === 'USD') return 1;
    if (!usdToSypRate || usdToSypRate <= 0) return null;
    return toComparableUsd(1, currency, { usdToSypRate, source: 'manual', timestamp: '' }, unit);
  };
  const priceFactor = usdPerUnit(carrier.currency, carrier.sypUnit);
  const priceUsd = priceFactor == null ? null : carrier.price * priceFactor;
  let ourInPriceCurrency: number | null = null;
  if (ours) {
    const ourFactor = usdPerUnit(ours.currency);
    if (normalizeCurrency(ours.currency) === 'USD' && normalizeCurrency(carrier.currency) === 'USD') {
      ourInPriceCurrency = ours.amount;
    } else if (ourFactor != null && priceFactor != null) {
      ourInPriceCurrency = (ours.amount * ourFactor) / priceFactor;
    }
  }
  const difference = ourInPriceCurrency == null ? null : ourInPriceCurrency - carrier.price;
  return {
    priceUsd,
    ourInPriceCurrency,
    difference,
    differenceUsd: difference == null || priceFactor == null ? null : difference * priceFactor,
  };
}
