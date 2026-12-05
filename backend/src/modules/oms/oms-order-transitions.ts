import { OmsOrderStatus } from '@prisma/client';

import { InvalidStateException } from '../../common/errors/domain-exceptions';

export type OmsTransitionActor = 'admin' | 'client' | 'system';

export type OmsTransitionAction =
  | 'client_create'
  | 'admin_create'
  | 'client_confirm'
  | 'admin_confirm'
  | 'admin_approve'
  | 'cancel'
  | 'cancel_revert'
  | 'reject'
  | 'wms_sync'
  | 'mark_delivered'
  | 'delivery_revert'
  | 'resume_shipping'
  | 'mark_returned';

/** Primary commercial statuses written by the new state machine (M1-01, D-127: no 'shipped', no 'failed_delivery'). */
export const OMS_PRIMARY_STATUSES: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
  OmsOrderStatus.processing,
  OmsOrderStatus.ready_to_ship,
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.delivered,
  OmsOrderStatus.cancelled,
  OmsOrderStatus.return_pending_receipt,
  OmsOrderStatus.returned,
]);

/** Statuses that block warehouse sync overwrites. */
export const OMS_TERMINAL_STATUSES: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.rejected,
  OmsOrderStatus.cancelled,
  OmsOrderStatus.completed,
  OmsOrderStatus.delivered,
  OmsOrderStatus.failed_delivery,
  OmsOrderStatus.return_pending_receipt,
  OmsOrderStatus.returned,
]);

/** Pre-fulfillment statuses (no outbound expected yet). */
export const OMS_PRE_FULFILLMENT: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
  OmsOrderStatus.pending_approval,
  OmsOrderStatus.draft,
]);

type TransitionKey = `${OmsOrderStatus}|${OmsTransitionAction}|${OmsTransitionActor}`;

/**
 * Explicit allow-list. Unknown combinations throw.
 * Legacy source statuses may appear only where needed for leftover historical rows.
 */
const ALLOWED: Partial<Record<TransitionKey, OmsOrderStatus>> = {
  // Client confirm
  [`${OmsOrderStatus.waiting_for_confirmation}|client_confirm|client`]:
    OmsOrderStatus.confirmed_waiting_for_admin_approval,

  // Admin and client confirm from waiting → confirmed_waiting_for_admin_approval
  [`${OmsOrderStatus.waiting_for_confirmation}|admin_confirm|admin`]:
    OmsOrderStatus.confirmed_waiting_for_admin_approval,

  // Admin approve
  [`${OmsOrderStatus.confirmed_waiting_for_admin_approval}|admin_approve|admin`]:
    OmsOrderStatus.processing,
  // Legacy leftover rows still on pending_approval
  [`${OmsOrderStatus.pending_approval}|admin_approve|admin`]:
    OmsOrderStatus.processing,

  // Cancel
  [`${OmsOrderStatus.waiting_for_confirmation}|cancel|client`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.waiting_for_confirmation}|cancel|admin`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.confirmed_waiting_for_admin_approval}|cancel|client`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.confirmed_waiting_for_admin_approval}|cancel|admin`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.pending_approval}|cancel|client`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.pending_approval}|cancel|admin`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.draft}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.processing}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.pending}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.ready_to_ship}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.allocated}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.picking}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.packing}|cancel|admin`]: OmsOrderStatus.cancelled,
  // Out for Delivery (raw shipped / out_for_delivery) — admin only
  [`${OmsOrderStatus.shipped}|cancel|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.out_for_delivery}|cancel|admin`]: OmsOrderStatus.cancelled,
  // FIN-0216 (P9 Q-29, D-094): staff may cancel a Delivered order until it is settled.
  [`${OmsOrderStatus.delivered}|cancel|admin`]: OmsOrderStatus.cancelled,

  // Reject (admin only, pre-fulfillment)
  [`${OmsOrderStatus.confirmed_waiting_for_admin_approval}|reject|admin`]:
    OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.pending_approval}|reject|admin`]: OmsOrderStatus.cancelled,
  [`${OmsOrderStatus.waiting_for_confirmation}|reject|admin`]:
    OmsOrderStatus.cancelled,

  // Delivery
  [`${OmsOrderStatus.shipped}|mark_delivered|admin`]: OmsOrderStatus.delivered,
  [`${OmsOrderStatus.out_for_delivery}|mark_delivered|admin`]:
    OmsOrderStatus.delivered,
  // Recover from failed delivery when carrier/admin confirms customer received package
  [`${OmsOrderStatus.failed_delivery}|mark_delivered|admin`]:
    OmsOrderStatus.delivered,
  [`${OmsOrderStatus.failed_delivery}|mark_delivered|system`]:
    OmsOrderStatus.delivered,

  // Delivery revert (dedicated action + reason required at call site). M1-01 (D-126 item 1, D-127):
  // dispatch and revert both land on Out for delivery; OMS 'shipped' is never written.
  [`${OmsOrderStatus.delivered}|delivery_revert|admin`]: OmsOrderStatus.out_for_delivery,

  // M1-01 (D-127): there is no transition INTO failed_delivery any more. A failed attempt is a
  // movement entry (recordMovementEntryInTx) and never changes the main status. The transitions OUT
  // of failed_delivery below stay for legacy rows the migration did not reach.

  // Resume shipping after failed_delivery (carrier recovered / re-attempt)
  [`${OmsOrderStatus.failed_delivery}|resume_shipping|admin`]:
    OmsOrderStatus.out_for_delivery,
  [`${OmsOrderStatus.failed_delivery}|resume_shipping|system`]:
    OmsOrderStatus.out_for_delivery,
  [`${OmsOrderStatus.return_pending_receipt}|resume_shipping|admin`]:
    OmsOrderStatus.out_for_delivery,
  [`${OmsOrderStatus.return_pending_receipt}|resume_shipping|system`]:
    OmsOrderStatus.out_for_delivery,
  [`${OmsOrderStatus.return_pending_receipt}|mark_delivered|admin`]:
    OmsOrderStatus.delivered,
  [`${OmsOrderStatus.return_pending_receipt}|mark_delivered|system`]:
    OmsOrderStatus.delivered,

  // Create a return request (warehouse has not received yet)
  [`${OmsOrderStatus.failed_delivery}|mark_returned|admin`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.failed_delivery}|mark_returned|system`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.delivered}|mark_returned|admin`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.delivered}|mark_returned|system`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.shipped}|mark_returned|system`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.out_for_delivery}|mark_returned|system`]:
    OmsOrderStatus.return_pending_receipt,
  // M1-01 (D-127): with Failed delivery gone, staff start the return straight from Out for delivery.
  [`${OmsOrderStatus.out_for_delivery}|mark_returned|admin`]:
    OmsOrderStatus.return_pending_receipt,
  [`${OmsOrderStatus.shipped}|mark_returned|admin`]:
    OmsOrderStatus.return_pending_receipt,

  // Physical warehouse confirmation
  [`${OmsOrderStatus.return_pending_receipt}|mark_returned|system`]:
    OmsOrderStatus.returned,
  [`${OmsOrderStatus.return_pending_receipt}|mark_returned|admin`]:
    OmsOrderStatus.returned,
};

export function assertOmsTransition(
  from: OmsOrderStatus,
  action: OmsTransitionAction,
  actor: OmsTransitionActor,
): OmsOrderStatus {
  const key = `${from}|${action}|${actor}` as TransitionKey;
  const next = ALLOWED[key];
  if (!next) {
    throw new InvalidStateException(
      `OMS transition not allowed: ${from} —[${action}/${actor}]→`,
    );
  }
  return next;
}

/**
 * M1-01 (D-127): OMS 'shipped' and 'failed_delivery' are no longer main statuses. A status read back
 * from a snapshot (cancel revert, partial return restore) that is still one of them lands on
 * Out for delivery. Every other status is returned unchanged.
 */
export function normalizeLegacyPostDispatchStatus(status: OmsOrderStatus): OmsOrderStatus {
  return status === OmsOrderStatus.shipped || status === OmsOrderStatus.failed_delivery
    ? OmsOrderStatus.out_for_delivery
    : status;
}

export function resolveOmsActorRole(role: string | undefined | null): OmsTransitionActor {
  if (role === 'client_admin' || role === 'client_staff') return 'client';
  return 'admin';
}

/** Only exit from cancelled. Next status is dynamic (pre-cancel snapshot). */
export function assertOmsCancelRevert(
  from: OmsOrderStatus,
  actor: OmsTransitionActor,
): void {
  if (from !== OmsOrderStatus.cancelled) {
    throw new InvalidStateException(
      `OMS transition not allowed: ${from} —[cancel_revert/${actor}]→`,
    );
  }
}
