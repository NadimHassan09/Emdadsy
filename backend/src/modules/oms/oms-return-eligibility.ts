import { OmsOrderStatus, Prisma } from '@prisma/client';

import { normalizeLegacyPostDispatchStatus } from './oms-order-transitions';

/** Raw OMS statuses that may start / complete a return request. */
export const OMS_RETURN_ELIGIBLE_STATUSES: ReadonlySet<OmsOrderStatus> = new Set([
  OmsOrderStatus.delivered,
  OmsOrderStatus.shipped,
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.failed_delivery,
  OmsOrderStatus.return_pending_receipt,
]);

export function isOmsReturnEligibleStatus(
  status: OmsOrderStatus | string | null | undefined,
): boolean {
  if (!status) return false;
  return OMS_RETURN_ELIGIBLE_STATUSES.has(status as OmsOrderStatus);
}

/**
 * FIN-0050: the order status recorded when its return started (from the `oms.return_pending_receipt`
 * event), so a partial return can put the order back (Delivered when unknown).
 */
export async function omsStatusBeforeReturn(
  tx: Prisma.TransactionClient,
  omsOrderId: string,
): Promise<OmsOrderStatus> {
  const ev = await tx.omsOrderEvent.findFirst({
    where: { omsOrderId, eventType: 'oms.return_pending_receipt' },
    orderBy: { createdAt: 'desc' },
    select: { payload: true },
  });
  const prev = (ev?.payload as { previousStatus?: string } | null)?.previousStatus;
  // M1-01 (D-127): a return that started before the merge may have recorded 'shipped' or
  // 'failed_delivery'; the order goes back to Out for delivery.
  return prev && prev in OmsOrderStatus && prev !== OmsOrderStatus.return_pending_receipt
    ? normalizeLegacyPostDispatchStatus(prev as OmsOrderStatus)
    : OmsOrderStatus.delivered;
}
