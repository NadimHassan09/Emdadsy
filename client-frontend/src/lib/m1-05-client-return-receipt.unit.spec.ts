/** M1-05 (D-129, D-134): the client sees the good and damaged quantities of a received return, nothing internal. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { clientReturnLineReceipt } from './client-return-receipt';

describe('M1-05 client return receipt quantities', () => {
  it('M1-05 a line not received yet shows dashes', () => {
    expect(clientReturnLineReceipt({ goodQuantity: null, damagedQuantity: null })).toEqual({ good: '—', damaged: '—' });
    expect(clientReturnLineReceipt({})).toEqual({ good: '—', damaged: '—' });
  });

  it('M1-05 a partial receipt shows good and damaged', () => {
    expect(clientReturnLineReceipt({ goodQuantity: '1', damagedQuantity: '1' })).toEqual({ good: '1', damaged: '1' });
    expect(clientReturnLineReceipt({ goodQuantity: '0', damagedQuantity: '2.0000' })).toEqual({ good: '0', damaged: '2' });
  });

  it('M1-05 never exposes the disposition or a location, even when the payload carries one', () => {
    const shown = clientReturnLineReceipt({
      goodQuantity: '1',
      damagedQuantity: '1',
      damagedDisposition: 'scrap',
      targetLocationId: 'loc-1',
    } as never);
    expect(Object.keys(shown).sort()).toEqual(['damaged', 'good']);
  });

  it('M1-05 the return detail page has Good and Damaged columns in both languages', () => {
    const src = readFileSync(resolve(__dirname, '../pages/ReturnDetailPage.tsx'), 'utf8');
    expect(src).toContain('clientReturnLineReceipt(');
    for (const label of ["'Good'", "'سليم'", "'Damaged'", "'تالف'"]) expect(src).toContain(label);
  });
});
