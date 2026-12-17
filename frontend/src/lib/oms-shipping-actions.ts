/**
 * Client 2026-12-16 — bulk shipping. Which shipping action each order gets, decided the way the
 * server decides it (backend outbound-admin-stages.ts), so a button is never offered that the server
 * will refuse:
 * - the warehouse order is on the shipment step (waiting_for_shipping_method / _details):
 *   send the shipment, then "Confirm shipping complete";
 * - the warehouse order is ready_to_ship (shipping confirmed): "Complete dispatch" only.
 * The order's own "Ready to ship" covers both steps, so it cannot pick the action by itself; the
 * stage badge and filter keep grouping both steps as before.
 */

export type ShippingStep = 'shipping' | 'dispatch';

type StepSource = { status: string; linkedOutboundOrder?: { status?: string | null } | null };

const NEVER_SHIPPED = new Set(['cancelled', 'rejected']);

export function shippingStep(order: StepSource): ShippingStep | null {
  if (NEVER_SHIPPED.has(order.status)) return null;
  const outbound = order.linkedOutboundOrder?.status;
  if (outbound === 'waiting_for_shipping_method' || outbound === 'waiting_for_shipping_details') return 'shipping';
  if (outbound === 'ready_to_ship') return 'dispatch';
  return null;
}

export function canCompleteDispatch(order: StepSource): boolean {
  return shippingStep(order) === 'dispatch';
}

type RowActionSource = StepSource & {
  trackingNumber?: string | null;
  linkedOutboundOrder?: { status?: string | null; trackingNumber?: string | null; hasCarrierShipment?: boolean | null } | null;
};

/**
 * The one shipping action an order's row menu offers, the same rule as the bulk bar (staging check
 * 2026-12-17: the list's row menu offered nothing for a Ready-to-ship order on the shipment step).
 * On the shipment step: "Confirm shipping complete" once a shipment was sent, else "Complete
 * shipping details"; once the warehouse order is ready_to_ship: "Complete dispatch".
 */
export function rowShippingAction(order: RowActionSource): 'confirmShipping' | 'shippingDetails' | 'dispatch' | null {
  const step = shippingStep(order);
  if (step === 'dispatch') return 'dispatch';
  if (step !== 'shipping') return null;
  const sent = Boolean(
    order.trackingNumber?.trim() ||
      order.linkedOutboundOrder?.trackingNumber?.trim() ||
      order.linkedOutboundOrder?.hasCarrierShipment,
  );
  return sent ? 'confirmShipping' : 'shippingDetails';
}

/**
 * Manual shipping in the bulk window. Under "Auto" or "Manual" it is always offered. Under one
 * carrier it is offered only when that carrier has nothing for the order (no rate, or an incomplete
 * address); while its rates are not known yet (`carrierOptions` null) it is not.
 */
export function manualShippingOffered(companyFilter: string, carrierOptions: number | null): boolean {
  const filter = companyFilter.trim().toLowerCase();
  if (filter === '' || filter === 'auto' || filter === 'manual') return true;
  return carrierOptions === 0;
}

/** Orders sent (or sent and confirmed) in the bulk window, in its order: the waybills to print. */
export function sentOrderIds(rows: ReadonlyArray<{ orderId: string; status: string }>): string[] {
  return rows.filter((row) => row.status === 'success' || row.status === 'completed').map((row) => row.orderId);
}

export type WaybillReadiness = {
  orderId: string;
  orderNumber: string;
  printable: boolean;
  reason: 'not_ready_to_ship' | 'awaiting_carrier_tracking' | null;
};

/**
 * What the waybill dialog offers now: the ready waybills not downloaded yet (so a second press after
 * Sila's numbers arrive prints only the rest, never the same waybill twice), the ones still waiting
 * for the carrier's tracking number, and any that cannot print at all.
 */
export function waybillDialogPlan(items: readonly WaybillReadiness[], downloaded: ReadonlySet<string>) {
  const ready = items.filter((item) => item.printable).map((item) => item.orderId);
  const waiting = items.filter((item) => !item.printable && item.reason === 'awaiting_carrier_tracking');
  const notReady = items.filter((item) => !item.printable && item.reason !== 'awaiting_carrier_tracking');
  const toDownload = ready.filter((id) => !downloaded.has(id));
  return {
    ready,
    waiting,
    notReady,
    toDownload,
    allDownloaded: ready.length > 0 && toDownload.length === 0 && waiting.length === 0,
  };
}

const ARABIC = /[؀-ۿ]/;

/** The server writes some messages as "English / Arabic"; show only the screen's language. */
export function serverMessageIn(message: string, isArabic: boolean): string {
  const at = message.lastIndexOf(' / ');
  if (at < 0) return message;
  const en = message.slice(0, at).trim();
  const ar = message.slice(at + 3).trim();
  if (!ARABIC.test(ar) || ARABIC.test(en)) return message;
  return isArabic ? ar : en;
}
