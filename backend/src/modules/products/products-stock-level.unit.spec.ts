/**
 * Owner report (2026-12-07): the client Inventory cards filter the whole catalogue on the server.
 * The level rule is the one the page used per row: out of stock at 0 or less; low up to the product's
 * minimum stock threshold (5 when none is set); in stock above it.
 */
import { productStockLevel } from './products.service';

describe('productStockLevel (client Inventory cards)', () => {
  it.each([
    [0, 0, 'out_of_stock'],
    [-2, 10, 'out_of_stock'],
    [1, 0, 'low_stock'],
    [5, 0, 'low_stock'],
    [6, 0, 'in_stock'],
    [10, 10, 'low_stock'],
    [11, 10, 'in_stock'],
    [3, 2, 'in_stock'],
  ] as const)('available %d, threshold %d -> %s', (available, threshold, level) => {
    expect(productStockLevel(available, threshold)).toBe(level);
  });
});
