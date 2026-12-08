import { describe, expect, it } from 'vitest';

import type { CarrierPerformanceRow } from '../api/business-dashboard';
import { sortCarrierRows } from './carrier-performance';
import { parseOmsOrdersSearchParams } from './m1-08-dashboards';

const row = (name: string, successRate: number | null, usd?: string): CarrierPerformanceRow => ({
  key: name,
  name,
  delivered: 0,
  returned: 0,
  inProgress: 0,
  successRate,
  returnRate: null,
  carrierCost: { averages: usd ? [{ currency: 'USD', average: usd, count: 1 }] : [{ currency: 'SYP', average: '1', count: 1 }], withoutCost: 0 },
});

describe('carrier performance table', () => {
  const rows = [row('a', 50, '3.00'), row('b', null), row('c', 90, '10.00')];

  it('sorts both ways and keeps missing figures last', () => {
    expect(sortCarrierRows(rows, 'successRate', true).map((r) => r.name)).toEqual(['c', 'a', 'b']);
    expect(sortCarrierRows(rows, 'successRate', false).map((r) => r.name)).toEqual(['a', 'c', 'b']);
    expect(sortCarrierRows(rows, 'cost', true).map((r) => r.name)).toEqual(['c', 'a', 'b']);
  });

  it('opens the OMS list filtered by carrier and status', () => {
    expect(parseOmsOrdersSearchParams(new URLSearchParams('status=returned&carrier=provider%3ABABEL_EXPRESS'))).toEqual({
      status: 'returned',
      carrier: 'provider:BABEL_EXPRESS',
    });
  });
});
