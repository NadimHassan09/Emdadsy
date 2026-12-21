import { PageResult, api } from './client';
import type { OrderExecutionMode, OutboundExecutionPlan } from '../lib/execution-plan';
import type {
  CarrierShipment,
  ShippingConfigPayload,
  ShippingDeliveryType,
  ShippingMethod,
  ShippingPackageType,
  ShippingPayer,
  ShippingPickupType,
} from './shipping';

export type OutboundOrderStatus =
  | 'draft'
  | 'pending_approval'
  | 'pending_stock'
  | 'confirmed'
  | 'allocated'
  | 'picking'
  | 'packing'
  | 'waiting_for_shipping_method'
  | 'waiting_for_shipping_details'
  | 'ready_to_ship'
  | 'out_for_delivery'
  | 'shipped'
  | 'externally_fulfilled'
  | 'delivered'
  | 'returned'
  | 'cancelled';

export interface OutboundOrderLine {
  id: string;
  outboundOrderId: string;
  productId: string;
  requestedQuantity: string;
  pickedQuantity: string;
  specificLotId: string | null;
  status: 'pending' | 'picking' | 'done' | 'short' | 'cancelled';
  lineNumber: number;
  product?: {
    id: string;
    sku: string;
    name: string;
    barcode?: string | null;
    trackingType: 'none' | 'lot' | 'package';
    uom: string;
    imagePath?: string | null;
    weightKg?: string | number | null;
    volumeCbm?: string | number | null;
    lengthCm?: string | number | null;
    widthCm?: string | number | null;
    heightCm?: string | number | null;
  };
}

export interface OutboundStockReservation {
  id: string;
  productId: string;
  locationId: string;
  lotId: string | null;
  outboundOrderLineId: string | null;
  quantity: string;
  status: 'active' | 'released' | 'fulfilled' | string;
  product?: { id: string; sku: string; name: string };
  location?: { id: string; fullPath: string; barcode?: string | null };
  lot?: { id: string; lotNumber: string } | null;
}

export interface OutboundOrder {
  id: string;
  companyId: string;
  orderNumber: string;
  status: OutboundOrderStatus;
  /** D-139 (owner 2026-12-13): SKUs still to measure; the order waits at approval until none. */
  needsMeasuring?: string[];
  destinationAddress: string;
  city?: string | null;
  district?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  requiredShipDate: string;
  carrier: string | null;
  trackingNumber: string | null;
  clientReference?: string | null;
  notes: string | null;
  requiresPacking: boolean;
  confirmedAt: string | null;
  shippedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  currency?: string | null;
  executionMode?: OrderExecutionMode | null;
  executionPlan?: OutboundExecutionPlan | null;
  /** Present when this outbound is the warehouse execution for an OMS order. */
  omsOrder?: { id: string; orderNumber: string; currency?: string | null } | null;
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
  shippingQuotedPrice?: string | number | null;
  shippingQuotedCurrency?: string | null;
  shippingServiceId?: string | null;
  shippingHubId?: string | null;
  shippingPackages?: Array<{
    lines: Array<{ productId: string; quantity: number }>;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
  }> | null;
  shippingPhoneCountry?: string | null;
  babelNeighbourhoodId?: number | null;
  codAmount?: string | number | null;
  carrierShipments?: CarrierShipment[];
  lines?: OutboundOrderLine[];
  stockReservations?: OutboundStockReservation[];
  company?: { id: string; name: string; logoUrl?: string | null };
  _count?: { lines: number };
}

export interface CreateOutboundOrderInput extends ShippingConfigPayload {
  companyId?: string;
  destinationAddress: string;
  requiredShipDate: string;
  carrier?: string;
  notes?: string;
  /** Default true when omitted. */
  requiresPacking?: boolean;
  executionMode?: OrderExecutionMode;
  executionPlan?: OutboundExecutionPlan;
  lines: Array<{
    productId: string;
    requestedQuantity: number;
    specificLotId?: string;
  }>;
}

/** Optional body; `warehouseId` required when backend `TASK_ONLY_FLOWS=true`. */
export interface ConfirmOutboundBody {
  warehouseId?: string;
}

export type QuickDirectedOutboundReasonCode =
  | 'consumption'
  | 'damage'
  | 'sample'
  | 'scrap'
  | 'other';

export interface QuickDirectedPickSlice {
  locationId: string;
  locationLabel: string;
  quantity: string;
  lotNumber: string | null;
}

export interface QuickDirectedOutboundResult {
  orderId: string;
  orderNumber: string;
  status: OutboundOrderStatus;
  product: {
    id: string;
    sku: string;
    name: string;
    barcode: string | null;
    uom: string;
  };
  totalQuantity: string;
  reasonCode: QuickDirectedOutboundReasonCode;
  directedPick: QuickDirectedPickSlice[];
  messageEn: string;
  messageAr: string;
}

export interface QuickDirectedOutboundInput {
  warehouseId: string;
  companyId?: string;
  productCode: string;
  quantity: number;
  reasonCode: QuickDirectedOutboundReasonCode;
}

export type OutboundImportRowError = {
  rowNumber: number;
  externalReference: string | null;
  reason: string;
};

export type OutboundImportValidateResult = {
  batchId: string;
  totalRows: number;
  orderCount: number;
  validOrders: number;
  invalidOrders: number;
  duplicateInFile: number;
  duplicateInDb: number;
  errors: OutboundImportRowError[];
};

export type OutboundImportExecuteResult = {
  batchId: string;
  imported: number;
  failed: number;
  skippedDuplicates: number;
  createdOrderNumbers: string[];
  errors: OutboundImportRowError[];
};

// ─── Bulk API types ────────────────────────────────────────────────────────────

export interface BulkItemResult {
  outboundOrderId: string;
  orderNumber: string;
  status: string;
  awb?: string | null;
  note?: string;
}

export interface BulkItemFailure {
  outboundOrderId: string;
  orderNumber: string | null;
  error: string;
}

export interface BulkIdsResponse {
  requested: number;
  completed: number;
  failed: number;
  completedOrders: BulkItemResult[];
  failures: BulkItemFailure[];
}

export interface BulkProcessOutboundItem {
  outboundOrderId: string;
  executionMode: 'admin' | 'workers';
  requiresPacking: boolean;
  warehouseId: string;
  packingLocationId?: string;
  dispatchDockId: string;
}

export interface BulkShippingDetailsItem {
  outboundOrderId: string;
  shippingMethod: ShippingMethod;
  shippingProviderCode?: string;
  city?: string;
  district?: string;
  addressLine1?: string;
  addressLine2?: string;
  recipientName?: string;
  recipientPhone?: string;
  shippingPackageType?: ShippingPackageType;
  shippingContents?: string;
  shippingDeliveryType?: ShippingDeliveryType;
  shippingPickupType?: ShippingPickupType;
  shippingPayer?: ShippingPayer;
  shippingWeightKg?: number;
  shippingVolumeCbm?: number;
  babelNeighbourhoodId?: number;
  shippingReceiverLat?: number;
  shippingReceiverLng?: number;
}

export interface ShippingDetailsPreviewItem {
  outboundOrderId: string;
  orderNumber: string;
  omsOrderNumber: string | null;
  status: string | null;
  executionMode: string | null;
  companyId: string;
  companyName: string | null;
  ready: boolean;
  issues: string[];
  prefill: {
    recipientName: string | null;
    recipientPhone: string | null;
    city: string | null;
    district: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    shippingMethod: ShippingMethod;
    shippingProviderCode: string | null;
    shippingPackageType: ShippingPackageType | null;
    shippingContents: string | null;
    shippingDeliveryType: ShippingDeliveryType | null;
    shippingPickupType: ShippingPickupType | null;
    shippingPayer: ShippingPayer | null;
    shippingWeightKg: number | null;
    shippingVolumeCbm: number | null;
    shippingPackagesCount: number;
    currency: string;
    babelNeighbourhoodId: number | null;
    shippingReceiverLat: number | null;
    shippingReceiverLng: number | null;
  };
}

export interface ShippingDetailsPreviewResponse {
  orders: ShippingDetailsPreviewItem[];
}

/** D-151: what the edit window needs besides the order. */
export interface OutboundEditContext {
  orderId: string;
  /** Set when the outbound was made from an OMS order: that order is edited instead. */
  omsOrderId: string | null;
  editVersion: string;
  planEditable: boolean;
  carrier: { name: string | null } | null;
}

export const OutboundApi = {
  async list(params: {
    warehouseId?: string;
    companyId?: string;
    status?: OutboundOrderStatus;
    orderSearch?: string;
    createdFrom?: string;
    createdTo?: string;
    quickDirectedOnly?: boolean;
    limit?: number;
    offset?: number;
  } = {}): Promise<PageResult<OutboundOrder>> {
    const { data } = await api.get<PageResult<OutboundOrder>>('/outbound-orders', {
      params: { limit: 200, ...params },
    });
    return data;
  },

  /** Downloads CSV for the current outbound list filters (server-side filtered). */
  async exportDownload(params: {
    warehouseId?: string;
    companyId?: string;
    orderSearch?: string;
    status?: OutboundOrderStatus;
    createdFrom?: string;
    createdTo?: string;
    quickDirectedOnly?: boolean;
  } = {}): Promise<void> {
    const response = await api.get<Blob>('/outbound-orders/export', {
      params,
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `outbound-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

    exportColumns(): Promise<Array<{ id: string; labelEn: string; labelAr: string }>> {
    return api
      .get<Array<{ id: string; labelEn: string; labelAr: string }>>('/outbound-orders/export/columns')
      .then((r) => r.data);
  },

  async exportDownloadPost(body: Record<string, unknown>): Promise<void> {
    const response = await api.post<Blob>('/outbound-orders/export', body, {
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `outbound-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

  async downloadImportTemplate(): Promise<void> {
    const response = await api.get<Blob>('/outbound-orders/import/template', {
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const match = disposition?.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? 'outbound-orders-import-template.csv';
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  },

  validateImport(file: File): Promise<any> {
    const body = new FormData();
    body.append('file', file);
    return api.post(`/outbound-orders/import/validate`, body).then((r) => r.data);
  },

  importOrders(file: File, companyId: string): Promise<any> {
    const body = new FormData();
    body.append('file', file);
    body.append('companyId', companyId);
    return api.post(`/outbound-orders/import`, body).then((r) => r.data);
  },

  async get(id: string): Promise<OutboundOrder> {
    const { data } = await api.get<OutboundOrder>(`/outbound-orders/${id}`);
    return data;
  },
  async create(input: CreateOutboundOrderInput): Promise<OutboundOrder> {
    const headers = input.companyId ? { 'X-Company-Id': input.companyId } : undefined;
    const { data } = await api.post<OutboundOrder>('/outbound-orders', input, { headers });
    return data;
  },
  async editContext(id: string): Promise<OutboundEditContext> {
    const { data } = await api.get<OutboundEditContext>(`/outbound-orders/${id}/edit-context`);
    return data;
  },
  /** D-151: staff edit the order in any status; stock follows by the difference. */
  async edit(
    id: string,
    body: {
      requiredShipDate?: string;
      destinationAddress?: string;
      notes?: string;
      lines?: Array<{ productId: string; quantity: number }>;
      requiresPacking?: boolean;
      executionMode?: OrderExecutionMode;
      executionPlan?: OutboundExecutionPlan;
      editVersion?: string;
      editNote?: string;
    },
  ): Promise<OutboundOrder> {
    const { data } = await api.patch<OutboundOrder>(`/outbound-orders/${id}`, body);
    return data;
  },
  async updatePlan(
    id: string,
    body: ShippingConfigPayload & {
      executionMode?: OrderExecutionMode;
      executionPlan?: OutboundExecutionPlan;
      requiredShipDate?: string;
      notes?: string;
      destinationAddress?: string;
      requiresPacking?: boolean;
    },
  ): Promise<OutboundOrder> {
    const { data } = await api.patch<OutboundOrder>(`/outbound-orders/${id}/plan`, body);
    return data;
  },
  async approve(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/approve`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async completePicking(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/complete-picking`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async completePacking(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/complete-packing`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async completeDispatch(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/complete-dispatch`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async selectShippingMethod(
    id: string,
    body: ShippingConfigPayload & {
      shippingMethod: string;
      shippingProviderCode?: string;
      carrier?: string | null;
      trackingNumber?: string | null;
      city?: string | null;
      district?: string | null;
      addressLine1?: string | null;
      addressLine2?: string | null;
      currency?: string | null;
      shippingPackages?: Array<{
        lines: Array<{ productId: string; quantity: number }>;
        lengthCm: number;
        widthCm: number;
        heightCm: number;
      }> | null;
    },
    companyIdOverride?: string,
  ): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/select-shipping-method`,
      body,
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async saveShippingDetails(
    id: string,
    body: ShippingConfigPayload & {
      carrier?: string | null;
      trackingNumber?: string | null;
      city?: string | null;
      district?: string | null;
      addressLine1?: string | null;
      addressLine2?: string | null;
      currency?: string | null;
      codCollectionCurrency?: string | null;
      codAmount?: number | null;
      recipientName?: string | null;
      recipientPhone?: string | null;
      shippingPackages?: Array<{
        lines: Array<{ productId: string; quantity: number }>;
        lengthCm: number;
        widthCm: number;
        heightCm: number;
      }> | null;
    },
    companyIdOverride?: string,
  ): Promise<OutboundOrder> {
    const { data } = await api.patch<OutboundOrder>(
      `/outbound-orders/${id}/shipping-details`,
      body,
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async sendShippingDetails(
    id: string,
    companyIdOverride?: string,
    body?: {
      quoteFingerprint?: {
        providerCode: string;
        serviceId: string;
        currency: string;
        amount: number;
        deliveryType: string;
        packageType: string;
        weightKg: number;
        destinationKey: string;
        partsKey?: string;
        hubId?: string;
        quotedAt: string;
        expiresAt: string;
      } | null;
      acknowledgeNoExternalShipment?: boolean;
    },
  ): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/shipping-details/send`,
      body ?? {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async completeShippingDetails(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/complete-shipping-details`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  /** @deprecated Prefer stage endpoints; backend advances one stage only. */
  async executeAdmin(id: string, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(
      `/outbound-orders/${id}/execute-admin`,
      {},
      { headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined },
    );
    return data;
  },
  async confirm(id: string, body?: ConfirmOutboundBody, companyIdOverride?: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(`/outbound-orders/${id}/confirm`, body ?? {}, {
      headers: companyIdOverride ? { 'X-Company-Id': companyIdOverride } : undefined,
    });
    return data;
  },
  async cancel(id: string): Promise<OutboundOrder> {
    const { data } = await api.post<OutboundOrder>(`/outbound-orders/${id}/cancel`);
    return data;
  },
  async remove(id: string): Promise<{ id: string; deleted: boolean }> {
    const { data } = await api.delete<{ id: string; deleted: boolean }>(`/outbound-orders/${id}`);
    return data;
  },
  async quickDirected(input: QuickDirectedOutboundInput): Promise<QuickDirectedOutboundResult> {
    const headers = input.companyId ? { 'X-Company-Id': input.companyId } : undefined;
    const { data } = await api.post<QuickDirectedOutboundResult>(
      '/outbound-orders/quick-directed',
      input,
      { headers },
    );
    return data;
  },

  // ─── Bulk stage actions ────────────────────────────────────────────────────

  async bulkProcess(items: BulkProcessOutboundItem[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>('/outbound-orders/bulk/process', { items });
    return data;
  },

  async bulkCompletePicking(ids: string[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>('/outbound-orders/bulk/complete-picking', { ids });
    return data;
  },

  async bulkCompletePacking(ids: string[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>('/outbound-orders/bulk/complete-packing', { ids });
    return data;
  },

  async bulkShippingDetailsPreview(ids: string[]): Promise<ShippingDetailsPreviewResponse> {
    const { data } = await api.post<ShippingDetailsPreviewResponse>(
      '/outbound-orders/bulk/shipping-details/preview',
      { ids },
    );
    return data;
  },

  async bulkShippingDetails(items: BulkShippingDetailsItem[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>('/outbound-orders/bulk/shipping-details', {
      items,
    });
    return data;
  },

  async bulkCompleteDispatch(ids: string[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>('/outbound-orders/bulk/complete-dispatch', { ids });
    return data;
  },

  async bulkCompleteShippingDetails(ids: string[]): Promise<BulkIdsResponse> {
    const { data } = await api.post<BulkIdsResponse>(
      '/outbound-orders/bulk/complete-shipping-details',
      { ids },
    );
    return data;
  },
};
