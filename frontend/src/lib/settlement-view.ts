/** Admin finance pages: display rules, labels (English + Arabic) and menus. Pure, no React. */

export type RowTone = 'danger' | 'warning' | 'none';

/** Red: carrier cost above the Imdad fee (a loss). Yellow: a fee or the carrier cost is missing. */
export function settlementRowTone(row: {
  imdadFeeUsd: string | null;
  carrierCostUsd: string | null;
  flags?: string[] | null;
}): RowTone {
  const flags = row.flags ?? [];
  if (flags.includes('shipping_loss')) return 'danger';
  if (row.imdadFeeUsd != null && row.carrierCostUsd != null && Number(row.carrierCostUsd) > Number(row.imdadFeeUsd)) {
    return 'danger';
  }
  if (row.imdadFeeUsd == null || row.carrierCostUsd == null || flags.includes('missing_shipping_fee')) return 'warning';
  return 'none';
}

const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);

/** The summary shown must equal the sum of the lines shown (in cents, no float drift). */
export function summaryMatchesLines(summary: { net: string }, lines: Array<{ net: string }>): boolean {
  return cents(summary.net) === lines.reduce((sum, l) => sum + cents(l.net), 0);
}

export type Label = { en: string; ar: string };

export const SETTLEMENT_LABELS = {
  settlements: { en: 'Settlements', ar: 'التسويات' },
  dashboard: { en: 'Finance dashboard', ar: 'لوحة المالية' },
  newSettlement: { en: 'New settlement', ar: 'تسوية جديدة' },
  client: { en: 'Client', ar: 'العميل' },
  number: { en: 'Number', ar: 'الرقم' },
  status: { en: 'Status', ar: 'الحالة' },
  draft: { en: 'Draft', ar: 'مسودة' },
  issued: { en: 'Issued', ar: 'صادرة' },
  settled: { en: 'Settled', ar: 'مسوّاة' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
  order: { en: 'Order', ar: 'الطلب' },
  cod: { en: 'COD', ar: 'الدفع عند الاستلام' },
  codFee: { en: 'COD fee', ar: 'رسوم الدفع عند الاستلام' },
  fulfillmentFee: { en: 'Order fee', ar: 'رسوم الطلب' },
  shippingFee: { en: 'Shipping fee', ar: 'رسوم الشحن' },
  carrierCost: { en: 'Carrier cost (USD)', ar: 'تكلفة شركة الشحن (دولار)' },
  margin: { en: 'Shipping margin', ar: 'هامش الشحن' },
  amount: { en: 'Amount', ar: 'المبلغ' },
  net: { en: 'Net', ar: 'الصافي' },
  totalCod: { en: 'Total COD', ar: 'إجمالي الدفع عند الاستلام' },
  totalFees: { en: 'Total fees', ar: 'إجمالي الرسوم' },
  subscription: { en: 'Subscription', ar: 'الاشتراك' },
  inboundFees: { en: 'Inbound fees', ar: 'رسوم الوارد' },
  outboundFees: { en: 'Outbound fees', ar: 'رسوم الصادر' },
  corrections: { en: 'Corrections', ar: 'التصحيحات' },
  carriedForward: { en: 'Carried forward', ar: 'مرحّل' },
  custom: { en: 'Custom line', ar: 'بند مخصص' },
  needsAttention: { en: 'Needs attention', ar: 'يحتاج إلى مراجعة' },
  reason: { en: 'Reason', ar: 'السبب' },
  reference: { en: 'Payment reference', ar: 'مرجع الدفع' },
  issue: { en: 'Issue', ar: 'إصدار' },
  settle: { en: 'Mark settled', ar: 'تأكيد التسوية' },
  reverse: { en: 'Reverse', ar: 'عكس التسوية' },
  cancel: { en: 'Cancel', ar: 'إلغاء' },
  deleteDraft: { en: 'Delete draft', ar: 'حذف المسودة' },
  remove: { en: 'Remove', ar: 'إزالة' },
  refresh: { en: 'Refresh line', ar: 'تحديث البند' },
  edit: { en: 'Edit', ar: 'تعديل' },
  addCustomLine: { en: 'Add custom line', ar: 'إضافة بند مخصص' },
  collected: { en: 'Collect from client', ar: 'تحصيل من العميل' },
  carryForward: { en: 'Carry to next settlement', ar: 'ترحيل إلى التسوية التالية' },
  codPending: { en: 'COD pending', ar: 'دفع عند الاستلام قيد الانتظار' },
  codAvailable: { en: 'COD available, not settled', ar: 'دفع عند الاستلام متاح وغير مسوّى' },
  owedToClients: { en: 'Owed to clients (issued)', ar: 'مستحق للعملاء (صادرة)' },
  owedByClients: { en: 'Owed by clients (issued)', ar: 'مستحق على العملاء (صادرة)' },
  unpaidSubscriptions: { en: 'Unpaid subscriptions', ar: 'اشتراكات غير مدفوعة' },
  missingShippingFee: { en: 'Missing shipping fee', ar: 'رسوم الشحن غير محددة' },
  changedSinceDraft: { en: 'Changed since the draft was built', ar: 'تغيّر منذ إنشاء المسودة' },
  shippingLoss: { en: 'Carrier cost above the shipping fee', ar: 'تكلفة الشحن أعلى من رسوم الشحن' },
  preCutover: { en: 'Before the cutover: COD only', ar: 'قبل تاريخ التحول: الدفع عند الاستلام فقط' },
  settleWarning: {
    en: 'Emdad cannot verify payments. Mark settled only after the money was actually transferred, and enter its reference.',
    ar: 'لا يمكن لإمداد التحقق من الدفعات. أكّد التسوية فقط بعد تحويل المبلغ فعلاً، وأدخل مرجع التحويل.',
  },
  reverseWarning: {
    en: 'Only reverse when no money was transferred. If money moved, add a correction settlement instead.',
    ar: 'اعكس التسوية فقط إذا لم يتم تحويل أي مبلغ. إذا تم تحويل المال، أنشئ تسوية تصحيحية بدلاً من ذلك.',
  },
  negativeNetChoice: {
    en: 'The net is negative: the client owes Emdad. Choose how it is handled.',
    ar: 'الصافي سالب: العميل مدين لإمداد. اختر طريقة المعالجة.',
  },
  codConfirmAvailable: {
    en: 'Mark the selected COD as available? Do this only after the carrier has handed over the money.',
    ar: 'تأكيد أن مبالغ الدفع عند الاستلام المحددة أصبحت متاحة؟ افعل ذلك فقط بعد استلام المبلغ من شركة الشحن.',
  },
  codConfirmPending: {
    en: 'Move the selected COD back to pending?',
    ar: 'إعادة مبالغ الدفع عند الاستلام المحددة إلى قيد الانتظار؟',
  },
  paidOutBySettlement: {
    en: 'Paid out is set only by settling a settlement.',
    ar: 'حالة "مدفوع" تُعيَّن فقط عند تسوية التسوية.',
  },
} satisfies Record<string, Label>;

export type SettlementLabelKey = keyof typeof SETTLEMENT_LABELS;

export function settlementLabel(key: SettlementLabelKey, isArabic: boolean): string {
  const l = SETTLEMENT_LABELS[key];
  return isArabic ? l.ar : l.en;
}

export const FINANCE_NAV_ITEMS = [
  { key: 'dashboard', to: '/finance/dashboard', label: SETTLEMENT_LABELS.dashboard },
  { key: 'settlements', to: '/finance/settlements', label: SETTLEMENT_LABELS.settlements },
] as const;

/** Old finance and billing pages, replaced by settlements: their links land on the new pages. */
export const LEGACY_FINANCE_REDIRECTS: Record<string, string> = {
  '/finance': '/finance/dashboard',
  '/finance/overview': '/finance/dashboard',
  '/finance/accounts': '/finance/settlements',
  '/finance/transactions': '/finance/settlements',
  '/finance/cod': '/oms/cod',
  '/finance/payouts': '/finance/settlements',
  '/finance/float': '/finance/dashboard',
  '/finance/policies': '/finance/dashboard',
  '/billing': '/billing/plans',
  '/billing/dashboard': '/finance/dashboard',
  '/billing/invoices': '/finance/settlements',
};
