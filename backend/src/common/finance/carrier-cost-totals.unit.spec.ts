import { Prisma } from '@prisma/client';

import { orderCarrierCost, orderCarrierCostTotals } from './carrier-cost';

const D = (v: string) => new Prisma.Decimal(v);

describe('D-138 A2.1: the carrier cost of an order is the sum of all its shipments', () => {
  const usdShipment = { shippingCost: D('5'), currency: 'USD' };
  const sypShipment = { shippingCost: D('20000'), currency: 'SYP', costFxRate: D('10000') };

  it('adds a superseded USD shipment and an SYP one (through its own rate), never the raw amounts', () => {
    const total = orderCarrierCostTotals([usdShipment, sypShipment]);
    expect(total.usd).toBe('7.00');
    expect(total.shipments).toBe(2);
    expect(orderCarrierCost([usdShipment, sypShipment]).usd).toBe('7.00');
  });

  it('keeps each currency on its own line: USD and SYP are never added together', () => {
    const total = orderCarrierCostTotals([usdShipment, sypShipment, { shippingCost: D('3'), currency: 'USD' }]);
    expect(total.byCurrency).toEqual({ USD: '8.00', SYP_NEW: '20000.00' });
    expect(total.usd).toBe('10.00');
  });

  it('an SYP cost without a rate has no USD value and does not hide the known USD one', () => {
    const total = orderCarrierCostTotals([usdShipment, { shippingCost: D('9000'), currency: 'SYP' }]);
    expect(total.usd).toBe('5.00');
    expect(total.byCurrency).toEqual({ USD: '5.00', SYP_NEW: '9000.00' });
  });

  it('a manual cost replaces the carrier value of that shipment only', () => {
    const total = orderCarrierCostTotals([
      { ...usdShipment, manualCostAmount: D('6'), manualCostCurrency: 'USD' },
      sypShipment,
    ]);
    expect(total.usd).toBe('8.00');
  });

  it('no shipment: no cost, never zero', () => {
    expect(orderCarrierCostTotals([])).toMatchObject({ usd: null, missing: 'no_shipment', byCurrency: {}, shipments: 0 });
  });

  it('one shipment gives the same value as before (nothing changes for orders shipped once)', () => {
    expect(orderCarrierCostTotals([usdShipment]).usd).toBe(orderCarrierCost([usdShipment]).usd);
  });
});
