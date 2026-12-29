import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';
import type { Prisma } from '@prisma/client';

import type { UnifiedShipmentMovementEvent } from './shipping-provider.interface';
import { clientMovementReason } from './movement-reason';
import { journeyAcceptance, movementSequenceStage } from './movement-sequence';
import { cancelKeepsItsLabel } from './carrier-event-classification';
import {
  BABEL_RETURNED_TO_WAREHOUSE_LABEL,
  CARRIER_STOPPED_RETURN_LABEL,
  STAFF_ENTRY_EVENT_TYPE,
  UNKNOWN_MOVEMENT_LABEL,
  labelForStoredRow,
  movementLabel,
  resolveArrivalLabels,
  type MovementLabel,
} from './movement-labels';

/**
 * M1-01b (D-127): stored movement rows -> the unified movement events both portals read.
 *
 * Stored `carrier_shipment_events.status` values that mean "kept for staff, never applied to the order":
 *  - ignored_updates_disabled   the per-order switch (FIN-0209) was off
 *  - ignored_carrier_disabled   the per-carrier switch (FIN-0220) was off
 *  - recorded_store_only        a poll / catch-up sync event (D-127.1/.2): stored, never applied
 *  - recorded_order_cancelled   the order was cancelled (FIN-0200)
 *  - ignored_superseded         the shipment was replaced
 * Everything else ("processed") was handled normally.
 */
export const ROW_STATUS_CARRIER_DISABLED = 'ignored_carrier_disabled';
export const ROW_STATUS_STORE_ONLY = 'recorded_store_only';

export const NOT_APPLIED_ROW_STATUSES: ReadonlySet<string> = new Set([
  'ignored_updates_disabled',
  ROW_STATUS_CARRIER_DISABLED,
  ROW_STATUS_STORE_ONLY,
  'recorded_order_cancelled',
  'ignored_superseded',
]);

export function isNotAppliedRowStatus(status: string | null | undefined): boolean {
  return Boolean(status) && NOT_APPLIED_ROW_STATUSES.has(String(status));
}

/** The columns a movement panel needs from a stored row (never the raw payload). */
export const MOVEMENT_ROW_SELECT = {
  id: true,
  createdAt: true,
  processedAt: true,
  eventTimestamp: true,
  eventType: true,
  providerCode: true,
  normalizedStatus: true,
  originalCarrierStatus: true,
  eventDescription: true,
  locationText: true,
  notes: true,
  sourceType: true,
  isCarrierEvent: true,
  status: true,
  awb: true,
  // P-010: an unconfirmed Sila cancel keeps its "cancelled" label.
  classificationReason: true,
} satisfies Prisma.CarrierShipmentEventSelect;

export type MovementRow = {
  id?: string | null;
  createdAt: Date;
  processedAt?: Date | null;
  eventTimestamp?: Date | null;
  eventType: string;
  providerCode?: string | null;
  normalizedStatus?: string | null;
  originalCarrierStatus?: string | null;
  eventDescription?: string | null;
  locationText?: string | null;
  notes?: string | null;
  sourceType?: string | null;
  isCarrierEvent?: boolean | null;
  status?: string | null;
  awb?: string | null;
  classificationReason?: string | null;
  /** D-141: the name of the staff account that added a staff entry (admin only; never sent to clients). */
  actorName?: string | null;
  /** D-145: staff chose to show the entry's comment to the client (from the entry's own payload). */
  commentForClient?: boolean | null;
};

function labelFields(label: MovementLabel) {
  return {
    labelKey: label.key,
    labelAr: label.ar,
    labelEn: label.en,
    labelGeneric: label.generic,
  };
}

function colorFor(normalizedStatus: string | null | undefined, superseded: boolean): UnifiedShipmentMovementEvent['color'] {
  if (superseded) return 'warning';
  switch (normalizedStatus) {
    case 'delivered':
      return 'success';
    case 'cancelled':
    case 'delivery_failed':
      return 'error';
    case 'return_created':
    case 'returning_to_sender':
    case 'returned_to_sender':
      return 'warning';
    default:
      return 'info';
  }
}

/** One stored row as a movement event. */
export function storedRowToEvent(
  row: MovementRow,
  options: { shipmentSuperseded?: boolean; forLocalShipment?: boolean } = {},
): UnifiedShipmentMovementEvent {
  const label = labelForStoredRow(row);
  const staff = row.isCarrierEvent === false;
  const staffEntry =
    staff && (row.eventType === STAFF_ENTRY_EVENT_TYPE || row.eventType === 'failed_attempt');
  const code = row.originalCarrierStatus || row.eventType || '';
  const rawTitle = row.eventDescription || row.originalCarrierStatus || row.eventType;
  const recordedOnly = isNotAppliedRowStatus(row.status);
  const cancelKeepsLabel =
    label.key === GENERIC_CANCELLED_KEY &&
    cancelKeepsItsLabel({
      text: [row.eventDescription, row.originalCarrierStatus, row.notes].filter(Boolean).join(' '),
      classificationReason: row.classificationReason,
    });
  return {
    timestamp: (row.eventTimestamp || row.processedAt || row.createdAt).toISOString(),
    // A staff entry is titled with its label; a carrier row keeps the carrier's own text.
    title: staffEntry ? label.ar : rawTitle,
    originalDescription: staff ? null : row.eventDescription || row.originalCarrierStatus || null,
    location: row.locationText || null,
    notes: options.forLocalShipment ? row.notes || row.normalizedStatus || null : row.notes || null,
    color: colorFor(row.normalizedStatus, Boolean(options.shipmentSuperseded)),
    code: staffEntry ? null : code,
    source: row.isCarrierEvent === false ? 'emdad' : 'carrier',
    sourceKind: staff ? (row.sourceType === 'system' ? 'auto' : 'staff') : row.sourceType === 'poll' ? 'catchup' : 'carrier',
    entryId: row.id ?? null,
    recordedOnly,
    ...(row.status === ROW_STATUS_STORE_ONLY ? { polledOnly: true } : {}),
    ...(cancelKeepsLabel ? { cancelKeepsLabel: true } : {}),
    removable: staffEntry,
    // D-141: who added a staff entry (shown to admins as "by <name>"); null for carrier and system rows.
    actorName: staffEntry && row.sourceType !== 'system' ? row.actorName ?? null : null,
    // D-145: only a staff entry's own comment can be shared with the client, and only when staff chose to.
    commentForClient: row.eventType === STAFF_ENTRY_EVENT_TYPE && staff && row.commentForClient === true && Boolean(row.notes),
    ...labelFields(label),
  };
}

/** Adds the EMDAD label fields to events that came live from a carrier's history API. */
export function labelLiveEvents(
  providerCode: string | null | undefined,
  events: UnifiedShipmentMovementEvent[],
): UnifiedShipmentMovementEvent[] {
  return events.map((e) => {
    if (e.labelAr) return e;
    const label = movementLabel(
      providerCode,
      e.code || e.title,
      undefined,
      e.originalDescription || e.title,
      e.notes,
    );
    return {
      ...e,
      sourceKind: e.sourceKind ?? (e.source === 'emdad' ? 'staff' : 'carrier'),
      recordedOnly: e.recordedOnly ?? false,
      ...labelFields(label),
    };
  });
}

function sameEvent(a: UnifiedShipmentMovementEvent, b: UnifiedShipmentMovementEvent): boolean {
  const timeClose =
    Math.abs(new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()) < 60_000;
  const sameStatus =
    (a.code || '').toLowerCase() === (b.code || '').toLowerCase() ||
    (a.title || '').trim() === (b.title || '').trim();
  return timeClose && sameStatus;
}

/**
 * Merges stored rows into the events. Safe to call twice (a row already merged is recognised by its
 * `entryId`). A stored row that repeats a LIVE carrier event does not add a second line; instead it
 * tells whether the event was applied: when only not-applied rows match it, the live event is marked
 * "recorded only" so the client never sees an event the order never took.
 */
export function mergeStoredRows(
  liveEvents: UnifiedShipmentMovementEvent[],
  rows: MovementRow[],
  options: { shipmentSuperseded?: boolean; forLocalShipment?: boolean } = {},
): UnifiedShipmentMovementEvent[] {
  const merged = liveEvents.map((e) => ({ ...e }));
  const liveOnly = merged.slice();
  const seen = new Set(merged.map((e) => e.entryId).filter((v): v is string => Boolean(v)));
  const appliedMatch = new Set<UnifiedShipmentMovementEvent>();
  const notAppliedMatch = new Set<UnifiedShipmentMovementEvent>();

  for (const row of rows) {
    if (row.id && seen.has(row.id)) continue;
    // Owner 2026-12-11: a removed staff entry is shown to nobody.
    if (row.status === REMOVED_MOVEMENT_ROW_STATUS) continue;
    const event = storedRowToEvent(row, options);
    const live = liveOnly.find((m) => m.source === 'carrier' && sameEvent(m, event));
    if (live && event.source === 'carrier') {
      live.entryId = live.entryId ?? event.entryId;
      // P-010 (Neon round 4): the stored row knows a cancel is unconfirmed or lost; the live event does not.
      if (event.cancelKeepsLabel) live.cancelKeepsLabel = true;
      if (event.polledOnly) live.polledOnly = true;
      if (event.recordedOnly) notAppliedMatch.add(live);
      else appliedMatch.add(live);
      if (row.id) seen.add(row.id);
      continue;
    }
    merged.push(event);
    if (row.id) seen.add(row.id);
  }
  for (const live of notAppliedMatch) {
    if (!appliedMatch.has(live)) {
      live.recordedOnly = true;
      live.notAppliedReason = 'stored_only';
    }
  }
  merged.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  // Owner 2026-12-16: "Shipment update" (a carrier event with no EMDAD meaning) confused clients and the
  // owner, so it is not shown in either portal. The stored row is kept.
  return dropRepeatedSteps(withArrivalStages(merged).filter((e) => e.labelKey !== UNKNOWN_MOVEMENT_LABEL.key));
}

const RETURN_STATUSES = new Set(['return_pending_receipt', 'returned']);

/**
 * D-152: a return step that was only polled is shown as applied once the order really is in returns: the order
 * did take it (60 production orders stopped by Babel before the poll could start a return). One card per step;
 * the hand-back only when the return is received. When staff undid the return, the order is not in returns any
 * more and the step stays "not applied".
 */
export function confirmPolledReturnSteps(
  events: UnifiedShipmentMovementEvent[],
  orderStatus: string | null | undefined,
): UnifiedShipmentMovementEvent[] {
  if (!RETURN_STATUSES.has(orderStatus ?? '')) return events;
  const keys = new Set([CARRIER_STOPPED_RETURN_LABEL.key, 'generic_return_created']);
  if (orderStatus === 'returned') keys.add(BABEL_RETURNED_TO_WAREHOUSE_LABEL.key);
  // A step already shown as applied, or already confirmed here, is not shown twice (events are newest first).
  const shown = new Set(events.filter((e) => !e.recordedOnly).map((e) => e.labelKey));
  return events.map((e) => {
    if (!e.recordedOnly || !e.polledOnly || e.notAppliedReason === 'out_of_order') return e;
    if (!e.labelKey || !keys.has(e.labelKey) || shown.has(e.labelKey)) return e;
    shown.add(e.labelKey);
    return { ...e, recordedOnly: false, notAppliedReason: undefined };
  });
}

/** D-145: how close two cards of the same step must be to be one event seen twice. */
export const REPEATED_STEP_WINDOW_MS = 10 * 60_000;

/**
 * D-145 (owner 2026-12-18): one card per step. A "not applied" card (a catch-up copy, an out-of-order
 * repeat) of the same EMDAD step as another card within a few minutes is the same event seen twice
 * (for example the carrier webhook and the catch-up sync): it is dropped, and the kept card takes its
 * location when it has none. Applied cards are never dropped (staff contact attempts can repeat), and
 * the same step far apart in time stays (a real repeat staff should see).
 */
export function dropRepeatedSteps(events: UnifiedShipmentMovementEvent[]): UnifiedShipmentMovementEvent[] {
  const kept = events.map((e) => (e.recordedOnly ? null : { ...e }));
  const sameStep = (a: UnifiedShipmentMovementEvent, b: UnifiedShipmentMovementEvent) =>
    Boolean(a.labelKey) &&
    a.labelKey === b.labelKey &&
    (a.labelAr ?? '') === (b.labelAr ?? '') &&
    Math.abs(new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()) <= REPEATED_STEP_WINDOW_MS;
  events.forEach((e, i) => {
    if (!e.recordedOnly) return;
    // Prefer an applied twin (the card the client sees), else an earlier kept not-applied one.
    const twin =
      kept.find((k) => k && !k.recordedOnly && sameStep(k, e)) ?? kept.find((k) => k && sameStep(k, e));
    if (twin) {
      if (!twin.location && e.location) twin.location = e.location;
      return;
    }
    kept[i] = { ...e };
  });
  return kept.filter((e): e is UnifiedShipmentMovementEvent => e !== null);
}

/** D-145: the label keys of the "reached the delivery city" step (staff built-in and the Babel arrival). */
export const DELIVERY_CITY_LABEL_KEYS: ReadonlySet<string> = new Set(['arrived_delivery_city', 'babel_arrived_delivery_city']);

export function isDeliveryCityStep(labelKey: string | null | undefined): boolean {
  return DELIVERY_CITY_LABEL_KEYS.has((labelKey ?? '').trim());
}

/**
 * D-145 (owner 2026-12-18): whoever adds "reached the delivery city" (staff, or the carrier API), the
 * card names the delivery city. The city is the order's delivery city; an entry without a location
 * (every staff entry) also gets "district, city" as its location line. A carrier location is kept for
 * staff (clients never get it: they get `deliveryCity` only).
 */
export function withDeliveryCity(
  events: UnifiedShipmentMovementEvent[],
  order: { city?: string | null; district?: string | null },
): UnifiedShipmentMovementEvent[] {
  const city = (order.city ?? '').trim();
  if (!city) return events;
  const district = (order.district ?? '').trim();
  const place = district && district !== city ? `${district}, ${city}` : city;
  return events.map((e) =>
    isDeliveryCityStep(e.labelKey) ? { ...e, deliveryCity: city, location: e.location || place } : e,
  );
}

/**
 * P-010 (client 2026-12-20): a CARRIER "cancelled" after the parcel left us is a stopped return, never a
 * cancellation (Sila: 174 of 193 cancels came after the parcel left). "Left us" = an earlier journey step or
 * contact attempt (the system's "left the main warehouse" included). `labels` oldest first; our own
 * shipment cancellations (`carrier[i]` false) are never renamed.
 */
export function stoppedReturnLabels(
  labels: ReadonlyArray<MovementLabel>,
  carrier: ReadonlyArray<boolean>,
  keepCancel: ReadonlyArray<boolean> = [],
): MovementLabel[] {
  let leftUs = false;
  return labels.map((label, i) => {
    // A lost/damaged or unconfirmed cancel is not a return (staff decide it): it keeps its label
    // (`cancelKeepsItsLabel`).
    if (label.key === GENERIC_CANCELLED_KEY && carrier[i] && leftUs && !keepCancel[i]) {
      return CARRIER_STOPPED_RETURN_LABEL;
    }
    if (movementSequenceStage(label.key).kind !== 'free') leftUs = true;
    return label;
  });
}

const GENERIC_CANCELLED_KEY = 'generic_cancelled';

/**
 * D-141 (owner 2026-12-16), on the whole movement list (`events` newest first, as the panels show it):
 * 1. a Babel arrival is the departure centre before the shipment is on its way, the delivery city after;
 * 2. carrier events follow the journey rules like staff entries (movement-sequence.ts
 *    `journeyAcceptance`): one that repeats a step, goes back or follows a closing step is marked
 *    "not applied" (`notAppliedReason: 'out_of_order'`), so staff still see it and clients do not.
 * Events already recorded-only do not take part in the journey rules; P-010: they are still NAMED from the
 * whole history (a polled Joud cancel, a polled Babel arrival after a failed attempt), for staff.
 */
export function withArrivalStages(events: UnifiedShipmentMovementEvent[]): UnifiedShipmentMovementEvent[] {
  const oldestFirst = events.slice().reverse();
  // P-010: a carrier cancel after the parcel left us is a stopped return first; arrivals are named after it.
  const nameAll = (list: UnifiedShipmentMovementEvent[]) =>
    resolveArrivalLabels(
      stoppedReturnLabels(
        list.map((e) => ({ key: e.labelKey!, ar: e.labelAr ?? '', en: e.labelEn ?? '', generic: Boolean(e.labelGeneric) })),
        list.map((e) => e.source !== 'emdad'),
        list.map(
          (e) =>
            e.cancelKeepsLabel === true ||
            cancelKeepsItsLabel({ text: [e.originalDescription, e.title, e.notes].filter(Boolean).join(' ') }),
        ),
      ),
    );
  const applied = oldestFirst.filter((e) => !e.recordedOnly && e.labelKey);
  const resolved = nameAll(applied);
  const accepted = journeyAcceptance(resolved.map((l, i) => ({ key: l.key, carrier: applied[i].source !== 'emdad' })));
  const byEvent = new Map<UnifiedShipmentMovementEvent, { label: MovementLabel; ok: boolean }>(
    applied.map((e, i) => [e, { label: resolved[i], ok: accepted[i] }] as const),
  );
  // Not-applied events (shown to staff only) are named from the whole history; they never affect the
  // names or the journey of the applied ones.
  const labelled = oldestFirst.filter((e) => e.labelKey);
  const namedAll = nameAll(labelled);
  labelled.forEach((e, i) => {
    if (!byEvent.has(e)) byEvent.set(e, { label: namedAll[i], ok: true });
  });
  return events.map((e) => {
    const r = byEvent.get(e);
    if (!r) return e;
    let next = e;
    if (r.label.key !== e.labelKey) {
      const staffTitled = e.title === e.labelAr;
      next = { ...next, ...labelFields(r.label), ...(staffTitled ? { title: r.label.ar } : {}) };
    }
    if (!r.ok) next = { ...next, recordedOnly: true, notAppliedReason: 'out_of_order' };
    return next;
  });
}

/**
 * What a client may see of one event: the EMDAD label only. Never the raw carrier text, a staff
 * comment, a location (it can name a hub), a carrier code or a recorded-only entry (D-127.5).
 * D-154: with the reason of a failed contact or delivery, in our own words (movement-reason.ts).
 * `title` stays (it now holds the label) so the response shape is backward compatible.
 * D-185: `source` is not sent: a client is not told that a step came from somebody else than EMDAD.
 */
/** A step key without any carrier name: `babel_en_route` -> `en_route`, `generic_in_transit` -> `in_transit`. */
export function clientStyleKey(labelKey: string | null | undefined): string | null {
  const key = (labelKey ?? '').trim().replace(/^(babel|generic)_/, '');
  if (!key || /babel|fatih|sila|sena/i.test(key)) return null;
  return key;
}

export function toClientMovementEvent(event: UnifiedShipmentMovementEvent): UnifiedShipmentMovementEvent {
  const ar = event.labelAr || event.title;
  const reason =
    event.source === 'emdad'
      ? null
      : clientMovementReason({ labelKey: event.labelKey, text: event.originalDescription || event.title, notes: event.notes });
  return {
    timestamp: event.timestamp,
    title: ar,
    labelAr: ar,
    labelEn: event.labelEn || ar,
    // D-141: the internal step key is not sent (some keys carry the carrier's name, e.g. babel_en_route);
    // the client gets the same step without the carrier prefix, for its icon (owner 2026-12-16).
    styleKey: clientStyleKey(event.labelKey),
    color: event.color,
    location: null,
    notes: null,
    code: null,
    originalDescription: null,
    reasonAr: reason?.ar ?? null,
    reasonEn: reason?.en ?? null,
    // D-145: the delivery city of that step (the order's city, never the carrier's location text).
    deliveryCity: isDeliveryCityStep(event.labelKey) ? event.deliveryCity?.trim() || null : null,
    // D-145: a staff comment staff chose to share (the client service also removes phone numbers).
    comment: event.source === 'emdad' && event.commentForClient === true ? event.notes?.trim() || null : null,
  };
}
