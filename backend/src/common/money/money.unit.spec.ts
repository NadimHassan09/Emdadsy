import { Prisma } from '@prisma/client';

import { roundMoney as billingRound } from '../../modules/billing/on-demand/billing-fulfillment-pricing.util';
import { roundMoney as codExportRound } from '../../modules/cod/cod-export.util';
import { moneyString, roundMoney, sumMoney } from './money';

describe('FIN-0005 one rounding rule', () => {
  it('FIN-0005 half-up to 2 decimals, including the binary edge cases', () => {
    expect(moneyString('2.345')).toBe('2.35');
    expect(moneyString('2.344')).toBe('2.34');
    expect(moneyString(1.005)).toBe('1.01');
    expect(moneyString(-2.345)).toBe('-2.35');
    expect(moneyString(null)).toBe('0.00');
  });
  it('FIN-0005 a total is the sum of the rounded lines', () => {
    // Raw sum 0.015 * 3 = 0.045 would round to 0.05; three rounded lines are 0.02 each.
    expect(sumMoney(['0.015', '0.015', '0.015']).toFixed(2)).toBe('0.06');
  });
  it('FIN-0005 billing and COD export use the shared rule', () => {
    expect(billingRound(new Prisma.Decimal('1.005')).toFixed(2)).toBe(roundMoney('1.005').toFixed(2));
    expect(codExportRound(1.005)).toBe(1.01);
  });
});
