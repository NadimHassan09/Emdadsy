import { describe, expect, it } from 'vitest';
import { rowShippingAction, shippingStep } from './oms-shipping-actions';

/**
 * Staging check 2026-12-17: on the OMS orders list, the row menu of a Ready-to-ship order on the
 * shipment step (e.g. sent to Babel, waiting for confirmation) offered no shipping action, while the
 * bulk bar offered "Confirm shipping". The row menu now uses this rule, the same as the bulk bar.
 */
const order = (status: string, outbound: string | null, sent: { tracking?: string; carrier?: boolean } = {}) => ({
  status,
  trackingNumber: sent.tracking ?? null,
  linkedOutboundOrder: outbound ? { status: outbound, trackingNumber: null, hasCarrierShipment: sent.carrier ?? false } : null,
});

describe('rowShippingAction', () => {
  it('RA1 Ready to ship, shipment sent (carrier) → Confirm shipping', () => {
    expect(rowShippingAction(order('ready_to_ship', 'waiting_for_shipping_details', { carrier: true }))).toBe('confirmShipping');
  });
  it('RA2 Ready to ship, tracking number only → Confirm shipping', () => {
    expect(rowShippingAction(order('ready_to_ship', 'waiting_for_shipping_method', { tracking: ' 2603 ' }))).toBe('confirmShipping');
  });
  it('RA3 Ready to ship, nothing sent yet → Complete shipping details', () => {
    expect(rowShippingAction(order('ready_to_ship', 'waiting_for_shipping_method'))).toBe('shippingDetails');
    expect(rowShippingAction(order('ready_to_ship', 'waiting_for_shipping_details', { tracking: '   ' }))).toBe('shippingDetails');
  });
  it('RA4 Processing on the shipment step keeps its action (old behaviour)', () => {
    expect(rowShippingAction(order('processing', 'waiting_for_shipping_details', { carrier: true }))).toBe('confirmShipping');
    expect(rowShippingAction(order('processing', 'waiting_for_shipping_method'))).toBe('shippingDetails');
  });
  it('RA5 warehouse order ready_to_ship → Complete dispatch only', () => {
    expect(rowShippingAction(order('ready_to_ship', 'ready_to_ship', { carrier: true }))).toBe('dispatch');
  });
  it('RA6 other steps and closed orders → nothing', () => {
    for (const ob of ['picking', 'packing', 'shipped', 'cancelled']) expect(rowShippingAction(order('processing', ob))).toBeNull();
    expect(rowShippingAction(order('ready_to_ship', null))).toBeNull();
    expect(rowShippingAction(order('cancelled', 'waiting_for_shipping_details', { carrier: true }))).toBeNull();
  });
  it('RA7 always agrees with the bulk bar step', () => {
    const cases = [
      order('ready_to_ship', 'waiting_for_shipping_details', { carrier: true }),
      order('ready_to_ship', 'waiting_for_shipping_method'),
      order('ready_to_ship', 'ready_to_ship'),
      order('processing', 'packing'),
    ];
    for (const c of cases) {
      const a = rowShippingAction(c);
      const step = shippingStep(c);
      expect(a === null ? null : a === 'dispatch' ? 'dispatch' : 'shipping').toBe(step);
    }
  });
});
