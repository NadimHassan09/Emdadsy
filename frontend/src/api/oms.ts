import type { CodPdfGroup, CodPdfSort, PdfDirection } from '../lib/pdf-layout';
import { filenameFromDisposition } from '../lib/download-export';
import type { ImportPreview } from '../../../shared/lib/order-import-preview';
import { ONLINE_ORDERS_TEMPLATE_FILENAME } from '../../../shared/lib/order-import-template';
import { PageResult, api } from './client';
import type { WaybillSkipCounts, WaybillSkipReason } from '../lib/oms-waybill-selection';
import type { WaybillReadiness } from '../lib/oms-shipping-actions';
import type { ShippingConfigPayload, ShippingMethod, ShippingPackageType, ShippingDeliveryType, ShippingPickupType, ShippingPayer } from './shipping';
import type { CarrierCostView } from '../lib/shipping-fee-rates';
import { failedAttemptBody } from '../lib/oms-failed-attempt';
import { movementEntryBody, type MovementEntrySelection } from '../lib/oms-movement-entry';

export type OmsPaymentMethod = 'COD' | 'PREPAID' | 'CREDIT';
export type OmsCodStatus = 'pending' | 'collected' | 'remitted' | 'settled';
export type OmsAllocationStatus = 'none' | 'allocated' | 'released' | 'fulfilled';
export type OmsOrderStatus =
  | 'draft'
  | 'waiting_for_confirmation'
  | 'pending_approval'
  | 'confirmed_waiting_for_admin_approval'
  | 'pending'
  | 'rejected'
  | 'approved'
  | 'confirmed'
  | 'processing'
  | 'allocated'
  | 'picking'
  | 'packing'
  | 'ready_to_ship'
  | 'out_for_delivery'
  // M1-01 (D-127): 'shipped' and 'failed_delivery' are legacy values, shown as Out for delivery.
  | 'shipped'
  | 'delivered'
  | 'failed_delivery'
  | 'return_pending_receipt'
  | 'completed'
  | 'returned'
  | 'cancelled';

/** FIN-0054: staff set Pending / Available; the rest are written by the system. */
export type CodRecordStatus = 'pending' | 'available' | 'paid_out' | 'returned' | 'invalidated' | 'settled';

/** FIN-0054: one wording for every COD status in the admin app. */
export const COD_STATUS_LABELS: Record<CodRecordStatus, { en: string; ar: string }> = {
  pending: { en: 'Pending', ar: 'معلق' },
  available: { en: 'Available', ar: 'متاح' },
  paid_out: { en: 'Paid out before settlements', ar: 'صُرف قبل التسويات' },
  returned: { en: 'Returned', ar: 'مرتجع' },
  invalidated: { en: 'Invalidated (delivery reverted)', ar: 'ملغى (أُلغي التسليم)' },
  settled: { en: 'Settled', ar: 'مُسوّى' },
};
export type CodGenerationStatus = 'none' | 'pending' | 'ok' | 'failed';

export type OmsWaybillData = {
  id: string;
  orderNumber: string;
  createdAt: string;
  company: {
    id: string;
    name: string;
    tradeName?: string | null;
  };
  carrier: string;
  carrierLogoUrl: string | null;
  shippingProviderCode: string | null;
  shippingMethod: string | null;
  trackingNumber: string;
  carrierTrackingNumber: string | null;
  isCarrierAwbFromApi: boolean;
  internalWaybillNumber: string;
  qrCodeData: string;
  recipient: {
    name: string;
    phone: string;
    city: string;
    district: string;
    address: string;
    instructions: string;
  };
  sender: {
    name: string;
    hub: string;
  };
  /** M1-06 (D-136 d): the amounts are missing for the roles whose API carries no money. */
  financials: {
    /** Null on a prepaid order: it has no COD (D-159). */
    codAmount?: number | null;
    currency: string;
    shippingFee?: number;
    paymentMethod: string;
    total?: number;
    /** Owner 2026-12-16: shown only when the buyer pays shipping (the carrier's fee, its currency). */
    recipientShippingFee?: { show: boolean; amount: number | null; currency: string | null };
  };
  items: Array<{
    id: string;
    lineNumber: number;
    sku: string;
    name: string;
    quantity: number;
    unitPrice: number | null;
    lineTotal: number | null;
  }>;
  totalQuantity: number;
  labelUrl: string | null;
  partIndex?: number;
  partTotal?: number;
  partBarcode?: string;
  mainAwb?: string;
  partBarcodes?: string[];
  parts?: Array<{
    partIndex: number;
    partTotal: number;
    partBarcode: string;
    mainAwb: string;
  }>;
  /** M2-07: the server's answer for this waybill (null/absent from older servers = printable). */
  waybill?: { printable: boolean; reason: WaybillSkipReason | null } | null;
};

export type OmsImportRowError = {
  rowNumber: number;
  externalReference: string | null;
  reason: string;
};

export type OmsImportValidateResult = {
  batchId: string;
  totalRows: number;
  orderCount: number;
  validOrders: number;
  invalidOrders: number;
  duplicateInFile: number;
  duplicateInDb: number;
  errors: OmsImportRowError[];
};

export type OmsImportExecuteResult = {
  batchId: string;
  imported: number;
  failed: number;
  skippedDuplicates: number;
  createdOrderNumbers: string[];
  errors: OmsImportRowError[];
};

export interface CodRecordAdjustment {
  id: string;
  amount: string;
  reason: string | null;
  omsReturnId: string | null;
  createdAt: string;
  createdBy: string;
}

export interface CodRecord {
  id: string;
  companyId: string;
  company?: { id: string; name: string } | null;
  omsOrderId: string;
  omsOrder?: {
    id: string;
    orderNumber: string;
    status: string;
    recipientName: string | null;
    paymentMethod: string | null;
    trackingNumber?: string | null;
    outboundOrderId?: string | null;
    outboundOrder?: {
      id: string;
      orderNumber: string;
      trackingNumber: string | null;
    } | null;
  } | null;
  originalAmount: string;
  currentAmount: string;
  currency: string;
  status: CodRecordStatus;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  availableAt: string | null;
  paidOutAt: string | null;
  invalidatedAt?: string | null;
  invalidationReason?: string | null;
  /** FIN-0128: the settlement that settled this COD. */
  settledAt?: string | null;
  settlement?: { id: string; number: string } | null;
  adjustments: CodRecordAdjustment[];
}

/** Milestone 7 (FIN-0196): one cancellation of an order. */
export type OmsOrderCancellation = {
  id: string;
  actorKind: 'staff' | 'client' | 'system';
  actorId: string | null;
  source: string;
  reason: string | null;
  omsStatusBefore: string;
  outboundStatusBefore: string | null;
  deliveredBefore: boolean;
  stockState: 'none' | 'restored' | 'awaiting_return';
  stockMovements: Array<{ productId: string; lotId: string | null; locationId: string; quantity: string; restoredTo?: string }> | null;
  stockRestoredAt: string | null;
  codStatusBefore: string | null;
  codInvalidated: boolean;
  shipment: { providerCode: string; status: string; awb: string | null } | null;
  liveShipment: boolean;
  shipmentReviewedAt: string | null;
  shipmentReviewNote: string | null;
  carrierCancelRequested: boolean;
  carrierCancelResult: { outcome?: string; message?: string } | null;
  createdAt: string;
  revertedAt: string | null;
  revertReason: string | null;
  /** Q-32: name, warehouse and whether each stock location can still hold stock. */
  locations?: Record<string, { name: string; warehouseId: string; usable: boolean }>;
};

export type OmsCancelledLiveShipment = {
  orderId: string;
  orderNumber: string;
  companyId: string;
  reason: string | null;
  cancelledAt: string;
  shipment: { providerCode: string; status: string; awb: string | null } | null;
  stockState: string;
  carrierCancelResult: { outcome?: string; message?: string } | null;
  /** FIN-0186: staff only. The USD carrier cost on the live shipment; null when unknown. */
  carrierCostUsd?: string | null;
};

export type OmsRevertCancelPreview = {
  orderId: string;
  restoreTo: OmsOrderStatus | null;
  hasRecord: boolean;
  reason: string | null;
  outboundStatus: string | null;
  stockRowsToTakeAgain: number;
  stockWaitingToComeBack: boolean;
  codStatusToRestore: string | null;
  blockers: Array<{ code: string; message: string }>;
  canRevert: boolean;
};

export type OmsReturnStatus = 'requested' | 'approved' | 'rejected' | 'completed' | 'cancelled';

export interface OmsReturnLine {
  id: string;
  productId: string;
  quantity: string;
  unitPrice: string | null;
  lineTotal: string | null;
  lotId: string | null;
  lineNumber: number;
  /** M1-05 / D-146: what came back good and broken (broken units typed at creation are kept here). */
  goodQuantity?: string | null;
  damagedQuantity?: string | null;
  damagedDisposition?: string | null;
  product?: {
    id: string;
    sku: string;
    name: string;
    uom: string;
    trackingType: string;
    imagePath?: string | null;
  } | null;
}

export type OmsReturnAdminAction =
  | 'approve'
  | 'complete_receiving'
  | 'complete_putaway'
  | null;

export interface OmsReturnWarehouseLine {
  id: string;
  productId: string;
  expectedQuantity: string;
  receivedQuantity: string;
  postedQuantity: string;
  lineStatus: string;
  targetLocationId: string | null;
}

export interface OmsReturn {
  id: string;
  companyId: string;
  company?: { id: string; name: string } | null;
  omsOrderId: string;
  warehouseReturnId: string | null;
  returnNumber: string;
  status: OmsReturnStatus;
  reason: string | null;
  notes: string | null;
  rejectionReason: string | null;
  executionMode?: 'admin' | 'workers' | string | null;
  executionPlan?: import('../lib/execution-plan').InboundExecutionPlan | null;
  nextAdminAction?: OmsReturnAdminAction;
  createdBy: string;
  approvedBy: string | null;
  rejectedBy: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  omsOrder?: {
    id: string;
    orderNumber: string;
    status: string;
    outboundOrderId: string | null;
  } | null;
  warehouseReturn?: {
    id: string;
    orderNumber: string;
    status: string;
    warehouseId?: string | null;
    lines?: OmsReturnWarehouseLine[];
  } | null;
  lines: OmsReturnLine[];
}

export interface CreateOmsReturnLineInput {
  productId: string;
  quantity: number;
  unitPrice?: number;
  lotId?: string;
  /** D-146: broken units among the returned ones (staff only; not added back to stock). */
  brokenQuantity?: number;
}

export interface CreateOmsReturnInput {
  omsOrderId: string;
  reason?: string;
  notes?: string;
  warehouseId?: string;
  lines: CreateOmsReturnLineInput[];
}

export interface OmsOrderLine {
  id: string;
  productId: string;
  requestedQuantity: string;
  specificLotId: string | null;
  lineNumber: number;
  unitPrice?: string | null;
  lineTotal?: string | null;
  discountAmount?: string | null;
  product?: {
    id: string;
    sku: string;
    name: string;
    barcode?: string | null;
    status: string;
    trackingType: string;
    uom: string;
  };
}

export interface LinkedOutboundSummary {
  id: string;
  orderNumber: string;
  status: string;
  trackingNumber?: string | null;
  hasCarrierShipment?: boolean;
  shippingMethod?: string | null;
  shippingProviderCode?: string | null;
  shippingServiceId?: string | null;
  shippingHubId?: string | null;
  shippingQuotedPrice?: string | number | null;
  shippingQuotedCurrency?: string | null;
  shippingCost?: string | number | null;
  shippingCostCurrency?: string | null;
}

/** M1-03 (D-135): an open "needs follow-up" flag. Staff only; never sent to the client portal. */
export interface OmsFollowUpFlag {
  flaggedAt: string;
  failureCount: number;
  threshold: number;
}

/** M1-03 (D-135): the "Mark followed up" body: a trimmed note of at most 500 characters, or nothing. */
export function markFollowedUpBody(note?: string): { note?: string } {
  const t = (note ?? '').trim().slice(0, 500);
  return t ? { note: t } : {};
}

export interface OmsOrderListItem {
  /** M1-03 (D-135): set when contact failures reached the threshold. The status is never changed. */
  needsFollowUp?: OmsFollowUpFlag | null;
  /** M1-07 (D-131.1): the client edited the order after confirming it; shown until the admin approves. */
  editedByClient?: boolean;
  /** FIN-0183: the reason of a cancelled order (null = not recorded, for older cancels). */
  cancellationReason?: string | null;
  /** Quick summary of the order lines for the list. */
  contents?: Array<{ sku: string | null; name: string | null; quantity: string | null }>;
  /** Last event reported by the carrier (admin only). */
  lastCarrierEvent?: {
    text: string | null;
    at: string | null;
    location: string | null;
    /** P-010: our name for a return step; null = show the carrier's text. */
    returnStep?: { ar: string; en: string } | null;
  } | null;
  id: string;
  orderNumber: string;
  status: OmsOrderStatus;
  /** FIN-0222: delivered, with a completed return. */
  partiallyDelivered?: boolean;
  /** M2-07: the server's answer to "can this waybill be printed now, and why not". */
  waybill?: { printable: boolean; reason: WaybillSkipReason | null } | null;
  companyId: string;
  company?: { id: string; name: string } | null;
  carrier?: string | null;
  shippingCarrierName?: string | null;
  trackingNumber?: string | null;
  awbPending?: boolean;
  cancellationUnconfirmed?: boolean;
  shippingHubId?: string | null;
  shippingMethod?: 'manual' | 'carrier' | string | null;
  isManualShipping?: boolean;
  recipientName?: string | null;
  recipientPhone?: string | null;
  /** The governorate. */
  city?: string | null;
  /** Client 2026-12-19: the city / area inside the governorate (list column). */
  district?: string | null;
  storeChannel?: string | null;
  total?: string | null;
  currency?: string | null;
  shippingFee?: string | number | null;
  /** D-160, lira orders: the shipping fee in lira, and whether it is an estimate, final, or not known yet. */
  shippingFeeLira?: string | null;
  shippingFeeState?: 'estimate' | 'final' | 'at_settlement' | null;
  /** D-182: the dollars of this order (our fee, the carrier's cost, the margin) were left out for this person. */
  shippingFeeHidden?: boolean;
  /** Owner 2026-12-12: the COD amount of the order (list column). */
  codAmount?: string | null;
  /** Owner 2026-12-12: what EMDAD pays the carrier, in USD (admin only; null when unknown). */
  carrierCostUsd?: string | null;
  /** The fee as the carrier charged it (e.g. 425 SYP_NEW), for when there is no USD value yet. */
  carrierCostOriginal?: { amount: string; currency: string | null; missing?: string | null } | null;
  outboundOrderId?: string | null;
  needsInformation?: boolean;
  /** Owner 2026-12-13: products still to measure; the order waits at approval until they are ([] = none). */
  needsMeasuring?: string[];
  importBatchId?: string | null;
  linkedOutboundOrder?: LinkedOutboundSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface OmsBatchSummary {
  id: string;
  batchNumber: string;
  name: string | null;
  createdAt: string;
  createdByName: string;
  orderCount: number;
  completedCount: number;
  issueCount: number;
  pendingCount: number;
  stageKey: string | null;
  stageKind: 'operational' | 'status' | 'mixed' | 'empty';
  selectedCount?: number;
  pickedCount?: number;
  packedCount?: number;
  readyToShipCount?: number;
  shippedCount?: number;
  deliveredCount?: number;
}

export interface OmsBatchOrderRow {
  membershipId: string;
  issueNote: string | null;
  order: OmsOrderListItem;
}

export interface OmsBatchDetail extends OmsBatchSummary {
  orders: OmsBatchOrderRow[];
}

/** M1-07 (D-131): the edit rules the API computed for one order. */
export interface OmsEditRules {
  details: { editable: boolean; reason: string | null };
  lines: { editable: boolean; reason: string | null };
  /** D-133: recipient name and phone (editable at any status except cancelled and rejected). */
  contact?: { editable: boolean; reason: string | null };
  carrierChange: { allowed: boolean; requiresCancel: boolean; reason: string | null };
  hasActiveShipment: boolean;
}

export interface OmsOrderDetail extends OmsOrderListItem {
  destinationAddress: string;
  requiredShipDate: string;
  carrier?: string | null;
  trackingNumber?: string | null;
  clientReference?: string | null;
  notes?: string | null;
  requiresPacking: boolean;
  city?: string | null;
  district?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  deliveryInstructions?: string | null;
  paymentMethod?: OmsPaymentMethod | null;
  subtotal?: string | null;
  shippingFee?: string | null;
  /** Admin only (FIN-0035 / FIN-0213): the effective carrier cost, never sent to clients. */
  carrierCost?: CarrierCostView | null;
  /** Admin only (FIN-0038): shipping fee charged - carrier cost. */
  shippingMargin?: { feeUsd: string; costUsd: string | null; margin: string | null; loss: boolean } | null;
  clientShippingRateAppliedAt?: string | null;
  codAmount?: string | null;
  /** M1-07 (D-131.2): the COD amount was typed by hand, so a product change keeps it. */
  codAmountManual?: boolean;
  /** M1-07 (D-131): what may still be edited, with the reason when it may not (one rule, from the API). */
  editRules?: OmsEditRules;
  codStatus?: OmsCodStatus | null;
  codCollectedAt?: string | null;
  codRemittedAt?: string | null;
  allocationStatus?: OmsAllocationStatus;
  allocatedAt?: string | null;
  outForDeliveryAt?: string | null;
  deliveredAt?: string | null;
  returnedAt?: string | null;
  deliveryFailedAt?: string | null;
  activeReturn?: {
    id: string;
    returnNumber: string;
    status: string;
    reason: string | null;
    carrierReturnStage: 'return_created' | 'returning_to_sender' | 'returned_to_sender' | 'warehouse_confirmed' | string | null;
    carrierOriginalStatus: string | null;
    carrierAwb: string | null;
    carrierReturnCreatedAt: string | null;
    carrierReturningAt: string | null;
    carrierReturnedAt: string | null;
    warehouseConfirmedAt: string | null;
    createdAt: string;
  } | null;
  codGenerationStatus?: CodGenerationStatus | null;
  /** FIN-0042: why COD could not be created (shown with Retry COD). */
  codGenerationError?: string | null;
  /** FIN-0222: delivered, with a completed return (a badge; the status stays Delivered). */
  partiallyDelivered?: boolean;
  submittedAt?: string | null;
  confirmedAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  rejectedAt?: string | null;
  rejectedBy?: string | null;
  rejectionReason?: string | null;
  cancelledFromStatus?: OmsOrderStatus | null;
  revertCancelToStatus?: OmsOrderStatus | null;
  canRevertCancel?: boolean;
  externalReference?: string | null;
  warehouseStatus?: string | null;
  shippingMethod?: ShippingMethod | null;
  shippingProviderCode?: string | null;
  shippingReceiverLat?: string | number | null;
  shippingReceiverLng?: string | number | null;
  shippingPackageType?: ShippingPackageType | null;
  shippingContents?: string | null;
  shippingDeliveryType?: ShippingDeliveryType | null;
  shippingPickupType?: ShippingPickupType | null;
  shippingPayer?: ShippingPayer | null;
  shippingWeightKg?: string | number | null;
  shippingVolumeCbm?: string | number | null;
  shippingPhoneCountry?: string | null;
  babelNeighbourhoodId?: number | null;
  lines: OmsOrderLine[];
  timeline?: OmsOrderEvent[];
  reservations?: OmsStockReservation[];
  inboundTraceability?: OmsInboundTraceabilityItem[];
}

export interface OmsInboundTraceabilityItem {
  id?: string;
  omsOrderLineId?: string | null;
  productId: string;
  productSku: string;
  productName: string;
  inboundOrderId: string | null;
  inboundOrderNumber: string | null;
  quantity: string;
  status: 'allocated' | 'fulfilled' | 'source_not_recorded' | 'unfulfilled';
  lotNumber?: string | null;
  isHistoricalFallback?: boolean;
}

export interface OmsShipmentMovementEvent {
  timestamp: string;
  title: string;
  originalDescription?: string | null;
  location?: string | null;
  notes?: string | null;
  color?: 'default' | 'info' | 'success' | 'error' | 'warning';
  code?: string | null;
  source?: 'carrier' | 'emdad';
  /** M1-01b (D-127): the EMDAD label of the entry. The raw carrier text stays in `originalDescription`. */
  labelKey?: string;
  labelAr?: string;
  labelEn?: string;
  /** Where the entry came from: the carrier, a staff member, or the store-only catch-up sync. */
  sourceKind?: 'carrier' | 'staff' | 'catchup' | 'auto';
  /** D-141: the staff account that added a staff entry (admin only). */
  /** D-145: the delivery city of the "reached the delivery city" step (the order's city). */
  deliveryCity?: string | null;
  /** D-145: staff shared this entry's comment with the client. */
  commentForClient?: boolean;
  actorName?: string | null;
  /** Stored but never applied to the order (carrier switch off, order switch off, catch-up sync). */
  recordedOnly?: boolean;
  /** D-141: out_of_order = a carrier event against the movement order (hidden from clients). */
  notAppliedReason?: 'stored_only' | 'out_of_order';
  /** Id of the stored row (missing for live carrier events). */
  entryId?: string | null;
  /** Owner 2026-12-11: a staff entry that staff may remove (added by mistake). */
  removable?: boolean;
}

/** One built-in label a staff member can pick for a movement entry (the server owns the list). */
export interface OmsStaffMovementLabel {
  key: string;
  ar: string;
  en: string;
  /**
   * Owner 2026-12-11: false when the step cannot be added now (journey steps once and in order; after
   * delivered / refused only a custom movement). Missing on older servers: treat as available.
   */
  available?: boolean;
  blockedReason?: 'already_used' | 'out_of_order' | 'closed';
}

export interface OmsShippingMovementResult {
  providerCode?: string | null;
  providerName?: string | null;
  awb?: string | null;
  awbPending?: boolean;
  isDelivered?: boolean;
  statusLabel?: string | null;
  statusColor?: string | null;
  events: OmsShipmentMovementEvent[];
  message?: string | null;
  error?: string | null;
  lookupState?: 'ok' | 'not_found' | 'error' | null;
  shipmentState?: 'active' | 'cancelled' | 'superseded' | null;
  cancellationUnconfirmed?: boolean;
  /** M1-01b: true when this user may add a staff movement entry now (after dispatch, not read-only). */
  canAddEntry?: boolean;
  staffLabels?: OmsStaffMovementLabel[];
}

export interface OmsOrderEvent {
  id: string;
  eventType: string;
  payload?: Record<string, unknown> | null;
  createdAt: string;
  creator?: { id: string; fullName: string } | null;
}

export interface OmsStockReservation {
  id: string;
  productId: string;
  locationId: string;
  lotId: string | null;
  quantity: string;
  status: string;
}

/** The amounts are absent for the roles without money. */
export type OmsCurrencyTotals = {
  currency: string;
  codPendingAmount?: string;
  codCollectedAmount?: string;
  todaysRevenue?: string;
  revenueTrend?: number | null;
};

export interface OmsDashboardSummary {
  totalOrders?: number;
  ordersToday: number;
  pendingOrders: number;
  pendingApproval?: number;
  /** Approved → out for delivery / shipped (awaiting completion). */
  pendingFulfillment?: number;
  approved?: number;
  allocatedOrders: number;
  picking: number;
  packing: number;
  outForDelivery: number;
  deliveredToday: number;
  cancelled?: number;
  returns: number;
  codPending: number;
  codCollected: number;
  codSettled: number;
  codPendingAmount?: string;
  codCollectedAmount?: string;
  todaysRevenue?: string;
  /** D-184: the amounts above are dollars only; here is one row per currency. */
  byCurrency?: OmsCurrencyTotals[];
  trends?: {
    ordersToday?: number | null;
    pendingApproval?: number | null;
    pendingFulfillment?: number | null;
    deliveredToday?: number | null;
    returns?: number | null;
    todaysRevenue?: number | null;
  };
  ordersByStatus?: Array<{ status: string; count: number }>;
  ordersByChannel?: Array<{ channel: string; count: number }>;
  ordersPerDay?: Array<{
    day: string;
    count: number;
    revenue?: string;
    codPending?: string;
    codCollected?: string;
    byCurrency?: Array<{ currency: string; revenue?: string; codPending?: string; codCollected?: string }>;
  }>;
  liveActivity?: Array<{
    id: string;
    eventType: string;
    createdAt: string;
    orderId?: string | null;
    orderNumber?: string | null;
    actorName?: string | null;
    payload?: unknown;
  }>;
  alerts?: Array<{ kind: string; message: string; count: number }>;
  recentOrders?: Array<{
    id: string;
    orderNumber: string;
    status: string;
    recipientName?: string | null;
    storeChannel?: string | null;
    paymentMethod?: string | null;
    codAmount?: string | null;
    subtotal?: string | null;
    currency?: string | null;
    createdAt: string;
    companyName?: string | null;
  }>;
}

export interface CreateOmsOrderLineInput {
  productId: string;
  requestedQuantity: number;
  specificLotId?: string;
  /** Null only on an edit of a prepaid order: the old price is removed (D-159). */
  unitPrice?: number | null;
  discountAmount?: number;
}

export interface CreateOmsOrderInput extends ShippingConfigPayload {
  companyId?: string;
  destinationAddress?: string;
  requiredShipDate: string;
  carrier?: string;
  clientReference?: string;
  notes?: string;
  requiresPacking?: boolean;
  recipientName?: string;
  recipientPhone?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  addressLine2?: string;
  deliveryInstructions?: string;
  paymentMethod?: OmsPaymentMethod;
  shippingFee?: number;
  currency?: string;
  warehouseId?: string;
  outboundOrderId?: string;
  storeChannel?: string;
  externalReference?: string;
  lines: CreateOmsOrderLineInput[];
}

export interface UpdateOmsOrderInput extends ShippingConfigPayload {
  /** M1-07 (D-131): the complete new product list; only before picking starts. */
  lines?: CreateOmsOrderLineInput[];
  /** M1-07 (D-131.2): a COD amount typed by hand (kept when products change). */
  codAmount?: number;
  recipientName?: string;
  recipientPhone?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  /** null clears the street (M2-08). */
  addressLine2?: string | null;
  deliveryInstructions?: string;
  destinationAddress?: string;
  requiredShipDate?: string;
  carrier?: string;
  trackingNumber?: string;
  notes?: string;
  clientReference?: string;
  paymentMethod?: OmsPaymentMethod;
  shippingFee?: number;
  currency?: string;
  outboundOrderId?: string | null;
  storeChannel?: string;
  externalReference?: string;
  /** D-151: the fingerprint the edit window was opened with; a stale one is refused. */
  editVersion?: string;
  /** D-151: an optional note for the order history. */
  editNote?: string;
}

/** D-151: where the order's stock, money and shipment are, for the edit window. */
export interface OmsEditContext {
  orderId: string;
  editVersion: string;
  stockStage: 'lines_only' | 'before_picking' | 'reserved' | 'sent';
  money: {
    state: 'none' | 'draft' | 'issued' | 'settled';
    /** D-170: where the COD is, when the order's fees were settled as a returned order; else the same as `state`. */
    codState?: 'none' | 'draft' | 'issued' | 'settled';
    settlementNumber: string | null;
    codFeePercent: string | null;
  };
  carrier: { name: string | null } | null;
  returned: Array<{ productId: string; quantity: string }>;
}

/** D-151: what a save did besides changing the order. */
export interface OmsEditResult {
  codKeptManual?: boolean;
  stockInstructions?: OmsStockInstruction[];
  editMoney?: OmsEditMoney | null;
}

/** D-151: what a change did to the settlement the order is on. */
export interface OmsEditMoney {
  state: string;
  settlementNumber: string | null;
  nextSettlementAmount: string | null;
  draftNumber: string | null;
}

export type OmsOrdersNavCounts = {
  total: number;
  byStatus: Record<string, number>;
  stages: {
    picking: number;
    packing: number;
    shipping_details: number;
    shipping_confirmation: number;
  };
};

export type OmsOrderDateMode = 'created' | 'closed' | 'shipped';

export type OmsOrderStatusSummary = {
  dateMode?: OmsOrderDateMode;
  total: number;
  byStatus: Record<string, number>;
  ordersByStatus: Array<{ status: string; count: number }>;
};

export type OmsBulkApproveResultItem = {
  id: string;
  orderNumber: string;
  outboundOrderId: string | null;
  status: string;
};

export type OmsBulkApproveFailure = {
  id: string;
  orderNumber: string | null;
  error: string;
};

export type OmsBulkApproveResponse = {
  requested: number;
  approved: number;
  failed: number;
  approvedOrders: OmsBulkApproveResultItem[];
  failures: OmsBulkApproveFailure[];
};

export type OmsBulkConfirmResponse = {
  requested: number;
  confirmed: number;
  failed: number;
  confirmedOrders: OmsBulkApproveResultItem[];
  failures: OmsBulkApproveFailure[];
};

export type OmsBulkCancelResponse = {
  requested: number;
  cancelled: number;
  failed: number;
  cancelledOrders: OmsBulkApproveResultItem[];
  failures: OmsBulkApproveFailure[];
};

export type OmsBulkStatusTransitionResponse = {
  requested: number;
  completed: number;
  failed: number;
  completedOrders: OmsBulkApproveResultItem[];
  failures: OmsBulkApproveFailure[];
};

export type OmsBulkConfirmReturnsResponse = {
  requested: number;
  confirmed: number;
  skipped: number;
  failed: number;
  confirmedReturns: Array<{ id: string; returnNumber: string; status: string }>;
  failures: Array<{ id: string; error: string }>;
};

export type OmsAdjustShippingFeeResponse = {
  id: string;
  orderNumber: string;
  companyId: string;
  shippingFee: string;
  newShippingFee: string;
  previousShippingFee: string;
  difference: string;
  subtotal: string;
  status: string;
  invoiceNumber?: string | null;
  isInvoiceClosed?: boolean;
  editMoney?: OmsEditMoney | null;
};

export type OmsBulkShippingFeeResultItem = {
  id: string;
  orderNumber: string;
  previousShippingFee: string;
  newShippingFee: string;
  difference: string;
  subtotal: string;
  status: string;
  invoiceNumber?: string | null;
  isInvoiceClosed?: boolean;
  editMoney?: OmsEditMoney | null;
};

export type OmsBulkShippingFeeFailure = {
  id: string;
  orderNumber: string | null;
  error: string;
};

export type OmsBulkShippingFeeResponse = {
  requested: number;
  updated: number;
  failed: number;
  updatedOrders: OmsBulkShippingFeeResultItem[];
  failures: OmsBulkShippingFeeFailure[];
};

/** M2-07: what the server put in a labels PDF (its count wins over what the page expected). */
export type WaybillPdfResult = {
  count: number;
  skipped: WaybillSkipCounts;
  /** Different orders the request asked for, and the most one PDF holds (null from an older server). */
  requested: number | null;
  limit: number | null;
};

function readLabelHeaders(headers: Record<string, unknown>, fallbackCount: number): WaybillPdfResult {
  const rawCount = Number(headers['x-label-count']);
  let skipped: WaybillSkipCounts = {};
  try {
    const parsed = JSON.parse(String(headers['x-label-skipped'] ?? '{}'));
    if (parsed && typeof parsed === 'object') skipped = parsed as WaybillSkipCounts;
  } catch {
    skipped = {};
  }
  const rawRequested = Number(headers['x-waybills-requested']);
  const rawLimit = Number(headers['x-waybills-limit']);
  return {
    count: Number.isFinite(rawCount) && rawCount >= 0 ? rawCount : fallbackCount,
    skipped,
    requested: headers['x-waybills-requested'] != null && Number.isFinite(rawRequested) ? rawRequested : null,
    limit: headers['x-waybills-limit'] != null && Number.isFinite(rawLimit) ? rawLimit : null,
  };
}

/** A blob request's error body is a Blob, which the client interceptor cannot read: read it here. */
async function blobRequestError(error: unknown): Promise<unknown> {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (!(data instanceof Blob)) return error;
  try {
    const body = JSON.parse(await data.text()) as { message?: unknown; error?: { message?: unknown } };
    const message = body?.error?.message ?? body?.message;
    const text = Array.isArray(message) ? message.join('; ') : typeof message === 'string' ? message : '';
    return text ? new Error(text) : error;
  } catch {
    return error;
  }
}

function saveOmsBlob(data: Blob, filename: string): void {
  const url = URL.createObjectURL(data);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Owner 2026-12-11: one stock move the staff must do after a product change on a picked order. */
export type OmsStockInstruction = {
  action: 'take' | 'put_back';
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
  location: string;
  lot: string | null;
  expiry: string | null;
};

export type OmsStockPreview = {
  picked: boolean;
  instructions: OmsStockInstruction[];
  shortages: Array<{ productId: string; sku: string; name: string; missing: string; available: string }>;
};

export const OmsApi = {
  dashboard(companyId?: string) {
    return api
      .get<OmsDashboardSummary>('/oms/dashboard', { params: { companyId } })
      .then((r) => r.data);
  },

  orderSummary(params: {
    createdFrom?: string;
    createdTo?: string;
    dateFrom?: string;
    dateTo?: string;
    dateMode?: OmsOrderDateMode;
    companyId?: string;
  } = {}) {
    return api
      .get<OmsOrderStatusSummary>('/oms/dashboard/order-summary', { params })
      .then((r) => r.data);
  },

  statusNavCounts(params: {
    companyId?: string;
    orderSearch?: string;
    orderId?: string;
    startOrderNo?: string;
    endOrderNo?: string;
    customer?: string;
    phone?: string;
    city?: string;
    carrier?: string;
    totalOp?: 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
    totalValue?: string;
    createdFrom?: string;
    createdTo?: string;
    dateMode?: OmsOrderDateMode;
    storeChannel?: string;
    linkStatus?: 'linked' | 'unlinked';
  } = {}): Promise<OmsOrdersNavCounts> {
    return api
      .get<OmsOrdersNavCounts>('/oms/orders/nav-counts', { params })
      .then((r) => r.data);
  },

  list(params: {
    /** Owner 2026-12-07: nested group-by levels, "client,city" (the server sorts the whole list by them). */
    groupBy?: string;
    companyId?: string;
    orderSearch?: string;
    orderId?: string;
    startOrderNo?: string;
    endOrderNo?: string;
    customer?: string;
    phone?: string;
    city?: string;
    carrier?: string;
    totalOp?: 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
    totalValue?: string;
    status?: OmsOrderStatus;
    operationalStage?: 'picking' | 'packing' | 'shipping_details' | 'shipping_confirmation';
    /** M1-01 (D-127): only Out for delivery orders with a failed attempt. */
    failedAttempt?: boolean;
    needsMeasuring?: boolean;
    storeChannel?: string;
    linkStatus?: 'linked' | 'unlinked';
    createdFrom?: string;
    createdTo?: string;
    dateMode?: OmsOrderDateMode;
    limit?: number;
    offset?: number;
  } = {}): Promise<PageResult<OmsOrderListItem>> {
    return api.get<PageResult<OmsOrderListItem>>('/oms/orders', { params }).then((r) => r.data);
  },

  /** Downloads CSV for the current OMS list filters (server-side filtered). */
  async exportDownload(params: {
    companyId?: string;
    orderSearch?: string;
    orderId?: string;
    startOrderNo?: string;
    endOrderNo?: string;
    customer?: string;
    phone?: string;
    city?: string;
    carrier?: string;
    totalOp?: 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
    totalValue?: string;
    status?: OmsOrderStatus;
    operationalStage?: 'picking' | 'packing' | 'shipping_details' | 'shipping_confirmation';
    /** M1-01 (D-127): only Out for delivery orders with a failed attempt. */
    failedAttempt?: boolean;
    needsMeasuring?: boolean;
    storeChannel?: string;
    linkStatus?: 'linked' | 'unlinked';
    createdFrom?: string;
    createdTo?: string;
    dateMode?: OmsOrderDateMode;
  } = {}): Promise<void> {
    const response = await api.get<Blob>('/oms/orders/export', {
      params,
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `oms-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

  exportColumns(): Promise<Array<{ id: string; labelEn: string; labelAr: string }>> {
    return api
      .get<Array<{ id: string; labelEn: string; labelAr: string }>>('/oms/orders/export/columns')
      .then((r) => r.data);
  },

  async exportDownloadPost(body: {
    /** Owner 2026-12-07: the export is sorted by these levels, with one column per level first. */
    groupBy?: string[];
    columnIds: string[];
    arabicHeaders?: boolean;
    format?: 'xlsx' | 'csv';
    ids?: string[];
    companyId?: string;
    orderSearch?: string;
    orderId?: string;
    startOrderNo?: string;
    endOrderNo?: string;
    customer?: string;
    phone?: string;
    city?: string;
    carrier?: string;
    totalOp?: 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
    totalValue?: string;
    status?: OmsOrderStatus;
    operationalStage?: 'picking' | 'packing' | 'shipping_details' | 'shipping_confirmation';
    /** M1-01 (D-127): only Out for delivery orders with a failed attempt. */
    failedAttempt?: boolean;
    needsMeasuring?: boolean;
    storeChannel?: string;
    linkStatus?: 'linked' | 'unlinked';
    createdFrom?: string;
    createdTo?: string;
  }): Promise<void> {
    const response = await api.post<Blob>('/oms/orders/export', body, {
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `oms-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

  /** M2-04 — the chosen client's own template (their products fill the SKU list). */
  async downloadImportTemplate(companyId: string): Promise<void> {
    const response = await api.get<Blob>('/oms/orders/import/template', {
      params: { companyId },
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? ONLINE_ORDERS_TEMPLATE_FILENAME;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

  validateImport(file: File): Promise<OmsImportValidateResult> {
    const body = new FormData();
    body.append('file', file);
    return api
      .post<OmsImportValidateResult>('/oms/orders/import/validate', body)
      .then((r) => r.data);
  },

/** M2-04: check a client's file first; nothing is created. `choices` holds the picks made so far. */
  previewImport(file: File, companyId: string, choices: string): Promise<ImportPreview> {
    const body = new FormData();
    body.append('file', file);
    body.append('companyId', companyId);
    body.append('choices', choices);
    return api.post<ImportPreview>('/oms/orders/import/preview', body).then((r) => r.data);
  },

  importOrders(file: File, companyId: string, choices?: string): Promise<OmsImportExecuteResult> {
    const body = new FormData();
    body.append('file', file);
    body.append('companyId', companyId);
    if (choices !== undefined) body.append('choices', choices);
    return api.post<OmsImportExecuteResult>('/oms/orders/import', body).then((r) => r.data);
  },

  create(input: CreateOmsOrderInput) {
    const headers = input.companyId ? { 'X-Company-Id': input.companyId } : undefined;
    return api.post<OmsOrderDetail>('/oms/orders', input, { headers }).then((r) => r.data);
  },

  getOrder(id: string) {
    return api.get<OmsOrderDetail>(`/oms/orders/${id}`).then((r) => r.data);
  },

  getTraceability(id: string) {
    return api.get<OmsInboundTraceabilityItem[]>(`/oms/orders/${id}/traceability`).then((r) => r.data);
  },

  scanShippingTransition(input: {
    code: string;
    action: 'ready_to_ship' | 'handover';
  }): Promise<{
    ok: true;
    alreadyApplied: boolean;
    action: 'ready_to_ship' | 'handover';
    orderId: string;
    orderNumber: string;
    omsStatus: string;
    outboundStatus: string;
  }> {
    return api.post('/oms/orders/scan-shipping-transition', input).then((r) => r.data);
  },

  getWaybill(id: string): Promise<OmsWaybillData> {
    return api
      .get<OmsWaybillData>(`/oms/orders/${id}/waybill`, {
        params: { t: Date.now() },
        headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      })
      .then((r) => r.data);
  },

  async waybillPdfBlob(id: string): Promise<Blob> {
    try {
      const response = await api.get<Blob>(`/oms/orders/${id}/waybill/pdf`, {
        responseType: 'blob',
        params: { t: Date.now() },
        headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      });
      return response.data;
    } catch (error) {
      // The refusal's reason is JSON inside a Blob: read it so the screen can show it.
      throw await blobRequestError(error);
    }
  },

  async downloadWaybillPdf(id: string, orderNumber?: string): Promise<void> {
    const response = await api
      .get<Blob>(`/oms/orders/${id}/waybill/pdf`, {
        responseType: 'blob',
        params: { t: Date.now() },
        headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' },
      })
      .catch(async (error: unknown) => {
        throw await blobRequestError(error);
      });
    const filename = `Waybill_${orderNumber || id}.pdf`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },

  async downloadInstructionPdf(id: string, orderNumber?: string): Promise<void> {
    const response = await api.get<Blob>(`/oms/orders/${id}/instructions/pdf`, {
      responseType: 'blob',
    });
    saveOmsBlob(
      response.data,
      filenameFromDisposition(
        response.headers['content-disposition'],
        `instructions-${orderNumber || id}.pdf`,
      ),
    );
  },

  async downloadInstructionsPdf(ids: string[]): Promise<void> {
    const response = await api.post<Blob>(
      '/oms/orders/instructions/pdf',
      { ids },
      { responseType: 'blob' },
    );
    saveOmsBlob(
      response.data,
      filenameFromDisposition(response.headers['content-disposition'], 'instructions.pdf'),
    );
  },

  async downloadInstructionsZip(ids: string[]): Promise<void> {
    const response = await api.post<Blob>(
      '/oms/orders/instructions/zip',
      { ids },
      { responseType: 'blob' },
    );
    saveOmsBlob(
      response.data,
      filenameFromDisposition(response.headers['content-disposition'], 'instructions.zip'),
    );
  },

  /** Client 2026-12-16: which of these orders can print a waybill now (same rule as the PDF, no PDF made). */
  async waybillReadiness(orderIds: string[]): Promise<WaybillReadiness[]> {
    const { data } = await api.post<{ items: WaybillReadiness[] }>('/oms/orders/waybills/readiness', { orderIds });
    return data.items;
  },

  async downloadWaybillsPdf(
    orderIds: string[],
    mode: 'download' | 'print' = 'download',
  ): Promise<WaybillPdfResult> {
    const { printPdfBlob } = await import('../lib/print-pdf-blob');
    const response = await api
      .post<Blob>('/oms/orders/waybills/pdf', { orderIds }, { responseType: 'blob' })
      .catch(async (error) => {
        throw await blobRequestError(error);
      });
    const result = readLabelHeaders(response.headers, orderIds.length);
    if (mode === 'print') printPdfBlob(response.data);
    else
      saveOmsBlob(
        response.data,
        filenameFromDisposition(response.headers['content-disposition'], 'shipping-labels.pdf'),
      );
    return result;
  },

  async exportWaybillsExcel(orderIds: string[]): Promise<void> {
    const response = await api.post<Blob>(
      '/oms/orders/waybills/export-excel',
      { orderIds },
      { responseType: 'blob' },
    );
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="?([^";]+)"?/i);
    const filename = match?.[1] ?? `Waybills_${new Date().toISOString().slice(0, 10)}.xlsx`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },

  update(id: string, input: UpdateOmsOrderInput) {
    return api
      .patch<OmsOrderDetail & OmsEditResult>(`/oms/orders/${id}`, input)
      .then((r) => r.data);
  },

  editContext(id: string) {
    return api.get<OmsEditContext>(`/oms/orders/${id}/edit-context`).then((r) => r.data);
  },

  /** Owner 2026-12-11: a product change on a picked order: where to take / put back stock (read only). */
  previewLineStock(id: string, lines: NonNullable<UpdateOmsOrderInput['lines']>) {
    return api
      .post<OmsStockPreview>(`/oms/orders/${id}/lines/stock-preview`, { lines })
      .then((r) => r.data);
  },

  /** M1-07 (D-131): change the carrier before the carrier has the parcel (409 with the reason after). */
  changeCarrier(
    id: string,
    input: { shippingProviderCode?: string; shippingServiceId?: string; shippingHubId?: string; reason?: string; force?: boolean },
  ) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/change-carrier`, input).then((r) => r.data);
  },

  /** Milestone 6 (FIN-0199, FIN-0209): carrier events with their classification, the switch and flags. */
  carrierEvents(id: string) {
    return api.get<OmsCarrierEvents>(`/oms/orders/${id}/carrier-events`).then((r) => r.data);
  },

  /** FIN-0209: stop or restart carrier updates for this order (super_admin, wh_manager; reason required). */
  setCarrierUpdates(id: string, enabled: boolean, reason: string) {
    return api
      .post<{ ok: boolean; enabled: boolean; changed: boolean }>(`/oms/orders/${id}/carrier-updates`, { enabled, reason })
      .then((r) => r.data);
  },

  /** Milestone 6: mark a flagged carrier event as looked at. */
  reviewCarrierEvent(id: string, eventId: string, note?: string) {
    return api
      .post<{ ok: boolean; alreadyReviewed: boolean }>(`/oms/orders/${id}/carrier-events/${eventId}/review`, note ? { note } : {})
      .then((r) => r.data);
  },

  /** FIN-0189: what would block a permanent deletion of this order. */
  deleteCheck(id: string) {
    return api.get<OmsOrderDeleteCheck>(`/oms/orders/${id}/delete-check`).then((r) => r.data);
  },

  /** FIN-0189..0191: permanent deletion of a cancelled order (super_admin, wh_manager; reason required). */
  delete(id: string, reason: string) {
    return api
      .delete<{ ok: boolean; orderNumber: string; archiveId: string; outboundDeleted: boolean }>(
        `/oms/orders/${id}`,
        { data: { reason } },
      )
      .then((r) => r.data);
  },

  approve(id: string, shippingFee?: number) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/approve`, { shippingFee })
      .then((r) => r.data);
  },

  adjustShippingFee(id: string, input: { shippingFee: number; reason?: string }) {
    return api
      .post<OmsAdjustShippingFeeResponse>(`/oms/orders/${id}/adjust-shipping-fee`, input)
      .then((r) => r.data);
  },

  /** FIN-0039 / FIN-0213: USD or SYP. D-183: a SYP cost needs no rate. */
  adjustCarrierCost(
    id: string,
    input: {
      carrierCostUsd?: number;
      amount?: number;
      currency?: 'USD' | 'SYP';
      fxRate?: number;
      fxRateDate?: string;
      reason: string;
    },
  ) {
    return api.post(`/oms/orders/${id}/adjust-carrier-cost`, input).then((r) => r.data);
  },

  adjustShippingFeeBulk(input: {
    ids?: string[];
    shippingFee?: number;
    reason?: string;
    items?: Array<{ id: string; shippingFee: number; reason?: string }>;
  }): Promise<OmsBulkShippingFeeResponse> {
    return api
      .post<OmsBulkShippingFeeResponse>('/oms/orders/adjust-shipping-fee-bulk', input)
      .then((r) => r.data);
  },

  confirm(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/confirm`).then((r) => r.data);
  },

  reject(id: string, reason?: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/reject`, { reason })
      .then((r) => r.data);
  },

  timeline(id: string) {
    return api.get<OmsOrderEvent[]>(`/oms/orders/${id}/timeline`).then((r) => r.data);
  },

  getShippingMovement(id: string): Promise<OmsShippingMovementResult> {
    return api
      .get<OmsShippingMovementResult>(`/oms/orders/${id}/shipping-movement`)
      .then((r) => r.data);
  },

  allocate(id: string, warehouseId?: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/allocate`, { warehouseId })
      .then((r) => r.data);
  },

  releaseAllocation(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/release-allocation`).then((r) => r.data);
  },

  outForDelivery(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/out-for-delivery`).then((r) => r.data);
  },

  recordExternalFulfillment(id: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/external-fulfillment`)
      .then((r) => r.data);
  },

  delivered(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/delivered`).then((r) => r.data);
  },

  revertDelivery(id: string, reason: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/delivery-revert`, { reason })
      .then((r) => r.data);
  },

  returned(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/returned`).then((r) => r.data);
  },

  /** M1-05 (D-134): `body.lines` = the receipt form (good quantity per line); no body = full receipt. */
  confirmReturnReceipt(id: string, body?: import('../lib/m1-05-return-receipt').ReceiptPayload) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/confirm-return-receipt`, body).then((r) => r.data);
  },

  /** M1-03 (D-135): clears the "needs follow-up" flag (audited). The order status stays as it is. */
  markFollowedUp(id: string, note?: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/follow-up/mark-followed-up`, markFollowedUpBody(note))
      .then((r) => r.data);
  },

  undoConfirmedReturn(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/undo-confirmed-return`).then((r) => r.data);
  },

  /** M1-01 (D-127): records a failed attempt (a movement entry); the status stays Out for delivery. */
  /** M1-01b (D-127): a staff entry in the movement log. The order status never changes. */
  addMovementEntry(id: string, selection: MovementEntrySelection, comment?: string, commentForClient?: boolean) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/movement-entries`, movementEntryBody(selection, comment, commentForClient))
      .then((r) => r.data);
  },

  /** Owner 2026-12-11: removes a staff movement entry added by mistake (hidden from everyone). */
  removeMovementEntry(id: string, entryId: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/movement-entries/${entryId}/remove`).then((r) => r.data);
  },

  recordFailedAttempt(id: string, comment?: string) {
    return api
      .post<OmsOrderDetail>(`/oms/orders/${id}/failed-delivery`, failedAttemptBody(comment))
      .then((r) => r.data);
  },

  complete(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/complete`).then((r) => r.data);
  },

  collectCod(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/cod/collect`).then((r) => r.data);
  },

  settleCod(id: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/cod/settle`).then((r) => r.data);
  },

  /** FIN-0181 (D-090): staff give a reason; FIN-0197 (D-092): the carrier cancel is optional and sent after. */
  cancel(id: string, body: { reason: string; alsoCancelAtCarrier?: boolean }) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/cancel`, body).then((r) => r.data);
  },

  /** FIN-0196: the cancellation records of an order, newest first. */
  cancellations(id: string) {
    return api.get<OmsOrderCancellation[]>(`/oms/orders/${id}/cancellations`).then((r) => r.data);
  },

  /** FIN-0193 "Goods are back" (D-091); `locations` maps an original location to the chosen one (Q-32). */
  restoreCancelledStock(id: string, locations?: Record<string, string>) {
    return api.post(`/oms/orders/${id}/cancellation/restore-stock`, { locations }).then((r) => r.data);
  },

  /** FIN-0188: mark the live shipment of a cancelled order as handled. */
  markCancelShipmentHandled(id: string, note: string) {
    return api.post(`/oms/orders/${id}/cancellation/shipment-handled`, { note }).then((r) => r.data);
  },

  /** FIN-0188: cancelled orders whose carrier shipment is still live. */
  cancelledLiveShipments() {
    return api.get<OmsCancelledLiveShipment[]>('/oms/orders/cancelled-live-shipments').then((r) => r.data);
  },

  /** D-095: what a revert would restore, and every blocker. */
  revertCancelPreview(id: string) {
    return api.get<OmsRevertCancelPreview>(`/oms/orders/${id}/cancel-revert/preview`).then((r) => r.data);
  },

  cancelShipment(id: string, reason?: string, force?: boolean) {
    return api
      .post<{ result: CancelShipmentResult; order?: OmsOrderDetail }>(
        `/oms/orders/${id}/cancel-shipment`,
        { reason, force },
      )
      .then((r) => r.data);
  },

  cancelShipmentsBulk(ids: string[], reason?: string): Promise<CancelShipmentResult[]> {
    return api
      .post<CancelShipmentResult[]>('/oms/orders/cancel-shipments-bulk', { ids, reason })
      .then((r) => r.data);
  },

  rollbackReturn(id: string, options?: { targetStatus?: 'out_for_delivery' | 'ready_to_ship' }) {
    return api
      .post<OmsRollbackReturnResponse>(`/oms/orders/${id}/rollback-return`, options)
      .then((r) => r.data);
  },

  revertCancel(id: string, reason: string) {
    return api.post<OmsOrderDetail>(`/oms/orders/${id}/cancel-revert`, { reason }).then((r) => r.data);
  },

  // ─── Bulk actions ──────────────────────────────────────────────────────────

  approveBulk(ids: string[]): Promise<OmsBulkApproveResponse> {
    return api
      .post<OmsBulkApproveResponse>('/oms/orders/approve-bulk', { ids })
      .then((r) => r.data);
  },

  confirmBulk(ids: string[]): Promise<OmsBulkConfirmResponse> {
    return api
      .post<OmsBulkConfirmResponse>('/oms/orders/confirm-bulk', { ids })
      .then((r) => r.data);
  },

  cancelBulk(ids: string[], reason: string): Promise<OmsBulkCancelResponse> {
    return api
      .post<OmsBulkCancelResponse>('/oms/orders/cancel-bulk', { ids, reason })
      .then((r) => r.data);
  },

  deliveredBulk(ids: string[]): Promise<OmsBulkStatusTransitionResponse> {
    return api
      .post<OmsBulkStatusTransitionResponse>('/oms/orders/delivered-bulk', { ids })
      .then((r) => r.data);
  },

  recordFailedAttemptBulk(ids: string[], comment?: string): Promise<OmsBulkStatusTransitionResponse> {
    return api
      .post<OmsBulkStatusTransitionResponse>('/oms/orders/failed-delivery-bulk', {
        ids,
        ...failedAttemptBody(comment),
      })
      .then((r) => r.data);
  },

  returnedBulk(ids: string[]): Promise<OmsBulkStatusTransitionResponse> {
    return api
      .post<OmsBulkStatusTransitionResponse>('/oms/orders/returned-bulk', { ids })
      .then((r) => r.data);
  },

  createBatch(ids: string[], name?: string): Promise<{ id: string; batchNumber: string }> {
    return api
      .post<{ id: string; batchNumber: string }>('/oms/batches', { ids, name: name || undefined })
      .then((r) => r.data);
  },

  listBatches(search?: string): Promise<OmsBatchSummary[]> {
    return api
      .get<OmsBatchSummary[]>('/oms/batches', { params: search ? { search } : {} })
      .then((r) => r.data);
  },

  getBatch(id: string): Promise<OmsBatchDetail> {
    return api.get<OmsBatchDetail>(`/oms/batches/${id}`).then((r) => r.data);
  },

  async downloadBatchLabels(id: string, ids: string[], mode: 'download' | 'print'): Promise<WaybillPdfResult> {
    const { printPdfBlob } = await import('../lib/print-pdf-blob');
    const response = await api
      .post<Blob>(`/oms/batches/${id}/labels/pdf`, { ids }, { responseType: 'blob' })
      .catch(async (error) => {
        throw await blobRequestError(error);
      });
    const result = readLabelHeaders(response.headers, ids.length);
    if (mode === 'print') printPdfBlob(response.data);
    else
      saveOmsBlob(
        response.data,
        filenameFromDisposition(response.headers['content-disposition'], `shipping-labels-${result.count}.pdf`),
      );
    return result;
  },

  async downloadBatchInstructionsPdf(id: string, kind: 'full' | 'picking' | 'packing' = 'full'): Promise<void> {
    const response = await api.get<Blob>(`/oms/batches/${id}/instructions/pdf`, {
      params: { kind },
      responseType: 'blob',
    });
    saveOmsBlob(
      response.data,
      filenameFromDisposition(
        response.headers['content-disposition'],
        kind === 'full' ? `batch-instructions-${id}.pdf` : `batch-${kind}-list-${id}.pdf`,
      ),
    );
  },

  addBatchOrders(id: string, ids: string[]): Promise<{ updated?: number; added?: number; [key: string]: unknown }> {
    return api
      .post<{ updated?: number; added?: number; [key: string]: unknown }>(`/oms/batches/${id}/orders`, { ids })
      .then((r) => r.data);
  },

  removeBatchOrders(id: string, ids: string[]): Promise<{ updated: number }> {
    return api.post<{ updated: number }>(`/oms/batches/${id}/remove-orders`, { ids }).then((r) => r.data);
  },

  flagBatchOrders(id: string, ids: string[], note: string): Promise<{ updated: number }> {
    return api
      .post<{ updated: number }>(`/oms/batches/${id}/flag-orders`, { ids, note })
      .then((r) => r.data);
  },

  clearBatchFlags(id: string, ids: string[]): Promise<{ updated: number }> {
    return api.post<{ updated: number }>(`/oms/batches/${id}/clear-flags`, { ids }).then((r) => r.data);
  },

  cancelShipments(id: string, ids?: string[]): Promise<CancelShipmentResult[]> {
    return api
      .post<CancelShipmentResult[]>(`/oms/batches/${id}/cancel-shipments`, { ids: ids ?? [] })
      .then((r) => r.data);
  },
};

export type CodSetStatusByScanResponse = {
  ok: boolean;
  action: 'updated' | 'unchanged';
  codRecordId: string;
  orderNumber: string;
  clientName: string;
  previousStatus: CodRecordStatus;
  status: CodRecordStatus;
  message: string;
};

export const CodApi = {
  async exportExcel(params: {
    companyId?: string;
    status?: CodRecordStatus;
    search?: string;
    createdFrom?: string;
    createdTo?: string;
    amountMin?: number;
    amountMax?: number;
    format?: 'xlsx' | 'csv';
    /** Ticked rows (owner 2026-12-07): the file holds only these. */
    ids?: string[];
  } = {}): Promise<void> {
    const format = params.format ?? 'xlsx';
    const response = await api.post<Blob>('/cod/records/export', { ...params, format }, { responseType: 'blob' });
    saveOmsBlob(
      response.data,
      filenameFromDisposition(
        response.headers['content-disposition'],
        `COD_Report_${params.companyId ? 'Client' : 'All_Clients'}.${format}`,
      ),
    );
  },

  async exportPdf(params: {
    companyId?: string;
    status?: CodRecordStatus;
    search?: string;
    createdFrom?: string;
    createdTo?: string;
    amountMin?: number;
    amountMax?: number;
    ids?: string[];
    /** The report's language (P-007). */
    lang?: 'ar' | 'en';
    /** How the report is sorted and grouped. */
    sort?: CodPdfSort;
    dir?: PdfDirection;
    group?: CodPdfGroup;
  } = {}): Promise<void> {
    const response = await api.post<Blob>('/cod/records/export.pdf', params, { responseType: 'blob' });
    saveOmsBlob(
      response.data,
      filenameFromDisposition(
        response.headers['content-disposition'],
        `COD_Report_${params.companyId ? 'Client' : 'All_Clients'}.pdf`,
      ),
    );
  },

  list(params: {
    companyId?: string;
    status?: CodRecordStatus;
    omsOrderId?: string;
    search?: string;
    createdFrom?: string;
    createdTo?: string;
    amountMin?: number;
    amountMax?: number;
    amountCurrency?: 'USD' | 'SYP';
    limit?: number;
    offset?: number;
  } = {}): Promise<PageResult<CodRecord>> {
    return api.get<PageResult<CodRecord>>('/cod/records', { params }).then((r) => r.data);
  },

  getRecord(id: string) {
    return api.get<CodRecord>(`/cod/records/${id}`).then((r) => r.data);
  },

  byOrder(omsOrderId: string) {
    return api.get<CodRecord | null>(`/cod/by-order/${omsOrderId}`).then((r) => r.data);
  },

  setStatus(id: string, status: CodRecordStatus) {
    return api.patch<CodRecord>(`/cod/records/${id}/status`, { status }).then((r) => r.data);
  },

  /** FIN-0210: one count per COD status for the given filters (status filter ignored). */
  statusCounts(params: Record<string, string | number | undefined> = {}) {
    const { status: _ignored, limit: _l, offset: _o, ...rest } = params;
    return api
      .get<
        Record<CodRecordStatus | 'all', number> & {
          /** Dollars only. */
          amounts?: Partial<Record<CodRecordStatus | 'allValid', string>>;
          /** D-165: every currency on its own. */
          byCurrency?: Array<{ status: CodRecordStatus; currency: string; count: number; amount: string }>;
        }
      >(
        '/cod/records/status-counts',
        { params: rest },
      )
      .then((r) => r.data);
  },

  /** M2-09: read-only — the order and COD record a scanned waybill points at. */
  lookupByScan(code: string) {
    return api
      .get<{
        codRecordId: string;
        omsOrderId: string;
        orderNumber: string;
        clientName: string;
        status: CodRecordStatus;
      }>('/cod/lookup-by-scan', { params: { code } })
      .then((r) => r.data);
  },

  setStatusByScan(code: string, status: CodRecordStatus) {
    return api
      .post<CodSetStatusByScanResponse>('/cod/status-by-scan', { code, status })
      .then((r) => r.data);
  },

  /** D-142: a delivered order's product was broken: its COD becomes 0 (owner, admins, warehouse staff). */
  zeroAfterDelivery(id: string, reason: string) {
    return api.post<CodRecord>(`/cod/records/${id}/zero-after-delivery`, { reason }).then((r) => r.data);
  },

  /** D-146: set the COD of this record's order (0 allowed) or take broken units off it, with a reason. */
  setAmount(id: string, input: SetCodAmountInput) {
    return api.post<SetCodAmountResult>(`/cod/records/${id}/set-amount`, input).then((r) => r.data);
  },

  /** D-146: the same for an order, also before its COD record exists (OMS edit form). */
  setOrderAmount(omsOrderId: string, input: SetCodAmountInput) {
    return api.post<SetCodAmountResult>(`/cod/orders/${omsOrderId}/set-amount`, input).then((r) => r.data);
  },

  addAdjustment(id: string, input: { amount: number; reason: string }) {
    return api.post<CodRecord>(`/cod/records/${id}/adjustments`, input).then((r) => r.data);
  },

  retryGeneration(omsOrderId: string) {
    return api.post<CodRecord>(`/cod/orders/${omsOrderId}/retry`).then((r) => r.data);
  },
};

export const OmsReturnsApi = {
  list(params: {
    companyId?: string;
    omsOrderId?: string;
    status?: OmsReturnStatus;
    search?: string;
    createdFrom?: string;
    createdTo?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<PageResult<OmsReturn>> {
    return api.get<PageResult<OmsReturn>>('/oms/returns', { params }).then((r) => r.data);
  },

  async exportExcel(params: {
    companyId?: string;
    status?: OmsReturnStatus;
    search?: string;
    createdFrom?: string;
    createdTo?: string;
    format?: 'xlsx' | 'csv';
    /** Ticked returns (owner 2026-12-07): the file holds only these. */
    ids?: string[];
  } = {}): Promise<void> {
    const format = params.format ?? 'xlsx';
    const response = await api.post<Blob>('/oms/returns/export', { ...params, format }, { responseType: 'blob' });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename =
      match?.[1] ??
      `oms-returns-${new Date().toISOString().slice(0, 10)}.${format === 'csv' ? 'csv' : 'xlsx'}`;
    const url = URL.createObjectURL(response.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },

  get(id: string) {
    return api.get<OmsReturn>(`/oms/returns/${id}`).then((r) => r.data);
  },

  create(input: CreateOmsReturnInput) {
    return api.post<OmsReturn>('/oms/returns', input).then((r) => r.data);
  },

  approve(id: string, warehouseId?: string) {
    return api
      .post<OmsReturn>(`/oms/returns/${id}/approve`, { warehouseId })
      .then((r) => r.data);
  },

  updatePlan(
    id: string,
    input: {
      executionMode?: 'admin' | 'workers';
      executionPlan?: import('../lib/execution-plan').InboundExecutionPlan;
      notes?: string;
    },
  ) {
    return api.patch<OmsReturn>(`/oms/returns/${id}/plan`, input).then((r) => r.data);
  },

  completeReceiving(id: string) {
    return api
      .post<OmsReturn>(`/oms/returns/${id}/complete-receiving`)
      .then((r) => r.data);
  },

  completePutaway(id: string) {
    return api
      .post<OmsReturn>(`/oms/returns/${id}/complete-putaway`)
      .then((r) => r.data);
  },

  reject(id: string, reason?: string) {
    return api.post<OmsReturn>(`/oms/returns/${id}/reject`, { reason }).then((r) => r.data);
  },

  expressReturn(input: { omsOrderIds: string[]; reason?: string }) {
    return api.post<{
      created: Array<{ omsOrderId: string; orderNumber: string; returnId: string; returnNumber: string }>;
      failed: Array<{ omsOrderId: string; orderNumber?: string; error: string }>;
    }>('/oms/returns/express', input).then((r) => r.data);
  },

  validateForExpress(input: { omsOrderIds: string[] }) {
    return api.post<Array<{
      input: string;
      omsOrderId: string;
      orderNumber: string;
      clientReference: string | null;
      matchedBy?: 'id' | 'orderNumber' | 'clientReference';
      eligible: boolean;
      error?: string;
      lines?: Array<{
        productId: string;
        productName: string;
        productSku: string;
        ordered: number;
        alreadyReturned: number;
        returnable: number;
      }>;
    }>>('/oms/returns/express/validate', input).then((r) => r.data);
  },

  /** Normal Return — resolve order + returnable lines. */
  preview(input: { orderReference: string }) {
    return api
      .post<{
        omsOrderId: string;
        orderNumber: string;
        clientReference: string | null;
        matchedBy?: string;
        lines: Array<{
          productId: string;
          sku: string;
          name: string;
          uom?: string;
          ordered: number;
          alreadyReturned: number;
          returnable: number;
        }>;
      }>('/oms/returns/preview', input)
      .then((r) => r.data);
  },

  /** Normal Return CSV — validate only (no create). */
  validateImport(input: {
    reason?: string;
    rows: Array<{ orderReference: string; productReference: string; quantity: number }>;
  }) {
    return api
      .post<{
        ready: Array<{
          omsOrderId: string;
          orderNumber: string;
          clientReference: string | null;
          lines: Array<{
            productId: string;
            sku: string;
            name: string;
            uom?: string;
            ordered: number;
            alreadyReturned: number;
            returnable: number;
            quantity: number;
          }>;
        }>;
        failed: Array<{
          order_reference: string;
          product_reference: string;
          quantity: number;
          reason: string;
        }>;
      }>('/oms/returns/import/validate', input)
      .then((r) => r.data);
  },

  /** Normal Return CSV/bulk import (creates immediately — prefer validate + Confirm). */
  importRows(input: {
    reason?: string;
    rows: Array<{ orderReference: string; productReference: string; quantity: number }>;
  }) {
    return api
      .post<{
        created: Array<{
          omsOrderId: string;
          orderNumber: string;
          returnId: string;
          returnNumber: string;
        }>;
        failed: Array<{
          order_reference: string;
          product_reference: string;
          quantity: number;
          reason: string;
        }>;
      }>('/oms/returns/import', input)
      .then((r) => r.data);
  },

  confirmReturn(id: string) {
    return api.post<OmsReturn>(`/oms/returns/${id}/confirm`).then((r) => r.data);
  },

  confirmReturnsBulk(ids: string[]): Promise<OmsBulkConfirmReturnsResponse> {
    return api
      .post<OmsBulkConfirmReturnsResponse>('/oms/returns/confirm-bulk', { ids })
      .then((r) => r.data);
  },

  confirmReturnByScan(code: string): Promise<OmsConfirmReturnByScanResponse> {
    return api
      .post<OmsConfirmReturnByScanResponse>('/oms/returns/confirm-by-scan', { code })
      .then((r) => r.data);
  },

  rollbackReturn(
    id: string,
    options?: { targetStatus?: 'out_for_delivery' | 'ready_to_ship' },
  ): Promise<OmsRollbackReturnResponse> {
    return api
      .post<OmsRollbackReturnResponse>(`/oms/returns/${id}/rollback`, options)
      .then((r) => r.data);
  },
};

export interface CancelShipmentResult {
  success: boolean;
  status: 'cancelled' | 'pending_confirmation' | 'unsupported' | 'refused' | 'error';
  message: string;
  orderId: string;
  orderNumber: string;
  providerCode?: string | null;
  carrierName?: string | null;
  awb?: string | null;
  errorCode?: string | null;
}

export interface OmsRollbackReturnResponse {
  returnId: string;
  returnNumber: string;
  omsOrderId: string;
  orderNumber: string;
  restoredStatus: string;
  carrierReactivationStatus: 'active' | 'reshipment_required' | 'reshipped';
  reversedLinesCount: number;
  message: string;
  newAwb?: string;
}

export interface OmsConfirmReturnByScanResponse {
  ok: boolean;
  action: 'confirmed' | 'already_completed' | 'created_and_confirmed';
  returnId?: string;
  returnNumber?: string;
  orderNumber?: string;
  clientName?: string;
  message: string;
}

/** Milestone 14: result of `GET /oms/orders/:id/delete-check`. */
/** Milestone 6: one carrier event as the admin order page shows it. */
export type OmsCarrierEvent = {
  id: string;
  at: string;
  receivedAt: string;
  providerCode: string;
  carrierStatus: string;
  description: string | null;
  normalizedStatus: string | null;
  classification: 'pre_handover' | 'post_handover' | 'ambiguous' | null;
  classificationReason: string | null;
  classificationText: string | null;
  recordStatus: string;
  missedWhileStopped: boolean;
  needsReview: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  source: string | null;
};

export type OmsCarrierEvents = {
  orderId: string;
  orderNumber: string;
  updates: {
    enabled: boolean;
    disabledAt: string | null;
    disabledBy: string | null;
    disabledByName: string | null;
    reason: string | null;
    automatic: boolean;
    canSwitch: boolean;
    reenableBlockedReason: string | null;
    missedCount: number;
  };
  openFlags: number;
  events: OmsCarrierEvent[];
};

export type OmsOrderDeleteCheck = {
  orderId: string;
  orderNumber: string;
  status: string;
  allowedRole: boolean;
  deletable: boolean;
  blockers: Array<{ code: string; message: string }>;
};

/** D-146: new COD (0 allowed) or broken units taken off at their order-line price; reason required. */
export type SetCodAmountInput = {
  amount?: number;
  brokenUnits?: Array<{ productId: string; quantity: number }>;
  reason: string;
};

export type SetCodAmountResult = {
  omsOrderId: string;
  previousAmount: string;
  codAmount: string;
  codRecord: CodRecord | null;
};
