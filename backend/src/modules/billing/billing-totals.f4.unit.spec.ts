import { BillingDiscountType, Prisma } from '@prisma/client';

import { expectedGrandTotal, onDemandLineTargets } from './billing-totals.util';
import { shippingFeeTimingFrom } from '../financial/financial-transactions.service';
import { sumToUsd } from '../financial/account-currency';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('F4 money logic', () => {
  it('header total equals sum of lines (+VAT, discount) exactly', () => {
    expect(expectedGrandTotal([D('10.10'), D('12.65')], null, null, D(0)).toFixed(2)).toBe('22.75');
    expect(expectedGrandTotal([D('100'), D('0.10')], BillingDiscountType.fixed, D(10), D(10)).toFixed(2)).toBe('99.11');
  });

  it('on-demand line targets follow order rows (shipping only when not settled)', () => {
    const row = (o: Partial<any>) => ({
      orderKind: 'oms', charged: true, fulfillmentFee: D(1.5), shippingFee: D(3), shippingFeeAlreadySettled: false, ...o,
    });
    const t = onDemandLineTargets([row({}), row({ shippingFeeAlreadySettled: true }), row({ charged: false }), row({ orderKind: 'inbound', shippingFee: D(0) })]);
    expect(t.oms.total.toFixed(2)).toBe('3.00');
    expect(t.shipping.total.toFixed(2)).toBe('3.00');
    expect(t.inbound.total.toFixed(2)).toBe('1.50');
  });

  it('sumToUsd converts SYP with the rate and never adds raw SYP', () => {
    const rate = { rate: 10000, source: 'manual' };
    const r = sumToUsd([{ amount: '5', currency: 'USD' }, { amount: '20000', currency: 'SYP' }], rate);
    expect(r.total.toFixed(4)).toBe('7.0000');
    const noRate = sumToUsd([{ amount: '5', currency: 'USD' }, { amount: '20000', currency: 'SYP' }], null);
    expect(noRate.total.toFixed(2)).toBe('5.00');
    expect(noRate.skipped).toBe(1);
  });

  it('shipping_fee_timing defaults to at_dispatch', () => {
    expect(shippingFeeTimingFrom('on_delivered')).toBe('on_delivered');
    expect(shippingFeeTimingFrom('bogus')).toBe('at_dispatch');
    expect(shippingFeeTimingFrom(undefined)).toBe('at_dispatch');
  });
});
