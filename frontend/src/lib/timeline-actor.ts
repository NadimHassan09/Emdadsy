/**
 * Who a timeline line is credited to (owner report 2026-12-07). The backend saves carrier and automatic
 * entries with the order's creator as createdBy (the column cannot be empty); showing that name made a
 * person appear to do what the carrier or the system did. Display only.
 */
const PROVIDER_NAME: Record<string, string> = {
  BABEL_EXPRESS: 'Babel Express',
  SILA_SY: 'Sila',
  SENA_EXPRESS: 'SENA Express',
  FATIH_CARGO: 'Fatih Cargo',
  DELIVERY_JOUD: 'Delivery Joud',
};

/** The carrier's name as people know it ("SILA_SY" -> "Sila"). */
export function carrierDisplayName(code: string | null | undefined): string | null {
  return code ? (PROVIDER_NAME[code] ?? code) : null;
}

/** Carrier-family events that a staff member does (the saved person is right). */
const STAFF_CARRIER_EVENTS = new Set(['carrier.updates_enabled', 'carrier.event_reviewed']);

type TimelineEventLike = {
  eventType: string;
  payload?: unknown;
  creator?: { fullName?: string | null } | null;
};

export function timelineActorLabel(ev: TimelineEventLike): string | null {
  const payload = (ev.payload && typeof ev.payload === 'object' ? ev.payload : {}) as Record<string, unknown>;
  const person = ev.creator?.fullName?.trim() || null;
  if (ev.eventType === 'carrier.updates_disabled') return payload.automatic === true ? 'System' : person;
  if (ev.eventType.startsWith('carrier.') && !STAFF_CARRIER_EVENTS.has(ev.eventType)) {
    const code = typeof payload.providerCode === 'string' ? payload.providerCode : '';
    return code ? `Carrier (${PROVIDER_NAME[code] ?? code})` : 'Carrier';
  }
  return person;
}
