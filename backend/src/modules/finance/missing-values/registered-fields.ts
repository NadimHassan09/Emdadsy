import { Prisma } from '@prisma/client';

import { applyOrderEditMoney, lockSettlementOfOrder } from '../../settlements/order-edit-money';
import { pickActiveCarrierShipment } from '../../shipping/shipping-lifecycle.util';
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
  apply: async (tx, marker, value, by) => {
    // Only the order the marker belongs to, and only inside its own company.
    const fee = new Prisma.Decimal(value.trim());
    await lockSettlementOfOrder(tx, 'oms_order', marker.entityId);
    await tx.$queryRaw`SELECT id FROM oms_orders WHERE id = ${marker.entityId}::uuid FOR UPDATE`;
    const order = await tx.omsOrder.findFirst({
      where: { id: marker.entityId, companyId: marker.companyId },
      select: { orderNumber: true, shippingFee: true },
    });
    const res = await tx.omsOrder.updateMany({
      where: { id: marker.entityId, companyId: marker.companyId },
      data: {
        shippingFee: fee,
        // M5 (FIN-0032): a fee entered by staff is the order's fixed fee; the rates never overwrite it.
        clientShippingRateAppliedAt: new Date(),
        clientShippingRateBreakdown: { manualOverride: true, source: 'needs_attention', newFee: fee.toString() },
      },
    });
    if (!order || res.count !== 1) throw new Error('The order for this value was not found.');
    // D-151: the settlement the order is on follows; after payment the difference goes to the next one.
    const before = order.shippingFee ?? new Prisma.Decimal(0);
    if (!before.equals(fee)) {
      await applyOrderEditMoney(tx, by.user, {
        sourceType: 'oms_order',
        sourceId: marker.entityId,
        companyId: marker.companyId,
        orderNumber: order.orderNumber,
        shippingFee: { before, after: fee },
        reason: by.reason,
      });
    }
  },
});

export const OMS_ORDER_CARRIER_COST = 'oms_order.carrier_cost';

/**
 * FIN-0037: an order that left the warehouse without a known carrier cost (USD). Correcting it here
 * enters a manual USD cost on the order's active shipment; an SYP cost and its rate are entered on
 * the order page.
 */
registerMissingValueField({
  key: OMS_ORDER_CARRIER_COST,
  label: { en: 'Order carrier cost (USD, internal)', ar: 'تكلفة الناقل للطلب (دولار، داخلية)' },
  validate: validateMoneyValue,
  apply: async (tx, marker, value) => {
    const order = await tx.omsOrder.findFirst({
      where: { id: marker.entityId, companyId: marker.companyId },
      select: { outboundOrderId: true },
    });
    const shipments = order?.outboundOrderId
      ? await tx.carrierShipment.findMany({
          where: { outboundOrderId: order.outboundOrderId },
          select: { id: true, status: true, supersededAt: true },
        })
      : [];
    const shipment = pickActiveCarrierShipment(shipments);
    if (!shipment) throw new Error('The order for this value has no active carrier shipment.');
    const amount = new Prisma.Decimal(value.trim());
    await tx.carrierShipment.update({
      where: { id: shipment.id },
      data: {
        manualCostAmount: amount,
        manualCostCurrency: 'USD',
        manualCostReason: 'Needs attention correction',
        manualCostAt: new Date(),
        shippingCostSource: 'manual',
        costUsd: amount,
      },
    });
  },
});

export const BILLING_PLAN_FEE_RULES = 'billing_plan.fee_rules';

/**
 * D-030 (Milestone 8): a plan from before Milestone 8 without order fee rates. Listed only: an admin
 * enters the rates on the plan's edit page, which closes the marker.
 */
registerMissingValueField({
  key: BILLING_PLAN_FEE_RULES,
  label: { en: 'Billing plan order fee rates (Milestone 8)', ar: 'أسعار رسوم الطلبات في خطة الفوترة' },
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
