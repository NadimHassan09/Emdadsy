import type { ClientLatestMovement, ClientOrderContentsLine } from '../lib/client-order-columns';
import type { ShippingFeeState } from '../../../shared/lib/money-text';
import { apiClient } from './apiClient';

export type ClientOmsCodStatus = 'pending' | 'collected' | 'remitted' | 'settled' | 'returned';

export type ClientOmsOrderStatus =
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

export type ClientOmsPaymentMethod = 'COD' | 'PREPAID' | 'CREDIT';

export interface CreateClientOmsOrderLineInput {
  productId: string;
  requestedQuantity: number;
  /** Null only on an edit of a prepaid order: the old price is removed (D-159). */
  unitPrice?: number | null;
}

export interface CreateClientOmsOrderInput {
  requiredShipDate: string;
  recipientName?: string;
  recipientPhone?: string;
  shippingPhoneCountry?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  addressLine2?: string;
  shippingReceiverLat?: number;
  shippingReceiverLng?: number;
  babelNeighbourhoodId?: number;
  notes?: string;
  storeChannel?: string;
  paymentMethod?: ClientOmsPaymentMethod;
  /** The currency the prices were typed in; the server refuses another one than the switch's. */
  currency: 'USD' | 'SYP';
  lines: CreateClientOmsOrderLineInput[];
}

export interface ClientOmsOrderListItem {
  id: string;
  orderNumber: string;
  status: ClientOmsOrderStatus;
  companyId: string;
  company?: { id: string; name: string } | null;
  recipientName?: string | null;
  city?: string | null;
  storeChannel?: string | null;
  paymentMethod?: string | null;
  carrier?: string | null;
  total?: string | null;
  currency?: string | null;
  /** Owner 2026-12-12: the list shows the COD and EMDAD's shipping fee as separate columns. */
  codAmount?: string | null;
  shippingFee?: string | number | null;
  outboundOrderId?: string | null;
  linkedOutboundOrder?: { id: string; orderNumber: string; status: string } | null;
  createdAt: string;
  updatedAt: string;
  needsInformation?: boolean;
  /** FIN-0222: delivered, with a completed return (a badge; the status stays Delivered). */
  partiallyDelivered?: boolean;
  /** P-012: repeated contact failures; the order is under "With a failed attempt" too. */
  needsFollowUp?: boolean;
  /** M2-02a: products in the order. */
  contents?: ClientOrderContentsLine[];
  /** M2-02a, D-154: the newest card of the order page (EMDAD step name and reason, never carrier wording). */
  latestMovement?: ClientLatestMovement | null;
}

export interface ClientOmsOrderPage {
  items: ClientOmsOrderListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface ClientOmsOrderEvent {
  id: string;
  eventType: string;
  createdAt: string;
  payload?: Record<string, unknown> | null;
  creator?: { id: string; fullName: string } | null;
}

export interface ClientOmsOrderDetail {
  id: string;
  orderNumber: string;
  status: ClientOmsOrderStatus;
  destinationAddress: string;
  recipientName?: string | null;
  recipientPhone?: string | null;
  city?: string | null;
  district?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  deliveryInstructions?: string | null;
  paymentMethod?: string | null;
  subtotal?: string | null;
  shippingFee?: string | null;
  /** D-181: only on a SYP order: whether `shippingFee` (in SYP) is an estimate, the final amount or not known yet. */
  shippingFeeState?: ShippingFeeState | null;
  codAmount?: string | null;
  currency?: string | null;
  codStatus?: ClientOmsCodStatus | null;
  codCollectedAt?: string | null;
  codRemittedAt?: string | null;
  allocationStatus?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  clientReference?: string | null;
  notes?: string | null;
  storeChannel?: string | null;
  requiredShipDate: string;
  createdAt: string;
  confirmedAt?: string | null;
  outForDeliveryAt?: string | null;
  deliveredAt?: string | null;
  returnedAt?: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  cancelledFromStatus?: string | null;
  revertCancelToStatus?: string | null;
  canRevertCancel?: boolean;
  needsInformation?: boolean;
  partiallyDelivered?: boolean;
  /** P-012: repeated contact failures; the order is under "With a failed attempt" too. */
  needsFollowUp?: boolean;
  importBatchId?: string | null;
  company?: { id: string; name: string } | null;
  linkedOutboundOrder?: { id: string; orderNumber: string; status: string } | null;
  warehouseStatus?: string | null;
  lines: Array<{
    id: string;
    lineNumber: number;
    requestedQuantity: string;
    unitPrice?: string | null;
    lineTotal?: string | null;
    discountAmount?: string | null;
    product?: { id: string; sku: string; name: string };
  }>;
  timeline?: ClientOmsOrderEvent[];
}

export interface ClientCodReportRow {
  id: string;
  orderNumber: string;
  status: string;
  recipientName: string | null;
  codAmount: string | null;
  codStatus: ClientOmsCodStatus | null;
  codCollectedAt: string | null;
  codRemittedAt: string | null;
  currency: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface ClientCodReportPage {
  items: ClientCodReportRow[];
  total: number;
  limit: number;
  offset: number;
  summary: {
    orderCount: number;
    /** Dollars only. */
    totalCodAmount: string;
    /** D-165: one total per currency. */
    totals?: Array<{ currency: string; amount: string }>;
    statusCounts?: Record<string, number>;
  };
}

export type ClientOmsTotalOp = 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
export type ClientOmsOperationalStage =
  | 'picking'
  | 'packing'
  | 'shipping_details'
  | 'shipping_confirmation';

/** Filters shared by the orders list and nav-counts (never includes companyId). */
export interface ClientOmsOrdersFilterParams {
  orderSearch?: string;
  storeChannel?: string;
  createdFrom?: string;
  createdTo?: string;
  /** Which date createdFrom / createdTo apply to (owner 2026-12-13); absent = creation date. */
  dateMode?: 'created' | 'closed' | 'shipped';
  customer?: string;
  phone?: string;
  city?: string;
  carrier?: string;
  startOrderNo?: string;
  endOrderNo?: string;
  totalOp?: ClientOmsTotalOp;
  totalValue?: string;
}

export async function fetchClientOmsOrders(
  params: ClientOmsOrdersFilterParams & {
    limit?: number;
    offset?: number;
    status?: ClientOmsOrderStatus;
    operationalStage?: ClientOmsOperationalStage;
    /** M1-01 (D-127): only Out for delivery orders with a failed attempt (sent only as `true`). */
    failedAttempt?: true;
  },
): Promise<ClientOmsOrderPage> {
  const { data } = await apiClient.get<ClientOmsOrderPage>('/oms/orders', { params });
  return data;
}

export type ClientOmsStatusSummary = {
  total: number;
  byStatus: Partial<Record<ClientOmsOrderStatus, number>>;
  storeChannels: string[];
};

export type ClientOmsOrdersNavCounts = {
  total: number;
  byStatus: Record<string, number>;
};

export async function fetchClientOmsStatusSummary(params: {
  storeChannel?: string;
  createdFrom?: string;
  createdTo?: string;
}): Promise<ClientOmsStatusSummary> {
  const { data } = await apiClient.get<ClientOmsStatusSummary>('/oms/orders/status-summary', {
    params,
  });
  return data;
}

export async function fetchClientOmsNavCounts(
  params: ClientOmsOrdersFilterParams = {},
): Promise<ClientOmsOrdersNavCounts> {
  const { data } = await apiClient.get<ClientOmsOrdersNavCounts>('/oms/orders/nav-counts', {
    params,
  });
  return data;
}

export async function fetchClientOmsOrder(id: string): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.get<ClientOmsOrderDetail>(`/oms/orders/${id}`);
  return data;
}

export async function fetchClientOmsTimeline(id: string): Promise<ClientOmsOrderEvent[]> {
  const { data } = await apiClient.get<ClientOmsOrderEvent[]>(`/oms/orders/${id}/timeline`);
  return data;
}

export type ClientShipmentMovementEvent = {
  timestamp: string;
  title: string;
  originalDescription?: string | null;
  location?: string | null;
  notes?: string | null;
  color?: 'default' | 'info' | 'success' | 'error' | 'warning';
  code?: string | null;
  source?: 'carrier' | 'emdad';
  /** M1-01b (D-127): the EMDAD label. `title` holds the Arabic label; nothing else of the entry is shown. */
  labelKey?: string;
  /** The step without a carrier prefix (icon and colour, same as the admin). */
  styleKey?: string | null;
  labelAr?: string;
  labelEn?: string;
  /** D-145: the delivery city of the "reached the delivery city" step (the only place a client sees). */
  deliveryCity?: string | null;
  /** D-145: a comment staff chose to show the client (carrier names and phone numbers removed). */
  comment?: string | null;
  /** D-154: why the contact or the delivery failed, in EMDAD's own words. */
  reasonAr?: string | null;
  reasonEn?: string | null;
};

export type ClientOmsShippingMovementResult = {
  awb: string | null;
  isDelivered?: boolean;
  statusLabel?: string;
  statusColor?: string;
  events: ClientShipmentMovementEvent[];
  message?: string;
  error?: string;
  lookupState?: 'ok' | 'not_found' | 'error' | null;
  shipmentState?: 'active' | 'cancelled' | 'superseded' | null;
  cancellationUnconfirmed?: boolean;
  /** Always null for clients — company name must not appear. */
  providerName?: null;
  providerCode?: null;
};

/** Full carrier tracking history (not OMS milestones). Provider name omitted by API. */
export async function fetchClientOmsShippingMovement(
  id: string,
  /** D-156: only the steps already saved, an answer without the wait for the live check. */
  opts: { savedOnly?: boolean } = {},
): Promise<ClientOmsShippingMovementResult> {
  const { data } = await apiClient.get<ClientOmsShippingMovementResult>(
    `/oms/orders/${id}/shipping-movement`,
    opts.savedOnly ? { params: { saved: 1 } } : undefined,
  );
  return data;
}

export async function createClientOmsOrder(
  input: CreateClientOmsOrderInput,
): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.post<ClientOmsOrderDetail>('/oms/orders', input);
  return data;
}

export async function confirmClientOmsOrder(id: string): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.post<ClientOmsOrderDetail>(`/oms/orders/${id}/confirm`);
  return data;
}

export type ClientOmsBulkConfirmResult = {
  requested: number;
  confirmed: number;
  failed: number;
  confirmedOrders: Array<{ id: string; orderNumber: string }>;
  failures: Array<{ id: string; orderNumber: string | null; error: string }>;
};

export async function confirmClientOmsOrdersBulk(
  ids: string[],
): Promise<ClientOmsBulkConfirmResult> {
  const { data } = await apiClient.post<ClientOmsBulkConfirmResult>('/oms/orders/confirm-bulk', {
    ids,
  });
  return data;
}

/** FIN-0187 (D-015): a client may give a reason; it is never required. */
export async function cancelClientOmsOrder(id: string, reason?: string): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.post<ClientOmsOrderDetail>(`/oms/orders/${id}/cancel`, reason?.trim() ? { reason: reason.trim() } : {});
  return data;
}

export async function revertCancelClientOmsOrder(id: string): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.post<ClientOmsOrderDetail>(`/oms/orders/${id}/cancel-revert`, {});
  return data;
}

export async function cancelClientOmsOrdersBulk(
  ids: string[],
  reason?: string,
): Promise<{
  requested: number;
  cancelled: number;
  failed: number;
  cancelledOrders: Array<{ id: string; orderNumber: string }>;
  failures: Array<{ id: string; orderNumber: string | null; error: string }>;
}> {
  const { data } = await apiClient.post('/oms/orders/cancel-bulk', reason?.trim() ? { ids, reason: reason.trim() } : { ids });
  return data;
}

export type ClientOmsExportColumn = {
  id: string;
  labelEn: string;
  labelAr: string;
};

export async function fetchClientOmsExportColumns(): Promise<ClientOmsExportColumn[]> {
  const { data } = await apiClient.get<ClientOmsExportColumn[]>('/oms/orders/export/columns');
  return data;
}

export async function downloadClientOmsExport(payload: {
  columnIds: string[];
  arabicHeaders?: boolean;
  ids?: string[];
  orderSearch?: string;
  status?: string;
  storeChannel?: string;
  createdFrom?: string;
  createdTo?: string;
}): Promise<void> {
  const response = await apiClient.post<Blob>('/oms/orders/export', payload, {
    responseType: 'blob',
  });
  const disposition = response.headers['content-disposition'] as string | undefined;
  const match = disposition?.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? `oms-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function fetchClientCodReport(params: {
  limit?: number;
  offset?: number;
  codStatus?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<ClientCodReportPage> {
  const { data } = await apiClient.get<ClientCodReportPage>('/oms/cod-report', { params });
  return data;
}

export async function downloadClientCodReportExcel(params: {
  codStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  format?: 'xlsx' | 'csv';
}): Promise<void> {
  const format = params.format ?? 'xlsx';
  const response = await apiClient.get<Blob>('/oms/cod-report/export', {
    params: {
      codStatus: params.codStatus,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      format,
    },
    responseType: 'blob',
  });
  const disposition = response.headers['content-disposition'] as string | undefined;
  const match = disposition?.match(/filename="([^"]+)"/);
  const filename =
    match?.[1] ?? `cod-report-${new Date().toISOString().slice(0, 10)}.${format}`;
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface UpdateClientOmsOrderInput {
  requiredShipDate?: string;
  recipientName?: string;
  recipientPhone?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  /** null clears the street (M2-08). */
  addressLine2?: string | null;
  notes?: string;
  paymentMethod?: ClientOmsPaymentMethod;
  /** M1-07 (D-131.1): the complete new product list (one line per product). */
  lines?: CreateClientOmsOrderLineInput[];
}

/** Allowed until the warehouse approves the order (M1-07: including after the client confirmed it). */
export async function updateClientOmsOrder(
  id: string,
  input: UpdateClientOmsOrderInput,
): Promise<ClientOmsOrderDetail> {
  const { data } = await apiClient.patch<ClientOmsOrderDetail>(`/oms/orders/${id}`, input);
  return data;
}

/* FIN-0191 / D-014: there is no client delete. A client cancels its order; staff delete a cancelled order. */
