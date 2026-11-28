import { BillingDiscountType, Prisma } from '@prisma/client';

export type InvoiceTotalsInput = {
  subtotalAmount: Prisma.Decimal;
  discountType: BillingDiscountType | null;
  discountValue: Prisma.Decimal | null;
  vatPercentage: Prisma.Decimal;
};

export function sumLineTotals(lines: { totalPrice: Prisma.Decimal }[]): Prisma.Decimal {
  return lines
    .reduce((sum, line) => sum.add(line.totalPrice), new Prisma.Decimal(0))
    .toDecimalPlaces(2);
}

export function computeInvoiceTotals(input: InvoiceTotalsInput) {
  const subtotalAmount = input.subtotalAmount.toDecimalPlaces(2);
  let discountAmount = new Prisma.Decimal(0);

  if (input.discountType && input.discountValue != null) {
    if (input.discountType === BillingDiscountType.fixed) {
      discountAmount = Prisma.Decimal.min(input.discountValue, subtotalAmount).toDecimalPlaces(2);
    } else {
      discountAmount = subtotalAmount.mul(input.discountValue).div(100).toDecimalPlaces(2);
    }
  }

  const taxableAmount = subtotalAmount.sub(discountAmount).toDecimalPlaces(2);
  const vatAmount = taxableAmount.mul(input.vatPercentage).div(100).toDecimalPlaces(2);
  const grandTotal = taxableAmount.add(vatAmount).toDecimalPlaces(2);

  return {
    subtotalAmount,
    discountAmount,
    vatAmount,
    grandTotal,
    taxableAmount,
  };
}

export type OrderItemFeeRow = {
  orderKind: string;
  charged: boolean;
  active?: boolean;
  fulfillmentFee: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  shippingFeeAlreadySettled: boolean;
};

/**
 * What the system invoice lines of an on-demand invoice must total, derived from its order rows.
 * Fulfilment per order kind, and shipping (EMDAD tariff) for OMS rows not already settled at dispatch.
 */
export function onDemandLineTargets(rows: OrderItemFeeRow[]) {
  const zero = () => ({ total: new Prisma.Decimal(0), count: 0 });
  const out = { inbound: zero(), outbound: zero(), oms: zero(), shipping: zero() };
  for (const r of rows) {
    if (!r.charged || r.active === false) continue;
    const kind = r.orderKind as 'inbound' | 'outbound' | 'oms';
    if (!(kind in out)) continue;
    out[kind].total = out[kind].total.add(r.fulfillmentFee);
    out[kind].count += 1;
    if (kind === 'oms' && !r.shippingFeeAlreadySettled && r.shippingFee.gt(0)) {
      out.shipping.total = out.shipping.total.add(r.shippingFee);
      out.shipping.count += 1;
    }
  }
  return {
    inbound: { ...out.inbound, total: out.inbound.total.toDecimalPlaces(2) },
    outbound: { ...out.outbound, total: out.outbound.total.toDecimalPlaces(2) },
    oms: { ...out.oms, total: out.oms.total.toDecimalPlaces(2) },
    shipping: { ...out.shipping, total: out.shipping.total.toDecimalPlaces(2) },
  };
}

/** Header grand total expected for a set of line totals (pure; mirrors applyInvoiceTotals). */
export function expectedGrandTotal(
  lineTotals: Prisma.Decimal[],
  discountType: BillingDiscountType | null,
  discountValue: Prisma.Decimal | null,
  vatPercentage: Prisma.Decimal,
): Prisma.Decimal {
  return computeInvoiceTotals({
    subtotalAmount: sumLineTotals(lineTotals.map((totalPrice) => ({ totalPrice }))),
    discountType,
    discountValue,
    vatPercentage,
  }).grandTotal;
}
