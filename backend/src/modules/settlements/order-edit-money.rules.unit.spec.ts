/** D-151: the arithmetic of a corrected order amount (pure; the database side is the d151 suite). */
import { Prisma } from '@prisma/client';

import { correctionDescription, effectiveAmounts, movedCod, planCorrections } from './order-edit-money.rules';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const settled = { cod: '29', codFee: '2.90', shippingFee: '3' };
const short = (rows: ReturnType<typeof planCorrections>) => rows.map((r) => [r.kind, r.difference.toFixed(2)]);

describe('(D-151) corrections of a settled order', () => {
  it('29 paid, correct 20 = -9; then 25 = +5, so -4 in all; the COD fee follows', () => {
    const first = planCorrections(effectiveAmounts(settled, []), { cod: D(20) }, D(10));
    expect(short(first)).toEqual([['cod', '-9.00'], ['cod_fee', '0.90']]);
    const second = planCorrections(effectiveAmounts(settled, first), { cod: D(25) }, D(10));
    expect(short(second)).toEqual([['cod', '5.00'], ['cod_fee', '-0.50']]);
    const total = [...first, ...second].filter((r) => r.kind === 'cod').reduce((t, r) => t.plus(r.difference), D(0));
    expect(total.toFixed(2)).toBe('-4.00');
    expect(planCorrections(effectiveAmounts(settled, [...first, ...second]), { cod: D(25) }, D(10))).toEqual([]);
  });

  it('works the other way too, and without a percentage the COD fee stays', () => {
    expect(short(planCorrections(effectiveAmounts(settled, []), { cod: D(35) }, null))).toEqual([['cod', '6.00']]);
  });

  it('a higher shipping fee lowers what the client gets', () => {
    expect(short(planCorrections(effectiveAmounts(settled, []), { shippingFee: D(5) }, D(10)))).toEqual([['shipping_fee', '-2.00']]);
    expect(short(planCorrections(effectiveAmounts(settled, []), { shippingFee: D(1) }, D(10)))).toEqual([['shipping_fee', '2.00']]);
  });

  it('a COD never goes below 0', () => {
    expect(movedCod('10', '-4').toFixed(2)).toBe('6.00');
    expect(movedCod('10', '-40').toFixed(2)).toBe('0.00');
  });

  it('the line text matches its amount, also when only the rest is still waiting', () => {
    const base = { orderNumber: 'OMS-1', settlementNumber: 'SET-1' };
    expect(correctionDescription({ ...base, kind: 'cod', latestValue: '20', amount: '-9' })).toBe('Order OMS-1 edited after SET-1: COD 29.00 -> 20.00');
    expect(correctionDescription({ ...base, kind: 'cod', latestValue: '22', amount: '-3' })).toContain('COD 25.00 -> 22.00');
    expect(correctionDescription({ ...base, kind: 'shipping_fee', latestValue: '5', amount: '-2' })).toContain('Shipping fee 3.00 -> 5.00');
  });
});
