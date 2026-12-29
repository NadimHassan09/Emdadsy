/** D-176 (task B6): what a request for a typed amount may contain, and the rules of a typed amount without a database. */
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { isTyped, planAmountEdit, withoutTyped } from './settlement-amounts';
import { CustomLineDto, LineAmountsDto } from './settlements.dto';

const refused = <T extends object>(type: new () => T, body: object) => validateSync(plainToInstance(type, body)).map((e) => e.property);
const D = (v: string) => new Prisma.Decimal(v);
const line = (over: object = {}) => ({
  lineType: 'oms_order' as const, currency: 'SYP_NEW', codRecordId: 'c', codAmount: D('3000'), fulfillmentFee: D('140'), shippingFee: D('350'), codFee: D('30'),
  subscriptionFee: D('0'), adjustment: D('0'), carrierCost: null, shippingFeeEdited: true, amountOverrides: { codFee: '5.00', fulfillmentFee: '100.00' }, ruleSnapshot: null, ...over,
});

describe('D-176 the request', () => {
  it('"calculated" is a list of the known amounts; the COD is not one of them', () => {
    expect(refused(LineAmountsDto, { reason: 'agreed', calculated: ['shippingFee', 'codFee'] })).toEqual([]);
    expect(refused(LineAmountsDto, { reason: 'agreed' })).toEqual([]);
    for (const calculated of [['codAmount'], ['net'], 'shippingFee', [1]]) {
      expect(refused(LineAmountsDto, { reason: 'agreed', calculated })).toEqual(['calculated']);
    }
  });

  it('a custom line is in SYP or USD, or names nothing', () => {
    const body = { description: 'Boxes', amount: '-500', reason: 'agreed' };
    expect([refused(CustomLineDto, body), refused(CustomLineDto, { ...body, currency: 'SYP' })]).toEqual([[], []]);
    expect(refused(CustomLineDto, { ...body, currency: 'SYP_NEW' })).toEqual(['currency']);
  });
});

describe('D-176 the rules', () => {
  it('a lira line takes whole amounts, except the carrier cost, which is in dollars; a dollar line keeps its decimals', () => {
    expect(() => planAmountEdit(line(), { shippingFee: '300.5' })).toThrow(/whole number/);
    expect(planAmountEdit(line(), { shippingFee: '300', carrierCost: '1.75' })).toEqual({ shippingFee: D('300'), carrierCost: D('1.75') });
    expect(planAmountEdit(line({ currency: 'USD' }), { shippingFee: '3.75' })).toEqual({ shippingFee: D('3.75') });
  });

  it('taking one typed amount away keeps the others', () => {
    const next = withoutTyped(line(), ['codFee', 'shippingFee']);
    expect([next.shippingFeeEdited, next.amountOverrides]).toEqual([false, { fulfillmentFee: '100.00' }]);
    expect([isTyped(next, 'codFee'), isTyped(next, 'shippingFee'), isTyped(next, 'fulfillmentFee')]).toEqual([false, false, true]);
    expect(withoutTyped(next, ['fulfillmentFee']).amountOverrides).toBeNull();
  });
});
