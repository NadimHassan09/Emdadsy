import { BadRequestException } from '@nestjs/common';

import { orderBillableMetrics } from './order-metrics';
import {
  COD_AMOUNT_REQUIRED_MESSAGE,
  ORDER_AMOUNT_REQUIRED_MESSAGE,
  PAYMENT_METHOD_REQUIRED_MESSAGE,
  assertOrderPayment,
  effectivePaymentMethod,
  orderPaymentProblem,
} from './order-payment';

describe('FIN-0013 order payment rule', () => {
  it('FIN-0013 an order without a payment method is refused', () => {
    expect(orderPaymentProblem(undefined, null)).toBe(PAYMENT_METHOD_REQUIRED_MESSAGE);
    expect(orderPaymentProblem(' ', null)).toBe(PAYMENT_METHOD_REQUIRED_MESSAGE);
    expect(() => assertOrderPayment(null, null)).toThrow(BadRequestException);
  });
  it('FIN-0013 a COD order needs a COD amount above 0', () => {
    expect(orderPaymentProblem('COD', null)).toBe(COD_AMOUNT_REQUIRED_MESSAGE);
    expect(orderPaymentProblem('COD', '0')).toBe(COD_AMOUNT_REQUIRED_MESSAGE);
    expect(orderPaymentProblem('COD', '-5')).toBe(COD_AMOUNT_REQUIRED_MESSAGE);
    expect(orderPaymentProblem('COD', '0.01')).toBeNull();
  });
  it('D-159 a prepaid order needs no amount at all: empty, 0 and a price are all accepted', () => {
    for (const amount of [undefined, null, '', 0, '0.5']) expect(orderPaymentProblem('PREPAID', amount)).toBeNull();
  });
  it('D-159 the payment method is the OMS order\'s; its warehouse copy counts only without one', () => {
    expect(effectivePaymentMethod({ paymentMethod: 'COD' }, { paymentMethod: 'PREPAID' })).toBe('COD');
    expect(effectivePaymentMethod({ paymentMethod: 'PREPAID' }, { paymentMethod: 'COD' })).toBe('PREPAID');
    expect(effectivePaymentMethod(null, { paymentMethod: 'COD' })).toBe('COD');
    expect(effectivePaymentMethod({ paymentMethod: null }, { paymentMethod: null })).toBeNull();
  });
  it('FIN-0013 a credit order still needs an amount above 0', () => {
    expect(orderPaymentProblem('CREDIT', null)).toBe(ORDER_AMOUNT_REQUIRED_MESSAGE);
    expect(orderPaymentProblem('CREDIT', 0)).toBe(ORDER_AMOUNT_REQUIRED_MESSAGE);
    expect(orderPaymentProblem('CREDIT', '0.5')).toBeNull();
  });
});

describe('FIN-0012 billable weight and units', () => {
  it('FIN-0012 weight is the sum of product weight x quantity and units the sum of quantities', () => {
    const m = orderBillableMetrics([
      { productId: 'a', quantity: 3, productWeightKg: '0.5' },
      { productId: 'b', quantity: '2', productWeightKg: '1.25' },
    ]);
    expect(m.weightKg.toFixed(4)).toBe('4.0000');
    expect(m.units.toString()).toBe('5');
    expect(m.skuLines).toBe(2);
    expect(m.productsWithoutWeight).toEqual([]);
  });
  it('FIN-0012 lines whose product has no weight are reported, not guessed', () => {
    const m = orderBillableMetrics([
      { productId: 'a', quantity: 2, productWeightKg: null },
      { productId: 'b', quantity: 1, productWeightKg: '0' },
      { productId: 'c', quantity: 1, productWeightKg: '2' },
    ]);
    expect(m.weightKg.toFixed(4)).toBe('2.0000');
    expect(m.units.toString()).toBe('4');
    expect(m.productsWithoutWeight.sort()).toEqual(['a', 'b']);
  });
});

describe('FIN-0013 order amount from lines', () => {
  it('FIN-0013 the order amount is price x quantity - discount per line, never below 0', () => {
    const { orderAmountFromLines } = jest.requireActual('./order-payment');
    const lines = [
      { requestedQuantity: 2, unitPrice: 5, discountAmount: 1 },
      { requestedQuantity: 1, unitPrice: null },
      { requestedQuantity: 1, unitPrice: 1, discountAmount: 3 },
    ];
    expect(orderAmountFromLines(lines).toFixed(2)).toBe('9.00');
    expect(orderAmountFromLines([{ requestedQuantity: 1, unitPrice: 0 }]).toFixed(2)).toBe('0.00');
    expect(orderAmountFromLines([{ requestedQuantity: 3, lineTotal: '4.50' }]).toFixed(2)).toBe('4.50');
  });
});
