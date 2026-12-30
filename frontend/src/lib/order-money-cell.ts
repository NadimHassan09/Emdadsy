import { ltrText, moneyText, SHIPPING_FEE_STATE } from '../../../shared/lib/money-text';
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

type OrderMoney = {
  currency?: string | null;
  codAmount?: string | number | null;
  shippingFee?: string | number | null;
  shippingFeeLira?: string | null;
  shippingFeeState?: keyof typeof SHIPPING_FEE_STATE | null;
};

/** The COD of an order in the currency of that order. */
export function orderCodText(order: OrderMoney, isArabic: boolean): string {
  return order.currency === 'SYP_NEW' ? moneyText(order.codAmount, 'SYP', isArabic ? 'ar' : 'en') : moneyCell(order.codAmount, 'USD');
}

/** An amount of an order: SYP as people write it, anything else as these pages always wrote it. */
export function orderAmountText(value: string | null | undefined, currency: string | null | undefined, isArabic: boolean): string {
  if (!value) return '—';
  return currency === 'SYP_NEW' ? moneyText(value, 'SYP', isArabic ? 'ar' : 'en') : `${value}${currency ? ` ${currency}` : ''}`;
}

/**
 * D-182: the shipping fee of an order for staff. Of a SYP order everyone reads the lira of the shop, and a super admin
 * (the only one the server sends dollars to) reads the dollar price before it.
 */
export function shippingFeeText(order: OrderMoney, isArabic: boolean): string {
  const lang = isArabic ? 'ar' : 'en';
  if (order.currency !== 'SYP_NEW') return orderAmountText(order.shippingFee == null ? null : String(order.shippingFee), order.currency, isArabic);
  const estimate = order.shippingFeeState === 'estimate' ? (isArabic ? '، تقديري' : ', estimate') : '';
  const lira =
    order.shippingFeeState === 'at_settlement'
      ? SHIPPING_FEE_STATE.at_settlement[lang]
      : order.shippingFeeLira
        ? `${moneyText(order.shippingFeeLira, 'SYP', lang)}${estimate}`
        : null;
  return [order.shippingFee == null ? null : moneyText(order.shippingFee, 'USD', lang), lira].filter(Boolean).join(' · ') || '—';
}

export type CarrierFeeOriginal = { amount: string; currency: string | null; missing?: string | null };

/**
 * Owner rule 2026-12-12 (all carriers, also future ones): the carrier fee is shown in the currency the
 * carrier charges, amount + currency ("3.80 USD", "425.00 SYP"), never only as a USD conversion and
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
  const text = `${amount} ${label}`;
  return { text: isArabic ? ltrText(text) : text, unknown: false };
}
