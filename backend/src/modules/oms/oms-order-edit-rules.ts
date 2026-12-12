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
  /** D-133 (a): an active carrier shipment (not own-driver) exists for the order. */
  hasCarrierShipment?: boolean;
};

export type EditBlock = {
  code: 'cancelled' | 'left_warehouse' | 'cod_fixed' | 'picking_started' | 'picking_in_progress' | 'carrier_shipment';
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

export const MSG_LINES_PICKING_IN_PROGRESS =
  'Products and quantities cannot be changed while picking is in progress. Finish the pick, then edit the order.';
export const MSG_LINES_CARRIER_SHIPMENT =
  'Products and quantities can no longer be changed: the shipment was already sent to the carrier. Cancel the carrier shipment first.';

/** A pick task is running for the order (its reservations are being picked right now). */
export function pickingInProgress(facts: EditFacts): boolean {
  return facts.omsStatus === 'picking' || facts.outboundStatus === 'picking';
}

/**
 * Owner 2026-12-11 (bulk shipping full edit): warehouse staff and admins may change products and
 * quantities until the shipment is sent to a carrier or the order left the warehouse, also after
 * picking (the picked stock is still reserved; the change moves the reservation, see
 * picked-line-edit.plan.ts). Not during a running pick, and never once the COD record is fixed.
 * Clients keep `lineEditBlock`.
 */
export function staffLineEditBlock(facts: EditFacts): EditBlock | null {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) return { code: 'cancelled', message: MSG_LINES_CANCELLED };
  if (orderLeftWarehouse(facts)) return { code: 'left_warehouse', message: MSG_LINES_LEFT_WAREHOUSE };
  if (facts.hasCodRecord) return { code: 'cod_fixed', message: MSG_LINES_COD_FIXED };
  if (facts.hasCarrierShipment) return { code: 'carrier_shipment', message: MSG_LINES_CARRIER_SHIPMENT };
  if (pickingInProgress(facts)) return { code: 'picking_in_progress', message: MSG_LINES_PICKING_IN_PROGRESS };
  return null;
}

/** Why the COD amount can no longer be typed on the order, or null when it can. */
export function codAmountEditBlock(facts: EditFacts): EditBlock | null {
  if (OMS_DEAD_STATUSES.has(facts.omsStatus)) {
    return { code: 'cancelled', message: 'The COD amount can no longer be changed: the order is cancelled.' };
  }
  if (orderLeftWarehouse(facts)) {
    return {
      code: 'left_warehouse',
      message: 'The COD amount can no longer be changed here: the order left the warehouse. Use the audited COD correction.',
    };
  }
  if (facts.hasCodRecord) {
    return {
      code: 'cod_fixed',
      message: 'The COD amount can no longer be changed here: the COD record is already fixed. Use the audited COD correction.',
    };
  }
  // D-133 (a): staff type the COD by hand only before the carrier shipment exists.
  if (facts.hasCarrierShipment) {
    return { code: 'carrier_shipment', message: MSG_COD_CARRIER_SHIPMENT };
  }
  return null;
}

export const MSG_COD_CARRIER_SHIPMENT =
  'The COD amount can no longer be typed here: the carrier shipment already exists. Use the audited COD correction.';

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

/** Field names of an edit that really change the order (names only; never values: no personal data in logs). */
export function changedOrderFieldNames(
  existing: Record<string, unknown>,
  patch: Record<string, unknown>,
  lines?: {
    before: Array<{ productId: string; quantity: string; unitPrice: string | null }>;
    after: Array<{ productId: string; quantity: string; unitPrice: string | null }> | null;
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
    const key = (l: { productId: string; quantity: string; unitPrice: string | null }) =>
      `${l.productId}|${Number(l.quantity)}|${l.unitPrice == null ? '' : Number(l.unitPrice)}`;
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
