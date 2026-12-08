import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { waybillCutWarning } from './oms-waybill-selection';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('waybill cut warning (server prints at most 500 labels)', () => {
  it('warns in English and Arabic when the selection was cut', () => {
    expect(waybillCutWarning({ requested: 1200, limit: 500 }, false)).toBe(
      'Only the first 500 of 1200 labels were printed. Print the rest in another selection.',
    );
    expect(waybillCutWarning({ requested: 1200, limit: 500 }, true)).toBe(
      'تمت طباعة أول 500 بوليصة فقط من أصل 1200. اطبع الباقي في تحديد آخر.',
    );
  });

  it('stays silent when everything fit, at exactly the limit, or the server did not say', () => {
    expect(waybillCutWarning({ requested: 40, limit: 500 }, false)).toBeNull();
    expect(waybillCutWarning({ requested: 500, limit: 500 }, false)).toBeNull();
    expect(waybillCutWarning({ requested: null, limit: null }, true)).toBeNull();
    expect(waybillCutWarning({}, true)).toBeNull();
  });

  it('is shown after the order-list print/download and both batch-page buttons', () => {
    expect(read('../pages/OmsOrdersListPage.tsx')).toMatch(/waybillCutWarning\(result, isArabic\)/);
    const batch = read('../pages/OmsBatchDetailPage.tsx');
    expect(batch.match(/waybillCutWarning\(result, isArabic\)/g)).toHaveLength(2);
  });

  it('reads the new headers from the labels response', () => {
    const api = read('../api/oms.ts');
    expect(api).toContain("headers['x-waybills-requested']");
    expect(api).toContain("headers['x-waybills-limit']");
  });
});
