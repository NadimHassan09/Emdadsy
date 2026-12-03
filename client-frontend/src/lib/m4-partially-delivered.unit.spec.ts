/** FIN-0222: the client orders list and order detail show a Partially delivered badge (not a status). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('FIN-0222 client partially delivered badge', () => {
  it('FIN-0222 the orders list and the order detail show the badge when the order is partially delivered', () => {
    for (const [page, v] of [['EcommerceOrdersPage.tsx', 'row'], ['EcommerceOrderDetailPage.tsx', 'data']] as const) {
      const src = readFileSync(resolve(__dirname, '../pages', page), 'utf8');
      expect(src, page).toContain(`{${v}.partiallyDelivered ? (`);
      expect(src, page).toContain("'Partially delivered'");
    }
  });
});
