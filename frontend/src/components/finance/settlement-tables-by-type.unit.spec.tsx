// @vitest-environment jsdom
/**
 * Owner request (2026-12-07): the settlement page has no mixed lines table and no "By type" tab. One table
 * per line type is always shown under Overview / COD / Fees / Summary, only when it has lines, with the
 * columns of the client's invoice sheet (OMS: recipient, products, COD, COD fee, shipping, fulfillment,
 * order status; inbound/outbound: products, fees, status). Draft line buttons sit on each row.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { Statement, StatementRow } from '../../api/settlements';
import { statementStatusLabel } from '../../lib/settlements';
import { SettlementStatementView } from './SettlementStatementView';

afterEach(cleanup);

const row = (over: Partial<StatementRow>): StatementRow => ({
  id: 'r', lineType: 'oms_order', table: 'oms', description: 'Order 1', occurredAt: null,
  codAmount: '0.00', fulfillmentFee: '0.00', shippingFee: '0.00', codFee: '0.00', subscriptionFee: '0.00',
  adjustment: '0.00', net: '0.00', reason: null, ...over,
});

function statement(): Statement {
  return {
    audience: 'admin',
    summary: { codCollected: '19.00', charges: '6.69', adjustments: '0.00', net: '-12.31', whoOwes: 'emdad_owes_client' },
    overview: { lineCount: 2, byTable: [{ key: 'oms', count: 1, net: '-13.31' }, { key: 'inbound', count: 1, net: '1.00' }], net: '-12.31' },
    cod: { rows: [], total: '19.00', codFeeTotal: '0.19' },
    fees: { fulfillment: '2.00', shipping: '4.50', codFee: '0.19', subscription: '0.00', total: '6.69' },
    tables: [
      {
        key: 'oms',
        columns: ['recipient', 'products', 'codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'],
        rows: [row({ id: 'a', codAmount: '19.00', codFee: '0.19', shippingFee: '4.50', fulfillmentFee: '1.00', net: '-13.31', recipient: 'Store A', products: 'Drops ×1', orderStatus: 'delivered' })],
        net: '-13.31',
      },
      {
        key: 'inbound',
        columns: ['products', 'fulfillmentFee', 'orderStatus', 'net'],
        rows: [row({ id: 'b', lineType: 'inbound_order', table: 'inbound', description: 'Inbound 1', fulfillmentFee: '1.00', net: '1.00', products: 'Wax ×10', orderStatus: 'completed' })],
        net: '1.00',
      },
      { key: 'outbound', columns: ['products', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'], rows: [], net: '0.00' },
      { key: 'subscription', columns: ['subscriptionFee', 'net'], rows: [], net: '0.00' },
    ],
    reconciles: true,
  };
}

describe('settlement tables by type (owner 2026-12-07)', () => {
  it('there is no By type tab; Overview, COD, Fees and Summary stay', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    expect(screen.queryByTestId('statement-tab-tables')).toBeNull();
    for (const k of ['overview', 'cod', 'fees', 'summary']) expect(screen.getByTestId(`statement-tab-${k}`)).toBeInTheDocument();
  });

  it('the tables are on the page without a click, and only those with lines', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    expect(screen.getByTestId('statement-table-oms')).toBeInTheDocument();
    expect(screen.getByTestId('statement-table-inbound')).toBeInTheDocument();
    expect(screen.queryByTestId('statement-table-outbound')).toBeNull();
    expect(screen.queryByTestId('statement-table-subscription')).toBeNull();
  });

  it('OMS shows recipient, products, COD, COD fee and the order status label', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    const oms = screen.getByTestId('statement-table-oms');
    for (const h of ['Recipient', 'Products', 'COD', 'COD fee', 'Shipping', 'Fulfillment', 'Order status']) expect(oms).toHaveTextContent(h);
    expect(oms).toHaveTextContent('Store A');
    expect(oms).toHaveTextContent('Drops ×1');
    expect(within(oms).getByTestId('statement-row-status')).toHaveTextContent(statementStatusLabel('oms', 'delivered', false));
  });

  it('inbound has products and status but no recipient and no COD', () => {
    render(<SettlementStatementView statement={statement()} isArabic={false} />);
    const inbound = screen.getByTestId('statement-table-inbound');
    expect(inbound).toHaveTextContent('Wax ×10');
    expect(inbound).toHaveTextContent('Order status');
    expect(inbound).not.toHaveTextContent('Recipient');
    expect(inbound).not.toHaveTextContent('COD');
  });

  it('draft line buttons appear on each row when given, and never in the printable view', () => {
    const actions = (r: StatementRow) => <button data-testid="settlement-line-remove">Remove {r.id}</button>;
    const { unmount } = render(<SettlementStatementView statement={statement()} isArabic={false} lineActions={actions} />);
    expect(screen.getAllByTestId('settlement-line-remove')).toHaveLength(2);
    unmount();
    render(<SettlementStatementView statement={statement()} isArabic={false} lineActions={actions} printAll />);
    expect(screen.queryByTestId('settlement-line-remove')).toBeNull();
  });

  it('the detail page no longer has the mixed lines table and passes the draft buttons to the tables', () => {
    const page = readFileSync(resolve(__dirname, '../../pages/finance/SettlementDetailPage.tsx'), 'utf8');
    expect(page).not.toContain('<DataTable');
    expect(page).toContain('lineActions={write && !part?.payment ? lineActions : undefined}');
    expect(page).toContain('settlement-line-remove');
  });
});
