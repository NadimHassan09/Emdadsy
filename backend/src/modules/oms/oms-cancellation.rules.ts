/**
 * Milestone 7 (cancellation and revert): pure rules, no database. D-090 .. D-096.
 */
import { BadRequestException } from '@nestjs/common';
import { OmsOrderStatus, OutboundOrderStatus } from '@prisma/client';

/** D-090: a staff reason has at least this many characters after trimming. */
export const CANCEL_REASON_MIN = 3;

export const CANCEL_REASON_REQUIRED_MESSAGE =
  'A cancellation reason is required (at least 3 characters). / سبب الإلغاء مطلوب (3 أحرف على الأقل).';
export const REVERT_REASON_REQUIRED_MESSAGE =
  'A reason is required to revert the cancellation (at least 3 characters). / سبب التراجع عن الإلغاء مطلوب.';

/** Reason of an order cancelled before Milestone 7 (FIN-0183). */
export const REASON_NOT_RECORDED = 'Reason not recorded';

/** COD invalidation reason of a cancel (D-094); the delivery-revert reason stays different (D-002). */
export const COD_CANCEL_REASON = 'Order cancelled';

export type CancelActorKind = 'staff' | 'client' | 'system';
export type CancelSource =
  | 'cancel'
  | 'bulk_cancel'
  | 'reject'
  | 'outbound_cancel'
  | 'client_cancel'
  | 'client_bulk_cancel';
export type StockState = 'none' | 'restored' | 'awaiting_return';

/**
 * FIN-0181 / FIN-0187: staff must give a reason; a client may give one (never required).
 * Returns the trimmed reason or null.
 */
export function normalizeCancelReason(raw: unknown, required: boolean, message = CANCEL_REASON_REQUIRED_MESSAGE): string | null {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason.length >= CANCEL_REASON_MIN) return reason.slice(0, 1000);
  if (required) throw new BadRequestException(message);
  return reason.length ? reason : null;
}

/** FIN-0182: the system reason written when an outbound cancel cancels its OMS order. */
export function outboundCancelReason(outboundOrderNumber: string, actorName: string | null): string {
  return `Outbound order ${outboundOrderNumber} was cancelled by ${actorName || 'a user'}.`;
}

/** D-015 / FIN-0187: statuses from which a client may cancel (single and bulk). */
export const CLIENT_CANCELLABLE: readonly OmsOrderStatus[] = [
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
  OmsOrderStatus.pending_approval,
];

/** D-015 / FIN-0192: statuses a client undo may restore. */
export const CLIENT_UNDO_TARGETS: readonly OmsOrderStatus[] = [
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
];

/** FIN-0192: a client may undo only a cancel made by its own company, back to a pre-approval stage. */
export function clientMayUndo(params: {
  record: { actorKind: string; companyId: string } | null;
  clientCompanyId: string;
  restoreTo: OmsOrderStatus;
}): { ok: true } | { ok: false; reason: string } {
  if (!params.record || params.record.actorKind !== 'client' || params.record.companyId !== params.clientCompanyId) {
    return { ok: false, reason: 'This order was cancelled by the warehouse team. Only they can restore it.' };
  }
  const target =
    params.restoreTo === OmsOrderStatus.pending_approval ? OmsOrderStatus.confirmed_waiting_for_admin_approval : params.restoreTo;
  if (!CLIENT_UNDO_TARGETS.includes(target)) {
    return {
      ok: false,
      reason: 'Client can only undo cancel for orders that were still waiting for confirmation or admin approval.',
    };
  }
  return { ok: true };
}

export type PickRow = { productId: string; lotId: string | null; locationId: string; quantity: string };

/**
 * FIN-0193: what left the warehouse and has not come back, per product, lot and location:
 * `outbound_pick` minus `return_receive` movements of this outbound order.
 */
export function netTakenRows(
  rows: Array<{ movementType: string; productId: string; lotId: string | null; fromLocationId: string | null; toLocationId: string | null; quantity: { toString(): string } | number | string }>,
): PickRow[] {
  const net = new Map<string, { productId: string; lotId: string | null; locationId: string; qty: number }>();
  for (const r of rows) {
    const out = r.movementType === 'outbound_pick';
    const back = r.movementType === 'return_receive';
    if (!out && !back) continue;
    const loc = out ? r.fromLocationId : r.toLocationId;
    if (!loc) continue;
    const key = `${r.productId}|${r.lotId ?? ''}|${loc}`;
    const cur = net.get(key) ?? { productId: r.productId, lotId: r.lotId, locationId: loc, qty: 0 };
    const q = Number(r.quantity.toString());
    cur.qty += out ? q : -q;
    net.set(key, cur);
  }
  return [...net.values()]
    .filter((x) => x.qty > 1e-9)
    .map((x) => ({ productId: x.productId, lotId: x.lotId, locationId: x.locationId, quantity: String(Number(x.qty.toFixed(4))) }));
}

/** D-091: where stock goes on cancel. */
export function stockStateOnCancel(params: {
  taken: number;
  delivered: boolean;
  liveShipment: boolean;
  unusableLocations: number;
}): StockState {
  if (params.taken === 0) return 'none';
  if (params.delivered || params.liveShipment || params.unusableLocations > 0) return 'awaiting_return';
  return 'restored';
}

/** FIN-0194 / D-096: the dispatch idempotency key gets the dispatch attempt after a cancel restored stock. */
export function dispatchKeyForAttempt(baseKey: string, attempt: number): string {
  return attempt > 0 ? `${baseKey}:attempt:${attempt}` : baseKey;
}

/** D-095: things that block a revert, given what is known now versus the cancellation record. */
export type RevertBlocker = { code: string; message: string };

export function revertBlockers(params: {
  outboundStatusNow: OutboundOrderStatus | null;
  outboundExpectedCancelled: boolean;
  codStatusNow: string | null;
  codInvalidatedByCancel: boolean;
  codInvalidationReasonNow: string | null;
  stockShortRows: Array<{ productId: string; locationId: string; needed: string; available: string }>;
  shipmentLostMeanwhile: boolean;
}): RevertBlocker[] {
  const out: RevertBlocker[] = [];
  if (params.outboundExpectedCancelled && params.outboundStatusNow && params.outboundStatusNow !== OutboundOrderStatus.cancelled) {
    out.push({
      code: 'OUTBOUND_CHANGED',
      message: `The outbound order changed since the cancel (now ${params.outboundStatusNow}).`,
    });
  }
  if (params.codInvalidatedByCancel && (params.codStatusNow !== 'invalidated' || params.codInvalidationReasonNow !== COD_CANCEL_REASON)) {
    out.push({ code: 'COD_CHANGED', message: `The COD changed since the cancel (now ${params.codStatusNow ?? 'missing'}).` });
  }
  for (const r of params.stockShortRows) {
    out.push({
      code: 'STOCK_NOT_AVAILABLE',
      message: `Not enough stock to take back at a location: needed ${r.needed}, available ${r.available}.`,
    });
  }
  if (params.shipmentLostMeanwhile) {
    out.push({
      code: 'SHIPMENT_CHANGED',
      message: 'The carrier shipment was cancelled or failed since the cancel. Create a new shipment instead.',
    });
  }
  return out;
}
