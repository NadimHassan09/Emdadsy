import {
  callingCodeForIso,
  evaluateRecipientPhone,
  isoFromCountryHint,
  normalizeArabicIndicDigits,
  phoneFromStoredValue,
} from '../../../shared/lib/recipient-contact';
import type { OmsOrderDetail } from '../api/oms';
import { omsCommercialStatusLabel } from './oms-commercial-status';

/** M2-03: WhatsApp message for the order recipient, in the client's own wording. */

export const WHATSAPP_HEADER = 'لديك طلب خارج من مستودعات إمداد';
export const WHATSAPP_MAX_PRODUCTS = 10;

export type WhatsAppOrderInput = Pick<
  OmsOrderDetail,
  | 'recipientName'
  | 'recipientPhone'
  | 'shippingPhoneCountry'
  | 'city'
  | 'district'
  | 'addressLine1'
  | 'addressLine2'
  | 'destinationAddress'
  | 'lines'
> &
  Partial<Pick<OmsOrderDetail, 'orderNumber' | 'status' | 'trackingNumber'>>;

export type WhatsAppLinkResult =
  | { ok: true; url: string; message: string }
  | { ok: false; reason: 'empty' | 'invalid' };

const clean = (v: string | null | undefined): string => (v ?? '').trim();

function fmtQty(raw: string | number | null | undefined): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return clean(String(raw ?? ''));
  return String(Number(n.toFixed(4)));
}

function addressText(o: WhatsAppOrderInput): string {
  const parts = [o.city, o.district, o.addressLine1, o.addressLine2].map(clean).filter(Boolean);
  return parts.length ? parts.join('، ') : clean(o.destinationAddress);
}

export function buildWhatsAppMessage(o: WhatsAppOrderInput): string {
  const out = [WHATSAPP_HEADER];
  const name = clean(o.recipientName);
  if (name) out.push(`الاسم: ${name}`);
  const address = addressText(o);
  if (address) out.push(`العنوان: ${address}`);

  const lines = o.lines ?? [];
  if (lines.length) {
    out.push('المنتجات:');
    for (const l of lines.slice(0, WHATSAPP_MAX_PRODUCTS)) {
      const label = clean(l.product?.name) || clean(l.product?.sku) || l.productId;
      out.push(`- ${label} × ${fmtQty(l.requestedQuantity)}`);
    }
    const rest = lines.length - WHATSAPP_MAX_PRODUCTS;
    if (rest > 0) out.push(`+${rest} منتجات أخرى`);
  }
  return out.join('\n');
}

/** International number as digits only (wa.me format), or null when not a valid number. */
function waDigits(phone: string, countryHint: string | null | undefined): string | null {
  const { countryIso, nationalNumber } = phoneFromStoredValue(phone, countryHint);
  const e164 = evaluateRecipientPhone(countryIso, nationalNumber).e164;
  if (e164) return e164.replace(/\D/g, '');

  // Stored with the country code but without "+" or "00" (e.g. 963944123456, 905321234567).
  // With a phone country on the order, only that country's code is accepted; without one,
  // any country code is, as long as the result is a valid number (nothing is guessed).
  const digits = normalizeArabicIndicDigits(phone).replace(/\D/g, '');
  const hintIso = isoFromCountryHint(countryHint);
  const calling = hintIso ? callingCodeForIso(hintIso) : null;
  if (digits.length > 8 && !digits.startsWith('0') && (!hintIso || (calling && digits.startsWith(calling)))) {
    const again = phoneFromStoredValue(`+${digits}`, countryHint);
    const e = evaluateRecipientPhone(again.countryIso, again.nationalNumber).e164;
    if (e) return e.replace(/\D/g, '');
  }
  return null;
}

export function buildWhatsAppLink(o: WhatsAppOrderInput): WhatsAppLinkResult {
  const phone = clean(o.recipientPhone);
  if (!phone) return { ok: false, reason: 'empty' };
  const digits = waDigits(phone, o.shippingPhoneCountry);
  if (!digits) return { ok: false, reason: 'invalid' };
  const message = buildWhatsAppMessage(o);
  return { ok: true, url: buildWhatsAppUrl(digits, message), message };
}

/** The wa.me link for already-validated digits and the (possibly edited) text. */
export function buildWhatsAppUrl(digits: string, text: string): string {
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** wa.me digits for the order's phone, or null when there is no valid number. */
export function whatsAppDigitsForOrder(o: WhatsAppOrderInput): string | null {
  const phone = clean(o.recipientPhone);
  return phone ? waDigits(phone, o.shippingPhoneCountry) : null;
}

export type WhatsAppInsertOption = { key: 'orderNumber' | 'status' | 'tracking' | 'recipient'; label: string; line: string };

/** "Insert" chips: only the values this order actually has. */
export function whatsAppInsertOptions(o: WhatsAppOrderInput, isArabic: boolean): WhatsAppInsertOption[] {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const out: WhatsAppInsertOption[] = [];
  const orderNumber = clean(o.orderNumber);
  if (orderNumber) {
    out.push({ key: 'orderNumber', label: t('Order number', 'رقم الطلب'), line: `${t('Order number', 'رقم الطلب')}: ${orderNumber}` });
  }
  const status = clean(o.status);
  if (status) {
    const s = omsCommercialStatusLabel(status, isArabic);
    out.push({ key: 'status', label: t('Status', 'الحالة'), line: `${t('Status', 'الحالة')}: ${s}` });
  }
  const tracking = clean(o.trackingNumber);
  if (tracking) {
    out.push({ key: 'tracking', label: t('Tracking number', 'رقم التتبع'), line: `${t('Tracking number', 'رقم التتبع')}: ${tracking}` });
  }
  const name = clean(o.recipientName);
  if (name) {
    out.push({ key: 'recipient', label: t('Recipient name', 'اسم المستلم'), line: `${t('Recipient name', 'اسم المستلم')}: ${name}` });
  }
  return out;
}

/** Append a line to the text on its own row (no blank line when the text is empty or already ends in a newline). */
export function appendWhatsAppLine(text: string, line: string): string {
  if (!text) return line;
  return text.endsWith('\n') ? `${text}${line}` : `${text}\n${line}`;
}

export type WhatsAppButtonProps = {
  disabled: boolean;
  href?: string;
  target: '_blank';
  rel: 'noopener noreferrer';
  label: string;
  title: string;
};

export function whatsAppButtonProps(o: WhatsAppOrderInput, isArabic: boolean): WhatsAppButtonProps {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const label = t('Message the recipient on WhatsApp', 'مراسلة المستلم على واتساب');
  const base = { target: '_blank' as const, rel: 'noopener noreferrer' as const, label };
  const r = buildWhatsAppLink(o);
  if (r.ok) return { ...base, disabled: false, href: r.url, title: label };
  return {
    ...base,
    disabled: true,
    title:
      r.reason === 'empty'
        ? t('No phone number on this order', 'لا يوجد رقم هاتف لهذا الطلب')
        : t('The phone number is not valid for WhatsApp', 'رقم الهاتف غير صالح لواتساب'),
  };
}
