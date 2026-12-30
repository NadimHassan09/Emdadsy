/**
 * D-182: every field that holds dollars (or lets a person work them out: the creation rate, a margin) on something in
 * lira. A new one belongs here; `lira-b12.cases.ts` reads the answers of the staff routes and fails when one is missing.
 */
export const DOLLAR_FIELDS: ReadonlySet<string> = new Set([
  // What the shop pays, in dollars until the settlement.
  'shippingFee', 'clientShippingRate', 'clientShippingRateBreakdown', 'feeEstimateRate', 'feesUsd', 'chargesUsd',
  'fulfillmentFee', 'fulfillmentFeeUsd', 'shippingFeeUsd', 'subscriptionFeeUsd', 'codFeeUsd',
  // The history of that fee.
  'previousShippingFee', 'newShippingFee', 'shippingFeeDelta', 'difference',
  // What the carrier asks, and what is left.
  'carrierCost', 'carrierCostUsd', 'carrierCostOriginal', 'carrierQuote', 'shippingCost', 'shippingCostUsd', 'shippingMargin', 'margin', 'profit',
  'shippingQuotedPrice', 'quotedAmount', 'quote', 'actualCost', 'manualCostAmount', 'costUsd', 'costFxRate', 'effective',
  'usd', 'amountUsd', 'byCurrency', 'costChanges', 'recentCostChanges', 'history',
  'previousCarrierCostUsd', 'newCarrierCostUsd', 'carrierAmount', 'manualAmount',
  // The prices of a plan.
  'fixedSubscriptionFee', 'inboundOrderFee', 'outboundOrderFee', 'outboundBaseFee', 'outboundAdditionalItemFee', 'packagingFee',
  'qualityCheckFee', 'excessVolumeFeePerDay', 'excessWeightFeePerDay', 'basePrice', 'weightStepPrice', 'unitStepPrice',
]);

/** On a line of a settlement in lira these are lira. Only such a line has a COD fee of its own. */
const LIRA_ON_A_LINE: ReadonlySet<string> = new Set(['shippingFee', 'fulfillmentFee']);
/** Staff type a reason with a new fee, and often the old price in it. */
const FEE_CHANGE = ['shippingFee', 'newShippingFee', 'previousShippingFee', 'newCarrierCostUsd', 'manualAmount'];
/** D-183: beside a new carrier cost these are the carrier's too. A COD has an `originalAmount` of its own, in lira. */
const OF_A_NEW_COST: ReadonlySet<string> = new Set(['originalAmount', 'fxRate']);

type Json = Record<string, unknown>;

/**
 * Only an order (or `orderCurrency`) decides for everything inside it: a carrier's cost has the currency of the carrier,
 * which says nothing about the order. Outside of an order, anything in lira counts.
 */
function inLira(o: Json, around: boolean | undefined): boolean | undefined {
  if ('orderCurrency' in o) return o.orderCurrency === 'SYP_NEW';
  if ('orderNumber' in o && typeof o.currency === 'string') return o.currency === 'SYP_NEW';
  return around ?? (o.currency === 'SYP_NEW' ? true : undefined);
}

/**
 * The same plain JSON without the dollars of anything whose `currency` (or `orderCurrency`) is lira, and of everything
 * inside it: a field of `DOLLAR_FIELDS` becomes null, a list becomes empty. An order also says `shippingFeeHidden`, a
 * shipment `shippingCostHidden`.
 * `lira` true: the whole answer counts as lira.
 */
export function hideDollars<T>(body: T, lira?: boolean): T {
  if (Array.isArray(body)) return body.map((v) => hideDollars(v, lira)) as unknown as T;
  if (body === null || typeof body !== 'object') return body;
  const o = body as Json;
  const here = inLira(o, lira);
  const line = 'codFee' in o;
  const newCost = here && ('newCarrierCostUsd' in o || 'manualAmount' in o);
  const feeChange = here && FEE_CHANGE.some((k) => k in o);
  const out: Json = {};
  for (const [key, value] of Object.entries(o)) {
    const hidden = here && ((DOLLAR_FIELDS.has(key) && !(line && LIRA_ON_A_LINE.has(key))) || (feeChange && key === 'reason') || (newCost && OF_A_NEW_COST.has(key)));
    out[key] = !hidden ? hideDollars(value, here) : Array.isArray(value) ? [] : null;
  }
  if (here && !line && 'orderNumber' in o && 'shippingFee' in o) out.shippingFeeHidden = true;
  if (here && 'orderCurrency' in o && o.shippingCost != null) out.shippingCostHidden = true;
  return out as T;
}
