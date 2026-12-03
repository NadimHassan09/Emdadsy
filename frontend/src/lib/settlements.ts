import type { SettlementStatus, WhoOwes } from '../api/settlements';

/** FIN-0098: what an admin may do on a settlement in each status. */
export function settlementActions(status: SettlementStatus) {
  const open = status === 'draft' || status === 'issued';
  return {
    editLines: open,
    issue: status === 'draft',
    settle: status === 'issued',
    cancel: open,
    /** FIN-0102: changes to an Issued settlement need a reason (the client sees them). */
    reasonRequired: status === 'issued',
  };
}

export const SETTLEMENT_STATUS_LABEL: Record<SettlementStatus, { en: string; ar: string }> = {
  draft: { en: 'Draft', ar: 'مسودة' },
  issued: { en: 'Issued', ar: 'صادرة' },
  settled: { en: 'Settled', ar: 'مسددة' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
};

/** R-080: the admin sees -net, so + means the client owes Emdad. */
export function adminOwesText(adminAmount: string, whoOwes: WhoOwes, isArabic: boolean): string {
  const abs = adminAmount.replace(/^-/, '');
  if (whoOwes === 'even') return isArabic ? 'لا مستحقات' : 'Nothing owed';
  if (whoOwes === 'client_owes_emdad') return isArabic ? `العميل يدين لإمداد بـ $${abs}` : `Client owes Emdad $${abs}`;
  return isArabic ? `إمداد تدين للعميل بـ $${abs}` : `Emdad owes the client $${abs}`;
}

export const REASON_MIN = 3;

export function reasonProblem(reason: string, required: boolean, isArabic: boolean): string | null {
  if (!required && reason.trim() === '') return null;
  return reason.trim().length >= REASON_MIN ? null : isArabic ? 'اذكر سبباً من 3 أحرف على الأقل.' : 'Give a reason of at least 3 characters.';
}

/** Custom and correction amounts: signed, at most 2 decimals, never 0. */
export function signedAmountProblem(amount: string, isArabic: boolean): string | null {
  const t = amount.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return isArabic ? 'أدخل مبلغاً مثل 12.50 أو ‎-12.50.' : 'Enter an amount like 12.50 or -12.50.';
  if (Number(t) === 0) return isArabic ? 'لا يمكن أن يكون المبلغ 0.' : 'The amount cannot be 0.';
  return null;
}

export const SETTLEMENT_EVENT_LABEL: Record<string, string> = {
  created: 'Created',
  lines_added: 'Items added',
  line_removed: 'Line removed',
  custom_line_added: 'Custom line added',
  correction_line_added: 'Correction line added',
  shipping_fee_edited: 'Shipping fee edited',
  line_refreshed: 'Line updated from its source',
  issued: 'Issued',
  settled: 'Settled',
  cancelled: 'Cancelled',
};
