/** Milestone 15: the client sees storage consumption and which products have no dimensions (FIN-0151). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { clientMissingDimensionsText } from './storage-volume';

const page = () => readFileSync(resolve(__dirname, '../pages/BillingPage.tsx'), 'utf8');

describe('Milestone 15 client storage', () => {
  it('FIN-0151 the client flag names how many products are not counted, in English and Arabic', () => {
    expect(clientMissingDimensionsText(0, false)).toBe('');
    expect(clientMissingDimensionsText(1, false)).toBe('1 product in stock has no dimensions, so its volume is not counted.');
    expect(clientMissingDimensionsText(4, false)).toBe('4 products in stock have no dimensions, so their volume is not counted.');
    expect(clientMissingDimensionsText(4, true)).toContain('4');
    expect(clientMissingDimensionsText(4, true)).not.toBe(clientMissingDimensionsText(4, false));
  });

  it('FIN-0151 the billing page shows the flag next to warehouse capacity and never prices volume', () => {
    const src = page();
    expect(src).toMatch(/missingDimensionProducts/);
    expect(src).toMatch(/clientMissingDimensionsText/);
    expect(src).not.toMatch(/excessVolumeFeePerDay\s*\*|\* *excessVolumeFeePerDay/);
  });
});
