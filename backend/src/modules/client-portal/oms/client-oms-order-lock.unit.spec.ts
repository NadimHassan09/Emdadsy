import { CLIENT_DELETABLE_OMS_STATUSES, CLIENT_EDITABLE_OMS_STATUSES } from './client-oms-order-lock';

describe('client OMS order lock', () => {
  // M1-07 (D-131): the client may now also edit in confirmed_waiting_for_admin_approval (before the admin
  // approves); this test pinned the old rule "only before client confirmation".
  it('lets the client edit only before the admin approves', () => {
    for (const s of ['draft', 'waiting_for_confirmation', 'confirmed_waiting_for_admin_approval']) {
      expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(true);
    }
    for (const s of ['pending_approval', 'approved', 'processing', 'picking', 'shipped', 'delivered', 'cancelled', 'rejected']) {
      expect(CLIENT_EDITABLE_OMS_STATUSES.has(s)).toBe(false);
    }
  });

  // Milestone 14 (FIN-0191) deliberately removes client deletion: the client cancels instead.
  it('FIN-0191 the client may delete no order in any status', () => {
    expect([...CLIENT_DELETABLE_OMS_STATUSES]).toEqual([]);
  });
});
