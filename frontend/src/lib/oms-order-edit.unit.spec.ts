// @vitest-environment jsdom
/** D-151: what an edit of an OMS order sends, what the alert lists, and the next-settlement amount. */
import { describe, expect, it } from 'vitest';

import type { OmsOrderDetail } from '../api/oms';
import {
  nextSettlementDifference,
  omsFormProblem,
  omsLinesInput,
  omsOrderEdit,
  omsValuesFromOrder,
  shownCod,
  type OmsOrderFormValues,
} from './oms-order-edit';

const order = (over: Partial<OmsOrderDetail> = {}) =>
  omsValuesFromOrder({
    companyId: 'co-1',
    requiredShipDate: '2020-01-01T00:00:00.000Z',
    recipientName: 'Sami',
    recipientPhone: '0944123456',
    shippingPhoneCountry: 'SY',
    city: 'Old name',
    district: 'Old area',
    addressLine1: 'Old town',
    addressLine2: null,
    paymentMethod: 'COD',
    codAmount: '29',
    codAmountManual: false,
    shippingFee: '3',
    notes: null,
    lines: [
      { id: 'l1', productId: 'p1', requestedQuantity: '2.0000', unitPrice: '10.0000', discountAmount: null },
      { id: 'l2', productId: 'p2', requestedQuantity: '1', unitPrice: '9', discountAmount: null },
    ],
    ...over,
  } as unknown as OmsOrderDetail);
const edit = (before: OmsOrderFormValues, patch: Partial<OmsOrderFormValues>) =>
  omsOrderEdit(before, { ...before, ...patch }, (id) => id);
const line = (v: OmsOrderFormValues, id: string, patch: object) => v.lines.map((l) => (l.productId === id ? { ...l, ...patch } : l));

describe('(D-151) OMS order edit', () => {
  it('an untouched order sends nothing, even with old data', () => {
    const v = order();
    expect(edit(v, {})).toEqual({ input: {}, changes: [] });
    expect(omsFormProblem(v, v)).toBeNull(); // past ship date and an unknown old area may stay
    expect(omsFormProblem(v)).not.toBeNull(); // but not on a new order
  });

  it('one changed field sends only that field', () => {
    expect(edit(order(), { notes: 'call first' }).input).toEqual({ notes: 'call first' });
    expect(edit(order(), { addressLine2: 'Street 5' }).input).toEqual({
      city: 'Old name',
      district: 'Old area',
      addressLine1: 'Old town',
      addressLine2: 'Street 5',
    });
  });

  it('the COD follows the products until another amount is typed', () => {
    const v = order();
    expect([v.codFollows, shownCod(v)]).toEqual([true, '29']);
    const lines = line(v, 'p1', { requestedQuantity: '1' });
    const follow = edit(v, { lines });
    expect(follow.input.codAmount).toBeUndefined(); // the server follows by itself
    expect(follow.changes.map((c) => [c.label, c.from, c.to])).toContainEqual(['COD amount', '29', '19']);
    expect(edit(v, { lines, codFollows: false, codAmount: '29' }).input.codAmount).toBe(29); // kept on purpose
    expect(edit(v, { codFollows: false, codAmount: '0' }).input).toEqual({ codAmount: 0 });
  });

  it('a hand-typed COD stays typed, and can follow the products again', () => {
    const v = order({ codAmount: '20' });
    expect(v.codFollows).toBe(false);
    expect(edit(v, { codFollows: true }).input).toEqual({ codAmount: 29 });
  });

  it('a discount on the order stays in the products total', () => {
    const v = order({
      codAmount: '17',
      lines: [{ id: 'l1', productId: 'p1', requestedQuantity: '2', unitPrice: '10', discountAmount: '3' }] as never,
    });
    expect([v.codFollows, shownCod(v)]).toEqual([true, '17']);
  });

  it('an added and a removed product are listed', () => {
    const v = order();
    const lines = [...v.lines.filter((l) => l.productId !== 'p2'), { key: 'n', productId: 'p3', requestedQuantity: '4', unitPrice: '1' }];
    const { input, changes } = edit(v, { lines });
    expect(input.lines?.map((l) => [l.productId, l.requestedQuantity])).toEqual([['p1', 2], ['p3', 4]]);
    expect(changes.slice(0, 2)).toEqual([
      { label: 'p3', from: '—', to: '4 × 1' },
      { label: 'p2', from: '1 × 9', to: 'removed' },
    ]);
  });

  it('a settled order shows what goes to the next settlement (29 -> 20 with a 10% COD fee)', () => {
    const v = order();
    const money = (state: string, codFeePercent: string | null = null) => ({ money: { state, settlementNumber: 'S-1', codFeePercent } }) as never;
    const next = { ...v, codFollows: false, codAmount: '20' };
    expect(nextSettlementDifference(v, next, money('settled'))).toBe(-9);
    expect(nextSettlementDifference(v, next, money('settled', '10'))).toBe(-8.1);
    expect(nextSettlementDifference(v, { ...v, shippingFee: '5' }, money('settled'))).toBe(-2);
    expect(nextSettlementDifference(v, { ...v, paymentMethod: 'PREPAID' }, money('settled'))).toBe(-29);
    expect(nextSettlementDifference(v, next, money('draft'))).toBeNull();
    expect(nextSettlementDifference(v, { ...v, notes: 'x' }, money('settled'))).toBeNull();
  });

  it('(D-170) fees settled, COD not paid yet: only a changed fee goes to the next settlement', () => {
    const v = order();
    const money = (codState: string) => ({ money: { state: 'settled', codState, settlementNumber: 'S-1', codFeePercent: '10' } }) as never;
    const next = { ...v, codFollows: false, codAmount: '20' };
    expect(nextSettlementDifference(v, next, money('none'))).toBeNull();
    expect(nextSettlementDifference(v, next, money('issued'))).toBeNull();
    expect(nextSettlementDifference(v, { ...next, shippingFee: '5' }, money('none'))).toBe(-2);
    expect(nextSettlementDifference(v, next, money('settled'))).toBe(-8.1);
  });
});

describe('(D-159) a prepaid order has no amount', () => {
  const noPrices = (v: OmsOrderFormValues) => v.lines.map((l) => ({ ...l, unitPrice: '' }));

  it('a prepaid order is saved without any price; COD and credit still need one', () => {
    const v = order();
    expect(omsFormProblem({ ...v, paymentMethod: 'PREPAID', lines: noPrices(v) }, v)).toBeNull();
    for (const paymentMethod of ['COD', 'CREDIT'] as const) {
      expect(omsFormProblem({ ...v, paymentMethod, lines: noPrices(v) }, v)).toMatch(/price/);
    }
  });

  it('a wrong price is refused on a prepaid order too', () => {
    const v = order();
    expect(omsFormProblem({ ...v, paymentMethod: 'PREPAID', lines: line(v, 'p1', { unitPrice: '-1' }) }, v)).toMatch(/price/);
  });

  it('a prepaid order without prices needs them when it becomes COD, unless the COD amount is typed', () => {
    const before = order({ paymentMethod: 'PREPAID', codAmount: null, lines: [
      { id: 'l1', productId: 'p1', requestedQuantity: '2', unitPrice: null, discountAmount: null },
    ] } as never);
    expect(omsFormProblem({ ...before, notes: 'x' }, before)).toBeNull();
    expect(omsFormProblem({ ...before, paymentMethod: 'COD' }, before)).toMatch(/price/);
    expect(omsFormProblem({ ...before, paymentMethod: 'COD', codFollows: false, codAmount: '12' }, before)).toBeNull();
    expect(omsFormProblem({ ...before, paymentMethod: 'COD', codFollows: false, codAmount: '0' }, before)).toMatch(/price/);
  });

  it('a price cleared on a prepaid order is sent as null, so the old price does not come back', () => {
    const v = order({ paymentMethod: 'PREPAID', codAmount: null });
    expect(edit(v, { lines: line(v, 'p1', { unitPrice: '' }) }).input.lines).toEqual([
      { productId: 'p1', requestedQuantity: 2, unitPrice: null },
      { productId: 'p2', requestedQuantity: 1, unitPrice: 9 },
    ]);
  });

  it('an empty price is sent as no price, never as 0', () => {
    const lines = [
      { key: 'a', productId: 'p1', requestedQuantity: '2', unitPrice: '' },
      { key: 'b', productId: 'p2', requestedQuantity: '1', unitPrice: '9' },
      { key: 'c', productId: '', requestedQuantity: '', unitPrice: '' },
    ];
    expect(omsLinesInput(lines)).toEqual([
      { productId: 'p1', requestedQuantity: 2 },
      { productId: 'p2', requestedQuantity: 1, unitPrice: 9 },
    ]);
  });
});
