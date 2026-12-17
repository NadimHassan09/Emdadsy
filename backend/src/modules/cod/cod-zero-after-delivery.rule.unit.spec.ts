import { canZeroCodAfterDelivery, codZeroAfterDeliveryBlock } from './cod-zero-after-delivery.rule';

/** D-142: who may set a delivered order's COD to 0, and when. */
describe('D-142 COD to 0 after delivery', () => {
  it('owner, admins, warehouse staff and finance may; clients and read-only roles may not', () => {
    for (const role of ['super_admin', 'wh_manager', 'wh_operator', 'finance']) expect(canZeroCodAfterDelivery(role)).toBe(true);
    for (const role of ['client_admin', 'client_staff', 'viewer', 'oms_readonly', 'wms_readonly', 'inventory_controller', undefined]) {
      expect(canZeroCodAfterDelivery(role)).toBe(false);
    }
  });

  const ok = { orderStatus: 'delivered', paymentMethod: 'COD', codStatus: 'pending', currentAmount: '20' };

  it('a delivered COD order with a Pending or Available COD above 0 can be set to 0', () => {
    expect(codZeroAfterDeliveryBlock(ok)).toBeNull();
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: 'available' })).toBeNull();
  });

  it('only on a delivered order (not out for delivery, not returned)', () => {
    for (const orderStatus of ['out_for_delivery', 'returned', 'return_pending_receipt', 'cancelled', 'processing']) {
      expect(codZeroAfterDeliveryBlock({ ...ok, orderStatus })).toMatch(/only on a delivered order/);
    }
  });

  it('not once the COD was paid to the client, not on a closed record, not twice', () => {
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: 'settled' })).toMatch(/already paid/);
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: 'paid_out' })).toMatch(/already paid/);
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: 'returned' })).toMatch(/closed/);
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: 'invalidated' })).toMatch(/closed/);
    expect(codZeroAfterDeliveryBlock({ ...ok, codStatus: null })).toMatch(/no COD record/);
    expect(codZeroAfterDeliveryBlock({ ...ok, currentAmount: '0' })).toMatch(/already 0/);
  });

  it('only a COD order', () => {
    expect(codZeroAfterDeliveryBlock({ ...ok, paymentMethod: 'PREPAID' })).toMatch(/Only a COD order/);
  });
});
