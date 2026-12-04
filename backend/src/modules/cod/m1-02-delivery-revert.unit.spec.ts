import { CodRecordStatus, OmsOrderStatus } from '@prisma/client';

import { assertOmsTransition } from '../oms/oms-order-transitions';

import { DELIVERY_REVERT_COD_AVAILABLE_MESSAGE, deliveryRevertCodBlock } from './cod-lifecycle';

describe('M1-02 delivery revert guard (D-126)', () => {
  it('refuses the revert while the COD is Available (cash received)', () => {
    expect(deliveryRevertCodBlock(CodRecordStatus.available)).toBe(DELIVERY_REVERT_COD_AVAILABLE_MESSAGE);
    expect(DELIVERY_REVERT_COD_AVAILABLE_MESSAGE).toMatch(/Move the COD back to Pending first, then revert the delivery\./);
  });

  it('keeps Paid out and Settled locked (D-010)', () => {
    expect(deliveryRevertCodBlock(CodRecordStatus.paid_out)).toMatch(/paid out/i);
    expect(deliveryRevertCodBlock(CodRecordStatus.settled)).toMatch(/settled/i);
  });

  it('allows the revert for a Pending, invalidated or returned COD, or no COD', () => {
    expect(deliveryRevertCodBlock(CodRecordStatus.pending)).toBeNull();
    expect(deliveryRevertCodBlock(CodRecordStatus.invalidated)).toBeNull();
    expect(deliveryRevertCodBlock(CodRecordStatus.returned)).toBeNull();
    expect(deliveryRevertCodBlock(null)).toBeNull();
    expect(deliveryRevertCodBlock(undefined)).toBeNull();
  });

  // M1-01 (D-127): D-126 item 1 said the revert stays on Shipped until M1-01 moves dispatch and revert
  // together; that change is this one, so the revert now lands on Out for delivery.
  it('lands a staff revert on Out for delivery, like dispatch (D-126 item 1, M1-01)', () => {
    expect(assertOmsTransition(OmsOrderStatus.delivered, 'delivery_revert', 'admin')).toBe(OmsOrderStatus.out_for_delivery);
  });

  it('is a staff action only', () => {
    expect(() => assertOmsTransition(OmsOrderStatus.delivered, 'delivery_revert', 'client')).toThrow();
    expect(() => assertOmsTransition(OmsOrderStatus.delivered, 'delivery_revert', 'system')).toThrow();
    expect(() => assertOmsTransition(OmsOrderStatus.out_for_delivery, 'delivery_revert', 'admin')).toThrow();
  });
});
