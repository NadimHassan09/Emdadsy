import { scrubInternalKeys } from '../client-portal/shared/client-payload-scrub';
import { RealtimeEvents, type RealtimeEventName } from './realtime.events';

/**
 * Privacy: live events about the staff's own work. They carry who did it (name, email, IP address), or what staff
 * wrote for themselves, so client sockets never get them. The client portal does not use them: it refreshes on
 * `system.version`, which carries no data.
 */
export const STAFF_ONLY_EVENTS: ReadonlySet<RealtimeEventName> = new Set<RealtimeEventName>([
  RealtimeEvents.AUDIT_LOG_CREATED,
  RealtimeEvents.TASK_UPDATED,
  RealtimeEvents.CYCLE_COUNT_CREATED,
  RealtimeEvents.CYCLE_COUNT_UPDATED,
  RealtimeEvents.CYCLE_COUNT_COMPLETED,
  RealtimeEvents.ADJUSTMENT_CREATED,
  RealtimeEvents.ADJUSTMENT_APPROVED,
  RealtimeEvents.TRANSFER_CREATED,
  RealtimeEvents.TRANSFER_COMPLETED,
]);

/** Admin + shared order list-row payloads for incremental WS cache patches. */

/**
 * The same live message for the client portal's sockets. Owner rule: the client never learns of the carrier.
 * Carrier fields go, notes are left out (the page reads them from the API, where they are made safe), and an event
 * named after the carrier becomes a shipment event. Missing keys keep the value the page already has.
 * What the inspector wrote on a return line is staff-only and goes too.
 */
export function clientLiveMessage(message: Record<string, unknown>): Record<string, unknown> {
  const withoutNotes = (row: unknown): unknown => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
    const { notes: _notes, trackingNumber: _number, inspectionNotes: _inspection, ...rest } = row as Record<string, unknown>;
    if (Array.isArray(rest.lines)) rest.lines = rest.lines.map(withoutNotes);
    return rest;
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(scrubInternalKeys(message))) out[key] = withoutNotes(value);
  if (typeof out.event === 'string') out.event = out.event.replace(/^carrier\./, 'shipment.');
  return out;
}

export function adminInboundListItem(order: {
  id: string;
  companyId: string;
  orderNumber: string;
  status: string;
  expectedArrivalDate: Date;
  createdAt: Date;
  notes?: string | null;
  confirmedAt?: Date | null;
  completedAt?: Date | null;
  cancelledAt?: Date | null;
  company?: { id: string; name: string };
  lines?: unknown[];
  _count?: { lines: number };
}): Record<string, unknown> {
  const lineCount =
    order._count?.lines ?? (Array.isArray(order.lines) ? order.lines.length : 0);
  return {
    id: order.id,
    companyId: order.companyId,
    orderNumber: order.orderNumber,
    status: order.status,
    expectedArrivalDate:
      order.expectedArrivalDate instanceof Date
        ? order.expectedArrivalDate.toISOString().slice(0, 10)
        : String(order.expectedArrivalDate).slice(0, 10),
    createdAt:
      order.createdAt instanceof Date ? order.createdAt.toISOString() : String(order.createdAt),
    notes: order.notes ?? null,
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    company: order.company,
    lines: order.lines,
    _count: { lines: lineCount },
  };
}

export function adminOutboundListItem(order: {
  id: string;
  companyId: string;
  orderNumber: string;
  status: string;
  destinationAddress?: string;
  requiredShipDate: Date;
  createdAt: Date;
  carrier?: string | null;
  trackingNumber?: string | null;
  notes?: string | null;
  requiresPacking?: boolean;
  confirmedAt?: Date | null;
  shippedAt?: Date | null;
  cancelledAt?: Date | null;
  company?: { id: string; name: string };
  lines?: unknown[];
  _count?: { lines: number };
}): Record<string, unknown> {
  const lineCount =
    order._count?.lines ?? (Array.isArray(order.lines) ? order.lines.length : 0);
  return {
    id: order.id,
    companyId: order.companyId,
    orderNumber: order.orderNumber,
    status: order.status,
    destinationAddress: order.destinationAddress ?? '',
    requiredShipDate:
      order.requiredShipDate instanceof Date
        ? order.requiredShipDate.toISOString().slice(0, 10)
        : String(order.requiredShipDate).slice(0, 10),
    createdAt:
      order.createdAt instanceof Date ? order.createdAt.toISOString() : String(order.createdAt),
    carrier: order.carrier ?? null,
    trackingNumber: order.trackingNumber ?? null,
    notes: order.notes ?? null,
    requiresPacking: order.requiresPacking ?? true,
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    shippedAt: order.shippedAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    company: order.company,
    lines: order.lines,
    _count: { lines: lineCount },
  };
}
