/**
 * D-146 (owner 2026-12-18): COD and the shipping fee are never added together. The order subtotal /
 * total is the products total only; the shipping fee stays its own amount.
 */
import { Prisma } from '@prisma/client';

import { serializeOmsOrder, serializeOmsOrderListItem } from './oms-order.mapper';

function order(over: Record<string, unknown> = {}) {
  return {
    id: 'o1',
    orderNumber: 'OMS-1',
    companyId: 'c1',
    status: 'confirmed',
    paymentMethod: 'COD',
    currency: 'USD',
    codAmount: new Prisma.Decimal(15),
    shippingFee: new Prisma.Decimal(3),
    subtotal: new Prisma.Decimal(18),
    lines: [
      {
        id: 'l1',
        productId: 'p1',
        requestedQuantity: new Prisma.Decimal(1),
        unitPrice: new Prisma.Decimal(15),
        lineTotal: new Prisma.Decimal(15),
        discountAmount: null,
        lineNumber: 1,
      },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  } as never;
}

describe('D-146 subtotal is products only', () => {
  it('D146-1 order details: subtotal and total are the products (15), not COD + fee (18)', () => {
    const out = serializeOmsOrder(order()) as { subtotal: string | null; total: string | null; shippingFee: unknown };
    expect(out.subtotal).toBe('15');
    expect(out.total).toBe('15');
    expect(String(out.shippingFee)).toBe('3');
  });

  it('D146-2 order list item: total is the products only', () => {
    const out = serializeOmsOrderListItem(order()) as { total?: string | null; subtotal?: string | null };
    if ('total' in out) expect(out.total).toBe('15');
    if ('subtotal' in out) expect(out.subtotal).toBe('15');
  });

  it('D146-3 an order without lines keeps its stored subtotal and never adds the fee', () => {
    const out = serializeOmsOrder(order({ lines: [], subtotal: new Prisma.Decimal(15) })) as { subtotal: string | null };
    expect(out.subtotal).toBe('15');
    const noStored = serializeOmsOrder(order({ lines: [], subtotal: null })) as { subtotal: string | null };
    expect(noStored.subtotal).toBeNull();
  });
});
