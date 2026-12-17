import { describe, expect, it } from 'vitest';

import { canOfferZeroCod } from './finance-access';

/** D-142: the "Set COD to 0" button follows the backend rule. */
describe('D-142 Set COD to 0 button', () => {
  const order = { status: 'delivered', paymentMethod: 'COD' };
  const cod = { status: 'pending', currentAmount: '20.0000' };

  it('shows for owner, admins, warehouse staff and finance on a delivered COD order', () => {
    for (const role of ['super_admin', 'wh_manager', 'wh_operator', 'finance']) expect(canOfferZeroCod(role, order, cod)).toBe(true);
  });

  it('never for read-only or client roles', () => {
    for (const role of ['viewer', 'oms_readonly', 'client_admin', undefined]) expect(canOfferZeroCod(role, order, cod)).toBe(false);
  });

  it('only while delivered, the COD is Pending/Available and above 0', () => {
    expect(canOfferZeroCod('super_admin', { ...order, status: 'out_for_delivery' }, cod)).toBe(false);
    expect(canOfferZeroCod('super_admin', order, { ...cod, status: 'settled' })).toBe(false);
    expect(canOfferZeroCod('super_admin', order, { ...cod, currentAmount: '0' })).toBe(false);
    expect(canOfferZeroCod('super_admin', order, null)).toBe(false);
    expect(canOfferZeroCod('super_admin', { ...order, paymentMethod: 'PREPAID' }, cod)).toBe(false);
  });
});
