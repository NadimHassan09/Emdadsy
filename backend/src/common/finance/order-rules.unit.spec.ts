import { BadRequestException } from '@nestjs/common';

import { orderBillableMetrics } from './order-metrics';
import {
  COD_AMOUNT_REQUIRED_MESSAGE,
  PAYMENT_METHOD_REQUIRED_MESSAGE,
  assertOrderPayment,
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
    expect(orderPaymentProblem('COD', '0.01')).toBeNull();
  });
  it('FIN-0013 a prepaid or credit order needs no COD amount', () => {
    expect(orderPaymentProblem('PREPAID', null)).toBeNull();
    expect(orderPaymentProblem('CREDIT', 0)).toBeNull();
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

describe('FIN-0013 COD amount from lines', () => {
  it('FIN-0013 the COD amount is price x quantity - discount, and none for other payments', () => {
    const { codAmountFromLines } = jest.requireActual('./order-payment');
    const lines = [
      { requestedQuantity: 2, unitPrice: 5, discountAmount: 1 },
      { requestedQuantity: 1, unitPrice: null },
      { requestedQuantity: 1, unitPrice: 1, discountAmount: 3 },
    ];
    expect(codAmountFromLines('COD', lines).toFixed(2)).toBe('9.00');
    expect(codAmountFromLines('PREPAID', lines)).toBeNull();
    expect(codAmountFromLines('COD', [{ requestedQuantity: 1, unitPrice: 0 }]).toFixed(2)).toBe('0.00');
  });
});
