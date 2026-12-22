/**
 * Owner request (2026-12-07): the settlement page shows one table per line type (OMS, inbound, outbound,
 * subscription; other lines when there are any) with the columns of the client's invoice sheet:
 * OMS = recipient, products, COD, COD fee, shipping, fulfillment, order status; inbound and outbound =
 * products, fees, order status (no recipient, no COD). The details are display only: amounts and the
 * net are unchanged and still reconcile.
 */
import { Prisma } from '@prisma/client';

import { settlementExportColumns, settlementExportRows } from './settlement-export';
import { loadLineDetails, productsText, type LineDetails } from './settlement-line-details';
import { buildStatement, StatementLineInput, TABLE_COLUMNS } from './settlement-statement';

const D = (v: string | number) => new Prisma.Decimal(v);

let seq = 0;
function line(over: Partial<StatementLineInput> = {}): StatementLineInput {
  seq += 1;
  return {
    id: `l-${seq}`,
    lineType: 'oms_order',
    sourceType: 'oms_order',
    sourceId: `o-${seq}`,
    description: `Order ${seq}`,
    occurredAt: null,
    codAmount: D(19),
    fulfillmentFee: D(1),
    shippingFee: D('4.5'),
    codFee: D('0.19'),
    subscriptionFee: D(0),
    adjustment: D(0),
    carrierCost: null,
    net: D('13.31'),
    reason: null,
    correctsLineId: null,
    removedAt: null,
    ...over,
  };
}

describe('settlement tables by type (owner 2026-12-07)', () => {
  it('OMS has the invoice-sheet columns; inbound and outbound have no recipient and no COD', () => {
    expect(TABLE_COLUMNS.oms).toEqual([
      'recipient', 'products', 'codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'orderStatus', 'net',
    ]);
    for (const key of ['inbound', 'outbound'] as const) {
      expect(TABLE_COLUMNS[key]).toContain('products');
      expect(TABLE_COLUMNS[key]).toContain('fulfillmentFee');
      expect(TABLE_COLUMNS[key]).toContain('orderStatus');
      expect(TABLE_COLUMNS[key]).not.toContain('recipient');
      expect(TABLE_COLUMNS[key]).not.toContain('codAmount');
      expect(TABLE_COLUMNS[key]).not.toContain('codFee');
    }
    expect(TABLE_COLUMNS.outbound).toContain('shippingFee');
  });

  it('rows carry recipient, products and status from the details; amounts and net are unchanged', () => {
    const a = line({ sourceId: 'oms-1' });
    const b = line({ lineType: 'inbound_order', sourceType: 'inbound_order', sourceId: 'in-1', codAmount: D(0), codFee: D(0), shippingFee: D(0), net: D(-1) });
    const details = new Map<string, LineDetails>([
      ['oms-1', { recipient: 'Store A', products: 'Glass repair drops ×1', orderStatus: 'delivered' }],
      ['in-1', { recipient: null, products: 'Wax ×10', orderStatus: 'completed' }],
    ]);
    const withDetails = buildStatement([a, b], 'client', details);
    const without = buildStatement([a, b], 'client');
    const oms = withDetails.tables.find((t) => t.key === 'oms')!.rows[0];
    expect(oms).toMatchObject({ recipient: 'Store A', products: 'Glass repair drops ×1', orderStatus: 'delivered', codAmount: '19.00', codFee: '0.19' });
    const inbound = withDetails.tables.find((t) => t.key === 'inbound')!.rows[0];
    expect(inbound).toMatchObject({ recipient: null, products: 'Wax ×10', orderStatus: 'completed' });
    expect(withDetails.summary).toEqual(without.summary);
    expect(withDetails.tables.map((t) => t.net)).toEqual(without.tables.map((t) => t.net));
    expect(withDetails.reconciles).toBe(true);
  });

  it('no details (subscription or custom line, or an order not found): empty cells, no crash', () => {
    const st = buildStatement([line({ lineType: 'subscription_cycle', sourceType: 'billing_cycle', sourceId: 'c-1', subscriptionFee: D(10) })], 'admin', new Map());
    const row = st.tables.find((t) => t.key === 'subscription')!.rows[0];
    expect(row).toMatchObject({ recipient: null, products: null, orderStatus: null });
  });

  it('the export has Recipient, Products and Order status at the end, carrier cost still after Shipping (admin)', () => {
    const admin = settlementExportColumns('admin').map((c) => c.key);
    // new columns at the end: the earlier columns keep their positions (the finance DB suite reads the net by index)
    expect(admin.slice(0, 5)).toEqual(['table', 'description', 'codAmount', 'fulfillmentFee', 'shippingFee']);
    expect(admin.slice(-3)).toEqual(['recipient', 'products', 'orderStatus']);
    expect(admin.indexOf('carrierCost')).toBe(admin.indexOf('shippingFee') + 1);
    expect(settlementExportColumns('client').map((c) => c.key)).not.toContain('carrierCost');
    const st = buildStatement([line({ sourceId: 'oms-9' })], 'client', new Map([['oms-9', { recipient: 'R', products: 'P ×2', orderStatus: 'delivered' }]]));
    expect(settlementExportRows(st)[0]).toMatchObject({ recipient: 'R', products: 'P ×2', orderStatus: 'delivered' });
  });

  it('productsText joins names with whole-number quantities', () => {
    expect(productsText([{ name: 'A', quantity: '2.0000' }, { name: 'B', quantity: D('1.5') }])).toBe('A ×2, B ×1.5');
    expect(productsText([])).toBeNull();
  });

  it('loadLineDetails reads OMS, inbound and outbound sources; outbound status as text (legacy enum)', async () => {
    const db = {
      omsOrder: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'o1', status: 'delivered', recipientName: 'Shop', lines: [{ requestedQuantity: D(1), product: { name: 'Drops' } }] },
        ]),
      },
      inboundOrder: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'i1', status: 'completed', lines: [{ expectedQuantity: D(5), receivedQuantity: D(4), product: { name: 'Wax' } }] },
        ]),
      },
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'b1', status: 'waiting_for_confirmation' }])
        .mockResolvedValueOnce([{ order_id: 'b1', name: 'Box', quantity: '3.0000' }]),
    };
    const map = await loadLineDetails(db as never, [
      { sourceType: 'oms_order', sourceId: 'o1' },
      { sourceType: 'inbound_order', sourceId: 'i1' },
      { sourceType: 'outbound_order', sourceId: 'b1' },
      { sourceType: 'billing_cycle', sourceId: 'c1' },
      { sourceType: null, sourceId: null },
    ]);
    expect(map.get('o1')).toEqual({ recipient: 'Shop', products: 'Drops ×1', orderStatus: 'delivered', city: null });
    expect(map.get('i1')).toEqual({ recipient: null, products: 'Wax ×4', orderStatus: 'completed' });
    expect(map.get('b1')).toEqual({ recipient: null, products: 'Box ×3', orderStatus: 'waiting_for_confirmation' });
    expect(map.has('c1')).toBe(false);
  });
});
