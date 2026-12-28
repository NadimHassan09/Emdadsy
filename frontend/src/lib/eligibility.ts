/**
 * Milestone 9: labels and period helpers for the admin "Eligible items" preview
 * (backend `finance/eligibility`, rules in backend/src/modules/finance/eligibility/eligibility-rules.ts).
 */

export type EligibleKind = 'inbound' | 'outbound' | 'oms';
export type EligibilityBasis =
  | 'inbound_completed'
  | 'outbound_dispatched'
  | 'oms_delivered_cod_available'
  | 'oms_delivered_no_cod'
  | 'oms_returned';
export type EligibleItemFlag = 'fee_not_fixed' | 'date_missing' | 'left_warehouse_missing' | 'unmeasured_lines' | 'syp_not_ready';

type Text = { en: string; ar: string };

export const KIND_LABEL: Record<EligibleKind, Text> = {
  inbound: { en: 'Inbound', ar: 'إدخال' },
  outbound: { en: 'Outbound', ar: 'إخراج' },
  oms: { en: 'OMS order', ar: 'طلب متجر' },
};

export const BASIS_LABEL: Record<EligibilityBasis, Text> = {
  inbound_completed: { en: 'Inbound completed', ar: 'اكتمل الإدخال' },
  outbound_dispatched: { en: 'Left the warehouse', ar: 'غادر المستودع' },
  oms_delivered_cod_available: { en: 'Delivered, COD Available', ar: 'تم التسليم، التحصيل متاح' },
  oms_delivered_no_cod: { en: 'Delivered (no COD)', ar: 'تم التسليم (بدون تحصيل)' },
  oms_returned: { en: 'Returned: fees only', ar: 'مرتجع: رسوم فقط' },
};

export const FLAG_LABEL: Record<EligibleItemFlag, Text> = {
  fee_not_fixed: { en: 'No price fixed (left before plan rates)', ar: 'لا يوجد سعر مثبت (غادر قبل أسعار الخطة)' },
  date_missing: { en: 'Eligibility date unknown', ar: 'تاريخ الأهلية غير معروف' },
  left_warehouse_missing: { en: 'Departure time not recorded', ar: 'وقت المغادرة غير مسجل' },
  unmeasured_lines: { en: 'Product without weight counted as 0 kg', ar: 'منتج بدون وزن احتُسب 0 كغ' },
  syp_not_ready: { en: 'SYP orders: not ready yet', ar: 'طلبات الليرة السورية: غير جاهزة بعد' },
};

export function label(t: Text | undefined, isArabic: boolean, fallback = '—'): string {
  if (!t) return fallback;
  return isArabic ? t.ar : t.en;
}

/** Day after an ISO date (YYYY-MM-DD), so the chosen "to" day is included (the API's end is exclusive). */
export function nextDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The preview query: company required; the "to" day is included. */
export function eligibilityQuery(companyId: string, from: string, to: string) {
  return {
    companyId,
    ...(from ? { from } : {}),
    ...(to ? { to: nextDay(to) } : {}),
  };
}

/** A problem with the chosen period, or null. */
export function periodProblem(from: string, to: string, isArabic: boolean): string | null {
  if (from && to && from > to) {
    return isArabic ? 'يجب أن يكون تاريخ النهاية بعد تاريخ البداية.' : 'The end date must be on or after the start date.';
  }
  return null;
}

/** Preview order: the latest eligibility moment first (page 1 of the table); unknown moments last. */
export function newestFirst<T extends { eligibleAt: string | null }>(rows: T[]): T[] {
  const at = (r: T) => (r.eligibleAt ? Date.parse(r.eligibleAt) : 0);
  return [...rows].sort((a, b) => at(b) - at(a));
}

/** Detail page of the source order, for the row link. */
export function sourceLink(kind: EligibleKind, sourceId: string): string {
  if (kind === 'oms') return `/orders/oms/${sourceId}`;
  if (kind === 'outbound') return `/orders/outbound/${sourceId}`;
  return `/orders/inbound/${sourceId}`;
}
