import { useQuery } from '@tanstack/react-query';

import { WarehousesApi } from '../api/warehouses';
import { QK } from '../constants/query-keys';
import { effectiveInventoryWarehouseId, inventoryWarehouseOptions } from '../lib/inventory-warehouse-filter';

/**
 * The warehouse filter of a list page: every warehouse until the person picks one.
 * Never narrow a list with the default warehouse: it hides the orders and movements of the others without a word
 * (INB-2026-00170, 2027-01-01). The default is only for forms that need one warehouse to start from.
 */
export function useWarehouseFilter(allLabel: string) {
  // Same cache entry as the default-warehouse hook and the Stock page.
  const warehouses = useQuery({
    queryKey: [...QK.warehouses, false] as const,
    queryFn: () => WarehousesApi.list(false),
    staleTime: 30 * 60_000,
  });
  const options = inventoryWarehouseOptions(warehouses.data, allLabel);
  return {
    /** The list has answered, or failed (then only "all" is offered). */
    ready: !warehouses.isPending,
    options,
    /** The saved choice, or '' (all) when it is no longer offered. */
    idOf: (savedId: string) => effectiveInventoryWarehouseId(savedId, warehouses.data),
    labelOf: (id: string) => options.find((o) => o.value === id)?.label ?? id,
  };
}
