import { describe, expect, it } from 'vitest';

import { orderLinesFromDraft } from './order-lines';

/** D-159: a prepaid order has no amount, so its products need no price. COD and credit still do. */
describe('D-159 products of a new online order', () => {
  const line = (unitPrice: string) => ({ productId: 'p1', requestedQuantity: '2', unitPrice });

  it('a prepaid order is accepted without a price, and no price is sent (never 0)', () => {
    expect(orderLinesFromDraft([line('')], 'PREPAID')).toEqual({ lines: [{ productId: 'p1', requestedQuantity: 2 }] });
    expect(orderLinesFromDraft([line('15')], 'PREPAID')).toEqual({
      lines: [{ productId: 'p1', requestedQuantity: 2, unitPrice: 15 }],
    });
  });

  it.each(['COD', 'CREDIT', ''])('payment "%s" still needs a price', (payment) => {
    expect(orderLinesFromDraft([line('')], payment)).toEqual({ error: 'Each product line needs a valid price.' });
  });

  it('a wrong price is refused, prepaid too', () => {
    for (const bad of ['-1', 'abc', 'Infinity']) {
      expect(orderLinesFromDraft([line(bad)], 'PREPAID')).toEqual({ error: 'Each product line needs a valid price.' });
    }
  });

  it('on an edit an empty price is sent as null, so the old price does not come back', () => {
    expect(orderLinesFromDraft([line('')], 'PREPAID', { edit: true })).toEqual({
      lines: [{ productId: 'p1', requestedQuantity: 2, unitPrice: null }],
    });
  });

  it('product and quantity are always needed', () => {
    expect(orderLinesFromDraft([{ ...line(''), productId: '' }], 'PREPAID')).toEqual({ error: 'Product is required on every line.' });
    expect(orderLinesFromDraft([{ ...line(''), requestedQuantity: '' }], 'PREPAID')).toEqual({ error: 'Qty is required on every line.' });
    expect(orderLinesFromDraft([{ ...line(''), requestedQuantity: '0' }], 'PREPAID')).toEqual({ error: 'Qty must be a positive number.' });
  });
});
