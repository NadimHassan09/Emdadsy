import type { Warehouse } from '../api/warehouses';

/** M2-01: warehouse filter on the admin Inventory page. Warehouses always come from the API. */

export type InventorySearchCategory = 'name' | 'sku' | 'barcode' | 'lotNumber' | 'inboundOrderNumber';

export type InventoryFilters = {
  companyId: string;
  searchCategory: InventorySearchCategory;
  searchQuery: string;
  /** '' = All warehouses. */
  warehouseId: string;
};

export const INVENTORY_FILTER_DEFAULTS: InventoryFilters = {
  companyId: '',
  searchCategory: 'name',
  searchQuery: '',
  warehouseId: '',
};

type WarehouseLike = Pick<Warehouse, 'id' | 'name' | 'city' | 'status' | 'locationCount'>;

/** Offered warehouses: active and holding at least one location (hides empty test warehouses). */
function offeredWarehouses(warehouses: readonly WarehouseLike[] | undefined): WarehouseLike[] {
  return (warehouses ?? []).filter((w) => w.status === 'active' && (w.locationCount ?? 0) > 0);
}

function warehouseLabel(w: WarehouseLike): string {
  const city = w.city?.trim();
  return city ? `${w.name} — ${city}` : w.name;
}

export function inventoryWarehouseOptions(
  warehouses: readonly WarehouseLike[] | undefined,
  allLabel: string,
): { value: string; label: string }[] {
  return [
    { value: '', label: allLabel },
    ...offeredWarehouses(warehouses).map((w) => ({ value: w.id, label: warehouseLabel(w) })),
  ];
}

/** The remembered choice, or '' (All) when it is no longer offered or the list is unknown. */
export function effectiveInventoryWarehouseId(
  savedId: string | undefined,
  warehouses: readonly WarehouseLike[] | undefined,
): string {
  if (!savedId || !warehouses) return '';
  return offeredWarehouses(warehouses).some((w) => w.id === savedId) ? savedId : '';
}

export type InventoryStockParams = {
  /** Client report (2027-01-01): a product that ran out stays on the page, so its history can be opened. */
  includeZero: true;
  warehouseId?: string;
  companyId?: string;
  productName?: string;
  sku?: string;
  productBarcode?: string;
  lotNumber?: string;
  inboundOrderNumber?: string;
  stockLevel?: 'in_stock' | 'low_stock' | 'out_of_stock';
};

const SEARCH_PARAM: Record<InventorySearchCategory, Exclude<keyof InventoryStockParams, 'stockLevel' | 'includeZero'>> = {
  name: 'productName',
  sku: 'sku',
  barcode: 'productBarcode',
  lotNumber: 'lotNumber',
  inboundOrderNumber: 'inboundOrderNumber',
};

/** Same parameters for the list and both exports. Empty values are left out entirely. */
export function buildInventoryStockParams(
  applied: InventoryFilters,
  warehouseId: string,
  /** Owner report (2026-12-07): the selected stock card, filtered on the server ('' = all). */
  stockLevel = '',
): InventoryStockParams {
  const params: InventoryStockParams = { includeZero: true };
  if (stockLevel === 'in_stock' || stockLevel === 'low_stock' || stockLevel === 'out_of_stock') {
    params.stockLevel = stockLevel;
  }
  if (warehouseId) params.warehouseId = warehouseId;
  const companyId = applied.companyId.trim();
  if (companyId) params.companyId = companyId;
  const q = applied.searchQuery.trim();
  const key = SEARCH_PARAM[applied.searchCategory];
  if (q && key) params[key] = q;
  return params;
}

/**
 * ready: the list has answered (stock requests may start; a failure means "All").
 * noWarehouses: the list answered with no active warehouse at all.
 */
export function inventoryWarehouseListState(q: {
  isLoading: boolean;
  isError: boolean;
  data: readonly WarehouseLike[] | undefined;
}): { ready: boolean; failed: boolean; noWarehouses: boolean } {
  if (q.isLoading) return { ready: false, failed: false, noWarehouses: false };
  if (q.isError) return { ready: true, failed: true, noWarehouses: false };
  return { ready: true, failed: false, noWarehouses: (q.data ?? []).length === 0 };
}
