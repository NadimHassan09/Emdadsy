// @vitest-environment jsdom
/** Milestone 11: the admin statement views (FIN-0124..FIN-0127), dashboard links (FIN-0121), COD page (FIN-0128). */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { Statement } from '../../api/settlements';
import { canAccessPath } from '../../lib/rbac';
import { netCaption } from '../../lib/settlements';
import { SettlementStatementView } from './SettlementStatementView';

afterEach(cleanup);

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

function statement(audience: 'admin' | 'client' = 'admin'): Statement {
  const net = audience === 'admin' ? '-1.00' : '1.00';
  return {
    audience,
    summary: { codCollected: '10.00', charges: '5.00', adjustments: '-4.00', net, whoOwes: 'emdad_owes_client' },
    overview: {
      lineCount: 2,
      byTable: [
        { key: 'oms', count: 1, net: audience === 'admin' ? '-5.00' : '5.00' },
        { key: 'other', count: 1, net: audience === 'admin' ? '4.00' : '-4.00' },
      ],
      net,
    },
    cod: { rows: [{ id: 'a', description: 'Order 1', codAmount: '10.00', codFee: '1.00' }], total: '10.00', codFeeTotal: '1.00' },
    fees: { fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '0.00', total: '5.00' },
    tables: [
      {
        key: 'oms',
        columns: audience === 'admin' ? ['codAmount', 'fulfillmentFee', 'shippingFee', 'codFee', 'net', 'carrierCost', 'margin'] : ['codAmount', 'fulfillmentFee', 'shippingFee', 'codFee', 'net'],
        rows: [
          {
            id: 'a',
            lineType: 'oms_order',
            table: 'oms',
            description: 'Order 1',
            occurredAt: null,
            codAmount: '10.00',
            fulfillmentFee: '1.00',
            shippingFee: '3.00',
            codFee: '1.00',
            subscriptionFee: '0.00',
            adjustment: '0.00',
            net: audience === 'admin' ? '-5.00' : '5.00',
            reason: null,
            ...(audience === 'admin' ? { carrierCost: '4.00', margin: '-1.00', flags: ['negative_margin' as const] } : {}),
          },
        ],
        net: audience === 'admin' ? '-5.00' : '5.00',
      },
      {
        key: 'other',
        columns: ['adjustment', 'net'],
        rows: [
          { id: 'b', lineType: 'custom', table: 'other', description: 'Storage', occurredAt: null, codAmount: '0.00', fulfillmentFee: '0.00', shippingFee: '0.00', codFee: '0.00', subscriptionFee: '0.00', adjustment: '-4.00', net: audience === 'admin' ? '4.00' : '-4.00', reason: 'pallets' },
        ],
        net: audience === 'admin' ? '4.00' : '-4.00',
      },
    ],
    reconciles: true,
  };
}

describe('FIN-0125 statement tabs', () => {
  it('FIN-0125 overview, COD, fees and summary tabs all end on the same net', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    expect(screen.getByTestId('statement-overview-net')).toHaveTextContent('-1.00');
    fireEvent.click(screen.getByTestId('statement-tab-cod'));
    expect(screen.getByTestId('statement-cod-total')).toHaveTextContent('10.00');
    fireEvent.click(screen.getByTestId('statement-tab-fees'));
    expect(screen.getByTestId('statement-fees-total')).toHaveTextContent('5.00');
    fireEvent.click(screen.getByTestId('statement-tab-summary'));
    expect(screen.getByTestId('statement-summary-net')).toHaveTextContent('-1.00');
  });

  it('FIN-0125 a statement that does not reconcile is shown as an error', () => {
    render(<SettlementStatementView statement={{ ...statement(), reconciles: false }} isArabic={false} />);
    expect(screen.getByTestId('statement-mismatch')).toBeInTheDocument();
  });

  it('FIN-0218 the printable view shows every section at once', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} printAll />);
    for (const id of ['statement-overview', 'statement-cod', 'statement-fees', 'statement-summary', 'statement-table-oms', 'statement-table-other']) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('statement-tab-cod')).toBeNull();
  });
});

describe('FIN-0126 FIN-0127 per-type tables, carrier cost, margin and flags', () => {
  it('FIN-0126 each table shows only its own columns', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    // Owner 2026-12-07: no By type tab; the per-type tables are always on the page.
    expect(screen.queryByTestId('statement-tab-tables')).toBeNull();
    const other = screen.getByTestId('statement-table-other');
    expect(other).toHaveTextContent('Adjustment');
    expect(other).not.toHaveTextContent('Fulfillment');
  });

  it('FIN-0127 the admin sees carrier cost, margin and the negative-margin flag', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    // Owner 2026-12-07: no By type tab; the per-type tables are always on the page.
    expect(screen.queryByTestId('statement-tab-tables')).toBeNull();
    const oms = screen.getByTestId('statement-table-oms');
    expect(oms).toHaveTextContent('Carrier cost');
    expect(oms).toHaveTextContent('Margin');
    expect(screen.getByTestId('statement-row-flagged')).toHaveTextContent('Negative margin');
  });

  it('FIN-0125 net captions state each audience sign', () => {
    expect(netCaption('admin', false)).toContain('client owes Emdad');
    expect(netCaption('client', false)).toContain('Emdad owes you');
  });
});

describe('FIN-0121 FIN-0123 FIN-0128 FIN-0218 pages and links', () => {
  it('FIN-0121 the dashboard and print routes are under the settlements group', () => {
    expect(canAccessPath('finance', '/finance/settlements/dashboard')).toBe(true);
    expect(canAccessPath('viewer', '/finance/settlements/abc/print')).toBe(true);
    expect(canAccessPath('wh_operator', '/finance/settlements/dashboard')).toBe(false);
    const router = src('router.tsx');
    expect(router.indexOf("'finance/settlements/dashboard'")).toBeLessThan(router.indexOf("'finance/settlements/:id'"));
    expect(router).toContain("'finance/settlements/:id/print'");
  });

  it('FIN-0121 the dashboard cards drill down to filtered lists that read ?status=', () => {
    expect(src('pages/finance/FinanceDashboardPage.tsx')).toContain('/oms/cod?status=available');
    // P-005: read once per new link, so coming back keeps the filters chosen on the page.
    for (const page of ['pages/finance/SettlementsPage.tsx', 'pages/OmsCodReturnsPages.tsx'])
      expect(src(page)).toMatch(/useFiltersFromAddress\(\(params\) => \{\s*const \w+ = params\.get\('status'\)/);
  });

  it('FIN-0123 FIN-0218 the list shows totals and the detail page exports and prints', () => {
    expect(src('pages/finance/SettlementsPage.tsx')).toContain('settlement-list-totals');
    const detail = src('pages/finance/SettlementDetailPage.tsx');
    expect(detail).toContain('SettlementsApi.exportFile');
    expect(detail).toContain('/print');
  });

  it('FIN-0128 the COD page links settled COD and flags Invalid COD', () => {
    const page = src('pages/OmsCodReturnsPages.tsx');
    expect(page).toContain('cod-settlement-link');
    expect(page).toContain('cod-invalid-flag');
    expect(page).toContain("value: 'settled'");
    expect(page).toContain('cod-amounts-line');
  });
});
