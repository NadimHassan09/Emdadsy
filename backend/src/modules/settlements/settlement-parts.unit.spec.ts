import { Prisma, type Settlement, type SettlementLine } from '@prisma/client';

import { lineAmounts } from './settlement-rules';
import { isLinePaid, joinedReference, settlementPartViews, settlementParts, settlementTotalsByCurrency } from './settlement-parts';

const D = (v: string | number) => new Prisma.Decimal(v);
const line = (currency: string, cod: string | number, over: Partial<SettlementLine> = {}) =>
  ({ currency, removedAt: null, codAmount: D(cod), net: lineAmounts({ codAmount: cod }).net, ...over }) as SettlementLine;
const settlement = (over: Partial<Settlement> = {}) =>
  ({
    status: 'draft', codTotal: D(0), chargesTotal: D(0), adjustmentsTotal: D(0), net: D(0),
    codTotalSyp: D(0), chargesTotalSyp: D(0), adjustmentsTotalSyp: D(0), netSyp: D(0),
    paymentReference: null, settledAt: null, sypPaymentReference: null, sypPaidAt: null, usdPaymentReference: null, usdPaidAt: null,
    ...over,
  }) as Settlement;
/** What the page gets after the lines were saved and counted. */
const pageOf = (lines: SettlementLine[], over: Partial<Settlement> = {}) => {
  const active = lines.filter((l) => !l.removedAt);
  const count = (c: string) => active.filter((l) => l.currency === c).length;
  return settlementParts(settlement({ ...settlementTotalsByCurrency(lines), ...over }), { USD: count('USD'), SYP_NEW: count('SYP_NEW') });
};
const short = (parts: ReturnType<typeof settlementParts>) => parts.map((p) => [p.currency, p.lines, p.codTotal.toString(), p.net.toString()]);

describe('D-171 one settlement, one total per currency', () => {
  it('B1 2: 3,000 lira and 45.50 dollars are two parts, lira first, and never one number', () => {
    const parts = pageOf([line('USD', '45.50'), line('SYP_NEW', 3000)]);
    expect(short(parts)).toEqual([['SYP_NEW', 1, '3000', '3000'], ['USD', 1, '45.5', '45.5']]);
    expect(JSON.stringify(settlementPartViews(parts))).not.toContain('3045');
  });

  it('B1 4: 3,000 and 2,000 lira, 45 and 30 dollars: 5,000 and 75.00', () => {
    const parts = pageOf([line('SYP_NEW', 3000), line('USD', 45), line('SYP_NEW', 2000), line('USD', 30)]);
    expect(settlementPartViews(parts).map((p) => [p.currency, p.lines, p.codTotal])).toEqual([['SYP_NEW', 2, '5000'], ['USD', 2, '75.00']]);
  });

  it('B1 6: the only lira line is removed: one dollar part, and the lira totals are 0', () => {
    const lines = [line('SYP_NEW', 3000, { removedAt: new Date() }), line('USD', '45.50')];
    expect(short(pageOf(lines))).toEqual([['USD', 1, '45.5', '45.5']]);
    const t = settlementTotalsByCurrency(lines);
    expect([t.codTotalSyp, t.chargesTotalSyp, t.adjustmentsTotalSyp, t.netSyp].map(Number)).toEqual([0, 0, 0, 0]);
  });

  it('B1 8: a settlement paid before D-171 is one dollar part, paid, with its old reference', () => {
    const settledAt = new Date('2026-12-01T10:00:00Z');
    const [part, ...rest] = pageOf([line('USD', 20)], { status: 'settled', paymentReference: 'BANK-1', settledAt });
    expect(rest).toEqual([]);
    expect(part).toMatchObject({ currency: 'USD', payment: { reference: 'BANK-1', paidAt: settledAt } });
  });

  it('each part has its own payment; the old reference is never the payment of the lira', () => {
    const paidAt = new Date('2026-12-02T10:00:00Z');
    const lines = [line('USD', 20), line('SYP_NEW', 500)];
    expect(pageOf(lines, { sypPaymentReference: 'L-1', sypPaidAt: paidAt }).map((p) => p.payment)).toEqual([{ reference: 'L-1', paidAt }, null]);
    expect(pageOf(lines, { status: 'settled', paymentReference: 'OLD', settledAt: paidAt }).map((p) => p.payment?.reference ?? null)).toEqual([null, 'OLD']);
  });

  it('a settlement without lines has no part', () => expect(pageOf([])).toEqual([]));

  it('a line of an unknown currency is refused, never counted as dollars', () => {
    expect(() => settlementTotalsByCurrency([line('SYP', 10)])).toThrow(/currency/i);
  });
});

describe('D-175 each currency is paid on its own', () => {
  const [lira, dollars] = [{ currency: 'SYP_NEW' }, { currency: 'USD' }];
  const paidAt = new Date('2026-12-28T10:00:00Z');

  it.each([
    ['issued', {}, false, false],
    ['issued', { sypPaidAt: paidAt }, true, false],
    ['issued', { usdPaidAt: paidAt }, false, true],
    ['settled', {}, true, true],
    ['draft', {}, false, false],
    ['cancelled', {}, false, false],
  ] as const)('%s %j: lira paid %s, dollars paid %s', (status, over, liraPaid, dollarsPaid) => {
    const s = settlement({ status, ...over });
    expect([isLinePaid(lira, s), isLinePaid(dollars, s)]).toEqual([liraPaid, dollarsPaid]);
  });

  it('the reference of the closed settlement: one alone as it is, two with their currency', () => {
    const paid = (currency: 'SYP_NEW' | 'USD', reference: string) => ({ currency, payment: { reference, paidAt } });
    expect(joinedReference([paid('SYP_NEW', 'R-1')])).toBe('R-1');
    expect(joinedReference([paid('SYP_NEW', 'R-1'), paid('USD', 'R-2')])).toBe('SYP: R-1 / USD: R-2');
  });
});
