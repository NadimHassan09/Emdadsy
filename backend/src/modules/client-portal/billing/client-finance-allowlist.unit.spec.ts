import {
  isClientVisibleInvoice,
  toClientBreakdown,
  toClientInvoice,
  toClientPlan,
} from './client-finance-allowlist';

/** Internal fields that must never reach the client, planted on every level. */
const PLANTED = {
  carrierCostUsd: '4.00',
  marginUsd: '1.00',
  carrierCostSyp: '60000',
  notes: 'internal',
  rateSnapshot: { secret: true },
  orderChargeId: 'x',
};
const leaked = (v: unknown) => JSON.stringify(v).match(/carrierCost|margin|notes|rateSnapshot|orderChargeId/g) ?? [];

describe('FIN-0003 client finance allow-lists', () => {
  it('FIN-0003 invoice, cycle and lines keep only allow-listed fields', () => {
    const out = toClientInvoice({
      id: 'i1',
      invoiceNumber: 'INV-1',
      status: 'unpaid',
      totalAmount: '10.00',
      ...PLANTED,
      billingCycle: { id: 'c1', startsAt: 'a', endsAt: 'b', status: 'active', ...PLANTED },
      lines: [{ id: 'l1', type: 'manual', totalPrice: '10.00', ...PLANTED }],
    });
    expect(leaked(out)).toEqual([]);
    expect(out).toMatchObject({ id: 'i1', totalAmount: '10.00', billingCycle: { id: 'c1' }, lines: [{ id: 'l1' }] });
  });
  it('FIN-0003 breakdown orders never carry carrier cost or margin', () => {
    const out = toClientBreakdown({
      invoiceId: 'i1',
      status: 'paid',
      total: '5.00',
      ...PLANTED,
      sections: [{ kind: 'oms', orderCount: 1, ...PLANTED, orders: [{ orderId: 'o1', shippingFee: '3.00', ...PLANTED }] }],
    });
    expect(leaked(out)).toEqual([]);
    expect(out).toMatchObject({ invoiceId: 'i1', sections: [{ kind: 'oms', orders: [{ orderId: 'o1', shippingFee: '3.00' }] }] });
  });
  it('FIN-0003 plan keeps only allow-listed fields', () => {
    expect(leaked(toClientPlan({ id: 'p1', fixedSubscriptionFee: '0.00', ...PLANTED }))).toEqual([]);
  });
  it('FIN-0003 draft invoices are never shown to the client', () => {
    expect(isClientVisibleInvoice('draft')).toBe(false);
    for (const s of ['unpaid', 'paid', 'cancelled']) expect(isClientVisibleInvoice(s)).toBe(true);
  });
});
