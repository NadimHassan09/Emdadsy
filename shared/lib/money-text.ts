/**
 * D-189: keeps an amount together inside Arabic text. The browser would draw "-3,000 SYP" as "SYP 3,000-": Arabic runs
 * right to left and SYP does not. The two marks are invisible (LEFT-TO-RIGHT ISOLATE and its end).
 */
export const ltrText = (text: string): string => `\u2066${text}\u2069`;

/**
 * D-160: how an amount is written in the client portal. One currency per amount, never a database code.
 * Lira has no decimals; dollars always have two. D-189: SYP is a sign like $, the same in both languages.
 */
export function moneyText(
  amount: string | number | null | undefined,
  currency: string | null | undefined,
  lang: 'ar' | 'en',
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  if (currency === 'SYP_NEW' || currency === 'SYP') {
    const text = `${n.toLocaleString('en-US', { maximumFractionDigits: 0 })} SYP`;
    return lang === 'ar' ? ltrText(text) : text;
  }
  const text = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}$${text}`;
}

/** The words next to the shipping fee of a lira order. */
export const SHIPPING_FEE_STATE = {
  estimate: { ar: 'تقديري، المبلغ النهائي عند التسوية', en: 'Estimate. The final amount is set at the settlement' },
  final: { ar: 'نهائي', en: 'Final' },
  at_settlement: { ar: 'يُحسب عند التسوية', en: 'Calculated at the settlement' },
} as const;
export type ShippingFeeState = keyof typeof SHIPPING_FEE_STATE;
