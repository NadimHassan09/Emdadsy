import { Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { FINANCE_AUDIT_ACTIONS, recordFinanceAudit } from '../../common/finance/finance-audit';
import { resolveOpenMissingValue } from '../finance/missing-values/missing-values.service';
import { applyOrderEditMoney } from '../settlements/order-edit-money';
import { SHIPPING_FEE_FIELD } from './shipping-fee.service';

const RESHIP_REASON = 'Re-ship fee added: one more shipping attempt';

/**
 * D-138 (A2.2): the client shipping fee is charged per shipping attempt. When a returned order is
 * shipped again (rollback to Ready to Ship), one more attempt's fee is added ($2 becomes $4).
 *
 * One attempt's fee is the fee the order had before its first re-ship; it is remembered in the fee
 * breakdown (`attemptFee`) so a later re-ship adds the same amount, even after a manual adjustment.
 * A fee that is not fixed yet (no `clientShippingRateAppliedAt`) is left alone: the normal fee step
 * still computes it when the order leaves the warehouse, so adding here would be lost or doubled.
 */
export type ReshipFeeDecision =
  | { add: false; reason: 'fee_not_fixed' | 'no_fee' }
  | { add: true; attemptFee: Prisma.Decimal; newFee: Prisma.Decimal };

export function decideReshipFee(order: {
  shippingFee: Prisma.Decimal | null;
  clientShippingRateAppliedAt: Date | null;
  clientShippingRateBreakdown: unknown;
}): ReshipFeeDecision {
  if (!order.clientShippingRateAppliedAt) return { add: false, reason: 'fee_not_fixed' };
  const current = order.shippingFee ?? new Prisma.Decimal(0);
  const stored = (order.clientShippingRateBreakdown as { attemptFee?: string | number } | null)?.attemptFee;
  let attempt = current;
  if (stored != null && stored !== '') {
    try {
      const d = new Prisma.Decimal(String(stored));
      if (d.isFinite() && d.gt(0)) attempt = d;
    } catch {
      /* keep the current fee */
    }
  }
  if (!attempt.gt(0)) return { add: false, reason: 'no_fee' };
  return { add: true, attemptFee: attempt, newFee: current.add(attempt) };
}

/**
 * Adds one attempt's fee inside the rollback transaction, with the finance audit row and an order event.
 * D-151: the settlement the order is on follows; after payment the fee goes to the client's next one.
 * The caller locks that settlement, then the order, before it changes anything.
 */
export async function addReshipFeeInTx(
  tx: Prisma.TransactionClient,
  params: { omsOrderId: string; omsReturnId: string; actor: AuthPrincipal },
): Promise<{ added: boolean; newFee?: string }> {
  const order = await tx.omsOrder.findUnique({
    where: { id: params.omsOrderId },
    include: { lines: true },
  });
  if (!order) return { added: false };
  const already = await tx.omsOrderEvent.findFirst({
    where: {
      omsOrderId: order.id,
      eventType: 'return.reship_fee_added',
      payload: { path: ['omsReturnId'], equals: params.omsReturnId },
    },
    select: { id: true },
  });
  if (already) return { added: false };

  const decision = decideReshipFee(order);
  if (!decision.add) {
    await tx.omsOrderEvent.create({
      data: {
        omsOrderId: order.id,
        companyId: order.companyId,
        eventType: 'return.reship_fee_skipped',
        createdBy: params.actor.id,
        payload: { omsReturnId: params.omsReturnId, reason: decision.reason },
      },
    });
    return { added: false };
  }

  const previousFee = order.shippingFee ?? new Prisma.Decimal(0);
  const linesSum = order.lines.reduce((sum, l) => {
    if (l.lineTotal != null) return sum.add(l.lineTotal);
    if (l.unitPrice != null) return sum.add(l.unitPrice.mul(l.requestedQuantity));
    return sum;
  }, new Prisma.Decimal(0));
  const breakdown =
    typeof order.clientShippingRateBreakdown === 'object' && order.clientShippingRateBreakdown !== null
      ? (order.clientShippingRateBreakdown as object)
      : {};
  await tx.omsOrder.update({
    where: { id: order.id },
    data: {
      shippingFee: decision.newFee,
      subtotal: linesSum, // D-147: products only, never + shipping fee
      clientShippingRateBreakdown: {
        ...breakdown,
        attemptFee: decision.attemptFee.toFixed(2),
        reshipFeeAddedAt: new Date().toISOString(),
        previousFee: previousFee.toString(),
        newFee: decision.newFee.toString(),
      },
    },
  });
  if (order.outboundOrderId) {
    await tx.outboundOrder.update({ where: { id: order.outboundOrderId }, data: { shippingFee: decision.newFee } });
  }
  await recordFinanceAudit(tx, params.actor, {
    action: FINANCE_AUDIT_ACTIONS.SHIPPING_FEE_ADJUSTED,
    resourceType: 'oms_order',
    resourceId: order.id,
    companyId: order.companyId,
    reason: RESHIP_REASON,
    before: { shippingFee: previousFee.toFixed(2), fixedAt: order.clientShippingRateAppliedAt?.toISOString() ?? null },
    after: { shippingFee: decision.newFee.toFixed(2), mode: 'reship' },
  });
  await applyOrderEditMoney(tx, params.actor, {
    sourceType: 'oms_order',
    sourceId: order.id,
    companyId: order.companyId,
    orderNumber: order.orderNumber,
    shippingFee: { before: previousFee, after: decision.newFee },
    reason: RESHIP_REASON,
  });
  await resolveOpenMissingValue(tx, {
    entityType: 'oms_order',
    entityId: order.id,
    field: SHIPPING_FEE_FIELD,
    value: decision.newFee.toFixed(2),
    userId: params.actor.id,
  });
  await tx.omsOrderEvent.create({
    data: {
      omsOrderId: order.id,
      companyId: order.companyId,
      eventType: 'return.reship_fee_added',
      createdBy: params.actor.id,
      payload: {
        omsReturnId: params.omsReturnId,
        attemptFee: decision.attemptFee.toFixed(2),
        previousFee: previousFee.toFixed(2),
        newFee: decision.newFee.toFixed(2),
      },
    },
  });
  return { added: true, newFee: decision.newFee.toFixed(2) };
}
