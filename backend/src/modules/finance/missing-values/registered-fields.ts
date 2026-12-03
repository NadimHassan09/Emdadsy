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

export const PRODUCT_MEASUREMENTS = 'product.measurements';

/**
 * FIN-0011: a received product that has no weight and dimensions. Listed only: warehouse staff
 * measure it and enter the values on the product's edit form, which closes the marker.
 */
registerMissingValueField({
  key: PRODUCT_MEASUREMENTS,
  label: { en: 'Product weight and dimensions (measure)', ar: 'وزن المنتج وأبعاده (للقياس)' },
});
