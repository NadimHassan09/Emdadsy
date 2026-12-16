import { OmsApi, type OmsOrderListItem } from '../api/oms';
import { omsCommercialStatusLabel } from './oms-commercial-status';
import { normalizeWaybillScan, orderMatchesWaybillScan, waybillScanAttempts } from './oms-waybill-scan';
import { errorText, type ApplyOutcome, type LookupOutcome, type ReviewEntry } from './scanner/scan-review';

/** The orders-list "… by QR" windows. */
export type OrderScanAction = 'confirm' | 'approve' | 'ready' | 'handover' | 'delivered' | 'failed';

/** `code`: what was scanned, kept for Ready / Handover so the server still checks that waybill. */
export type OrderReviewPayload = { orderId: string; code: string };

type Check = { allowed: readonly string[]; already?: readonly string[]; en: string; ar: string };

// M1-01 (D-127): legacy 'shipped' / 'failed_delivery' rows are Out for delivery too.
const OUT_FOR_DELIVERY = ['shipped', 'out_for_delivery', 'failed_delivery'] as const;

/** The status each action needs (the server checks again on Apply). */
const CHECKS: Record<OrderScanAction, Check> = {
  confirm: { allowed: ['waiting_for_confirmation'], en: 'is not waiting for confirmation.', ar: 'ليس بانتظار التأكيد.' },
  approve: {
    allowed: ['confirmed_waiting_for_admin_approval', 'pending_approval', 'pending'],
    en: 'is not waiting for approval.',
    ar: 'ليس بانتظار الاعتماد.',
  },
  ready: {
    allowed: ['processing', 'ready_to_ship'],
    already: ['ready_to_ship'],
    en: 'is not waiting to be marked ready to ship.',
    ar: 'ليس بانتظار تأكيد الجاهزية للشحن.',
  },
  handover: { allowed: ['ready_to_ship'], already: OUT_FOR_DELIVERY, en: 'is not ready to ship.', ar: 'ليس جاهزًا للشحن.' },
  delivered: { allowed: OUT_FOR_DELIVERY, already: ['delivered'], en: 'is not out for delivery.', ar: 'ليس خارجًا للتسليم.' },
  failed: { allowed: OUT_FOR_DELIVERY, en: 'is not out for delivery.', ar: 'ليس خارجًا للتسليم.' },
};

/** Warehouse-order statuses that mean "waiting for shipping confirmation" (the Ready scan applies). */
export const READY_SCAN_OUTBOUND_WAITING: readonly string[] = ['waiting_for_shipping_details', 'waiting_for_shipping_method'];

async function findOrder(code: string): Promise<{ order?: OmsOrderListItem; ambiguous?: boolean }> {
  for (const attempt of waybillScanAttempts(code)) {
    const page = await OmsApi.list({ orderSearch: attempt, limit: 25 });
    const exact = page.items.filter(
      (item) => orderMatchesWaybillScan(item, code) || orderMatchesWaybillScan(item, attempt),
    );
    if (exact.length > 1) return { ambiguous: true };
    if (exact.length === 1) return { order: exact[0] };
  }
  return {};
}

/** Read-only: which order the waybill is, and whether this action can be applied to it. */
export async function orderReviewLookup(
  raw: string,
  kind: OrderScanAction,
  isArabic: boolean,
): Promise<LookupOutcome<OrderReviewPayload>> {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const code = normalizeWaybillScan(raw);
  if (!code) return { ok: false, message: t('The scanned code is empty.', 'الرمز فارغ.') };
  try {
    const { order, ambiguous } = await findOrder(code);
    if (ambiguous) {
      return {
        ok: false,
        message: t(`${code} matches more than one order.`, `الرمز ${code} يطابق أكثر من طلب.`),
        detail: t('This code matches more than one order.', 'هذا الرمز يطابق أكثر من طلب.'),
      };
    }
    if (!order) {
      return { ok: false, message: t(`No order found for ${code}.`, `لا يوجد طلب للرمز ${code}.`), detail: t('No order has this code.', 'لا يوجد طلب بهذا الرمز.') };
    }
    const check = CHECKS[kind];
    const outboundStatus = order.linkedOutboundOrder?.status ?? null;
    let noChange: boolean;
    if (kind === 'ready') {
      // Owner report (2026-12-07): an order waiting for shipping confirmation already shows the OMS
      // status Ready to ship (the outbound waits for shipping details), so the warehouse order's status
      // decides: waiting -> it is marked ready; already ready -> no change. The server checks again.
      noChange = outboundStatus === 'ready_to_ship' && order.status === 'ready_to_ship';
      const waiting =
        (order.status === 'processing' || order.status === 'ready_to_ship') &&
        (outboundStatus === null || READY_SCAN_OUTBOUND_WAITING.includes(outboundStatus));
      if (!noChange && !waiting) {
        return { ok: false, message: `${order.orderNumber} ${t(check.en, check.ar)}` };
      }
    } else {
      noChange = !!check.already?.includes(order.status);
      if (!noChange && !check.allowed.includes(order.status)) {
        return { ok: false, message: `${order.orderNumber} ${t(check.en, check.ar)}` };
      }
      // Owner 2026-12-12: the list showed "Ready to ship" and the preview promised "Out for delivery",
      // then Apply failed. The server also needs the warehouse order confirmed (Confirm shipping).
      if (!noChange && kind === 'handover' && outboundStatus && outboundStatus !== 'ready_to_ship') {
        return {
          ok: false,
          message: `${order.orderNumber} ${t(
            'is waiting for shipping confirmation. Press Confirm shipping first, then hand it over.',
            'بانتظار تأكيد الشحن. اضغط «تأكيد الشحن» أولاً ثم سلّمه.',
          )}`,
        };
      }
    }
    return {
      ok: true,
      entry: {
        id: order.id,
        title: order.orderNumber,
        from: omsCommercialStatusLabel(order.status, isArabic),
        noChange,
        payload: { orderId: order.id, code },
      },
    };
  } catch (error) {
    return { ok: false, message: errorText(error, t('Could not look up the waybill.', 'تعذر البحث عن البوليصة.')) };
  }
}

export async function orderReviewApply(entry: ReviewEntry<OrderReviewPayload>, kind: OrderScanAction): Promise<ApplyOutcome> {
  if (entry.noChange) return { state: 'unchanged' };
  const { orderId, code } = entry.payload;
  try {
    if (kind === 'ready' || kind === 'handover') {
      const result = await OmsApi.scanShippingTransition({ code, action: kind === 'ready' ? 'ready_to_ship' : 'handover' });
      return result.alreadyApplied ? { state: 'unchanged' } : { state: 'ok' };
    }
    if (kind === 'confirm') await OmsApi.confirm(orderId);
    else if (kind === 'approve') await OmsApi.approve(orderId);
    else if (kind === 'delivered') await OmsApi.delivered(orderId);
    else await OmsApi.recordFailedAttempt(orderId); // M1-01 (D-127): a movement entry, the status stays
    return { state: 'ok' };
  } catch (error) {
    return { state: 'error', message: errorText(error, `Could not update ${entry.title}.`) };
  }
}
