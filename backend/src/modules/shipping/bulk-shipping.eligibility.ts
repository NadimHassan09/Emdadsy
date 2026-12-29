import { CarrierShipmentStatus, OutboundOrderStatus } from '@prisma/client';

import {
  effectiveComparableCost,
  getFxRateSnapshot,
  rankingValues,
  type FxRateSnapshot,
} from './currency-conversion';
import { MANUAL_SHIPPING_CODE } from './shipping.constants';

/** Order shape used for bulk shipping eligibility checks (pure / unit-testable). */
export type BulkShippingEligibilityInput = {
  status: string;
  trackingNumber?: string | null;
  carrierShipments?: Array<{ status: string }>;
};

/**
 * Eligible for Bulk Shipping Processing:
 * - status = ready_to_ship (Waiting for Dispatch)
 * - no successful external carrier shipment yet
 *
 * Does NOT include picking/packing/waiting_for_shipping_details/shipped.
 */
export function isEligibleForBulkShipping(order: BulkShippingEligibilityInput): boolean {
  if (order.status !== OutboundOrderStatus.ready_to_ship && order.status !== 'ready_to_ship') {
    return false;
  }
  if (order.trackingNumber?.trim()) {
    return false;
  }
  const hasCreated = (order.carrierShipments ?? []).some(
    (s) => s.status === CarrierShipmentStatus.created || s.status === 'created',
  );
  return !hasCreated;
}

export type ProviderQuoteCandidate = {
  providerCode: string;
  price: number;
  currency: string;
  prices?: Array<{ price: number; currency: string }>;
  preferredCurrency?: string | null;
};

/**
 * Recommend cheapest provider among valid quotes only.
 * Uses effectiveComparableCost + FX snapshot (never raw cross-currency numbers): null when there is no rate
 * and the prices are in dollars and in lira.
 */
export function recommendCheapestProvider(
  quotes: ProviderQuoteCandidate[],
  snapshot: FxRateSnapshot = getFxRateSnapshot(),
): ProviderQuoteCandidate | null {
  const valid = quotes.filter(
    (q) =>
      q.providerCode &&
      q.providerCode !== MANUAL_SHIPPING_CODE &&
      Number.isFinite(q.price) &&
      q.price >= 0,
  );
  if (valid.length === 0) return null;
  const values = rankingValues(valid.map(effectiveComparableCost), snapshot);
  if (!values) return null;
  return valid[values.indexOf(Math.min(...values))];
}

export function resolveBulkProviderSelection(params: {
  recommendedCode: string | null;
  currentMethod: string | null | undefined;
  currentProviderCode: string | null | undefined;
  overrideCode?: string | null;
}): string {
  if (params.overrideCode?.trim()) {
    return params.overrideCode.trim().toUpperCase();
  }
  if (params.recommendedCode?.trim()) {
    return params.recommendedCode.trim().toUpperCase();
  }
  if (params.currentMethod === 'carrier' && params.currentProviderCode?.trim()) {
    return params.currentProviderCode.trim().toUpperCase();
  }
  return MANUAL_SHIPPING_CODE;
}
