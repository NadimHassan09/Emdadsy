import { describe, expect, it } from 'vitest';

import { buildOmsOrdersDrilldownUrl, parseOmsOrdersSearchParams } from './m1-08-dashboards';
import {
  buildOmsAppliedFilterSummary,
  buildOmsOrdersListParams,
  countAppliedOmsAdvancedFilters,
  normalizeOmsOrdersListFilters,
  OMS_ORDERS_FILTER_DEFAULTS,
} from './oms-orders-list-filters';

/** P-005 (D-157): "تاريخ الشحن" is the third date type of the admin OMS orders. */
const shipped = { ...OMS_ORDERS_FILTER_DEFAULTS, dateMode: 'shipped' as const };

describe('P-005 shipping date in the OMS orders filters', () => {
  it('is sent with its dates', () => {
    expect(buildOmsOrdersListParams({ ...shipped, createdFrom: '2026-12-15' })).toMatchObject({
      dateMode: 'shipped',
      createdFrom: '2026-12-15',
    });
  });

  it('chosen without a date it filters nothing: not sent, not counted, not named', () => {
    expect(buildOmsOrdersListParams(shipped).dateMode).toBeUndefined();
    expect(countAppliedOmsAdvancedFilters(shipped)).toBe(0);
    expect(buildOmsAppliedFilterSummary(shipped, { isArabic: true })).toBeNull();
  });

  it('is remembered, and an unknown value falls back to the creation date', () => {
    expect(normalizeOmsOrdersListFilters(shipped).dateMode).toBe('shipped');
    expect(normalizeOmsOrdersListFilters({ dateMode: 'x' as never }).dateMode).toBe('created');
  });

  it('the summary names it', () => {
    const f = { ...shipped, createdFrom: '2026-12-15', createdTo: '2026-12-16' };
    expect(buildOmsAppliedFilterSummary(f, { isArabic: true })).toBe('تاريخ الشحن: 2026-12-15 → 2026-12-16');
    expect(buildOmsAppliedFilterSummary(f)).toBe('Shipping date: 2026-12-15 → 2026-12-16');
  });

  it('a link carries it', () => {
    const url = buildOmsOrdersDrilldownUrl({ dateMode: 'shipped', createdFrom: '2026-12-15' });
    expect(url).toContain('dateMode=shipped');
    expect(parseOmsOrdersSearchParams(new URLSearchParams(url.split('?')[1])).dateMode).toBe('shipped');
  });

  it('the filter button counts a from-to pair once, like its one tag', () => {
    expect(countAppliedOmsAdvancedFilters({ ...shipped, createdFrom: '2026-12-14', createdTo: '2026-12-15' })).toBe(1);
    expect(countAppliedOmsAdvancedFilters({ ...OMS_ORDERS_FILTER_DEFAULTS, startOrderNo: '1', endOrderNo: '9' })).toBe(1);
  });

  it('the closing date keeps its rule: without dates it still shows closed orders only', () => {
    expect(buildOmsOrdersListParams({ ...OMS_ORDERS_FILTER_DEFAULTS, dateMode: 'closed' }).dateMode).toBe('closed');
  });
});

it('the date types are listed in the order they happen: created, shipped, closed (client 2026-12-22)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync('src/pages/OmsOrdersListPage.tsx', 'utf8');
  const types = [...src.matchAll(/<option value="(created|shipped|closed)">/g)].map((m) => m[1]);
  expect(types).toEqual(['created', 'shipped', 'closed']);
});
