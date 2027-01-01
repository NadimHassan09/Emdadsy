import { PageResult, api } from './client';

export interface StockQuery {
  productId?: string;
  warehouseId?: string;
  locationId?: string;
  sku?: string;
  /** Substring match on product name or SKU (server-side). */
  productSearch?: string;
  /** Substring match on product name (AND with sku / productBarcode when used). */
  productName?: string;
  /** Substring match on product barcode. */
  productBarcode?: string;
  lotNumber?: string;
  packageId?: string;
  inboundOrderId?: string;
  /** Substring match on inbound order number (receive ledger). */
  inboundOrderNumber?: string;
  locationBarcodeOrId?: string;
  companyId?: string;
  /** Owner report (2026-12-07): the stock cards filter the whole list on the server. */
  stockLevel?: StockLevel;
  /** Also list products whose stock reached zero. */
  includeZero?: boolean;
  limit?: number;
  offset?: number;
}

export type StockLevel = 'in_stock' | 'low_stock' | 'out_of_stock';

/** Card counts over the whole filtered list (returned by the by-product summary). */
export type StockLevelCounts = { all: number; inStock: number; lowStock: number; outOfStock: number };

export interface ProductStockSummaryRow {
  productId: string;
  totalQuantity: string;
  /** On hand equals the total physical quantity; optional for partial realtime patches. */
  onHand?: string;
  reserved?: string;
  available?: string;
  lastMovement?: {
    at: string;
    quantityChange: string;
    movementType: string;
  } | null;
  product: { id: string; sku: string; name: string; uom: string; barcode: string | null };
  client: { id: string; name: string };
}

export interface StockRow {
  id: string;
  companyId: string;
  productId: string;
  locationId: string;
  warehouseId: string;
  lotId: string | null;
  packageId?: string | null;
  quantityOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
  status: 'available' | 'quarantined' | 'awaiting_putaway';
  lastMovementAt: string | null;
  product: { id: string; sku: string; name: string; uom: string };
  location: { id: string; name: string; fullPath: string; barcode: string };
  warehouse: { id: string; code: string; name: string };
  lot: { id: string; lotNumber: string; expiryDate: string | null } | null;
}

export interface StockTotals {
  quantityOnHand: string;
  quantityReserved: string;
  quantityAvailable: string;
}

/** Stock page result, including server-computed totals over the full matching set. */
export interface StockPageResult extends PageResult<StockRow> {
  totals: StockTotals;
}

export interface AvailabilityResult {
  productId: string;
  companyId: string;
  onHand: string;
  reserved: string;
  /** Usable qty; when outboundOrderId is passed, includes that order's own soft-holds. */
  available: string;
  /** Expected return qty from open OMS returns — not part of available/onHand. */
  expectedReturn?: string;
  reservedByThisOrder?: string;
  availableForOrder?: string;
}

/** What a return movement points to: an online-order return or a warehouse return. */
export interface ReturnReference {
  source: 'oms' | 'warehouse';
  number: string;
  omsOrderId: string | null;
  omsOrderNumber: string | null;
}

export interface LedgerRow {
  id: string;
  productId: string;
  companyId: string;
  company: { id: string; name: string };
  lotId: string | null;
  idempotencyKey?: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  locationId: string | null;
  locationLabel: string | null;
  movementType: string;
  isOms?: boolean;
  omsOrderId?: string | null;
  omsOrderNumber?: string | null;
  /** Only on return movements. */
  returnReference?: ReturnReference | null;
  quantity: string;
  quantityChange: string;
  quantityBefore: string | null;
  quantityAfter: string | null;
  referenceType: string;
  referenceId: string;
  createdAt: string;
  notes: string | null;
  product: { id: string; sku: string; name: string };
  lot: { id: string; lotNumber: string } | null;
  operator: { id: string; fullName: string };
}

export interface LedgerEntryResponse {
  lines: LedgerRow[];
}

export interface LedgerQuery {
  productId?: string;
  /** Substring match on product name, SKU, or barcode. */
  productSearch?: string;
  productName?: string;
  sku?: string;
  productBarcode?: string;
  companyId?: string;
  warehouseId?: string;
  movementType?: 'inbound' | 'outbound' | 'oms' | 'return' | 'adjustment' | 'transfer' | string;
  includeInternal?: boolean;
  referenceType?: string;
  referenceId?: string;
  referenceSearch?: string;
  operatorId?: string;
  operatorSearch?: string;
  locationId?: string;
  lotId?: string;
  lotNumber?: string;
  createdFrom?: string;
  createdTo?: string;
  limit?: number;
  offset?: number;
}

export interface BalanceHistoryPoint {
  day: string;
  balance: number;
}

export interface BalanceHistoryResult {
  productId: string;
  currentOnHand: string;
  from: string;
  to: string;
  points: BalanceHistoryPoint[];
}

export interface InternalTransferInput {
  companyId?: string;
  productId: string;
  lotId?: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: number;
}

export interface InternalTransferResult {
  referenceId: string;
  ledger: LedgerRow;
}

function companyHeaders(companyIdOverride?: string) {
  return companyIdOverride ? { headers: { 'X-Company-Id': companyIdOverride } } : undefined;
}

export const InventoryApi = {
  async stock(query: StockQuery = {}): Promise<StockPageResult> {
    const { data } = await api.get<StockPageResult>('/inventory/stock', {
      params: { limit: 200, ...query },
    });
    return data;
  },

  /** Per-product on-hand totals for the main inventory grid. */
  async stockByProductSummary(
    query: StockQuery = {},
  ): Promise<PageResult<ProductStockSummaryRow> & { levelCounts?: StockLevelCounts }> {
    const { data } = await api.get<PageResult<ProductStockSummaryRow> & { levelCounts?: StockLevelCounts }>('/inventory/stock/by-product', {
      params: { limit: 200, ...query },
    });
    return data;
  },

  async balanceHistory(query: {
    productId: string;
    warehouseId?: string;
    companyId?: string;
    from: string;
    to: string;
  }): Promise<BalanceHistoryResult> {
    const { data } = await api.get<BalanceHistoryResult>('/inventory/stock/balance-history', {
      params: query,
    });
    return data;
  },

  async ledger(query: LedgerQuery = {}): Promise<PageResult<LedgerRow>> {
    const { data } = await api.get<PageResult<LedgerRow>>('/inventory/ledger', {
      params: { limit: 100, ...query },
    });
    return data;
  },

  /** One movement by ledger line id + createdAt (composite PK); includes sibling lines with same idempotency key. */
  async ledgerEntry(params: {
    ledgerId: string;
    createdAt: string;
    warehouseId?: string;
    companyIdOverride?: string;
  }): Promise<LedgerEntryResponse> {
    const { data } = await api.get<LedgerEntryResponse>(
      '/inventory/ledger/entry',
      {
        params: {
          ledgerId: params.ledgerId,
          createdAt: params.createdAt,
          warehouseId: params.warehouseId,
        },
      ...(companyHeaders(params.companyIdOverride) ?? {}),
      },
    );
    return data;
  },

  async availability(
    productId: string,
    companyIdOverride?: string,
    outboundOrderId?: string,
  ): Promise<AvailabilityResult> {
    const { data } = await api.get<AvailabilityResult>('/inventory/availability', {
      params: {
        productId,
        ...(companyIdOverride ? { companyId: companyIdOverride } : {}),
        ...(outboundOrderId ? { outboundOrderId } : {}),
      },
      ...(companyHeaders(companyIdOverride) ?? {}),
    });
    return data;
  },

  async internalTransfer(body: InternalTransferInput): Promise<InternalTransferResult> {
    const { data } = await api.post<InternalTransferResult>('/inventory/internal-transfer', body);
    return data;
  },

  /** Branded Excel / CSV of the stock-by-product grid (same filters as the list). */
  async exportStockByProduct(
    query: StockQuery & { format?: 'xlsx' | 'csv' } = {},
  ): Promise<Blob> {
    const { format = 'xlsx', ...params } = query;
    const res = await api.get('/inventory/stock/by-product/export', {
      params: { ...params, format },
      responseType: 'blob',
    });
    return res.data;
  },

  /** Branded Excel / CSV of the inventory ledger (same filters as the list). */
  async exportLedger(
    query: LedgerQuery & { format?: 'xlsx' | 'csv' } = {},
  ): Promise<Blob> {
    const { format = 'xlsx', ...params } = query;
    const res = await api.get('/inventory/ledger/export', {
      params: { ...params, format },
      responseType: 'blob',
    });
    return res.data;
  },
};
