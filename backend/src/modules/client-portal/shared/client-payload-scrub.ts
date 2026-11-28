/**
 * Last-line-of-defence scrubber for client-facing payloads: removes carrier cost, margin/profit
 * and raw carrier shipment data anywhere in the object tree (clients never see EMDAD's cost side).
 * Only plain objects and arrays are walked; Prisma Decimals, Dates and other class instances are kept as-is.
 */
const INTERNAL_KEY =
  /^(carrierCost\w*|carrier_cost\w*|\w*margin\w*|\w*profit\w*|emdadProfit\w*|shippingCost(Currency|Source)?|shippingQuoted(Price|Currency)|rawResultMeta|carrierShipments|internalNotes?|adminNotes?)$/i;

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function scrubInternalKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => scrubInternalKeys(v)) as unknown as T;
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (INTERNAL_KEY.test(k)) continue;
    out[k] = scrubInternalKeys(v);
  }
  return out as T;
}
