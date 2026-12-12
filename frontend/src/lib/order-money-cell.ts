import { CURRENCY_LABEL, normalizeCurrency } from './money';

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
 * Owner rule 2026-12-12 (all carriers, also future ones): the carrier fee is shown in the currency the
 * carrier charges, amount + currency ("3.80 USD", "425.00 new SYP"), never only as a USD conversion and
 * never blank because there is no exchange rate (Babel charges SYP_NEW and its cell was "—").
 * `unknown` = the carrier gave no currency, so none is shown.
 */
export function carrierFeeCell(
  usd: string | number | null | undefined,
  original: CarrierFeeOriginal | null | undefined,
  isArabic = false,
): { text: string; unknown: boolean } {
  if (!original?.amount) return { text: moneyCell(usd, 'USD'), unknown: false };
  const amount = moneyCell(original.amount, null);
  if (original.missing === 'no_currency' || !original.currency) {
    return { text: `${amount} · ${isArabic ? 'العملة غير معروفة' : 'currency unknown'}`, unknown: true };
  }
  const label = CURRENCY_LABEL[normalizeCurrency(original.currency)].short[isArabic ? 'ar' : 'en'];
  return { text: `${amount} ${label}`, unknown: false };
}
