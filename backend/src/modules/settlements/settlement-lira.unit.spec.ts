import { Prisma } from '@prisma/client';

import type { EligibleItem } from './eligibility-source';
import { lineAfterAmountEdit } from './settlement-amounts';
import { feesInDollars, lineMoneyFor, NoUsableRateException, rateInUse, type LineMoney } from './settlement-lira';
import { settlementTotals } from './settlement-rules';

const D = (v: string | number) => new Prisma.Decimal(v);
const item = (over: Partial<EligibleItem> = {}): EligibleItem => ({
  sourceType: 'oms_order', sourceId: 'o', lineType: 'oms_order', companyId: 'c', currency: 'SYP_NEW', description: 'Order', occurredAt: new Date(0),
  codAmount: '3000', codFee: '30', shippingFee: '2.50', fulfillmentFee: '1.00', ruleSnapshot: {}, ...over,
});
const read = (m: LineMoney) => [m.codAmount, m.codFee, m.shippingFee, m.fulfillmentFee, m.shippingFeeUsd, m.fulfillmentFeeUsd].map((v) => v && Number(v));
const net = (...lines: LineMoney[]) => settlementTotals(lines).net.toNumber();
const texts = (f: ReturnType<typeof feesInDollars>) => [f.codFee, f.shipping, f.packing, f.subscription].map((v) => v.toFixed(2));

describe('B2 lira amounts of a settlement line', () => {
  it.each([
    [140, [3000, 30, 350, 140, 2.5, 1], 2480],
    [150, [3000, 30, 380, 150, 2.5, 1], 2440],
  ])('rows 1, 2: at %s the dollar fees become lira, each to the nearest 10', (rate, amounts, paid) => {
    const m = lineMoneyFor(item(), D(rate));
    expect(read(m)).toEqual(amounts);
    expect(net(m)).toBe(paid);
  });

  it('row 5: a very small fee is 10, never 0; no fee stays 0', () => {
    const m = lineMoneyFor(item({ shippingFee: '0.01', fulfillmentFee: '0' }), D(140));
    expect(read(m).slice(2)).toEqual([10, 0, 0.01, 0]);
  });

  it('row 6: a prepaid order has only fees, so the shop owes Emdad', () => {
    const m = lineMoneyFor(item({ codAmount: undefined, codFee: undefined }), D(140));
    expect(read(m)).toEqual([0, 0, 350, 140, 2.5, 1]);
    expect(net(m)).toBe(-490);
  });

  it('row 7: five fees of $2.50 at 150 are 1,900: each is rounded, the total is not', () => {
    const lines = Array.from({ length: 5 }, () => lineMoneyFor(item({ codAmount: undefined, codFee: undefined, fulfillmentFee: 0 }), D(150)));
    expect(net(...lines)).toBe(-1900);
  });

  it('a subscription fee is turned into lira the same way', () => {
    const m = lineMoneyFor(item({ codAmount: undefined, codFee: undefined, shippingFee: undefined, fulfillmentFee: undefined, subscriptionFee: '50' }), D(140));
    expect([m.subscriptionFee, m.subscriptionFeeUsd].map(Number)).toEqual([7000, 50]);
  });

  it('a dollar item stays as it is, with or without a rate, and has no second dollar amount', () => {
    for (const rate of [null, D(140)]) {
      const m = lineMoneyFor(item({ currency: 'USD', codAmount: '45.50', codFee: '0.46' }), rate);
      expect(read(m)).toEqual([45.5, 0.46, 2.5, 1, null, null]);
      expect(m.subscriptionFeeUsd).toBeNull();
    }
  });

  it('a lira item without a rate is refused in words', () => {
    expect(() => lineMoneyFor(item(), null)).toThrow(NoUsableRateException);
    expect(() => lineMoneyFor(item(), null)).toThrow(/There is no exchange rate\. A super admin sets it on the Carriers page\./);
  });
});

describe('B2 the fees in dollars, for super admins', () => {
  it.each([[140, '0.21'], [150, '0.20']])('row 11: the COD fee of 30 lira at %s is $%s; the others are the exact prices', (rate, codFee) => {
    expect(texts(feesInDollars(lineMoneyFor(item(), D(rate)), D(rate)))).toEqual([codFee, '2.50', '1.00', '0.00']);
  });

  it('row 12: 10% of 5,000 is 500 lira, $3.57 at 140', () => {
    expect(texts(feesInDollars(lineMoneyFor(item({ codAmount: '5000', codFee: '500' }), D(140)), D(140)))[0]).toBe('3.57');
  });

  it('an amount without a dollar price is divided by the rate', () => {
    const typed = { ...lineMoneyFor(item(), D(140)), shippingFee: D(300), shippingFeeUsd: null };
    expect(texts(feesInDollars(typed, D(140)))[1]).toBe('2.14');
  });
});

describe('B2 the rate of a settlement', () => {
  it('follows the global rate; its own rate wins; none is none', () => {
    const DRAFT = { newSypPerUsd: D(135), rateFixedAt: null };
    expect(rateInUse({ ...DRAFT, ownSypPerUsd: null }, D(140))).toEqual({ newSypPerUsd: D(140), from: 'global' });
    expect(rateInUse({ ...DRAFT, ownSypPerUsd: D(130) }, D(140))).toEqual({ newSypPerUsd: D(130), from: 'settlement' });
    expect(rateInUse({ ...DRAFT, ownSypPerUsd: null }, null)).toEqual({ newSypPerUsd: null, from: 'global' });
    // Issued (D-173): the rate it was issued with, whatever the global one does.
    for (const global of [D(150), null]) {
      expect(rateInUse({ ...DRAFT, ownSypPerUsd: null, rateFixedAt: new Date() }, global)).toEqual({ newSypPerUsd: D(135), from: 'global' });
    }
  });
});

describe('B2 an order edited while its lira line is open', () => {
  it('the COD fee stays a whole lira: 1% of 3,050 is 31', () => {
    const line = {
      lineType: 'oms_order' as const, codRecordId: 'cod', currency: 'SYP_NEW', codAmount: D(3000), codFee: D(30), shippingFee: D(350), fulfillmentFee: D(140), subscriptionFee: D(0),
      adjustment: D(0), carrierCost: null, shippingFeeEdited: false, amountOverrides: null, ruleSnapshot: { feeSnapshot: { codFeePercent: '1' } },
    };
    expect(lineAfterAmountEdit(line, { codAmount: D(3050) }).data.codFee.toNumber()).toBe(31);
    expect(lineAfterAmountEdit({ ...line, currency: 'USD' }, { codAmount: D(3050) }).data.codFee.toNumber()).toBe(30.5);
  });
});
