import { Prisma } from '@prisma/client';

import { registerMissingValueField, validateMoneyValue } from './missing-value-fields';

/**
 * FIN-0009: fields that can be corrected from the Needs attention page.
 * Later milestones add theirs here (the code that flags a field registers how it is corrected).
 */
export const OMS_ORDER_SHIPPING_FEE = 'oms_order.shipping_fee';

registerMissingValueField({
  key: OMS_ORDER_SHIPPING_FEE,
  label: { en: 'Order shipping fee (USD)', ar: 'رسوم شحن الطلب (دولار)' },
  validate: validateMoneyValue,
  apply: async (tx, marker, value) => {
    // Only the order the marker belongs to, and only inside its own company.
    const res = await tx.omsOrder.updateMany({
      where: { id: marker.entityId, companyId: marker.companyId },
      data: { shippingFee: new Prisma.Decimal(value.trim()) },
    });
    if (res.count !== 1) throw new Error('The order for this value was not found.');
  },
});

export const PRODUCT_WEIGHT_KG = 'product.weight_kg';

/** FIN-0011: a weight in kg above 0 with at most 4 decimals. */
export function validateWeightValue(value: string): string | null {
  const v = value.trim();
  return /^\d+(\.\d{1,4})?$/.test(v) && Number(v) > 0
    ? null
    : 'Enter a weight in kg above 0, like 0.25. / أدخل وزناً بالكيلوغرام أكبر من 0، مثل 0.25.';
}

registerMissingValueField({
  key: PRODUCT_WEIGHT_KG,
  label: { en: 'Product weight (kg)', ar: 'وزن المنتج (كغ)' },
  validate: validateWeightValue,
  apply: async (tx, marker, value) => {
    const res = await tx.product.updateMany({
      where: { id: marker.entityId, companyId: marker.companyId },
      data: { weightKg: new Prisma.Decimal(value.trim()) },
    });
    if (res.count !== 1) throw new Error('The product for this value was not found.');
  },
});
