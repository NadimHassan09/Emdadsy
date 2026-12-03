import type { MissingValueRow } from '../api/finance';

/** FIN-0009: rows the admin may tick for a bulk correction (open and correctable). */
export function isSelectableMissingValue(row: Pick<MissingValueRow, 'status' | 'correctable'>): boolean {
  return row.status === 'open' && row.correctable;
}

/** A bulk correction needs at least one row, a value and a reason of 3+ characters. */
export function bulkCorrectionProblem(
  selected: number,
  value: string,
  reason: string,
  isArabic: boolean,
): string | null {
  if (selected === 0) return isArabic ? 'اختر قيمة واحدة على الأقل.' : 'Select at least one value.';
  if (!value.trim()) return isArabic ? 'أدخل القيمة الصحيحة.' : 'Enter the correct value.';
  if (reason.trim().length < 3) return isArabic ? 'اذكر سبب التصحيح.' : 'Give a reason for the correction.';
  return null;
}

/**
 * FIN-0011: a received product without weight and dimensions is not corrected here: staff measure it
 * and enter the values on the product's edit form, which closes the row.
 */
export function editLinkForMissingValue(
  row: Pick<MissingValueRow, 'status' | 'entityType' | 'entityId' | 'field'> & { companyId?: string },
): string | null {
  if (row.status !== 'open') return null;
  // D-030: a plan from before Milestone 8 gets its order fee rates on the plan edit page.
  if (row.entityType === 'billing_plan' && row.field === 'fee_rules' && row.companyId) {
    return `/billing/plans/${encodeURIComponent(row.companyId)}/edit`;
  }
  if (row.entityType === 'product' && row.field === 'measurements') {
    return `/products?edit=${encodeURIComponent(row.entityId)}`;
  }
  return null;
}

/** FIN-0031: why the value is missing, in plain words (the same code can differ per field). */
const REASONS: Record<string, Record<string, { en: string; ar: string }>> = {
  shipping_fee: {
    no_configuration: { en: 'No shipping fee rates are set up', ar: 'لم يتم إعداد أسعار رسوم الشحن' },
    weight_settings_incomplete: { en: 'The global weight policy is not configured', ar: 'سياسة الوزن العامة غير مُعدّة' },
    no_rate: { en: 'No rate group covers the destination', ar: 'لا توجد مجموعة أسعار تغطي الوجهة' },
    missing_weight: { en: 'A product on the order has no weight', ar: 'منتج في الطلب بلا وزن' },
    currency_mismatch: { en: 'The order currency is not USD', ar: 'عملة الطلب ليست الدولار' },
  },
  fee_rules: {
    no_m8_rates: { en: 'The plan needs its Milestone 8 order fee rates', ar: 'الخطة تحتاج أسعار رسوم الطلبات الجديدة' },
  },
  carrier_cost: {
    no_cost: { en: 'The carrier has not sent a cost', ar: 'لم ترسل شركة الشحن التكلفة' },
    no_rate: { en: 'The SYP cost has no exchange rate yet', ar: 'تكلفة الليرة السورية بلا سعر صرف بعد' },
    no_shipment: { en: 'The order has no carrier shipment', ar: 'لا توجد شحنة لدى شركة الشحن' },
  },
};

export function missingValueReason(row: { field: string; reason?: string | null }, isArabic: boolean): string {
  if (!row.reason) return '—';
  const text = REASONS[row.field]?.[row.reason];
  if (!text) return row.reason;
  return isArabic ? text.ar : text.en;
}
