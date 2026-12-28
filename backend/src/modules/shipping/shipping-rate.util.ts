import {
  comparableValueUsd,
  effectiveComparableCost,
  getFxRateSnapshot,
  rankingValues,
  type FxRateSnapshot,
} from './currency-conversion';
import { carrierSypUnit, type SypUnit } from './carrier-currency';

export type ShippingRateQuote = {
  carrierId: string;
  carrierName: string;
  serviceId: string;
  serviceName: string;
  available: boolean;
  /** Set when available is false. Shown on the card; the option is not selectable. */
  unavailableReason?: string;
  price: number;
  currency: string;
  /** Pound unit the carrier itself uses for SYP amounts; null when not confirmed. */
  sypUnit?: SypUnit | null;
  /** When the provider returns multiple currencies; UI shows USD then SYP. */
  prices?: Array<{ price: number; currency: string }>;
  estimatedDeliveryMin?: number;
  estimatedDeliveryMax?: number;
  deliveryType?: string;
  restrictions?: string[];
  isCheapest?: boolean;
  isFastest?: boolean;
  isRecommended?: boolean;
  /** Human-readable provider platform name for badge display (e.g. "Sila-SY.com", "Babel Express"). */
  providerName?: string;
  /** Carrier logo URL from provider response. Only set when API returns it. Never invent. */
  logoUrl?: string;
  /** Hubs for Hub Delivery. Omitted when the carrier has no selectable hubs. */
  hubs?: Array<{ id: string; name: string; nearest?: boolean }>;
  nearestHubId?: string | null;
  nearestHubDetermined?: boolean;
  /** Verified COD currencies for this service and delivery type. Empty means unknown. */
  supportedCodCurrencies?: string[];
  /** Payable amount used for recommendation (may differ from display if prices[]). */
  effectiveCostAmount?: number;
  effectiveCostCurrency?: string;
  /** Normalized USD comparable value at annotation time. */
  comparableValueUsd?: number;
  fxRate?: number;
  fxSource?: string;
  fxTimestamp?: string;
};

export type ShippingRateError = {
  carrierId: string;
  carrierName: string;
  message: string;
  /** Optional courier/service label when platform is an aggregator (e.g. Masarat under Sila). */
  serviceName?: string;
};

export type AnnotateRateQuotesOptions = {
  snapshot?: FxRateSnapshot;
  /** Preferred currency when quotes expose multiple prices[]. */
  preferredCurrency?: string | null;
};

/** Badge cheapest / fastest / recommended from effectiveComparableCost + FX. Never raw cross-currency. */
export function annotateRateQuotes(
  quotes: ShippingRateQuote[],
  options: AnnotateRateQuotesOptions = {},
): ShippingRateQuote[] {
  const snapshot = options.snapshot ?? getFxRateSnapshot();
  const preferred = options.preferredCurrency ?? null;

  const enriched = quotes.map((q) => {
    const cost = effectiveComparableCost({
      price: q.price,
      currency: q.currency,
      prices: q.prices,
      preferredCurrency: preferred,
    });
    const comparable = comparableValueUsd(
      {
        price: q.price,
        currency: q.currency,
        prices: q.prices,
        preferredCurrency: preferred,
        sypUnit: q.sypUnit ?? carrierSypUnit(q.carrierId),
      },
      snapshot,
    );
    return {
      ...q,
      effectiveCostAmount: cost.amount,
      effectiveCostCurrency: cost.currency,
      comparableValueUsd: comparable,
      fxRate: snapshot.usdToSypRate,
      fxSource: snapshot.source,
      fxTimestamp: snapshot.timestamp,
    };
  });

  const priced = enriched.filter((q) => q.available && Number.isFinite(q.price));
  const values = rankingValues(priced.map((q) => ({ amount: q.effectiveCostAmount, currency: q.effectiveCostCurrency })), snapshot);
  const rank = new Map(priced.map((q, i) => [q, values?.[i] ?? NaN]));
  const minNormPrice = values?.length ? Math.min(...values) : null;
  const withEta = enriched.filter(
    (q) =>
      q.available &&
      q.estimatedDeliveryMax != null &&
      Number.isFinite(q.estimatedDeliveryMax),
  );
  const minEta = withEta.length
    ? Math.min(...withEta.map((q) => q.estimatedDeliveryMax as number))
    : null;

  const annotated = enriched.map((q) => {
    const isCheapest =
      minNormPrice != null &&
      q.available &&
      Math.abs((rank.get(q) ?? NaN) - minNormPrice) < 1e-6;
    const isFastest =
      minEta != null && q.available && q.estimatedDeliveryMax === minEta;
    return {
      quote: { ...q, isCheapest, isFastest, isRecommended: isCheapest },
      // Not offered, no price, or no rate to compare with: after the ranked ones, in the order they came.
      place: Number.isFinite(rank.get(q)) ? (rank.get(q) as number) : Infinity,
    };
  });

  return annotated.sort((a, b) => (a.place === b.place ? 0 : a.place - b.place)).map((r) => r.quote);
}
