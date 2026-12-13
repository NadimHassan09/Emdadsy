import { BABEL_EXPRESS_CODE, SENA_EXPRESS_CODE, SILA_SY_CODE } from '../shipping/shipping.constants';
import { isAwbPendingReassignment, pickActiveCarrierShipment } from '../shipping/shipping-lifecycle.util';
import { extractSilaCarrierAwb, isSilaPlatformIdentifier } from '../shipping/providers/sila-sy/sila-identifiers';

/**
 * M2-07 — the one waybill rule (owner's answer): a carrier waybill exists only from Ready to Ship
 * onward and must carry the CURRENT carrier's tracking number. Owner 2026-12-13: a MANUAL order's
 * waybill prints from Processing (picking / packing), as it did before the 12 Dec release. Used by the single PDF, the bulk / batch PDF, the screen preview and the order
 * list (each list row carries the answer), so no screen can disagree with the PDF.
 */
export const WAYBILL_READY_STATUSES = new Set([
  'ready_to_ship',
  'shipped',
  'out_for_delivery',
  'delivered',
  'completed',
  'failed_delivery',
  'return_pending_receipt',
  'returned',
]);

/** The warehouse is preparing the order: a manual order's waybill prints from here (owner 2026-12-13). */
export const MANUAL_WAYBILL_EARLY_STATUSES = new Set(['processing', 'allocated', 'picking', 'packing']);

/** These end the order without shipping it; they win over the warehouse order's status. */
const NEVER_SHIPPED = new Set(['cancelled', 'rejected']);

export type WaybillSkipReason = 'not_ready_to_ship' | 'awaiting_carrier_tracking';
export type WaybillEligibility = { printable: boolean; reason: WaybillSkipReason | null };

export const WAYBILL_SKIP_TEXT: Record<WaybillSkipReason, { en: string; ar: string }> = {
  not_ready_to_ship: { en: 'not ready to ship yet', ar: 'لم يصبح جاهزاً للشحن بعد' },
  awaiting_carrier_tracking: {
    en: "waiting for the carrier's tracking number",
    ar: 'بانتظار رقم التتبع من شركة الشحن',
  },
};

export type LabelShipment = {
  providerCode?: string | null;
  trackingNumber?: string | null;
  externalAwb?: string | null;
  rawResultMeta?: unknown;
  provider?: { code?: string } | null;
};

/** The carrier tracking number the label prints for this shipment (undefined = none yet). */
export function labelCarrierAwb(shipment: LabelShipment | null | undefined): string | undefined {
  if (!shipment) return undefined;
  const meta =
    shipment.rawResultMeta && typeof shipment.rawResultMeta === 'object'
      ? (shipment.rawResultMeta as Record<string, unknown>)
      : null;
  if (isAwbPendingReassignment(meta)) return undefined;

  const storedTracking = shipment.trackingNumber?.trim() || '';
  if (shipment.providerCode === SILA_SY_CODE) {
    if (storedTracking && !isSilaPlatformIdentifier(storedTracking, meta)) return storedTracking;
    return extractSilaCarrierAwb(meta) || undefined;
  }

  const stored = storedTracking || shipment.externalAwb?.trim() || '';
  if (stored && !isSilaPlatformIdentifier(stored)) return stored;

  // Babel / SENA keep the main AWB in the carrier response.
  const provider = (shipment.providerCode || shipment.provider?.code || '').trim().toUpperCase();
  if (provider === BABEL_EXPRESS_CODE || provider === SENA_EXPRESS_CODE) {
    const raw = meta?.raw && typeof meta.raw === 'object' ? (meta.raw as Record<string, unknown>) : null;
    const awb = [meta?.awb, raw?.awb].find((value) => typeof value === 'string' && value.trim());
    if (typeof awb === 'string') return awb.trim();
  }
  return undefined;
}

export function waybillEligibility(input: {
  status?: string | null;
  outboundStatus?: string | null;
  shippingMethod?: string | null;
  outboundShippingMethod?: string | null;
  activeShipment?: LabelShipment | null;
}): WaybillEligibility {
  const status = input.status ?? '';
  const outboundStatus = input.outboundStatus ?? '';
  const viaCarrier =
    input.shippingMethod === 'carrier' ||
    input.outboundShippingMethod === 'carrier' ||
    Boolean(input.activeShipment);
  const manual = !viaCarrier && (input.shippingMethod === 'manual' || input.outboundShippingMethod === 'manual');
  const ready =
    !NEVER_SHIPPED.has(status) &&
    (WAYBILL_READY_STATUSES.has(status) ||
      WAYBILL_READY_STATUSES.has(outboundStatus) ||
      (manual && (MANUAL_WAYBILL_EARLY_STATUSES.has(status) || MANUAL_WAYBILL_EARLY_STATUSES.has(outboundStatus))));
  if (!ready) return { printable: false, reason: 'not_ready_to_ship' };

  if (viaCarrier && !labelCarrierAwb(input.activeShipment)) {
    return { printable: false, reason: 'awaiting_carrier_tracking' };
  }
  return { printable: true, reason: null };
}

type ShipmentRow = LabelShipment & { status?: string | null; supersededAt?: Date | string | null };

/** Same rule, for an order loaded with its outbound order and carrier shipments. */
export function waybillEligibilityForOrder(order: {
  status?: string | null;
  shippingMethod?: string | null;
  outboundOrder?: {
    status?: string | null;
    shippingMethod?: string | null;
    carrierShipments?: ShipmentRow[] | null;
  } | null;
}): WaybillEligibility {
  const shipments = (order.outboundOrder?.carrierShipments ?? []).map((shipment) => ({
    ...shipment,
    status: shipment.status ?? '',
    supersededAt: shipment.supersededAt ?? null,
  }));
  return waybillEligibility({
    status: order.status,
    outboundStatus: order.outboundOrder?.status,
    shippingMethod: order.shippingMethod,
    outboundShippingMethod: order.outboundOrder?.shippingMethod,
    activeShipment: pickActiveCarrierShipment(shipments as never) as LabelShipment | null,
  });
}

/** "not ready to ship yet / لم يصبح جاهزاً للشحن بعد" */
export function waybillSkipMessage(reason: WaybillSkipReason): string {
  return `${WAYBILL_SKIP_TEXT[reason].en} / ${WAYBILL_SKIP_TEXT[reason].ar}`;
}
