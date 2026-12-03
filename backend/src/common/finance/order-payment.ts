import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * FIN-0013: every order has a payment method and an amount above 0 (price x quantity - discount of
 * its items, shipping not included). For a COD order that amount is the COD amount, so a COD of 0 or
 * below is never accepted, from the client or from staff. Checked when an order is created, imported,
 * edited and approved, so no order without them reaches the warehouse (or, later, a settlement).
 */
export const PAYMENT_METHOD_REQUIRED_MESSAGE =
  'Payment method is required. / طريقة الدفع مطلوبة.';
export const COD_AMOUNT_REQUIRED_MESSAGE =
  'A COD order needs a COD amount above 0: give the items a price. / طلب الدفع عند الاستلام يحتاج مبلغاً أكبر من 0: أدخل سعر المنتجات.';
export const ORDER_AMOUNT_REQUIRED_MESSAGE =
  'The order amount must be above 0: give the items a price. / يجب أن يكون مبلغ الطلب أكبر من 0: أدخل سعر المنتجات.';

export function orderPaymentProblem(
  paymentMethod: string | null | undefined,
  orderAmount: Prisma.Decimal.Value | null | undefined,
): string | null {
  if (!paymentMethod || !String(paymentMethod).trim()) return PAYMENT_METHOD_REQUIRED_MESSAGE;
  const amount =
    orderAmount == null || orderAmount === '' ? new Prisma.Decimal(0) : new Prisma.Decimal(orderAmount);
  if (amount.lte(0)) {
    return paymentMethod === 'COD' ? COD_AMOUNT_REQUIRED_MESSAGE : ORDER_AMOUNT_REQUIRED_MESSAGE;
  }
  return null;
}

export function assertOrderPayment(
  paymentMethod: string | null | undefined,
  orderAmount: Prisma.Decimal.Value | null | undefined,
): void {
  const problem = orderPaymentProblem(paymentMethod, orderAmount);
  if (problem) throw new BadRequestException(problem);
}

/** The amount of an order from its lines: price x quantity - discount per line, never below 0. */
export function orderAmountFromLines(
  lines: {
    requestedQuantity: Prisma.Decimal.Value;
    unitPrice?: Prisma.Decimal.Value | null;
    discountAmount?: Prisma.Decimal.Value | null;
    lineTotal?: Prisma.Decimal.Value | null;
  }[],
): Prisma.Decimal {
  return lines.reduce((sum, l) => {
    if (l.lineTotal != null) return sum.add(l.lineTotal);
    if (l.unitPrice == null) return sum;
    const total = new Prisma.Decimal(l.unitPrice).mul(l.requestedQuantity).sub(l.discountAmount ?? 0);
    return sum.add(Prisma.Decimal.max(0, total));
  }, new Prisma.Decimal(0));
}
