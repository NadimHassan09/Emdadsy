import { OutboundOrderStatus } from '@prisma/client';

import { OUTBOUND_LEFT_STATUSES } from '../finance/eligibility/eligibility-rules';
import { classifyCarrierEvent } from '../shipping/carrier-event-classification';

/**
 * M1-07 (D-131, D-004, FIN-0035; REMAINING-WORK-AGREED.md section 8): the one place that decides what
 * may still be edited on an order, and what to tell the user when it may not. Pure functions over plain
 * facts, so the API, the detail page (`editRules`) and the tests all use the same rule.
 *
 *   - Details (address, recipient, notes, ...): until the order left the warehouse.
 *   - Products and quantities: before picking starts, and only while no COD record exists. Never after
 *     the order left the warehouse (the fee is fixed then, D-004).
 *   - These two are the client's rules. Staff edit everything in any status (D-151, `staffLineStage`).
 *   - Carrier change: only while the carrier does not have the parcel (D-016 pre-handover).
 */

export const MSG_LINES_PICKING_STARTED =
  'Products and quantities can no longer be changed: picking has started.';
export const MSG_LINES_LEFT_WAREHOUSE =
  'Products and quantities can no longer be changed: the order left the warehouse. Use the audited COD correction.';
export const MSG_LINES_COD_FIXED =
  'Products and quantities can no longer be changed: the COD record is already fixed. Use the audited COD correction.';
export const MSG_LINES_CANCELLED =
  'Products and quantities can no longer be changed: the order is cancelled.';
export const MSG_DETAILS_LEFT_WAREHOUSE =
  'This order already left the warehouse, so its address, recipient and notes can no longer be edited.';
export const MSG_DETAILS_CANCELLED = 'A cancelled order cannot be edited.';
export const MSG_CARRIER_AFTER_HANDOVER =
  'The carrier already has the parcel and cannot cancel it. Use the return flow.';
export const MSG_CARRIER_CANCELLED = 'A cancelled order has no carrier to change.';

/** OMS statuses after the order left the warehouse (out for delivery or later). */
export const OMS_LEFT_WAREHOUSE_STATUSES: ReadonlySet<string> = new Set([
  'out_for_delivery',
  'shipped',
  'failed_delivery',
  'delivered',
  'completed',
  'return_pending_receipt',
  'returned',
]);

const OMS_DEAD_STATUSES: ReadonlySet<string> = new Set(['cancelled', 'rejected']);

/** OMS statuses that mean picking has started (or the order is further on). */
const OMS_PICKING_OR_LATER_STATUSES: ReadonlySet<string> = new Set(['picking', 'packing', 'ready_to_ship']);

/** Outbound statuses before picking starts. */
const OUTBOUND_BEFORE_PICKING: ReadonlySet<string> = new Set([
  OutboundOrderStatus.draft,
  OutboundOrderStatus.pending_approval,
  OutboundOrderStatus.pending_stock,
  OutboundOrderStatus.confirmed,
  OutboundOrderStatus.allocated,
]);

export type EditFacts = {
  omsStatus: string;
  /** Status of the linked outbound order, null when none exists yet. */
  outboundStatus?: string | null;
  /** Outbound `picking_started_at`. */
  pickingStartedAt?: Date | string | null;
  /** Outbound `shipped_at` (written once when the goods first left the warehouse). */
  shippedAt?: Date | string | null;
  /** A COD record exists for the order. */
  hasCodRecord?: boolean;
};

export type EditBlock = {
  code: 'cancelled' | 'left_warehouse' | 'cod_fixed' | 'picking_started';
  message: string;
};

/** True once the order left the warehouse (the signal finance uses, plus the OMS status). */
export function orderLeftWarehouse(facts: EditFacts): boolean {
  if (OMS_LEFT_WAREHOUSE_STATUSES.has(facts.omsStatus)) return true;
  if (facts.shippedAt) return true;
  return OUTBOUND_LEFT_STATUSES.includes((facts.outboundStatus ?? '') as OutboundOrderStatus);
}

/** True once picking started for the order (or the order is further on). */
export function pickingHasStarted(facts: EditFacts): boolean {
  if (OMS_PICKING_OR_LATER_STATUSES.has(facts.omsStatus)) return true;
  if (facts.pickingStartedAt) return true;
  const outbound = facts.outboundStatus ?? null;
  return outbound != null && !OUTBOUND_BEFORE_PICKING.has(outbound);
}

/** Why address, recipient and notes can no longer be edited, or null when they can. */
export function detailsEditBlock(facts: EditFacts): EditBlock | null {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) return { code: 'cancelled', message: MSG_DETAILS_CANCELLED };
  if (orderLeftWarehouse(facts)) return { code: 'left_warehouse', message: MSG_DETAILS_LEFT_WAREHOUSE };
  return null;
}

/** Recipient name and phone: editable at any status except cancelled and rejected (D-133). */
export function contactEditBlock(facts: EditFacts): EditBlock | null {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) return { code: 'cancelled', message: MSG_DETAILS_CANCELLED };
  return null;
}

/** Why products and quantities can no longer be changed, or null when they can. */
export function lineEditBlock(facts: EditFacts): EditBlock | null {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) return { code: 'cancelled', message: MSG_LINES_CANCELLED };
  if (orderLeftWarehouse(facts)) return { code: 'left_warehouse', message: MSG_LINES_LEFT_WAREHOUSE };
  if (facts.hasCodRecord) return { code: 'cod_fixed', message: MSG_LINES_COD_FIXED };
  if (pickingHasStarted(facts)) return { code: 'picking_started', message: MSG_LINES_PICKING_STARTED };
  return null;
}

/** A pick task is running for the order (its reservations are being picked right now). */
export function pickingInProgress(facts: EditFacts): boolean {
  return facts.omsStatus === 'picking' || facts.outboundStatus === 'picking';
}

/**
 * D-151 (owner 2026-12-20): the owner, admins and warehouse staff edit every field of an order in any
 * status (only the client never changes). Nothing is blocked any more; the stage only says how the stock
 * follows a product change. Clients keep `detailsEditBlock` and `lineEditBlock`.
 *   - lines_only: no warehouse order yet, or the order is cancelled / rejected: no stock moves;
 *   - before_picking: the reservation is released and made again;
 *   - reserved: the pick is running or done, the units are still reserved: the reservation moves;
 *   - sent: the order left the warehouse: the difference moves real stock.
 */
export type StaffLineStage = 'lines_only' | 'before_picking' | 'reserved' | 'sent';

export function staffLineStage(facts: EditFacts & { hasOutbound: boolean; hasTakenStock?: boolean }): StaffLineStage {
  if (!facts.hasOutbound || OMS_DEAD_STATUSES.has(facts.omsStatus) || facts.outboundStatus === 'cancelled') return 'lines_only';
  const leftNow =
    OMS_LEFT_WAREHOUSE_STATUSES.has(facts.omsStatus) ||
    OUTBOUND_LEFT_STATUSES.includes((facts.outboundStatus ?? '') as OutboundOrderStatus);
  if (leftNow) return 'sent';
  // `shipped_at` is written once and stays when an order comes back to be prepared again.
  if (facts.shippedAt && facts.hasTakenStock) return 'sent';
  return pickingHasStarted(facts) ? 'reserved' : 'before_picking';
}

export type CarrierShipmentFacts = {
  providerCode?: string | null;
  lastTrackingStatus?: string | null;
  originalCarrierStatus?: string | null;
};

/** Normalized statuses that only exist once the carrier holds the parcel. */
const CARRIER_HAS_PARCEL_STATUSES: ReadonlySet<string> = new Set([
  'in_transit',
  'out_for_delivery',
  'delivered',
  'delivery_failed',
  'return_created',
  'returning_to_sender',
  'returned_to_sender',
  'returned',
]);

export type CarrierChangeDecision =
  | { allowed: true; requiresCancel: boolean }
  | { allowed: false; code: 'after_handover' | 'cancelled'; reason: string };

/**
 * Carrier change (M6 pre-handover rule, D-016). Allowed only while the carrier does not have the parcel:
 * the live shipment is then cancelled and unlinked first, so exactly one active shipment exists (FIN-0035).
 * Anything that says the carrier may have the parcel (or that we cannot tell) is refused: the return flow
 * applies. Unclear is never treated as allowed.
 */
export function carrierChangeDecision(
  facts: EditFacts,
  activeShipment: CarrierShipmentFacts | null,
): CarrierChangeDecision {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) {
    return { allowed: false, code: 'cancelled', reason: MSG_CARRIER_CANCELLED };
  }
  const refused = { allowed: false, code: 'after_handover', reason: MSG_CARRIER_AFTER_HANDOVER } as const;
  const left = orderLeftWarehouse(facts);
  if (left) return refused;
  if (!activeShipment) return { allowed: true, requiresCancel: false };

  const normalized = (activeShipment.lastTrackingStatus || '').trim().toLowerCase();
  if (CARRIER_HAS_PARCEL_STATUSES.has(normalized)) return refused;
  const raw = (activeShipment.originalCarrierStatus ?? activeShipment.lastTrackingStatus ?? '').trim();
  // The carrier has reported nothing yet: the shipment was only created, the parcel is still ours.
  if (!raw && !normalized) return { allowed: true, requiresCancel: true };
  const verdict = classifyCarrierEvent({
    providerCode: activeShipment.providerCode || '',
    rawStatus: raw,
    normalizedStatus: (normalized || 'unknown') as never,
    dispatched: left,
  });
  if (verdict.classification !== 'pre_handover') return refused;
  return { allowed: true, requiresCancel: true };
}

type ComparedLine = { productId: string; quantity: string; unitPrice: string | null; discount?: string | null };

/** Field names of an edit that really change the order (names only; never values: no personal data in logs). */
export function changedOrderFieldNames(
  existing: Record<string, unknown>,
  patch: Record<string, unknown>,
  lines?: {
    before: ComparedLine[];
    after: ComparedLine[] | null;
  },
): string[] {
  const norm = (v: unknown): string => {
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'object' && 'toString' in (v as object)) return String(v).trim();
    return String(v).trim();
  };
  const names: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || key === 'lines') continue;
    if (norm(value) !== norm(existing[key])) names.push(key);
  }
  if (lines?.after) {
    const key = (l: ComparedLine) =>
      `${l.productId}|${Number(l.quantity)}|${l.unitPrice == null ? '' : Number(l.unitPrice)}|${Number(l.discount ?? 0)}`;
    const a = lines.before.map(key).sort().join(';');
    const b = lines.after.map(key).sort().join(';');
    if (a !== b) names.push('lines');
  }
  return names;
}

/**
 * COD amount after an edit (D-131.2). The COD amount follows the lines total, unless it was typed in by
 * hand: then it is kept and the admin is warned (`codKeptManual`). Never reads or writes a COD record.
 */
export function resolveCodAmountAfterEdit(input: {
  paymentIsCod: boolean;
  linesChanged: boolean;
  /** The amount staff typed in this request (a typed amount always wins and marks the order manual). */
  typedAmount?: number | null;
  currentAmount: string | number | null;
  currentManual: boolean;
  linesTotal: string | number;
  /** Something else that re-derives the COD amount happened (payment method or shipping fee sent). */
  recalcRequested: boolean;
}): { amount: string | number | null | undefined; manual: boolean | undefined; keptManual: boolean } {
  if (!input.paymentIsCod) return { amount: undefined, manual: undefined, keptManual: false };
  if (input.typedAmount != null) {
    return { amount: input.typedAmount, manual: true, keptManual: false };
  }
  if (!input.linesChanged && !input.recalcRequested) {
    return { amount: undefined, manual: undefined, keptManual: false };
  }
  if (input.currentManual) {
    return { amount: undefined, manual: undefined, keptManual: input.linesChanged };
  }
  return { amount: input.linesTotal, manual: false, keptManual: false };
}
