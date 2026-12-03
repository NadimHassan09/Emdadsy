/**
 * Last-line-of-defence scrubber for client-facing payloads: removes carrier cost, margin/profit
 * and raw carrier shipment data anywhere in the object tree (clients never see EMDAD's cost side).
 * Only plain objects and arrays are walked; Prisma Decimals, Dates and other class instances are kept as-is.
 */
const INTERNAL_KEY =
  /^(\w*carrierCost\w*|\w*carrier_cost\w*|\w*margin\w*|\w*profit\w*|emdadProfit\w*|shippingCost(Currency|Source)?|shippingQuoted(Price|Currency)|rawResultMeta|carrierShipments|internalNotes?|adminNotes?)$/i;

/** FIN-0035: timeline events about EMDAD's cost side (carrier cost and its rate) are dropped whole. */
const INTERNAL_EVENT = /carrier_?cost/i;

function isInternalEvent(v: unknown): boolean {
  if (!isPlain(v)) return false;
  const type = v.eventType ?? v.event_type;
  return typeof type === 'string' && INTERNAL_EVENT.test(type);
}

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function scrubInternalKeys<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.filter((v) => !isInternalEvent(v)).map((v) => scrubInternalKeys(v)) as unknown as T;
  }
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (INTERNAL_KEY.test(k)) continue;
    out[k] = scrubInternalKeys(v);
  }
  return out as T;
}
