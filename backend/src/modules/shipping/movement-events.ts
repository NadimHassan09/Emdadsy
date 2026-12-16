import { REMOVED_MOVEMENT_ROW_STATUS } from './movement-entries';
import type { Prisma } from '@prisma/client';

import type { UnifiedShipmentMovementEvent } from './shipping-provider.interface';
import { journeyAcceptance } from './movement-sequence';
import {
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
  /** D-141: the name of the staff account that added a staff entry (admin only; never sent to clients). */
  actorName?: string | null;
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
    removable: staffEntry,
    // D-141: who added a staff entry (shown to admins as "by <name>"); null for carrier and system rows.
    actorName: staffEntry && row.sourceType !== 'system' ? row.actorName ?? null : null,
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
  return withArrivalStages(merged).filter((e) => e.labelKey !== UNKNOWN_MOVEMENT_LABEL.key);
}

/**
 * D-141 (owner 2026-12-16), on the whole movement list (`events` newest first, as the panels show it):
 * 1. a Babel arrival is the departure centre before the shipment is on its way, the delivery city after;
 * 2. carrier events follow the journey rules like staff entries (movement-sequence.ts
 *    `journeyAcceptance`): one that repeats a step, goes back or follows a closing step is marked
 *    "not applied" (`notAppliedReason: 'out_of_order'`), so staff still see it and clients do not.
 * Events already recorded-only do not take part.
 */
export function withArrivalStages(events: UnifiedShipmentMovementEvent[]): UnifiedShipmentMovementEvent[] {
  const oldestFirst = events.slice().reverse();
  const applied = oldestFirst.filter((e) => !e.recordedOnly && e.labelKey);
  const resolved = resolveArrivalLabels(
    applied.map((e) => ({ key: e.labelKey!, ar: e.labelAr ?? '', en: e.labelEn ?? '', generic: Boolean(e.labelGeneric) })),
  );
  const accepted = journeyAcceptance(resolved.map((l, i) => ({ key: l.key, carrier: applied[i].source !== 'emdad' })));
  const byEvent = new Map(applied.map((e, i) => [e, { label: resolved[i], ok: accepted[i] }] as const));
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
 * `title` stays (it now holds the label) so the response shape is backward compatible.
 */
/** A step key without any carrier name: `babel_en_route` -> `en_route`, `generic_in_transit` -> `in_transit`. */
export function clientStyleKey(labelKey: string | null | undefined): string | null {
  const key = (labelKey ?? '').trim().replace(/^(babel|generic)_/, '');
  if (!key || /babel|fatih|sila|sena/i.test(key)) return null;
  return key;
}

export function toClientMovementEvent(event: UnifiedShipmentMovementEvent): UnifiedShipmentMovementEvent {
  const ar = event.labelAr || event.title;
  return {
    timestamp: event.timestamp,
    title: ar,
    labelAr: ar,
    labelEn: event.labelEn || ar,
    // D-141: the internal step key is not sent (some keys carry the carrier's name, e.g. babel_en_route);
    // the client gets the same step without the carrier prefix, for its icon (owner 2026-12-16).
    styleKey: clientStyleKey(event.labelKey),
    color: event.color,
    source: event.source,
    location: null,
    notes: null,
    code: null,
    originalDescription: null,
  };
}
