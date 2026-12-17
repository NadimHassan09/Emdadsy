// @vitest-environment jsdom
/**
 * Production 2026-12-17 (OMS-2026-10975, OMS-2026-11007): orders in "Return pending receipt" showed
 * "Waiting for confirmation" in the Order tracking card, while the shipment movement showed the
 * carrier's return. Any status the card did not list fell back to the first step.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { OmsOrderDetail } from '../../api/oms';
import { OmsOrderTrackingPanel, trackingCurrentKey } from './OmsOrderTrackingPanel';

afterEach(cleanup);

const ev = (eventType: string, createdAt: string) => ({ id: eventType + createdAt, eventType, createdAt });

/** The events of OMS-2026-10975 on production, up to the carrier's return. */
const SHIPPED_THEN_RETURNED = [
  ev('oms.created', '2026-12-11T00:58:00.000Z'),
  ev('oms.confirmed', '2026-12-11T01:01:00.000Z'),
  ev('oms.approved', '2026-12-12T06:11:00.000Z'),
  ev('oms.ready_to_ship', '2026-12-12T11:01:00.000Z'),
  ev('oms.shipped', '2026-12-12T13:18:00.000Z'),
  ev('carrier.tracking.out_for_delivery', '2026-12-15T06:18:00.000Z'),
  ev('oms.return_pending_receipt', '2026-12-16T06:57:00.000Z'),
];

function order(partial: Partial<OmsOrderDetail> = {}): OmsOrderDetail {
  return {
    id: 'o-1',
    orderNumber: 'OMS-2026-10975',
    status: 'return_pending_receipt',
    companyId: 'c-1',
    createdAt: '2026-12-11T00:58:00.000Z',
    updatedAt: '2026-12-16T06:57:00.000Z',
    timeline: SHIPPED_THEN_RETURNED,
    ...partial,
  } as unknown as OmsOrderDetail;
}

const stepLabel = () => screen.getByRole('list', { name: /Order tracking: step/ }).getAttribute('aria-label');

describe('Order tracking card: returns show how far the order got (production 2026-12-17)', () => {
  it('TR1 Return pending receipt after the carrier took it → Out for delivery (step 5), not Waiting for confirmation', () => {
    expect(trackingCurrentKey(order())).toBe('shipped');
    render(<OmsOrderTrackingPanel order={order()} />);
    expect(stepLabel()).toBe('Order tracking: step 5 of 6');
    expect(screen.getByRole('status')).toHaveTextContent('Return pending receipt');
  });

  it('TR2 a return always left the warehouse: Out for delivery even when old data has no shipped event', () => {
    const thin = order({ timeline: [ev('oms.created', '2026-12-11T00:58:00.000Z')] });
    expect(trackingCurrentKey(thin)).toBe('shipped');
  });

  it('TR3 Returned after delivery stays at Delivered; returned without delivery stops at Out for delivery', () => {
    expect(trackingCurrentKey(order({ status: 'returned' as OmsOrderDetail['status'], deliveredAt: '2026-12-15T10:00:00.000Z' } as Partial<OmsOrderDetail>))).toBe('delivered');
    expect(trackingCurrentKey(order({ status: 'returned' as OmsOrderDetail['status'] }))).toBe('shipped');
    render(<OmsOrderTrackingPanel order={order({ status: 'returned' as OmsOrderDetail['status'] })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Returned');
  });

  it('TR4 rejected and unknown statuses use the furthest step reached, never jump back to the first', () => {
    const confirmedOnly = [ev('oms.created', '2026-12-11T00:58:00.000Z'), ev('oms.confirmed', '2026-12-11T01:01:00.000Z')];
    expect(trackingCurrentKey(order({ status: 'rejected' as OmsOrderDetail['status'], timeline: confirmedOnly }))).toBe('confirmed');
    expect(trackingCurrentKey(order({ status: 'some_future_status' as OmsOrderDetail['status'] }))).toBe('shipped');
  });

  it('TR5 the normal statuses keep their step', () => {
    const cases: Array<[string, string]> = [
      ['waiting_for_confirmation', 'waiting_for_confirmation'],
      ['confirmed_waiting_for_admin_approval', 'confirmed'],
      ['processing', 'processing'],
      ['ready_to_ship', 'ready_to_ship'],
      ['out_for_delivery', 'shipped'],
      ['failed_delivery', 'shipped'],
      ['delivered', 'delivered'],
    ];
    for (const [status, key] of cases) {
      expect(trackingCurrentKey(order({ status: status as OmsOrderDetail['status'] })), status).toBe(key);
    }
  });

  it('TR6 a waiting order shows no return badge and stays on step 1', () => {
    render(<OmsOrderTrackingPanel order={order({ status: 'waiting_for_confirmation' as OmsOrderDetail['status'], timeline: [] })} />);
    expect(stepLabel()).toBe('Order tracking: step 1 of 6');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
