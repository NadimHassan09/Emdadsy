/**
 * Owner 2026-12-12: one money cell of the OMS orders list ("COD", "Carrier fee", "EMDAD shipping fee").
 * Empty values show "—"; a number is shown with 2 decimals and its currency.
 */
export function moneyCell(value: string | number | null | undefined, currency: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2)}${currency ? ` ${currency}` : ''}`;
}

export type CarrierFeeOriginal = { amount: string; currency: string | null; missing?: string | null };

/**
 * Owner 2026-12-12: the OMS list "Carrier fee". In USD when known; otherwise the fee as the carrier
 * charged it, like the order page (Babel charges SYP_NEW: "425.00 SYP_NEW · rate needed"), never blank.
 * `pending` = the text has no USD value yet (shown in amber).
 */
export function carrierFeeCell(
  usd: string | number | null | undefined,
  original: CarrierFeeOriginal | null | undefined,
  isArabic = false,
): { text: string; pending: boolean } {
  const inUsd = moneyCell(usd, 'USD');
  if (inUsd !== '—' || !original?.amount) return { text: inUsd, pending: false };
  const amount = moneyCell(original.amount, null);
  if (original.missing === 'no_currency' || !original.currency) {
    return { text: `${amount} · ${isArabic ? 'العملة غير معروفة' : 'currency unknown'}`, pending: true };
  }
  return { text: `${amount} ${original.currency} · ${isArabic ? 'يلزم سعر الصرف' : 'rate needed'}`, pending: true };
}
