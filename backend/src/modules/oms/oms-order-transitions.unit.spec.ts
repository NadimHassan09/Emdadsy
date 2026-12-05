import { OmsOrderStatus } from '@prisma/client';

import {
  assertOmsCancelRevert,
  assertOmsTransition,
  normalizeLegacyPostDispatchStatus,
} from './oms-order-transitions';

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

  // M1-01 (D-127): Field Delivery no longer exists as a status, so staff start the return straight
  // from Out for delivery (old rule: admin mark_returned from OFD was refused).
  it('M1-01 allows admin mark_returned from Out for Delivery into pending receipt', () => {
    expect(
      assertOmsTransition(OmsOrderStatus.shipped, 'mark_returned', 'admin'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
    expect(
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'mark_returned', 'admin'),
    ).toBe(OmsOrderStatus.return_pending_receipt);
  });

  it('M1-01 admin mark_returned stays refused before dispatch', () => {
    expect(() =>
      assertOmsTransition(OmsOrderStatus.ready_to_ship, 'mark_returned', 'admin'),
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

describe('M1-01 (D-127) post-dispatch statuses', () => {
  const ALL = Object.values(OmsOrderStatus);
  const ACTIONS = [
    'client_create',
    'admin_create',
    'client_confirm',
    'admin_confirm',
    'admin_approve',
    'cancel',
    'cancel_revert',
    'reject',
    'wms_sync',
    'mark_delivered',
    'delivery_revert',
    'resume_shipping',
    'mark_returned',
  ] as const;

  it('reverting a delivery lands on Out for delivery, like dispatch', () => {
    expect(assertOmsTransition(OmsOrderStatus.delivered, 'delivery_revert', 'admin')).toBe(
      OmsOrderStatus.out_for_delivery,
    );
  });

  it('has no transition into failed_delivery and no failed_delivery action', () => {
    expect(() =>
      assertOmsTransition(OmsOrderStatus.out_for_delivery, 'failed_delivery' as never, 'admin'),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(OmsOrderStatus.shipped, 'failed_delivery' as never, 'admin'),
    ).toThrow(/not allowed/i);
    expect(() =>
      assertOmsTransition(OmsOrderStatus.ready_to_ship, 'failed_delivery' as never, 'admin'),
    ).toThrow(/not allowed/i);
    for (const from of ALL) {
      for (const action of ACTIONS) {
        for (const actor of ['admin', 'client', 'system'] as const) {
          let next: OmsOrderStatus | null = null;
          try {
            next = assertOmsTransition(from, action, actor);
          } catch {
            next = null;
          }
          expect(next).not.toBe(OmsOrderStatus.failed_delivery);
        }
      }
    }
  });

  it('no transition writes OMS shipped (only the legacy rows may still be read)', () => {
    for (const from of ALL) {
      for (const action of ACTIONS) {
        for (const actor of ['admin', 'client', 'system'] as const) {
          try {
            expect(assertOmsTransition(from, action, actor)).not.toBe(OmsOrderStatus.shipped);
          } catch (e) {
            if (!/not allowed/i.test(String((e as Error).message))) throw e;
          }
        }
      }
    }
  });

  it('still lets a leftover failed_delivery row leave (deliver, resume, return)', () => {
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_delivered', 'admin')).toBe(
      OmsOrderStatus.delivered,
    );
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_delivered', 'system')).toBe(
      OmsOrderStatus.delivered,
    );
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'resume_shipping', 'admin')).toBe(
      OmsOrderStatus.out_for_delivery,
    );
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'resume_shipping', 'system')).toBe(
      OmsOrderStatus.out_for_delivery,
    );
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_returned', 'admin')).toBe(
      OmsOrderStatus.return_pending_receipt,
    );
    expect(assertOmsTransition(OmsOrderStatus.failed_delivery, 'mark_returned', 'system')).toBe(
      OmsOrderStatus.return_pending_receipt,
    );
  });

  it('normalizeLegacyPostDispatchStatus maps shipped and failed_delivery to out_for_delivery only', () => {
    expect(normalizeLegacyPostDispatchStatus(OmsOrderStatus.shipped)).toBe(OmsOrderStatus.out_for_delivery);
    expect(normalizeLegacyPostDispatchStatus(OmsOrderStatus.failed_delivery)).toBe(
      OmsOrderStatus.out_for_delivery,
    );
    for (const s of ALL.filter((x) => x !== OmsOrderStatus.shipped && x !== OmsOrderStatus.failed_delivery)) {
      expect(normalizeLegacyPostDispatchStatus(s)).toBe(s);
    }
  });
});
