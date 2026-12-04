import { OmsOrderStatus } from '@prisma/client';

import { assertOmsCancelRevert, assertOmsTransition } from './oms-order-transitions';

describe('oms-order-transitions', () => {
  it('does not expose record_external_fulfillment as a legal action', () => {
    expect(() =>
      assertOmsTransition(
        OmsOrderStatus.processing,
        'record_external_fulfillment' as never,
        'admin',
      ),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(
        OmsOrderStatus.pending,
        'record_external_fulfillment' as never,
        'admin',
      ),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(
        OmsOrderStatus.shipped,
        'record_external_fulfillment' as never,
        'admin',
      ),
    ).toThrow(/not allowed/i);
  });

  it('still allows mark_delivered from shipped (standard OMS path)', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.shipped, 'mark_delivered', 'admin'),
    ).toBe(OmsOrderStatus.delivered);
  });

  it('still allows admin approve processing start', () => {
    expect(
      assertOmsTransition(
        OmsOrderStatus.confirmed_waiting_for_admin_approval,
        'admin_approve',
        'admin',
      ),
    ).toBe(OmsOrderStatus.processing);
  });

  it('allows cancel_revert only from cancelled', () => {
    expect(() => assertOmsCancelRevert(OmsOrderStatus.cancelled, 'admin')).not.toThrow();
    expect(() => assertOmsCancelRevert(OmsOrderStatus.cancelled, 'client')).not.toThrow();
    expect(() => assertOmsCancelRevert(OmsOrderStatus.processing, 'admin')).toThrow(
      /not allowed/i,
    );
  });

  it('allows admin cancel from Out for Delivery raw statuses', () => {
    expect(assertOmsTransition(OmsOrderStatus.shipped, 'cancel', 'admin')).toBe(
      OmsOrderStatus.cancelled,
    );
    expect(
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'cancel', 'admin'),
    ).toBe(OmsOrderStatus.cancelled);
  });

  it('blocks client cancel from Out for Delivery', () => {
    expect(() =>
      assertOmsTransition(OmsOrderStatus.shipped, 'cancel', 'client'),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'cancel', 'client'),
    ).toThrow(/not allowed/i);
  });

  it('blocks cancel from delivered', () => {
    // Milestone 7 changed this on purpose (FIN-0216, owner P9 Q-29, D-097): staff may cancel a
    // Delivered order until it is settled; a client still may not.
    expect(assertOmsTransition(OmsOrderStatus.delivered, 'cancel', 'admin')).toBe(OmsOrderStatus.cancelled);
    expect(() =>
      assertOmsTransition(OmsOrderStatus.delivered, 'cancel', 'client'),
    ).toThrow(/not allowed/i);
  });

  it('creates return pending receipt from Field Delivery or delivered', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_returned', 'admin'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
    expect(
      assertOmsTransition(OmsOrderStatus.delivered, 'mark_returned', 'admin'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
  });

  it('confirms pending receipt into returned', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.return_pending_receipt, 'mark_returned', 'system'),
    ).toBe(OmsOrderStatus.returned);
  });

  it('allows recover from failed_delivery to delivered or out_for_delivery', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_delivered', 'admin'),
    ).toBe(OmsOrderStatus.delivered);
    expect(
      assertOmsTransition(OmsOrderStatus.failed_delivery, 'resume_shipping', 'admin'),
    ).toBe(OmsOrderStatus.out_for_delivery);
  });

  it('allows recover from return pending receipt to OFD or delivered', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.return_pending_receipt, 'resume_shipping', 'admin'),
    ).toBe(OmsOrderStatus.out_for_delivery);
    expect(
      assertOmsTransition(OmsOrderStatus.return_pending_receipt, 'mark_delivered', 'admin'),
    ).toBe(OmsOrderStatus.delivered);
  });

  it('blocks admin mark_returned from Out for Delivery — Field Delivery is the decision state', () => {
    expect(() =>
      assertOmsTransition(OmsOrderStatus.shipped, 'mark_returned', 'admin'),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'mark_returned', 'admin'),
    ).toThrow(/not allowed/i);
  });

  it('allows system mark_returned from OFD into pending receipt (provider return events)', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.shipped, 'mark_returned', 'system'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
    expect(
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'mark_returned', 'system'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
  });

  it('moves waiting_for_confirmation to confirmed_waiting_for_admin_approval on admin_confirm and client_confirm', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.waiting_for_confirmation, 'admin_confirm', 'admin'),
    ).toBe(OmsOrderStatus.confirmed_waiting_for_admin_approval);
    expect(
      assertOmsTransition(OmsOrderStatus.waiting_for_confirmation, 'client_confirm', 'client'),
    ).toBe(OmsOrderStatus.confirmed_waiting_for_admin_approval);
  });
});
