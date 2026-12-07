/**
 * Owner list of 2026-12-07: the client Inventory cards (In stock / Low / Out of stock) filter and count
 * the whole catalogue on the server, not only the rows of the current page.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(process.cwd(), 'src/pages/ProductsPage.tsx'), 'utf8');

describe('client Inventory cards use the server', () => {
  it('sends the selected card as stockLevel and asks for the counts', () => {
    expect(page).toContain('stockLevel: statusFilter');
    expect(page).toContain('withStockLevels: true');
    expect(page).toContain('levelCountsQuery.data?.stockLevelCounts');
  });

  it('no longer filters only the rows of the current page', () => {
    expect(page).not.toContain('rowsWithHealth.filter(');
  });
});
