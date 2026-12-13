import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { buildOmsOrdersDrilldownUrl, parseOmsOrdersSearchParams } from './m1-08-dashboards';
import { needsMeasuringIntro, needsMeasuringText } from './oms-needs-measuring';

/**
 * Owner 2026-12-13: an order with products that have no weight or dimensions is accepted (the client's
 * store gets its order number) and waits at approval until the warehouse measures them. The server
 * sends `needsMeasuring` (the SKUs); the admin list and order page show it and the page explains why
 * Approve is not offered.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('NMF1 — the text', () => {
  it('the order-page intro says what happens next, without repeating the SKUs', () => {
    expect(needsMeasuringIntro(false)).toMatch(/warehouse/i);
    expect(needsMeasuringIntro(true)).toMatch(/المستودع/);
  });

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
  it('the order list puts a distinct "Needs measuring · N" tag (ruler icon, info tone) beside the status', () => {
    const src = read('../pages/OmsOrdersListPage.tsx');
    expect(src).toMatch(/needsMeasuring=\{row\.needsMeasuring\}/);
    expect(src).toMatch(/<StatusPill tone="info" icon="ruler"/);
    expect(src).toMatch(/Needs measuring · \$\{needsMeasuring\.length\}/);
    expect(src).toMatch(/بانتظار القياس · \$\{needsMeasuring\.length\}/);
  });

  it('the order page lists each product to measure as a link to its page, and does not offer Approve', () => {
    const src = read('../pages/OmsOrderDetailPage.tsx');
    expect(src).toContain('needsMeasuringIntro(');
    expect(src).toMatch(/`\/products\?edit=\$\{encodeURIComponent\(productId\)\}`/);
    expect(src).toMatch(/canApprove =[\s\S]{0,200}needsMeasuring/);
  });

  it('the design system has a ruler icon and pills can carry an icon instead of the dot', () => {
    expect(read('../../../shared/ds5/icons.ts')).toMatch(/ruler: Ruler/);
    const comp = read('../../../shared/ds5/components.tsx');
    expect(comp).toMatch(/export function StatusPill\(\{[^}]*icon[^}]*\}/);
    expect(comp).toContain('ed-pill-icon');
  });

  it('More filters has "Waiting for measurements only", sent as needsMeasuring, with a removable chip', () => {
    const src = read('../pages/OmsOrdersListPage.tsx');
    expect(read('./oms-orders-list-filters.ts')).toMatch(/needsMeasuring: applied\.needsMeasuring \? true : undefined/);
    expect(src).toMatch(/checked=\{draftFilters\.needsMeasuring\}/);
    expect(src).toContain("t('Waiting for measurements only', 'بانتظار القياس فقط')");
    expect(read('../api/oms.ts')).toMatch(/needsMeasuring\?: boolean;/);
  });
});


describe('NMF-OUT — D-139 (owner 2026-12-13): outbound orders wait for measurements too', () => {
  it('the outbound list puts the same "Needs measuring · N" tag beside the status', () => {
    const src = read('../pages/OutboundListPage.tsx');
    expect(src).toMatch(/o\.needsMeasuring\?\.length/);
    expect(src).toMatch(/<StatusPill tone="info" icon="ruler"/);
    expect(src).toMatch(/Needs measuring · \$\{o\.needsMeasuring\.length\}/);
    expect(src).toMatch(/بانتظار القياس · \$\{o\.needsMeasuring\.length\}/);
  });

  it('the outbound order page lists each product to measure as a link to its edit form, and Approve waits', () => {
    const src = read('../components/orders/AdminOutboundOrderSummary.tsx');
    expect(src).toMatch(/order\.needsMeasuring \?\? \[\]/);
    expect(src).toMatch(/data-testid="needs-measuring-products"/);
    expect(src).toMatch(/\/products\?edit=\$\{encodeURIComponent\(productId\)\}/);
    expect(src).toMatch(/disabled=\{stageMut\.isPending \|\| stageNeedsPlan \|\| stageNeedsMeasuring\}/);
    expect(src).toMatch(/Enter the weight and dimensions of every product first\./);
  });

  it('the product form no longer says an unmeasured product can only be used on inbound orders', () => {
    const src = read('../pages/ProductsPage.tsx');
    expect(src).not.toMatch(/can only be used on inbound orders/);
    expect(src).toMatch(/OMS and outbound orders with the product wait at approval/);
  });
});

describe('NMF-LINK — follow-ups (owner 2026-12-13)', () => {
  it('a link to /orders/oms?needsMeasuring=true opens "Waiting for measurements only", even in a fresh tab', () => {
    expect(parseOmsOrdersSearchParams(new URLSearchParams('needsMeasuring=true'))).toEqual({ needsMeasuring: true });
    expect(parseOmsOrdersSearchParams(new URLSearchParams('needsMeasuring=TRUE&status=pending'))).toEqual({
      status: 'pending',
      needsMeasuring: true,
    });
    expect(parseOmsOrdersSearchParams(new URLSearchParams('needsMeasuring=false'))).toEqual({});
    const url = buildOmsOrdersDrilldownUrl({ needsMeasuring: true });
    expect(url).toBe('/orders/oms?needsMeasuring=true');
    expect(parseOmsOrdersSearchParams(new URLSearchParams(url.split('?')[1]))).toEqual({ needsMeasuring: true });
  });

  it('saving the product form drops ?edit=<id> from the address, so a reload does not reopen it', () => {
    const src = read('../pages/ProductsPage.tsx');
    const onSuccess = src.slice(src.indexOf('const updateMut = useMutation'), src.indexOf('const invalidateProducts'));
    expect(onSuccess).toMatch(/closeEdit\(\);/);
    expect(src).toMatch(/next\.delete\('edit'\)/);
  });
});
