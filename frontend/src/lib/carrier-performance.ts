import type { CarrierPerformanceRow } from '../api/business-dashboard';

export type CarrierSortKey = 'name' | 'delivered' | 'returned' | 'inProgress' | 'successRate' | 'returnRate' | 'cost' | 'fee';

/** Cost sorts by the USD average only: another currency is not comparable with it. */
function value(row: CarrierPerformanceRow, key: Exclude<CarrierSortKey, 'name'>): number | null {
  if (key === 'cost') {
    const usd = row.carrierCost?.averages.find((a) => a.currency === 'USD');
    return usd ? Number(usd.average) : null;
  }
  if (key === 'fee') return row.shippingFee?.average != null ? Number(row.shippingFee.average) : null;
  return row[key];
}

/** Rows without the figure stay at the bottom in both directions. */
export function sortCarrierRows(rows: CarrierPerformanceRow[], key: CarrierSortKey, descending: boolean): CarrierPerformanceRow[] {
  const direction = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (key === 'name') return direction * a.name.localeCompare(b.name);
    const x = value(a, key);
    const y = value(b, key);
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return direction * (x - y) || a.name.localeCompare(b.name);
  });
}
