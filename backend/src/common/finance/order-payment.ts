import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * FIN-0013: every order has a payment method, and a COD order has a COD amount above 0.
 * Checked when an order is created, edited and approved, so no order without them reaches the
 * warehouse (or, later, a settlement).
 */
export const PAYMENT_METHOD_REQUIRED_MESSAGE =
  'Payment method is required. / طريقة الدفع مطلوبة.';
export const COD_AMOUNT_REQUIRED_MESSAGE =
  'A COD order needs a COD amount above 0: give the items a price. / طلب الدفع عند الاستلام يحتاج مبلغاً أكبر من 0: أدخل سعر المنتجات.';

export function orderPaymentProblem(
  paymentMethod: string | null | undefined,
  codAmount: Prisma.Decimal.Value | null | undefined,
): string | null {
  if (!paymentMethod || !String(paymentMethod).trim()) return PAYMENT_METHOD_REQUIRED_MESSAGE;
  if (paymentMethod === 'COD') {
    const amount = codAmount == null || codAmount === '' ? new Prisma.Decimal(0) : new Prisma.Decimal(codAmount);
    if (amount.lte(0)) return COD_AMOUNT_REQUIRED_MESSAGE;
  }
  return null;
}

export function assertOrderPayment(
  paymentMethod: string | null | undefined,
  codAmount: Prisma.Decimal.Value | null | undefined,
): void {
  const problem = orderPaymentProblem(paymentMethod, codAmount);
  if (problem) throw new BadRequestException(problem);
}

/** The COD amount an order would get from its lines: price x quantity - discount, never below 0. */
export function codAmountFromLines(
  paymentMethod: string | null | undefined,
  lines: { requestedQuantity: Prisma.Decimal.Value; unitPrice?: Prisma.Decimal.Value | null; discountAmount?: Prisma.Decimal.Value | null }[],
): Prisma.Decimal | null {
  if (paymentMethod !== 'COD') return null;
  return lines.reduce((sum, l) => {
    if (l.unitPrice == null) return sum;
    const total = new Prisma.Decimal(l.unitPrice)
      .mul(l.requestedQuantity)
      .sub(l.discountAmount ?? 0);
    return sum.add(Prisma.Decimal.max(0, total));
  }, new Prisma.Decimal(0));
}
