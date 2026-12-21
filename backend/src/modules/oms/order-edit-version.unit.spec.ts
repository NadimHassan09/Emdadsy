/** D-151: the fingerprint of the editable fields. */
import { Prisma } from '@prisma/client';

import { orderEditVersion } from './order-edit-version';

const order = {
  recipientName: 'A', recipientPhone: '1', codAmount: new Prisma.Decimal('10.00'), requiredShipDate: new Date('2030-01-01'),
  status: 'shipped', trackingNumber: null, updatedAt: new Date(1),
  lines: [{ productId: 'p', requestedQuantity: new Prisma.Decimal(2), unitPrice: null }],
};

it('(D-151) changes with an edit, never with a carrier update', () => {
  const v = orderEditVersion(order);
  expect(orderEditVersion({ ...order, status: 'delivered', trackingNumber: 'X', updatedAt: new Date(2), codAmount: '10' as never })).toBe(v);
  expect(orderEditVersion({ ...order, codAmount: '9' as never })).not.toBe(v);
  expect(orderEditVersion({ ...order, recipientPhone: '2' })).not.toBe(v);
  expect(orderEditVersion({ ...order, lines: [{ ...order.lines[0], requestedQuantity: 3 }] })).not.toBe(v);
});
