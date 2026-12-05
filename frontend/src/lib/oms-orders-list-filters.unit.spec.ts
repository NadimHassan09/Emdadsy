import { describe, expect, it } from 'vitest';

import { buildOmsOrdersDrilldownUrl, parseOmsOrdersSearchParams } from './m1-08-dashboards';
import {
  buildOmsAppliedFilterSummary,
  buildOmsOrdersListParams,
  countAppliedOmsAdvancedFilters,
  normalizeOmsOrdersListFilters,
  OMS_ORDERS_FILTER_DEFAULTS,
  type OmsOrdersListFilters,
} from './oms-orders-list-filters';

describe('normalizeOmsOrdersListFilters', () => {
  it('fills missing keys from legacy cached filter shape', () => {
    expect(
      normalizeOmsOrdersListFilters({
        orderSearch: 'OMS',
        status: 'processing',
      } as Partial<OmsOrdersListFilters>),
    ).toEqual({
      ...OMS_ORDERS_FILTER_DEFAULTS,
      orderSearch: 'OMS',
      status: 'processing',
    });
  });

  it('survives null/undefined cache', () => {
    expect(normalizeOmsOrdersListFilters(undefined)).toEqual(OMS_ORDERS_FILTER_DEFAULTS);
    expect(normalizeOmsOrdersListFilters(null)).toEqual(OMS_ORDERS_FILTER_DEFAULTS);
  });
});

describe('buildOmsOrdersListParams', () => {
  it('omits empty fields and only sends total when value is set', () => {
    const applied: OmsOrdersListFilters = {
      ...OMS_ORDERS_FILTER_DEFAULTS,
      orderSearch: '  OMS  ',
      customer: 'Ahmed',
      totalOp: 'gte',
      totalValue: '',
      status: 'processing',
    };
    expect(buildOmsOrdersListParams(applied)).toEqual({
      orderSearch: 'OMS',
      orderId: undefined,
      startOrderNo: undefined,
      endOrderNo: undefined,
      companyId: undefined,
      customer: 'Ahmed',
      phone: undefined,
      city: undefined,
      carrier: undefined,
      shippingPayer: undefined,
      totalOp: undefined,
      totalValue: undefined,
      status: 'processing',
      operationalStage: undefined,
    });
  });

  it('does not throw on legacy partial applied state', () => {
    expect(() =>
      buildOmsOrdersListParams({ orderSearch: 'x', status: '' } as OmsOrdersListFilters),
    ).not.toThrow();
    expect(
      buildOmsOrdersListParams({ orderSearch: 'x', status: '' } as OmsOrdersListFilters),
    ).toEqual(
      expect.objectContaining({
        orderSearch: 'x',
        orderId: undefined,
        customer: undefined,
      }),
    );
  });

  it('sends an operational stage only while processing is selected', () => {
    expect(
      buildOmsOrdersListParams({
        ...OMS_ORDERS_FILTER_DEFAULTS,
        status: 'processing',
        operationalStage: 'picking',
      }).operationalStage,
    ).toBe('picking');

    expect(
      buildOmsOrdersListParams({
        ...OMS_ORDERS_FILTER_DEFAULTS,
        status: 'shipped',
        operationalStage: 'packing',
      }).operationalStage,
    ).toBeUndefined();
  });

  it('includes totalOp + totalValue together', () => {
    expect(
      buildOmsOrdersListParams({
        ...OMS_ORDERS_FILTER_DEFAULTS,
        totalOp: 'lt',
        totalValue: '25.5',
      }),
    ).toEqual(
      expect.objectContaining({
        totalOp: 'lt',
        totalValue: '25.5',
      }),
    );
  });
});

describe('countAppliedOmsAdvancedFilters', () => {
  it('counts advanced fields and status, not quick search alone', () => {
    expect(
      countAppliedOmsAdvancedFilters({
        ...OMS_ORDERS_FILTER_DEFAULTS,
        orderSearch: 'x',
      }),
    ).toBe(0);

    expect(
      countAppliedOmsAdvancedFilters({
        ...OMS_ORDERS_FILTER_DEFAULTS,
        companyId: 'c1',
        city: 'Damascus',
        status: 'shipped',
        totalOp: 'eq',
        totalValue: '10',
      }),
    ).toBe(4);
  });

  it('handles legacy partial state without trim crash', () => {
    expect(
      countAppliedOmsAdvancedFilters({
        orderSearch: '',
        status: 'processing',
      } as OmsOrdersListFilters),
    ).toBe(1);
  });
});

describe('M1-01 failedAttempt filter (D-127)', () => {
  it('M1-01 is absent by default and not sent for other statuses', () => {
    expect(OMS_ORDERS_FILTER_DEFAULTS.failedAttempt).toBe(false);
    expect(buildOmsOrdersListParams(OMS_ORDERS_FILTER_DEFAULTS)).not.toHaveProperty('failedAttempt', true);
    expect(
      buildOmsOrdersListParams({ ...OMS_ORDERS_FILTER_DEFAULTS, status: 'delivered', failedAttempt: true })
        .failedAttempt,
    ).toBeUndefined();
  });

  it('M1-01 round-trips URL <-> API params', () => {
    const fromUrl = parseOmsOrdersSearchParams(new URLSearchParams('status=shipped&failedAttempt=true'));
    const applied = { ...OMS_ORDERS_FILTER_DEFAULTS, ...fromUrl };
    expect(applied.failedAttempt).toBe(true);
    const params = buildOmsOrdersListParams(applied);
    expect(params.status).toBe('shipped');
    expect(params.failedAttempt).toBe(true);
    // And back: the drill-down link built for the same filter carries the sub-filter.
    expect(buildOmsOrdersDrilldownUrl({ status: params.status, failedAttempt: params.failedAttempt })).toBe(
      '/orders/oms?status=shipped&failedAttempt=true',
    );
  });

  it('M1-01 "All out for delivery" (sub-filter off) sends no failedAttempt', () => {
    expect(
      buildOmsOrdersListParams({ ...OMS_ORDERS_FILTER_DEFAULTS, status: 'shipped', failedAttempt: false })
        .failedAttempt,
    ).toBeUndefined();
  });

  it('M1-01 survives a cached filter (reload) and an old failed_delivery link', () => {
    const cached = JSON.parse(
      JSON.stringify({ ...OMS_ORDERS_FILTER_DEFAULTS, status: 'shipped', failedAttempt: true }),
    );
    expect(normalizeOmsOrdersListFilters(cached).failedAttempt).toBe(true);
    // A cache written before M1-01 has no failedAttempt key.
    expect(normalizeOmsOrdersListFilters({ status: 'shipped' } as Partial<OmsOrdersListFilters>).failedAttempt).toBe(
      false,
    );
    const legacy = normalizeOmsOrdersListFilters({ status: 'failed_delivery' } as Partial<OmsOrdersListFilters>);
    expect(legacy.status).toBe('shipped');
    expect(legacy.failedAttempt).toBe(true);
  });

  it('M1-01 the applied-filter summary names the sub-filter', () => {
    expect(
      buildOmsAppliedFilterSummary(
        { ...OMS_ORDERS_FILTER_DEFAULTS, status: 'shipped', failedAttempt: true },
        { statusLabel: 'Out for Delivery' },
      ),
    ).toContain('With a failed attempt');
  });
});
