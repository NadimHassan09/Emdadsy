/**
 * Production 2026-12-17 (OMS-2026-10975, OMS-2026-11007): the client's Order tracking card showed
 * "Waiting for confirmation" for orders in "Return pending receipt", while the shipment movement
 * showed the carrier's return.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ClientOrderTrackingPanel, trackingCurrentKey } from '../components/ClientOrderTrackingPanel';
import type { ClientOmsOrderDetail } from '../services/clientOmsOrdersService';

const ev = (eventType: string, createdAt: string) => ({ id: eventType + createdAt, eventType, createdAt });

const SHIPPED_THEN_RETURNED = [
  ev('oms.created', '2026-12-11T00:58:00.000Z'),
  ev('oms.confirmed', '2026-12-11T01:01:00.000Z'),
  ev('oms.approved', '2026-12-12T06:11:00.000Z'),
  ev('oms.ready_to_ship', '2026-12-12T11:01:00.000Z'),
  ev('oms.shipped', '2026-12-12T13:18:00.000Z'),
  ev('oms.return_pending_receipt', '2026-12-16T06:57:00.000Z'),
];

function order(partial: Record<string, unknown> = {}): ClientOmsOrderDetail {
  return {
    id: 'o-1',
    orderNumber: 'OMS-2026-10975',
    status: 'return_pending_receipt',
    createdAt: '2026-12-11T00:58:00.000Z',
    timeline: SHIPPED_THEN_RETURNED,
    ...partial,
  } as unknown as ClientOmsOrderDetail;
}

describe('Client order tracking card: returns (production 2026-12-17)', () => {
  it('CTR1 Return pending receipt → Out for delivery (step 5 of 6) with a "Return pending receipt" badge', () => {
    expect(trackingCurrentKey(order())).toBe('shipped');
    const html = renderToStaticMarkup(<ClientOrderTrackingPanel order={order()} />);
    expect(html).toContain('Order tracking: step 5 of 6');
    expect(html).toContain('Return pending receipt');
  });

  it('CTR2 a return with no shipped event in old data is still at least Out for delivery', () => {
    expect(trackingCurrentKey(order({ timeline: [ev('oms.created', '2026-12-11T00:58:00.000Z')] }))).toBe('shipped');
  });

  it('CTR3 Returned: Delivered only when it was delivered first', () => {
    expect(trackingCurrentKey(order({ status: 'returned', deliveredAt: '2026-12-15T10:00:00.000Z' }))).toBe('delivered');
    expect(trackingCurrentKey(order({ status: 'returned' }))).toBe('shipped');
  });

  it('CTR4 rejected / unknown statuses never jump back to the first step', () => {
    const confirmedOnly = [ev('oms.created', '2026-12-11T00:58:00.000Z'), ev('oms.confirmed', '2026-12-11T01:01:00.000Z')];
    expect(trackingCurrentKey(order({ status: 'rejected', timeline: confirmedOnly }))).toBe('confirmed');
    expect(trackingCurrentKey(order({ status: 'some_future_status' }))).toBe('shipped');
  });

  it('CTR5 normal statuses keep their step; a waiting order shows step 1 and no return badge', () => {
    const cases: Array<[string, string]> = [
      ['waiting_for_confirmation', 'waiting_for_confirmation'],
      ['confirmed_waiting_for_admin_approval', 'confirmed'],
      ['processing', 'processing'],
      ['ready_to_ship', 'ready_to_ship'],
      ['out_for_delivery', 'shipped'],
      ['delivered', 'delivered'],
    ];
    for (const [status, key] of cases) expect(trackingCurrentKey(order({ status })), status).toBe(key);
    const html = renderToStaticMarkup(<ClientOrderTrackingPanel order={order({ status: 'waiting_for_confirmation', timeline: [] })} />);
    expect(html).toContain('Order tracking: step 1 of 6');
    expect(html).not.toContain('Return pending receipt');
  });
});
