/**
 * Last-line-of-defence scrubber for client-facing payloads: removes carrier cost, margin/profit
 * and raw carrier shipment data anywhere in the object tree (clients never see EMDAD's cost side).
 * Only plain objects and arrays are walked; Prisma Decimals, Dates and other class instances are kept as-is.
 */
const INTERNAL_KEY =
  /^(\w*carrierCost\w*|\w*carrier_cost\w*|\w*margin\w*|\w*profit\w*|emdadProfit\w*|shippingCost(Currency|Source)?|shippingQuoted(Price|Currency)|rawResultMeta|carrierShipments|internalNotes?|adminNotes?)$/i;

/** M1-03 (D-135): staff-only follow-up events (flagged / cleared). */
const INTERNAL_FOLLOW_UP_EVENT = /^order\.follow_up_/;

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
 * (`carrier.*`) keep their type and time but lose the payload (it holds the carrier code, AWB, raw
 * carrier text and location: the movement panel shows labels instead), and a staff comment on a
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
    const payload = ev.payload ?? ev.metadata;
    return !(STAFF_COMMENT_EVENTS.has(type) && isPlain(payload) && payload.removedAt);
  });
  const cleaned = visible.map((ev) => {
    if (!isPlain(ev)) return ev;
    const type = String(ev.eventType ?? ev.event_type ?? '');
    return type.startsWith('carrier.') ? { ...ev, payload: null } : ev;
  });
  return stripFailedAttemptComments(cleaned) as unknown as T;
}
