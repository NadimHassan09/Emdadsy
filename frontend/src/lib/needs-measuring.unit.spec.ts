import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { needsMeasuringText } from './oms-needs-measuring';

/**
 * Owner 2026-12-13: an order with products that have no weight or dimensions is accepted (the client's
 * store gets its order number) and waits at approval until the warehouse measures them. The server
 * sends `needsMeasuring` (the SKUs); the admin list and order page show it and the page explains why
 * Approve is not offered.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('NMF1 — the text', () => {
  it('nothing to measure → null', () => {
    expect(needsMeasuringText([], false)).toBeNull();
    expect(needsMeasuringText(undefined, true)).toBeNull();
  });

  it('names the products, in both languages', () => {
    expect(needsMeasuringText(['BKR2XL', 'BKB2XL'], false)).toMatch(/BKR2XL, BKB2XL/);
    expect(needsMeasuringText(['BKR2XL'], true)).toMatch(/BKR2XL/);
    expect(needsMeasuringText(['BKR2XL'], true)).toMatch(/القياس|قياس/);
  });
});

describe('NMF2 — list and order page show it', () => {
  it('the order list puts a "Needs measuring" pill beside the status', () => {
    const src = read('../pages/OmsOrdersListPage.tsx');
    expect(src).toMatch(/needsMeasuring=\{row\.needsMeasuring\}/);
    expect(src).toMatch(/Needs measuring/);
  });

  it('the order page shows the products and does not offer Approve while they wait', () => {
    const src = read('../pages/OmsOrderDetailPage.tsx');
    expect(src).toContain('needsMeasuringText(');
    expect(src).toMatch(/canApprove =[\s\S]{0,200}needsMeasuring/);
  });
});
