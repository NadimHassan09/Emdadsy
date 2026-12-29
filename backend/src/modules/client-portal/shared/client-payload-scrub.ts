import { clientStyleKey } from '../../shipping/movement-events';
import { scrubCarrierNames } from '../oms/client-carrier-scrub';

/**
 * Last-line-of-defence scrubber for client-facing payloads: removes carrier cost, margin/profit
 * and raw carrier shipment data anywhere in the object tree (clients never see EMDAD's cost side).
 * D-160: and the rate a lira order's fee estimate was made with (a client sees the lira amount, never a rate).
 * D-181: and what the carrier was told to collect, and the dollar price list behind the shipping fee.
 * Only plain objects and arrays are walked; Prisma Decimals, Dates and other class instances are kept as-is.
 */
const INTERNAL_KEY =
  /^(\w*carrierCost\w*|\w*carrier_cost\w*|\w*margin\w*|\w*profit\w*|emdadProfit\w*|shippingCost(Currency|Source)?|shippingQuoted(Price|Currency)|rawResultMeta|carrierShipments|internalNotes?|adminNotes?|feeEstimateRate|codFxRate|codCollection\w*|clientShippingRate(GroupId|WeightKg|Breakdown))$/i;

/**
 * Owner rule: the client never learns of the carrier. Every field that exists only because a carrier does is
 * removed here, for every client payload, so a new column named after a carrier is hidden by default.
 */
const CARRIER_KEY = /carrier|awb|babel|provider|^shipping(ServiceId|HubId|Method)$|^isManualShipping$|^waybill$/i;

/** M1-03 (D-135): staff-only follow-up events (flagged / cleared). */
const INTERNAL_FOLLOW_UP_EVENT = /^order\.follow_up_/;

/**
 * FIN-0035: timeline events about EMDAD's cost side (carrier cost and its rate) are dropped whole. So is a change of
 * carrier: its payload is only the old and the new carrier's code.
 */
const INTERNAL_EVENT = /carrier_?(cost|changed)/i;

/**
 * D-185: an event named after the carrier (`carrier.tracking.in_transit`, `carrier.updates_disabled`) reaches a client
 * under one neutral name, without its payload (the carrier's code, its number, its own words).
 */
export const CLIENT_SHIPMENT_EVENT = 'shipment.update';
const isShipmentEvent = (type: unknown) => typeof type === 'string' && (type.startsWith('carrier.') || type === CLIENT_SHIPMENT_EVENT);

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
  const shipmentEvent = isShipmentEvent(value.eventType ?? value.event_type);
  for (const [k, v] of Object.entries(value)) {
    if (INTERNAL_KEY.test(k) || CARRIER_KEY.test(k)) continue;
    if (shipmentEvent && /^(event_?type|payload|metadata)$/i.test(k)) {
      out[k] = /type$/i.test(k) ? CLIENT_SHIPMENT_EVENT : null;
      continue;
    }
    // The key stays (pages and integrations read it), the carrier's number does not.
    out[k] = k === 'trackingNumber' ? null : scrubInternalKeys(v);
  }
  return out as T;
}

/** What `cancelLocally` adds to the staff's cancel reason (shipping-tracking.service.ts). */
const CARRIER_SAID = /\s*\(carrier [\s\S]*? said: [\s\S]*\)\s*$/;
const CARRIER_WORDS = /\bcarrier\b|\bAWB\b|\bwaybill\b|الناقل|شرك(ة|ات) (ال)?شحن|بوليصة/i;

/**
 * A note or reason typed by staff or the client, or written by the system, as a client may read it: lines about
 * the carrier are left out, and so are its name and its number (`carrierNumber`). Null when nothing is left.
 */
export function clientSafeText(text: unknown, carrierNumber?: string | null): string | null {
  // The courier's own words follow this one, on the same line or the next.
  if (typeof text !== 'string' || text.startsWith('Auto-cancelled:')) return null;
  const number = carrierNumber?.trim();
  const lines = text
    .replace(CARRIER_SAID, '')
    .split('\n')
    .filter((line) => !CARRIER_WORDS.test(line))
    .map((line) => scrubCarrierNames(number ? line.split(number).join(' ') : line))
    .filter(Boolean);
  return lines.join('\n') || null;
}

/** Every text inside an event payload, made safe for a client. */
function clientSafePayload(value: unknown, key = ''): unknown {
  if (typeof value === 'string') return key === 'labelKey' ? clientStyleKey(value) : clientSafeText(value);
  if (Array.isArray(value)) return value.map((v) => clientSafePayload(v));
  if (!isPlain(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clientSafePayload(v, k)]));
}

/**
 * D-181: the history tells a client that the shipping fee was changed, not the old and the new amount: they are dollars
 * and never what the client pays on a lira order. The reason of a fee change is the staff's own text and may hold them.
 */
const FEE_NUMBERS = /^(previousShippingFee|newShippingFee|shippingFeeDelta|difference|nextSettlementAmount)$/;

function withoutFeeNumbers(type: string, payload: Record<string, unknown>): Record<string, unknown> {
  const kept = Object.entries(payload).filter(([k]) => !FEE_NUMBERS.test(k) && !(k === 'reason' && type === 'shipping_fee.adjusted'));
  const out = Object.fromEntries(kept);
  if (isPlain(out.changes)) {
    const { shippingFee: _dollars, ...changes } = out.changes;
    out.changes = changes;
  }
  return out;
}

/** Order events whose staff comment is internal (D-127.5): a failed attempt and any staff movement entry. */
const STAFF_COMMENT_EVENTS = new Set(['order.failed_attempt', 'order.movement_entry']);

/**
 * M1-01 (D-127): a staff "failed attempt" comment is internal. Drops `comment` from the payload of
 * every `order.failed_attempt` event anywhere in a client-facing timeline.
 * M1-01b (D-127.5): the same for every `order.movement_entry` (the client sees the label only).
 * The export keeps its name.
 */
export function stripFailedAttemptComments<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripFailedAttemptComments(v)) as unknown as T;
  if (!isPlain(value)) return value;
  const out: Record<string, unknown> = {};
  const isFailedAttempt = STAFF_COMMENT_EVENTS.has(String(value.eventType ?? value.event_type ?? ''));
  for (const [k, v] of Object.entries(value)) {
    if (isFailedAttempt && k === 'comment') continue;
    if (isFailedAttempt && (k === 'payload' || k === 'metadata') && isPlain(v)) {
      const { comment: _comment, ...rest } = v;
      out[k] = stripFailedAttemptComments(rest);
      continue;
    }
    out[k] = stripFailedAttemptComments(v);
  }
  return out as T;
}

/**
 * M1-01b (D-127.5): what a client may see of an order's event list. Carrier tracking events
 * (`carrier.*`) keep their time, get one neutral name (D-185) and lose the payload (it holds the carrier code, AWB,
 * raw carrier text and location: the movement panel shows labels instead), and a staff comment on a
 * failed attempt or movement entry is dropped. Anything that is not an array is returned unchanged.
 */
export function clientTimelineEvents<T>(value: T): T {
  if (!Array.isArray(value)) return value;
  // M1-03 (D-135): the "needs follow-up" flag is internal: its events are dropped whole.
  // Owner 2026-12-11: a movement entry staff removed (added by mistake), and the removal itself, are
  // not shown: the client never sees that something was removed.
  const visible = value.filter((ev) => {
    if (!isPlain(ev)) return true;
    const type = String(ev.eventType ?? ev.event_type ?? '');
    if (INTERNAL_FOLLOW_UP_EVENT.test(type) || type === 'order.movement_entry_removed') return false;
    // The client never learns of the carrier: its payload is only the old and the new carrier's code.
    if (type === 'order.carrier_changed') return false;
    const payload = ev.payload ?? ev.metadata;
    return !(STAFF_COMMENT_EVENTS.has(type) && isPlain(payload) && payload.removedAt);
  });
  const cleaned = visible.map((ev) => {
    if (!isPlain(ev)) return ev;
    const type = String(ev.eventType ?? ev.event_type ?? '');
    if (isShipmentEvent(type)) return { ...scrubInternalKeys(ev), payload: null };
    return isPlain(ev.payload) ? { ...ev, payload: clientSafePayload(scrubInternalKeys(withoutFeeNumbers(type, ev.payload))) } : ev;
  });
  return stripFailedAttemptComments(cleaned) as unknown as T;
}
