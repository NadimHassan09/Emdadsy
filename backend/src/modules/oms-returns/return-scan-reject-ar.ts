import { OmsOrderStatus } from '@prisma/client';

/**
 * Owner 2026-12-16: the return scan's red result read "لا يمكن إرجاع هذا الطلب لأن حالته الحالية
 * (waiting_for_confirmation) غير مؤهلة للإرجاع. Order is still in progress" — an internal key and an
 * English line. Staff read Arabic, so the status is named the way the admin pages name it (the same
 * words as frontend/src/lib/oms-commercial-status.ts) and the sentence says what to do.
 */
const AR: Record<string, string> = {
  waiting_for_confirmation: 'بانتظار التأكيد',
  confirmed_waiting_for_admin_approval: 'مؤكد — بانتظار موافقة الإدارة',
  pending_approval: 'مؤكد — بانتظار موافقة الإدارة',
  processing: 'قيد المعالجة',
  pending: 'قيد المعالجة',
  approved: 'قيد المعالجة',
  confirmed: 'قيد المعالجة',
  allocated: 'قيد المعالجة',
  picking: 'قيد المعالجة',
  packing: 'قيد المعالجة',
  ready_to_ship: 'جاهز للشحن',
  shipped: 'خارج للتسليم',
  out_for_delivery: 'خارج للتسليم',
  failed_delivery: 'خارج للتسليم',
  delivered: 'تم التسليم',
  completed: 'تم التسليم',
  cancelled: 'ملغي',
  rejected: 'ملغي',
  return_pending_receipt: 'مرتجع بانتظار الاستلام',
  returned: 'مرتجع مستلم',
  draft: 'مسودة',
};

/** The status as the admin pages show it in Arabic; an unknown status says so, never its key. */
export function omsStatusLabelAr(status: OmsOrderStatus | string): string {
  return AR[String(status)] ?? 'غير معروفة';
}

/** Why a scanned waybill cannot be received as a return, in plain Arabic. */
export function returnScanRejectMessageAr(status: OmsOrderStatus | string): string {
  const s = String(status);
  if (s === OmsOrderStatus.cancelled || s === OmsOrderStatus.rejected) {
    return 'لا يمكن استلام مرتجع لهذا الطلب: الطلب ملغي.';
  }
  if (s === OmsOrderStatus.returned) {
    return 'هذا الطلب مرتجع ومستلم بالكامل مسبقاً.';
  }
  return `لا يمكن استلام مرتجع لهذا الطلب: حالته «${omsStatusLabelAr(s)}». يُستلم المرتجع فقط بعد خروج الطلب للتسليم.`;
}
