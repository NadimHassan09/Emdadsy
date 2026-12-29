import type {
  OmsOrder,
  OmsOrderLine,
  OmsOrderStatus,
  OutboundOrder,
  Prisma,
} from '@prisma/client';
import {
  isProviderName,
  resolveShippingCarrierName,
} from '../shipping/shipping-carrier-resolver';
import {
  isAwbPendingReassignment,
  pickActiveCarrierShipment,
} from '../shipping/shipping-lifecycle.util';
import { isCancellationUnconfirmed } from '../shipping/shipping-lookup.util';
import { labelForStoredRow, returnStepLabel } from '../shipping/movement-labels';
import { cancelKeepsItsLabel } from '../shipping/carrier-event-classification';
import { waybillEligibilityForOrder } from './oms-label-ready';
import { type CostRate, effectiveCarrierCost, shippingMargin } from '../../common/finance/carrier-cost';
import { shownOrderAmount } from '../../common/finance/order-payment';
import { unmeasuredSkus } from '../../common/finance/product-measurements';

/** Before admin approval: where an order with unmeasured products waits (owner 2026-12-13). */
const BEFORE_APPROVAL = new Set([
  'draft',
  'pending',
  'pending_approval',
  'waiting_for_confirmation',
  'confirmed',
  'confirmed_waiting_for_admin_approval',
]);

const MISSING_MEASUREMENT = (['weightKg', 'lengthCm', 'widthCm', 'heightCm'] as const).flatMap((f) => [
  { [f]: null },
  { [f]: { lte: 0 } },
]);

/** The same rule as orderNeedsMeasuring, as a list filter: before approval, a line still to measure. */
export const NEEDS_MEASURING_ORDER_WHERE: Prisma.OmsOrderWhereInput = {
  status: { in: [...BEFORE_APPROVAL] as OmsOrderStatus[] },
  lines: { some: { product: { OR: MISSING_MEASUREMENT } } },
};

/** Owner 2026-12-13: the products this order waits for the warehouse to measure ([] = none). */
export function orderNeedsMeasuring(order: { status?: string | null; lines?: Array<{ product?: unknown } | null> | null }): string[] {
  if (!BEFORE_APPROVAL.has(order.status ?? '')) return [];
  return unmeasuredSkus((order.lines ?? []).map((l) => (l?.product ?? null) as never));
}

export type OmsOrderLineWithProduct = OmsOrderLine & {
  product?: {
    id: string;
    sku: string;
    name: string;
    barcode: string | null;
    status: string;
    trackingType: string;
    uom: string;
  } | null;
};

export type OmsOrderWithRelations = OmsOrder & {
  lines: OmsOrderLineWithProduct[];
  company?: { id: string; name: string } | null;
  outboundOrder?: (Pick<OutboundOrder, 'id' | 'orderNumber' | 'status'> & {
    carrier?: string | null;
    shippingProviderCode?: string | null;
    shippingServiceId?: string | null;
    shippingHubId?: string | null;
    shippingMethod?: any;
    trackingNumber?: string | null;
    carrierShipments?: Array<{
      id?: string;
      status?: string;
      trackingNumber?: string | null;
      externalAwb?: string | null;
      providerCode?: string | null;
      rawResultMeta?: any;
      supersededAt?: Date | string | null;
      shippingCost?: Prisma.Decimal | null;
      currency?: string | null;
      manualCostAmount?: Prisma.Decimal | null;
      manualCostCurrency?: string | null;
      costFxRate?: Prisma.Decimal | null;
      costFxRateDate?: Date | null;
      costUsd?: Prisma.Decimal | null;
      events?: Array<{
        eventDescription?: string | null;
        originalCarrierStatus?: string | null;
        normalizedStatus?: string | null;
        eventTimestamp?: Date | string | null;
        locationText?: string | null;
        providerCode?: string | null;
        eventType?: string | null;
        needsReview?: boolean | null;
        notes?: string | null;
        classificationReason?: string | null;
      }> | null;
    }> | null;
  }) | null;
  returns?: Array<{
    id: string;
    returnNumber: string;
    status: string;
    reason: string | null;
    carrierReturnStage: string | null;
    carrierOriginalStatus: string | null;
    carrierAwb: string | null;
    carrierReturnCreatedAt: Date | null;
    carrierReturningAt: Date | null;
    carrierReturnedAt: Date | null;
    warehouseConfirmedAt: Date | null;
    createdAt: Date;
  }>;
  omsReturns?: Array<{
    id: string;
    returnNumber: string;
    status: string;
    reason: string | null;
    carrierReturnStage: string | null;
    carrierOriginalStatus: string | null;
    carrierAwb: string | null;
    carrierReturnCreatedAt: Date | null;
    carrierReturningAt: Date | null;
    carrierReturnedAt: Date | null;
    warehouseConfirmedAt: Date | null;
    createdAt: Date;
  }>;
};

function dec(v: Prisma.Decimal | null | undefined): string | null {
  if (v == null) return null;
  return v.toString();
}

function buildLegacyDestination(order: OmsOrder): string {
  const parts = [
    order.addressLine1,
    order.district,
    order.city,
    order.addressLine2,
  ].filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  return order.destinationAddress;
}

function linesSum(order: OmsOrderWithRelations): number {
  return (order.lines ?? []).reduce((sum, line) => {
    if (line.lineTotal != null) return sum + Number(line.lineTotal);
    if (line.unitPrice != null) {
      return sum + Number(line.unitPrice) * Number(line.requestedQuantity);
    }
    return sum;
  }, 0);
}

/**
 * D-147 (owner 2026-12-18): subtotal = the products only (sum of price × qty). The shipping fee is
 * never added: COD and the shipping fee are different amounts and are shown apart.
 */
function computeSubtotal(order: OmsOrderWithRelations): string | null {
  const amount = (order.lines?.length ?? 0) > 0 ? String(linesSum(order)) : order.subtotal?.toString();
  return shownOrderAmount(order.paymentMethod, amount);
}

function computeTotal(order: OmsOrderWithRelations): string | null {
  // D-147: the order total is the products total (the shipping fee is its own amount).
  return computeSubtotal(order);
}

export function serializeOmsOrderLine(line: OmsOrderLineWithProduct) {
  return {
    ...line,
    requestedQuantity: line.requestedQuantity.toString(),
    unitPrice: dec(line.unitPrice),
    lineTotal: dec(line.lineTotal),
    discountAmount: dec(line.discountAmount),
  };
}

function liveShipmentTracking(order: OmsOrderWithRelations): string | null {
  const active = pickActiveCarrierShipment(order.outboundOrder?.carrierShipments ?? []);
  if (active && isAwbPendingReassignment(active.rawResultMeta)) return null;
  if (active) {
    return active.trackingNumber?.trim() || null;
  }
  return (
    order.trackingNumber?.trim() ||
    order.outboundOrder?.trackingNumber?.trim() ||
    null
  );
}

function liveAwbPending(order: OmsOrderWithRelations): boolean {
  const active = pickActiveCarrierShipment(order.outboundOrder?.carrierShipments ?? []);
  if (!active) return false;
  if (isAwbPendingReassignment(active.rawResultMeta)) return true;
  return !active.trackingNumber?.trim();
}

/** When the order reached its current status (its own timestamp), else its last update. */
const STATUS_DATE_FIELD: Partial<Record<string, string>> = {
  waiting_for_confirmation: 'submittedAt',
  pending_approval: 'submittedAt',
  confirmed_waiting_for_admin_approval: 'confirmedAt',
  confirmed: 'confirmedAt',
  approved: 'approvedAt',
  processing: 'approvedAt',
  pending: 'approvedAt',
  allocated: 'allocatedAt',
  out_for_delivery: 'outForDeliveryAt',
  shipped: 'outForDeliveryAt',
  delivered: 'deliveredAt',
  completed: 'deliveredAt',
  failed_delivery: 'deliveryFailedAt',
  returned: 'returnedAt',
  cancelled: 'cancelledAt',
  rejected: 'rejectedAt',
};

export function omsStatusChangedAt(order: OmsOrderWithRelations): Date | null {
  const field = STATUS_DATE_FIELD[order.status];
  const own = field ? ((order as unknown as Record<string, unknown>)[field] as Date | null | undefined) : null;
  return own ?? order.updatedAt ?? null;
}

/**
 * FIN-0222: a delivered order with a completed return was delivered only partly. A badge, not a
 * status: the order stays Delivered.
 */
export function isPartiallyDelivered(order: {
  status: string;
  omsReturns?: Array<{ status?: string | null }> | null;
}): boolean {
  return order.status === 'delivered' && (order.omsReturns ?? []).some((r) => r.status === 'completed');
}

export function serializeOmsOrderListItem(order: OmsOrderWithRelations) {
  const carrierName = resolveShippingCarrierName(order);
  const explicitMethod = order.shippingMethod ?? order.outboundOrder?.shippingMethod ?? null;
  const resolvedMethod = explicitMethod ?? (carrierName ? 'carrier' : null);
  const isManual = resolvedMethod === 'manual';
  const activeShipment = pickActiveCarrierShipment(order.outboundOrder?.carrierShipments ?? []);
  const liveTracking = liveShipmentTracking(order);
  const awbPending = liveAwbPending(order);

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    partiallyDelivered: isPartiallyDelivered(order),
    /** M2-07: may this order's waybill be printed now, and why not (the server's one rule). */
    waybill: waybillEligibilityForOrder(order),
    carrier: carrierName,
    shippingCarrierName: carrierName,
    awbPending,
    cancellationUnconfirmed: isCancellationUnconfirmed(activeShipment?.rawResultMeta),
    /** FIN-0183: the reason of the cancellation (null = not recorded, for older cancels). */
    cancellationReason: order.status === 'cancelled' ? (order.cancellationReason ?? null) : null,
    shippingHubId: order.outboundOrder?.shippingHubId ?? null,
    shippingMethod: resolvedMethod,
    isManualShipping: isManual,
    companyId: order.companyId,
    company: order.company ?? null,
    recipientName: order.recipientName,
    recipientPhone: order.recipientPhone,
    city: order.city,
    /** Client 2026-12-19: the city / area inside the governorate (city), its own list column. */
    district: order.district ?? null,
    storeChannel: order.storeChannel,
    total: computeTotal(order),
    currency: order.currency,
    shippingFee: dec(order.shippingFee),
    /** Owner 2026-12-12: the list shows COD, the carrier fee and our shipping fee apart (not one total). */
    codAmount: dec(order.codAmount),
    /** Admin-only: what EMDAD pays the carrier in USD (the one effective-cost rule). Removed for clients. */
    carrierCostUsd: activeShipment ? effectiveCarrierCost(activeShipment).usd : null,
    /**
     * Owner 2026-12-12: the fee as the carrier charged it, for the list when there is no USD value yet
     * (Babel charges SYP_NEW; without a rate the column was blank). Admin-only, removed for clients.
     */
    carrierCostOriginal: (() => {
      if (!activeShipment) return null;
      const c = effectiveCarrierCost(activeShipment);
      return c.originalAmount == null ? null : { amount: c.originalAmount, currency: c.originalCurrency, missing: c.missing };
    })(),
    outboundOrderId: order.outboundOrderId,
    trackingNumber: liveTracking,
    needsInformation: order.needsInformation,
    needsMeasuring: orderNeedsMeasuring(order),
    importBatchId: order.importBatchId ?? null,
    externalReference: order.externalReference ?? null,
    clientReference: order.clientReference ?? null,
    /** Short summary of what is in the order, for the quick contents column. */
    contents: (order.lines ?? []).map((l) => ({
      sku: l.product?.sku ?? null,
      name: l.product?.name ?? null,
      quantity: dec(l.requestedQuantity),
    })),
    /** The last event the carrier reported (admin list only; stripped for clients). */
    lastCarrierEvent: (() => {
      const ev = activeShipment?.events?.[0];
      if (!ev) return null;
      const label = ev.providerCode || ev.eventType ? labelForStoredRow({ ...ev, isCarrierEvent: true }) : null;
      /** P-010: a lost/damaged or unconfirmed carrier cancel is not a stopped return. */
      const cancelKeepsLabel = cancelKeepsItsLabel({
        text: [ev.eventDescription, ev.originalCarrierStatus, ev.notes].filter(Boolean).join(' '),
        classificationReason: ev.classificationReason,
      });
      const returnStep = returnStepLabel(order.status, { labelKey: label?.key, cancelKeepsLabel });
      return {
        /** P-010: our name for a return step ("تم استلام المرتجع في المستودع"); null = show the carrier's text. */
        returnStep: returnStep ? { ar: returnStep.ar, en: returnStep.en } : null,
        text: ev.eventDescription || ev.originalCarrierStatus || ev.normalizedStatus || null,
        at: ev.eventTimestamp ?? null,
        location: ev.locationText ?? null,
        normalizedStatus: ev.normalizedStatus ?? null,
        /** Carrier wording only (no status-code fallback); used for the client list. */
        description: ev.eventDescription || ev.originalCarrierStatus || null,
        /** P-010: the EMDAD label of this event (it decides `returnStep` and the client list's wording). */
        labelKey: label?.key ?? null,
        needsReview: ev.needsReview ?? false,
        cancelKeepsLabel,
      };
    })(),
    /** When the order reached its current status (client "latest movement" fallback). */
    statusChangedAt: omsStatusChangedAt(order),
    linkedOutboundOrder: order.outboundOrder
      ? {
          id: order.outboundOrder.id,
          orderNumber: order.outboundOrder.orderNumber,
          status: order.outboundOrder.status,
          trackingNumber: liveTracking,
          hasCarrierShipment: Boolean(activeShipment),
          shippingMethod: (order.outboundOrder as any).shippingMethod ?? null,
          shippingProviderCode: (order.outboundOrder as any).shippingProviderCode ?? null,
          shippingServiceId: (order.outboundOrder as any).shippingServiceId ?? null,
          shippingHubId: (order.outboundOrder as any).shippingHubId ?? null,
          shippingQuotedPrice: dec((order.outboundOrder as any).shippingQuotedPrice),
          shippingQuotedCurrency: (order.outboundOrder as any).shippingQuotedCurrency ?? null,
          shippingCost: dec(
            (order.outboundOrder as any).carrierShipments?.find(
              (s: { status?: string }) => s.status === 'created',
            )?.shippingCost,
          ),
          shippingCostCurrency:
            (order.outboundOrder as any).carrierShipments?.find(
              (s: { status?: string }) => s.status === 'created',
            )?.currency ?? null,
        }
      : null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

/** `costRate` (D-183): for a carrier cost in lira, on the page of one order. */
export function serializeOmsOrder(order: OmsOrderWithRelations, costRate?: CostRate) {
  const subtotal = computeSubtotal(order);
  const carrierName = resolveShippingCarrierName(order);
  const activeShipment = pickActiveCarrierShipment(order.outboundOrder?.carrierShipments ?? []);
  const liveTracking = liveShipmentTracking(order);
  const returnsList = order.omsReturns ?? order.returns ?? [];
  const activeReturn = returnsList.find(
    (r: any) => r.status === 'requested' || r.status === 'approved',
  );
  return {
    ...order,
    partiallyDelivered: isPartiallyDelivered(order),
    deliveryFailedAt: (order as any).deliveryFailedAt ?? null,
    needsMeasuring: orderNeedsMeasuring(order),
    activeReturn: activeReturn
      ? {
          id: activeReturn.id,
          returnNumber: activeReturn.returnNumber,
          status: activeReturn.status,
          reason: activeReturn.reason,
          carrierReturnStage: activeReturn.carrierReturnStage,
          carrierOriginalStatus: activeReturn.carrierOriginalStatus,
          carrierAwb: activeReturn.carrierAwb,
          carrierReturnCreatedAt: activeReturn.carrierReturnCreatedAt,
          carrierReturningAt: activeReturn.carrierReturningAt,
          carrierReturnedAt: activeReturn.carrierReturnedAt,
          warehouseConfirmedAt: activeReturn.warehouseConfirmedAt,
          createdAt: activeReturn.createdAt,
        }
      : null,
    carrier: carrierName ?? (isProviderName(order.carrier) ? null : order.carrier),
    shippingCarrierName: carrierName,
    awbPending: liveAwbPending(order),
    cancellationUnconfirmed: isCancellationUnconfirmed(activeShipment?.rawResultMeta),
    shippingHubId: order.outboundOrder?.shippingHubId ?? null,
    trackingNumber: liveTracking,
    destinationAddress: buildLegacyDestination(order),
    subtotal,
    shippingFee: dec(order.shippingFee),
    /** Admin-only (FIN-0035): what EMDAD pays the carrier in USD, from the one effective-cost rule. */
    carrierCostUsd: (() => {
      const usd = activeShipment ? effectiveCarrierCost(activeShipment, costRate).usd : null;
      return usd == null ? null : Number(usd).toFixed(4);
    })(),
    /** Admin-only (FIN-0213): source, original amount and currency, admin rate and date, or why missing. */
    carrierCost: activeShipment ? effectiveCarrierCost(activeShipment, costRate) : null,
    /** Admin-only (FIN-0038): fee charged - carrier cost, with a loss flag. Removed from client payloads. */
    shippingMargin: shippingMargin(
      order.shippingFee,
      activeShipment ? effectiveCarrierCost(activeShipment, costRate).usd : null,
    ),
    clientShippingRateAppliedAt: (order as { clientShippingRateAppliedAt?: Date | null }).clientShippingRateAppliedAt ?? null,
    clientShippingRateWeightKg: dec(
      (order as { clientShippingRateWeightKg?: Prisma.Decimal | null }).clientShippingRateWeightKg,
    ),
    clientShippingRateBreakdown: (order as { clientShippingRateBreakdown?: unknown }).clientShippingRateBreakdown ?? null,
    codAmount: dec(order.codAmount),
    shippingReceiverLat: dec(order.shippingReceiverLat),
    shippingReceiverLng: dec(order.shippingReceiverLng),
    babelNeighbourhoodId: order.babelNeighbourhoodId ?? null,
    shippingWeightKg: dec(order.shippingWeightKg),
    total: computeTotal(order),
    linkedOutboundOrder: order.outboundOrder
      ? {
          id: order.outboundOrder.id,
          orderNumber: order.outboundOrder.orderNumber,
          status: order.outboundOrder.status,
          trackingNumber: liveTracking,
          hasCarrierShipment: Boolean(activeShipment),
          shippingMethod: (order.outboundOrder as any).shippingMethod ?? null,
          shippingProviderCode: (order.outboundOrder as any).shippingProviderCode ?? null,
          shippingServiceId: (order.outboundOrder as any).shippingServiceId ?? null,
          shippingHubId: (order.outboundOrder as any).shippingHubId ?? null,
          shippingQuotedPrice: dec((order.outboundOrder as any).shippingQuotedPrice),
          shippingQuotedCurrency: (order.outboundOrder as any).shippingQuotedCurrency ?? null,
          shippingCost: dec(
            (order.outboundOrder as any).carrierShipments?.find(
              (s: { status?: string }) => s.status === 'created',
            )?.shippingCost,
          ),
          shippingCostCurrency:
            (order.outboundOrder as any).carrierShipments?.find(
              (s: { status?: string }) => s.status === 'created',
            )?.currency ?? null,
        }
      : null,
    warehouseStatus: order.outboundOrder?.status ?? null,
    lines: order.lines.map(serializeOmsOrderLine),
  };
}

export function composeDestinationAddress(input: {
  destinationAddress?: string;
  addressLine1?: string;
  addressLine2?: string | null;
  district?: string;
  city?: string;
}): string {
  const parts = [input.addressLine1, input.district, input.city, input.addressLine2].filter(
    (p) => p?.trim(),
  );
  if (parts.length > 0) {
    const joined = parts.join(', ');
    if (input.destinationAddress?.trim()) {
      const dest = input.destinationAddress.trim();
      if (dest.length > 10 && dest.toLowerCase() !== input.city?.trim().toLowerCase()) {
        return dest;
      }
    }
    return joined;
  }
  if (input.destinationAddress?.trim()) return input.destinationAddress.trim();
  return '';
}

export function deriveCodStatus(
  paymentMethod: string | null | undefined,
  codAmount: Prisma.Decimal | null | undefined,
): 'pending' | null {
  if (paymentMethod === 'COD' && codAmount && !codAmount.isZero()) {
    return 'pending';
  }
  return null;
}

/** Map warehouse outbound status → OMS commercial status.
 * Returns null when OMS status must not change.
 * Delivered is admin-only — never set from warehouse sync (even if outbound is delivered).
 *
 * Hard boundary (Shipping Details workflow):
 * - picking / packing / waiting_for_shipping_details → processing
 * - ready_to_ship → ready_to_ship (Waiting for Dispatch only — after Mark Shipping Details Complete)
 * - shipped → out_for_delivery (ONLY after dispatch complete; M1-01 / D-127 merged OMS shipped into it)
 *
 * Carrier Send does NOT map to OMS ready_to_ship; that happens only at Waiting for Dispatch.
 */
export function mapOutboundStatusToOms(status: string): OmsOrderStatus | null {
  switch (status) {
    case 'draft':
    case 'pending_approval':
    case 'pending_stock':
    case 'confirmed':
    case 'allocated':
    case 'picking':
    case 'packing':
      return 'processing';
    case 'waiting_for_shipping_method':
    case 'waiting_for_shipping_details':
    case 'ready_to_ship':
      return 'ready_to_ship';
    case 'shipped':
    case 'out_for_delivery':
      // M1-01 (D-127): the warehouse hand-over is Out for delivery; OMS 'shipped' is never written.
      return 'out_for_delivery';
    case 'delivered':
      // Commercial delivered is controlled — do not auto-set from WMS.
      return null;
    case 'externally_fulfilled':
      // Commercial OMS owns shipped/delivered; warehouse-skip must not sync to processing.
      return null;
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

export function omsEventTypeForStatus(status: OmsOrderStatus): string {
  return `order.${status}`;
}
