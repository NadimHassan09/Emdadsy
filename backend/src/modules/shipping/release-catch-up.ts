import { BABEL_KNOWN_CODES, babelEventStatus } from './providers/babel-express/babel-express.adapter';
import type { NormalizedTrackingStatus } from './shipping-provider.interface';
import { BABEL_EXPRESS_CODE } from './shipping.constants';

/**
 * Post-release carrier catch-up (2026-12-12): the pure rules.
 *
 * While production is closed for a release, Nginx answers carrier webhooks with 503 and a carrier may
 * not retry. The poll keeps storing the carrier's status (store-only, M1-01b), so after `open` an order
 * can be behind its carrier. These rules decide, from the stored poll and the order as it is now,
 * whether staff may apply the carrier's status through the webhook path.
 */

export const NORMALIZED_TRACKING_STATUSES: readonly NormalizedTrackingStatus[] = [
  'in_transit',
  'out_for_delivery',
  'delivered',
  'delivery_failed',
  'return_created',
  'returning_to_sender',
  'returned_to_sender',
  'returned',
  'cancelled',
  'unknown',
];

/**
 * The carrier status of a stored poll row, read with the shared carrier mapping.
 * Babel: a known event code is read with `babelEventStatus` (the webhook's meaning), so a row stored
 * as delivered from Babel's `isDelivered` flag (set on every CLOSED shipment, returns too) is never
 * taken as delivered. Without a known code the Arabic text fallback the poll used stands.
 * Other carriers: the status their adapter mapped at poll time (the same mapper the webhook uses).
 */
export function catchUpCarrierStatus(
  providerCode: string | null | undefined,
  storedNormalized: string | null | undefined,
  originalCarrierStatus: string | null | undefined,
): NormalizedTrackingStatus {
  const stored = NORMALIZED_TRACKING_STATUSES.includes(storedNormalized as NormalizedTrackingStatus)
    ? (storedNormalized as NormalizedTrackingStatus)
    : 'unknown';
  if ((providerCode ?? '').trim().toUpperCase() !== BABEL_EXPRESS_CODE) return stored;

  const code = (originalCarrierStatus ?? '').trim();
  if (!BABEL_KNOWN_CODES.has(code)) return stored;
  if (code === 'Created') return 'in_transit';
  // The poll has no followupType: the poll read the follow-up text; keep only a return it found.
  if (code === 'CreatedFollowupShipment') return stored === 'return_created' ? 'return_created' : 'unknown';
  return babelEventStatus(code).normalizedStatus;
}

export type CatchUpOrderState = {
  orderStatus: string;
  outboundStatus: string | null;
  /** FIN-0209: carrier updates stopped for this order. */
  carrierUpdatesDisabled: boolean;
  /** FIN-0220: the carrier's "Webhook updates" switch. */
  carrierWebhooksEnabled: boolean;
  codRecordStatus: string | null;
  codStatus: string | null;
};

export type CatchUpBlockReason =
  | 'not_left_warehouse'
  | 'order_returned'
  | 'order_cancelled'
  | 'order_delivered'
  | 'updates_stopped'
  | 'carrier_switch_off'
  | 'cod_paid_out';

export type CatchUpTarget = 'out_for_delivery' | 'delivered' | 'return';

export type CatchUpDecision =
  | { kind: 'apply'; target: CatchUpTarget }
  | { kind: 'blocked'; reason: CatchUpBlockReason }
  | { kind: 'none' };

/** Same set as the tracking service's "left the warehouse" check (isPreOfd). */
const LEFT_WAREHOUSE = new Set([
  'shipped',
  'out_for_delivery',
  'failed_delivery',
  'return_pending_receipt',
  'delivered',
  'returned',
]);
const ON_THE_WAY = new Set(['shipped', 'out_for_delivery', 'failed_delivery']);
const RETURN_STATUSES = new Set<NormalizedTrackingStatus>([
  'return_created',
  'returning_to_sender',
  'returned_to_sender',
  'returned',
]);
const COD_RECORD_PAID = new Set(['paid_out', 'settled']);
const ORDER_COD_PAID = new Set(['remitted', 'settled']);

export function catchUpTargetOf(status: NormalizedTrackingStatus): CatchUpTarget | null {
  if (status === 'out_for_delivery') return 'out_for_delivery';
  if (status === 'delivered') return 'delivered';
  if (RETURN_STATUSES.has(status)) return 'return';
  // in_transit, unknown, delivery_failed (a movement entry, M1-01) and a carrier cancel (FIN-0201)
  // never move an order.
  return null;
}

/**
 * apply: the webhook path would move the order and nothing makes that unsafe.
 * blocked: the order is behind the carrier but staff must decide by hand (shown with the reason).
 * none: the order already reached it, or the status never moves an order.
 */
export function decideCatchUp(order: CatchUpOrderState, carrierStatus: NormalizedTrackingStatus): CatchUpDecision {
  const target = catchUpTargetOf(carrierStatus);
  if (!target) return { kind: 'none' };
  const s = order.orderStatus;

  const codPaid =
    COD_RECORD_PAID.has(order.codRecordStatus ?? '') || ORDER_COD_PAID.has(order.codStatus ?? '');

  let base: CatchUpDecision;
  if (!LEFT_WAREHOUSE.has(s) && !LEFT_WAREHOUSE.has(order.outboundStatus ?? '') && s !== 'cancelled') {
    // Before handover the webhook path only records (or unlocks shipping): never caught up here.
    base = { kind: 'blocked', reason: 'not_left_warehouse' };
  } else if (target === 'out_for_delivery') {
    base = s === 'shipped' || s === 'failed_delivery' ? { kind: 'apply', target } : { kind: 'none' };
  } else if (target === 'delivered') {
    if (ON_THE_WAY.has(s)) base = { kind: 'apply', target };
    else if (s === 'returned' || s === 'return_pending_receipt') base = { kind: 'blocked', reason: 'order_returned' };
    else if (s === 'cancelled') base = { kind: 'blocked', reason: 'order_cancelled' };
    else base = { kind: 'none' };
  } else {
    if (ON_THE_WAY.has(s)) base = { kind: 'apply', target };
    else if (s === 'delivered') base = { kind: 'blocked', reason: 'order_delivered' };
    else if (s === 'cancelled') base = { kind: 'blocked', reason: 'order_cancelled' };
    else base = { kind: 'none' };
  }

  if (base.kind === 'none') return base;
  // Paid-out or settled COD is the first thing staff must know, whatever else blocks it.
  if (codPaid && (base.kind === 'apply' || base.reason === 'order_delivered')) {
    return { kind: 'blocked', reason: 'cod_paid_out' };
  }
  if (base.kind === 'blocked') return base;
  if (order.carrierUpdatesDisabled) return { kind: 'blocked', reason: 'updates_stopped' };
  if (!order.carrierWebhooksEnabled) return { kind: 'blocked', reason: 'carrier_switch_off' };
  return base;
}

/** Plain-language reason shown to staff (the admin page translates it by `reason`). */
export const CATCH_UP_BLOCK_MESSAGE: Record<CatchUpBlockReason, string> = {
  not_left_warehouse: 'The order has not left the warehouse; a webhook would only record this. Check it by hand.',
  order_returned: 'The carrier says delivered but the order is returned or waiting for its return. Decide by hand.',
  order_cancelled: 'The order is cancelled. Nothing is applied to a cancelled order.',
  order_delivered: 'The order is delivered and the carrier now reports a return. Decide by hand.',
  updates_stopped: 'Carrier updates are stopped for this order.',
  carrier_switch_off: "Webhook updates are switched off for this carrier.",
  cod_paid_out: 'The COD of this order is already paid out or settled. Nothing is applied; handle it by hand.',
};
