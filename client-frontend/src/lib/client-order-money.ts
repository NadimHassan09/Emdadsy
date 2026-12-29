import { moneyText } from '../../../shared/lib/money-text';

/** D-181: an order in Syrian pounds (SYP is the code of the rows from before the new lira). */
export const isLiraOrder = (currency: string | null | undefined): boolean => currency === 'SYP_NEW' || currency === 'SYP';

/**
 * Owner 2026-12-12: one money cell of the orders list ("COD", "Shipping fee"). Empty values show "—";
 * a number is shown with 2 decimals and its currency; SYP has no decimals and its name in the page's language.
 */
export function moneyCell(value: string | number | null | undefined, currency: string | null | undefined, isArabic = false): string {
  if (isLiraOrder(currency)) return moneyText(value, currency, isArabic ? 'ar' : 'en');
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2)}${currency ? ` ${currency}` : ''}`;
}
