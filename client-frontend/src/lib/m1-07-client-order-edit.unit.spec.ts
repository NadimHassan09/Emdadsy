import { describe, expect, it } from 'vitest';

import { canClientEditOrder, clientEditKeepsStatus } from './client-order-edit';

/** M1-07 (D-131.1): the Edit button is offered until the admin approves the order. */
describe('M1-07 client order edit', () => {
  it('M1-07 C1 edit is offered in draft, waiting for confirmation and confirmed waiting for admin approval', () => {
    expect(canClientEditOrder('draft')).toBe(true);
    expect(canClientEditOrder('waiting_for_confirmation')).toBe(true);
    expect(canClientEditOrder('confirmed_waiting_for_admin_approval')).toBe(true);
  });

  it('M1-07 C2 edit is not offered after approval, nor for later or closed orders', () => {
    for (const s of [
      'approved',
      'processing',
      'picking',
      'packing',
      'ready_to_ship',
      'out_for_delivery',
      'delivered',
      'returned',
      'cancelled',
      'rejected',
    ]) {
      expect(canClientEditOrder(s)).toBe(false);
    }
    expect(canClientEditOrder(undefined)).toBe(false);
  });

  it('M1-07 C1 an edit after confirming keeps the status (the admin sees a mark)', () => {
    expect(clientEditKeepsStatus('confirmed_waiting_for_admin_approval')).toBe(true);
    expect(clientEditKeepsStatus('waiting_for_confirmation')).toBe(false);
  });
});
