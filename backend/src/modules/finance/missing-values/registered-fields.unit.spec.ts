import { getMissingValueField } from './missing-value-fields';
import { OMS_ORDER_SHIPPING_FEE } from './registered-fields';

describe('FIN-0009 registered corrections', () => {
  it('FIN-0009 an order shipping fee can be corrected with a 2-decimal USD amount', async () => {
    const def = getMissingValueField('oms_order', 'shipping_fee');
    expect(def?.key).toBe(OMS_ORDER_SHIPPING_FEE);
    expect(def!.validate!('12.50')).toBeNull();
    expect(def!.validate!('12.505')).not.toBeNull();
    expect(def!.validate!('-1')).not.toBeNull();
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const marker = { id: 'm', companyId: 'c', entityType: 'oms_order', entityId: 'o', field: 'shipping_fee' };
    await def!.apply!({ omsOrder: { updateMany } } as never, marker, '12.50');
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'o', companyId: 'c' } }),
    );
    updateMany.mockResolvedValue({ count: 0 });
    await expect(def!.apply!({ omsOrder: { updateMany } } as never, marker, '1.00')).rejects.toThrow(/not found/);
  });
});

describe('FIN-0011 product measurements marker', () => {
  it('FIN-0011 product measurements are listed but corrected only on the product form', () => {
    const def = getMissingValueField('product', 'measurements');
    expect(def?.label.en).toMatch(/weight and dimensions/i);
    expect(def?.apply).toBeUndefined();
    expect(def?.validate).toBeUndefined();
  });
});
