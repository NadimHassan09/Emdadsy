/** D-184 (task B14): report rules that need no database. */
import { BUILTIN_REPORTS } from './builtin-reports.catalog';
import { UserRole } from '@prisma/client';

import type { ReportsService } from '../reports/reports.service';
import { ReportsService as Reports } from '../reports/reports.service';
import { ReportChartRendererService } from './report-chart-renderer.service';
import { filterToWhere, liveFieldsFor } from './reporting-query/live-data';
import { reportingEntitiesForRole } from './reporting-query/reporting-money';
import { groupAndAggregate, type ReportingQueryResult } from './reporting-query/reporting-query.service';
import { REPORTING_ENTITIES } from './reporting-query/reporting-schema.allowlist';

const where = (entity: string, op: string, value: unknown) => {
  const def = REPORTING_ENTITIES[entity];
  return filterToWhere(def.prismaModel, liveFieldsFor(def, {}).currency, { field: 'currency', op, value } as never);
};

describe('D-184 the currency column of reports', () => {
  it('finds an order by the code people see: SYP is the new lira, USD is also an order without a currency', () => {
    expect(where('oms_orders', 'eq', 'syp')).toEqual({ OR: [{ currency: 'SYP_NEW' }] });
    expect(where('oms_orders', 'eq', 'USD')).toEqual({ OR: [{ currency: 'USD' }, { currency: null }] });
    expect(where('oms_order_lines', 'neq', 'SYP')).toEqual({
      OR: [{ order: { currency: 'USD' } }, { order: { currency: null } }, { order: { currency: 'SYP' } }],
    });
    // The column of a COD record is never empty.
    expect(where('cod_records', 'in', ['USD', 'SYP'])).toEqual({ OR: [{ currency: 'USD' }, { currency: 'SYP_NEW' }] });
  });
  it('a carrier cost in SYP is the same lira under both stored codes', () => {
    expect(where('carrier_costs', 'eq', 'SYP')).toEqual({ OR: [{ currency: 'SYP_NEW' }, { currency: 'SYP' }] });
  });
  it('an amount that is not there does not count as 0', () => {
    const { rows } = groupAndAggregate(
      [{ shippingFee: 2.5, currency: 'USD' }, { shippingFee: null, currency: 'SYP' }],
      { entity: 'oms_orders', limit: 10, aggregations: [{ fn: 'avg', field: 'shippingFee', as: 'avg' }, { fn: 'min', field: 'shippingFee', as: 'min' }] },
      REPORTING_ENTITIES.oms_orders,
    );
    expect(rows).toEqual([{ avg: 2.5, min: 2.5 }]);
  });
  it('the dollar prices behind a SYP line are named only to a super admin', () => {
    const names = (role: UserRole) => Object.keys(reportingEntitiesForRole(role).find((e) => e.entity === 'settlement_lines')!.fields);
    expect(names(UserRole.super_admin)).toEqual(expect.arrayContaining(['shippingFeeUsd', 'fulfillmentFeeUsd', 'subscriptionFeeUsd']));
    expect(names(UserRole.finance).filter((n) => n.endsWith('FeeUsd'))).toEqual([]);
    expect(reportingEntitiesForRole(UserRole.inventory_controller).map((e) => e.entity)).not.toContain('settlement_lines');
  });
});

describe('D-184 charts and grouped totals', () => {
  const days: ReportingQueryResult = {
    entity: 'cod_records',
    entityLabel: 'COD',
    columns: [
      { key: 'createdAt', label: 'Day', type: 'date' },
      { key: 'currency', label: 'Currency', type: 'string' },
      { key: 'total', label: 'Total', type: 'number' },
    ],
    rows: [
      { createdAt: '2026-12-28', currency: 'USD', total: 45 },
      { createdAt: '2026-12-29', currency: 'SYP', total: 3000 },
    ],
    totalMatched: 2,
    truncated: false,
    summaryStats: [],
    currencyColumn: 'currency',
    perCurrencyColumns: ['total'],
  };
  it.each(['line', 'pie'] as const)('a %s over two currencies becomes bars, so no line or slice joins them', async (type) => {
    const chart = await new ReportChartRendererService().renderChart(days, { type, labelField: 'createdAt', valueField: 'total' });
    expect(chart?.type).toBe('bar');
    expect(chart?.svg).toContain('(SYP)');
  });
  it('one currency keeps its line', async () => {
    const usd = { ...days, rows: days.rows.map((r) => ({ ...r, currency: 'USD' })) };
    expect((await new ReportChartRendererService().renderChart(usd, { type: 'line', labelField: 'createdAt', valueField: 'total' }))?.type).toBe('line');
  });
  it('a report grouped by client has one total per currency', () => {
    const svc = Object.create(Reports.prototype) as ReportsService;
    const rows = [
      { id: '1', client: 'Shop', currency: 'SYP', total: '3000' },
      { id: '2', client: 'Shop', currency: 'USD', total: '45' },
    ];
    const grouped = (svc as unknown as { groupRows: (...a: unknown[]) => Array<Record<string, unknown>> }).groupRows('sales-report', rows, 'client');
    expect(grouped.map((g) => [g.group, g.currency, g.count])).toEqual([['Shop', 'SYP', 1], ['Shop', 'USD', 1]]);
    expect(JSON.stringify(grouped)).not.toMatch(/3,?045/);
  });
});

it('a report cut at its row limit loses the smallest groups, never a whole currency', () => {
  const cod = BUILTIN_REPORTS.find((r) => r.key === 'cod_summary')!;
  expect(cod.querySpec.orderBy?.[0]).toEqual({ field: 'cod_orders', dir: 'desc' });
  expect(cod.description).not.toMatch(/USD/);
});
