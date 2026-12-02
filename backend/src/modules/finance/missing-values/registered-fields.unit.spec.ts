import { getMissingValueField } from './missing-value-fields';
import { OMS_ORDER_SHIPPING_FEE } from './registered-fields';

describe('FIN-0009 registered corrections', () => {
  it('FIN-0009 an order shipping fee can be corrected with a 2-decimal USD amount', async () => {
    const def = getMissingValueField('oms_order', 'shipping_fee');
    expect(def?.key).toBe(OMS_ORDER_SHIPPING_FEE);
    expect(def!.validate('12.50')).toBeNull();
    expect(def!.validate('12.505')).not.toBeNull();
    expect(def!.validate('-1')).not.toBeNull();
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const marker = { id: 'm', companyId: 'c', entityType: 'oms_order', entityId: 'o', field: 'shipping_fee' };
    await def!.apply({ omsOrder: { updateMany } } as never, marker, '12.50');
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'o', companyId: 'c' } }),
    );
    updateMany.mockResolvedValue({ count: 0 });
    await expect(def!.apply({ omsOrder: { updateMany } } as never, marker, '1.00')).rejects.toThrow(/not found/);
  });
});

describe('FIN-0011 product weight correction', () => {
  it('FIN-0011 a product weight can be corrected with a weight above 0', async () => {
    const def = getMissingValueField('product', 'weight_kg');
    expect(def).toBeDefined();
    expect(def!.validate('0.25')).toBeNull();
    for (const bad of ['0', '-1', 'abc', '1.23456']) expect(def!.validate(bad)).not.toBeNull();
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const marker = { id: 'm', companyId: 'c', entityType: 'product', entityId: 'p', field: 'weight_kg' };
    await def!.apply({ product: { updateMany } } as never, marker, '0.25');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p', companyId: 'c' } }));
  });
});
