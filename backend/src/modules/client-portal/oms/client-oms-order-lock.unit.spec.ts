import { CLIENT_DELETABLE_OMS_STATUSES, CLIENT_EDITABLE_OMS_STATUSES } from './client-oms-order-lock';

describe('client OMS order lock', () => {
  it('lets the client edit only before client confirmation', () => {
    for (const s of ['draft', 'waiting_for_confirmation']) {
      expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(true);
    }
    for (const s of ['confirmed_waiting_for_admin_approval', 'pending_approval', 'approved', 'processing', 'picking', 'shipped', 'delivered', 'cancelled', 'rejected']) {
      expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(false);
    }
  });

  // Milestone 14 (FIN-0191) deliberately removes client deletion: the client cancels instead.
  it('FIN-0191 the client may delete no order in any status', () => {
    expect([...CLIENT_DELETABLE_OMS_STATUSES]).toEqual([]);
  });
});
