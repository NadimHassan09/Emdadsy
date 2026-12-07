/**
 * Owner request (2026-12-07), client portal: no "By type" tab; one table per line type is always shown,
 * only when it has lines. OMS: recipient, products, COD, COD fee, shipping, fulfillment, order status.
 * Inbound/outbound: products, fees, status (no recipient, no COD). No carrier cost or margin.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientStatementView, clientStatementStatusLabel } from '../components/settlements/ClientStatementView';
import { clientOmsCommercialStatusLabel } from './client-oms-commercial-status';
import { clientOutboundStatusLabel } from './client-outbound-status';
import type { ClientStatement, ClientStatementRow } from '../services/clientSettlementsService';

const html = (printAll = false) => renderToStaticMarkup(<ClientStatementView statement={statement} isArabic={false} printAll={printAll} />);
/** The markup of one per-type table section ('' when the table is not shown). */
const section = (markup: string, key: string) => {
  const at = markup.indexOf(`data-testid="client-statement-table-${key}"`);
  return at < 0 ? '' : markup.slice(at, markup.indexOf('</section>', at));
};

const row = (over: Partial<ClientStatementRow>): ClientStatementRow => ({
  id: 'r', lineType: 'oms_order', table: 'oms', description: 'Order 1', codAmount: '0.00', fulfillmentFee: '0.00',
  shippingFee: '0.00', codFee: '0.00', subscriptionFee: '0.00', adjustment: '0.00', net: '0.00', reason: null, ...over,
});

const statement = {
  audience: 'client',
  summary: { codCollected: '19.00', charges: '7.69', adjustments: '0.00', net: '11.31', whoOwes: 'emdad_owes_client' },
  overview: { lineCount: 2, byTable: [{ key: 'oms', count: 1, net: '13.31' }, { key: 'outbound', count: 1, net: '-2.00' }], net: '11.31' },
  cod: { rows: [], total: '19.00', codFeeTotal: '0.19' },
  fees: { fulfillment: '2.00', shipping: '5.50', codFee: '0.19', subscription: '0.00', total: '7.69' },
  tables: [
    {
      key: 'oms',
      columns: ['recipient', 'products', 'codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'],
      rows: [row({ id: 'a', codAmount: '19.00', codFee: '0.19', recipient: 'Store A', products: 'Drops ×1', orderStatus: 'delivered', net: '13.31' })],
      net: '13.31',
    },
    { key: 'inbound', columns: ['products', 'fulfillmentFee', 'orderStatus', 'net'], rows: [], net: '0.00' },
    {
      key: 'outbound',
      columns: ['products', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net'],
      rows: [row({ id: 'b', lineType: 'outbound_order', table: 'outbound', description: 'Outbound 1', products: 'Box ×3', orderStatus: 'shipped', net: '-2.00' })],
      net: '-2.00',
    },
  ],
  reconciles: true,
} as unknown as ClientStatement;

describe('client settlement tables by type (owner 2026-12-07)', () => {
  it('no By type tab; the tables with lines are on the page without a click', () => {
    const m = html();
    expect(m).not.toContain('client-statement-tab-tables');
    expect(m).toContain('client-statement-tab-summary');
    expect(section(m, 'oms')).not.toBe('');
    expect(section(m, 'outbound')).not.toBe('');
    expect(section(m, 'inbound')).toBe('');
  });

  it('OMS shows recipient, products, COD fee and the order status; no carrier cost or margin', () => {
    const m = html();
    const oms = section(m, 'oms');
    for (const h of ['Recipient', 'Products', 'COD fee', 'Order status', 'Store A', 'Drops ×1']) expect(oms).toContain(h);
    expect(oms).toContain(`data-testid="client-statement-row-status">${clientOmsCommercialStatusLabel('delivered')}<`);
    expect(m).not.toMatch(/carrier cost|margin/i);
  });

  it('outbound has products and status, no recipient and no COD', () => {
    const out = section(html(), 'outbound');
    expect(out).toContain('Box ×3');
    expect(out).toContain(`data-testid="client-statement-row-status">${clientOutboundStatusLabel('shipped')}<`);
    expect(out).not.toContain('Recipient');
    expect(out).not.toContain('COD');
  });

  it('the printable view shows the sections and the tables together', () => {
    const m = html(true);
    for (const id of ['client-statement-overview', 'client-statement-summary', 'client-statement-table-oms']) expect(m).toContain(id);
  });

  it('status labels: missing shows a dash; Arabic uses the portal labels', () => {
    expect(clientStatementStatusLabel('oms', null, false)).toBe('—');
    expect(clientStatementStatusLabel('oms', 'delivered', true)).toBe(clientOmsCommercialStatusLabel('delivered', true));
  });
});
