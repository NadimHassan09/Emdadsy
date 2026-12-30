/**
 * D-151 (owner 2026-12-20): the values of the OMS order form (creation page and edit window), what a save
 * sends, and what the "are you sure" alert lists. Pure functions: the window only sends fields that really
 * changed, so saving one field can never touch another.
 */
import { createInternationalPhoneValue, type InternationalPhoneValue } from '@ds';

import type { OmsEditContext, OmsEditMoney, OmsOrderDetail, OmsPaymentMethod, UpdateOmsOrderInput } from '../api/oms';
import { validateSyrianAddressHierarchy } from '../data/syria-address';
import { DEFAULT_PHONE_COUNTRY, isValidRecipientName, phoneFromStoredValue } from '../../../shared/lib/recipient-contact';
import { liraLineProblem, type FormCurrency } from '../../../shared/lib/order-form-currency';
import { streetForUpdate } from '../../../shared/lib/order-street';
import { isYmdOnOrAfterLocalToday, localCalendarDateYmd } from './order-planning-dates';
import { isArabicUi, tr } from './ui-text';
import { ltrText } from '../../../shared/lib/money-text';

export interface OmsFormLine {
  key: string;
  productId: string;
  requestedQuantity: string;
  unitPrice: string;
  /** Kept from the order (the form has no discount field). */
  discount?: number;
  specificLotId?: string;
}

export interface OmsOrderFormValues {
  companyId: string;
  shipDate: string;
  recipientName: string;
  recipientPhone: InternationalPhoneValue;
  city: string;
  district: string;
  addressLine1: string;
  addressLine2: string;
  deliveryLat: string;
  deliveryLng: string;
  paymentMethod: OmsPaymentMethod | '';
  /** Edit window only: the creation page always uses the products total. */
  codAmount: string;
  /** The COD follows the products total until someone types another amount. */
  codFollows: boolean;
  shippingFee: string;
  notes: string;
  lines: OmsFormLine[];
}

export const newLineKey = () => `n-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
export const emptyOmsLine = (): OmsFormLine => ({ key: newLineKey(), productId: '', requestedQuantity: '', unitPrice: '' });

export function emptyOmsValues(companyId = ''): OmsOrderFormValues {
  return {
    companyId,
    shipDate: localCalendarDateYmd(),
    recipientName: '',
    recipientPhone: createInternationalPhoneValue(DEFAULT_PHONE_COUNTRY),
    city: '',
    district: '',
    addressLine1: '',
    addressLine2: '',
    deliveryLat: '',
    deliveryLng: '',
    paymentMethod: '',
    codAmount: '',
    codFollows: true,
    shippingFee: '',
    notes: '',
    lines: [emptyOmsLine()],
  };
}

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const plain = (v: string | number | null | undefined) => (v == null || v === '' ? '' : String(Number(v)));

export function omsLinesTotal(lines: OmsFormLine[]): number {
  return money(
    lines.reduce((sum, l) => {
      const qty = Number(l.requestedQuantity);
      const price = Number(l.unitPrice);
      if (!l.productId || !(qty > 0) || !(price >= 0)) return sum;
      return sum + Math.max(0, qty * price - (l.discount ?? 0));
    }, 0),
  );
}

export function omsValuesFromOrder(o: OmsOrderDetail): OmsOrderFormValues {
  const phone = phoneFromStoredValue(o.recipientPhone, o.shippingPhoneCountry);
  const lines = o.lines.map((l) => ({
    key: l.id,
    productId: l.productId,
    requestedQuantity: plain(l.requestedQuantity),
    unitPrice: plain(l.unitPrice),
    discount: Number(l.discountAmount ?? 0) || undefined,
    specificLotId: l.specificLotId ?? undefined,
  }));
  return {
    companyId: o.companyId,
    shipDate: o.requiredShipDate.slice(0, 10),
    recipientName: o.recipientName ?? '',
    recipientPhone: createInternationalPhoneValue(phone.countryIso, phone.nationalNumber),
    city: o.city ?? '',
    district: o.district ?? '',
    addressLine1: o.addressLine1 ?? '',
    addressLine2: o.addressLine2 ?? '',
    deliveryLat: o.shippingReceiverLat != null ? String(o.shippingReceiverLat) : '',
    deliveryLng: o.shippingReceiverLng != null ? String(o.shippingReceiverLng) : '',
    paymentMethod: o.paymentMethod ?? '',
    codAmount: plain(o.codAmount),
    codFollows: o.paymentMethod !== 'COD' || (!o.codAmountManual && Number(o.codAmount ?? 0) === omsLinesTotal(lines)),
    shippingFee: plain(o.shippingFee),
    notes: o.notes ?? '',
    lines: lines.length ? lines : [emptyOmsLine()],
  };
}

/** The COD shown in the window: the products total, or the amount someone typed. */
export function shownCod(v: OmsOrderFormValues): string {
  return v.codFollows ? String(omsLinesTotal(v.lines)) : v.codAmount;
}

/**
 * What a save sends for the products. An empty price is sent as no price, never as 0 (D-159). `cleared`: the
 * products whose old price was removed; they send null, because a missing price means "not changed".
 */
export function omsLinesInput(lines: OmsFormLine[], cleared?: Set<string>) {
  return filled(lines).map((l) => ({
    productId: l.productId,
    requestedQuantity: Number(l.requestedQuantity),
    ...(l.unitPrice.trim() !== '' ? { unitPrice: Number(l.unitPrice) } : cleared?.has(l.productId) ? { unitPrice: null } : {}),
    ...(l.specificLotId ? { specificLotId: l.specificLotId } : {}),
  }));
}

const filled = (lines: OmsFormLine[]) => lines.filter((l) => l.productId && Number(l.requestedQuantity) > 0);
const phoneText = (p: InternationalPhoneValue) => p.e164 || p.nationalNumber;
const blank = (v: string) => v.trim();
const AREA = ['city', 'district', 'addressLine1'] as const;
const PIN = ['deliveryLat', 'deliveryLng'] as const;

/**
 * The first problem of the form, or null. With `before` (an edit) only what was changed is checked, so an
 * old order with, for example, a past ship date can still get a new phone number.
 */
export function omsFormProblem(v: OmsOrderFormValues, before?: OmsOrderFormValues, currency: FormCurrency = 'USD'): string | null {
  const changed = (f: keyof OmsOrderFormValues) => !before || v[f] !== before[f];
  if (!before && !v.companyId) return tr('Pick a client.', 'اختر عميلًا.');
  if (changed('recipientName')) {
    if (!v.recipientName.trim()) return tr('Recipient name is required.', 'اسم المستلم مطلوب.');
    if (!isValidRecipientName(v.recipientName)) {
      return tr('Name can only contain Arabic or English letters and spaces.', 'يمكن أن يحتوي الاسم على أحرف عربية أو إنجليزية ومسافات فقط.');
    }
  }
  if (!before || phoneText(v.recipientPhone) !== phoneText(before.recipientPhone)) {
    if (v.recipientPhone.isEmpty || !v.recipientPhone.isValid) return tr('Recipient phone is required.', 'هاتف المستلم مطلوب.');
  }
  if (AREA.some(changed)) {
    const address = validateSyrianAddressHierarchy({ city: v.city, district: v.district, addressLine1: v.addressLine1 });
    if (!address.valid) return address.error ?? tr('Invalid address selection.', 'اختيار العنوان غير صالح.');
  }
  if (changed('paymentMethod') && !v.paymentMethod) return tr('Payment method is required.', 'طريقة الدفع مطلوبة.');
  if (changed('shipDate')) {
    if (!v.shipDate) return tr('Required ship date is required.', 'تاريخ الشحن المطلوب مطلوب.');
    if (!isYmdOnOrAfterLocalToday(v.shipDate)) {
      return tr('Required ship date cannot be before today.', 'لا يمكن أن يكون تاريخ الشحن المطلوب قبل اليوم.');
    }
  }
  if (before) {
    const bad = (s: string) => s.trim() !== '' && !(Number(s) >= 0);
    if (v.paymentMethod === 'COD' && (shownCod(v).trim() === '' || bad(shownCod(v)))) {
      return tr('Enter a COD amount of 0 or more.', 'أدخل مبلغ تحصيل 0 أو أكثر.');
    }
    if (currency === 'SYP' && v.paymentMethod === 'COD' && shownCod(v) !== before.codAmount && !Number.isInteger(Number(shownCod(v)))) {
      return tr('Amounts in lira are whole numbers, without decimals.', 'المبالغ بالليرة أرقام صحيحة بدون كسور.');
    }
    if (bad(v.shippingFee)) return tr('Enter a shipping fee of 0 or more.', 'أدخل رسوم شحن 0 أو أكثر.');
  }
  const lines = filled(v.lines);
  if (lines.length === 0) return tr('Add at least one line with quantity and price.', 'أضف بندًا واحدًا على الأقل بكمية وسعر.');
  if (new Set(lines.map((l) => l.productId)).size !== lines.length) {
    return tr('Each product can only appear once in an order.', 'يمكن أن يظهر كل منتج مرة واحدة فقط في الطلب.');
  }
  // D-159: a prepaid order has no amount, so its products need no price. When it becomes COD they do,
  // unless the COD amount is typed by hand.
  const newlyPriced = before && v.paymentMethod !== before.paymentMethod && (v.paymentMethod !== 'COD' || v.codFollows || !(Number(v.codAmount) > 0));
  for (const l of lines) {
    // A product that had no price on the order may stay without one; a new one needs its price.
    const hadNoPrice = !newlyPriced && before?.lines.some((b) => b.productId === l.productId && b.unitPrice === '');
    if (l.unitPrice.trim() === '' ? v.paymentMethod !== 'PREPAID' && !hadNoPrice : !(Number(l.unitPrice) >= 0)) {
      return tr('Each product line needs a valid price.', 'يحتاج كل بند منتج إلى سعر صالح.');
    }
    const whole = l.unitPrice.trim() === '' ? null : liraLineProblem(currency, Number(l.requestedQuantity), Number(l.unitPrice));
    if (whole) return tr(whole.en, whole.ar);
  }
  return null;
}

export interface OmsEditChange {
  label: string;
  from: string;
  to: string;
}

const addressText = (v: OmsOrderFormValues) =>
  [v.city, v.district, v.addressLine1, v.addressLine2].map(blank).filter(Boolean).join(', ');

/** What a save sends (only real changes) and the same changes in words, for the alert. */
export function omsOrderEdit(
  before: OmsOrderFormValues,
  v: OmsOrderFormValues,
  productName: (productId: string) => string,
  currency: FormCurrency = 'USD',
): { input: UpdateOmsOrderInput; changes: OmsEditChange[] } {
  const input: UpdateOmsOrderInput = {};
  const changes: OmsEditChange[] = [];
  const say = (label: string, from: string, to: string) => changes.push({ label, from: from || '—', to: to || '—' });

  if (blank(v.recipientName) !== blank(before.recipientName)) {
    input.recipientName = v.recipientName.trim();
    say(tr('Recipient name', 'اسم المستلم'), before.recipientName, input.recipientName);
  }
  if (phoneText(v.recipientPhone) !== phoneText(before.recipientPhone)) {
    input.recipientPhone = v.recipientPhone.e164 ?? undefined;
    input.shippingPhoneCountry = v.recipientPhone.countryIso || undefined;
    say(tr('Recipient phone', 'هاتف المستلم'), phoneText(before.recipientPhone), phoneText(v.recipientPhone));
  }
  const addressChanged = [...AREA, 'addressLine2' as const].some((f) => blank(v[f]) !== blank(before[f]));
  const pinChanged = PIN.some((f) => Number(v[f] || NaN) !== Number(before[f] || NaN) && blank(v[f]) !== blank(before[f]));
  if (addressChanged) {
    input.city = v.city.trim();
    input.district = v.district.trim();
    input.addressLine1 = v.addressLine1.trim();
    input.addressLine2 = streetForUpdate(v.addressLine2);
    say(tr('Address', 'العنوان'), addressText(before), addressText(v));
  }
  if (pinChanged) {
    input.shippingReceiverLat = blank(v.deliveryLat) ? Number(v.deliveryLat) : null;
    input.shippingReceiverLng = blank(v.deliveryLng) ? Number(v.deliveryLng) : null;
    const pin = (x: OmsOrderFormValues) => (blank(x.deliveryLat) ? `${Number(x.deliveryLat).toFixed(5)}, ${Number(x.deliveryLng).toFixed(5)}` : '');
    say(tr('Map location', 'الموقع على الخريطة'), pin(before), pin(v));
  }
  if (v.shipDate !== before.shipDate) {
    input.requiredShipDate = v.shipDate;
    say(tr('Required ship date', 'تاريخ الشحن المطلوب'), before.shipDate, v.shipDate);
  }
  if (v.notes.trim() !== before.notes.trim()) {
    input.notes = v.notes.trim();
    say(tr('Notes', 'ملاحظات'), before.notes, v.notes.trim());
  }

  const was = new Map(filled(before.lines).map((l) => [l.productId, l]));
  const now = filled(v.lines);
  const text = (l?: OmsFormLine) => (l ? `${Number(l.requestedQuantity)}${l.unitPrice !== '' ? ` × ${Number(l.unitPrice)}` : ''}` : '');
  const lineChanges: OmsEditChange[] = [];
  for (const l of now) {
    const old = was.get(l.productId);
    if (text(old) !== text(l)) lineChanges.push({ label: productName(l.productId), from: text(old) || '—', to: text(l) });
    was.delete(l.productId);
  }
  for (const [id, old] of was) lineChanges.push({ label: productName(id), from: text(old), to: tr('removed', 'محذوف') });
  if (lineChanges.length) {
    changes.push(...lineChanges);
    const priced = filled(before.lines).filter((l) => l.unitPrice !== '').map((l) => l.productId);
    input.lines = omsLinesInput(now, v.paymentMethod === 'PREPAID' ? new Set(priced) : undefined);
  }

  if (v.paymentMethod !== before.paymentMethod) {
    input.paymentMethod = v.paymentMethod || undefined;
    say(tr('Payment method', 'طريقة الدفع'), before.paymentMethod, v.paymentMethod);
  }
  if (v.paymentMethod === 'COD') {
    const next = Number(shownCod(v));
    const differs = before.paymentMethod !== 'COD' || next !== Number(before.codAmount || 0);
    // The server already makes the COD follow the products when only they change.
    const serverFollows = v.codFollows && lineChanges.length > 0;
    if ((differs || lineChanges.length > 0) && !serverFollows) input.codAmount = next;
    if (differs) say(tr('COD amount', 'مبلغ الدفع عند الاستلام'), before.paymentMethod === 'COD' ? before.codAmount : '', String(next));
  }
  if (Number(v.shippingFee || 0) !== Number(before.shippingFee || 0)) {
    input.shippingFee = Number(v.shippingFee || 0);
    // On a lira order this is EMDAD's own price, in dollars; the field exists for super admins only.
    say(currency === 'SYP' ? tr(LIRA_FEE_LABEL.en, LIRA_FEE_LABEL.ar) : tr('Shipping fee', 'رسوم الشحن'), before.shippingFee, String(input.shippingFee));
  }
  return { input, changes };
}

export const LIRA_FEE_LABEL = { en: 'Shipping price in dollars', ar: 'سعر الشحن بالدولار' } as const;

export const signedMoney = (n: number, currency: FormCurrency = 'USD') => {
  const text = `${n > 0 ? '+' : ''}${currency === 'SYP' ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(2)} ${currency}`;
  return currency === 'SYP' && isArabicUi() ? ltrText(text) : text;
};

/** "-1.50 USD goes to the client's next settlement." after a saved change, or null when nothing goes there. */
export function nextSettlementNote(money: OmsEditMoney | null | undefined, isArabic: boolean, currency: FormCurrency = 'USD'): string | null {
  const amount = Number(money?.nextSettlementAmount ?? 0);
  if (!amount) return null;
  return isArabic
    ? `سيُضاف \u2066${signedMoney(amount, currency)}\u2069 إلى التسوية القادمة للعميل.` // isolated: the sign stays before the number
    : `${signedMoney(amount, currency)} goes to the client's next settlement.`;
}

/**
 * The order is already settled: what this edit adds to the client's next settlement, client view
 * (+ = EMDAD owes the client). Null when the order is not settled or its money does not change. D-170: the COD
 * counts only when it was paid itself, not when only the fees of the returned order were. A changed dollar
 * price of a lira order counts at the rate of the settlement that charged it, which this window does not know: the
 * server answers with the amount after saving (D-177).
 */
export function nextSettlementDifference(
  before: OmsOrderFormValues,
  v: OmsOrderFormValues,
  ctx: Pick<OmsEditContext, 'money'>,
  currency: FormCurrency = 'USD',
): number | 'after_saving' | null {
  if (ctx.money.state !== 'settled') return null;
  const cod = (x: OmsOrderFormValues, amount: string) => (x.paymentMethod === 'COD' ? Number(amount || 0) : 0);
  const oldCod = cod(before, before.codAmount);
  const newCod = cod(v, shownCod(v));
  const pct = Number(ctx.money.codFeePercent ?? 0);
  const lira = currency === 'SYP';
  const codFee = (x: number) => (lira ? Math.round((x * pct) / 100) : money((x * pct) / 100));
  const fee = Number(v.shippingFee || 0) - Number(before.shippingFee || 0);
  if (lira && fee !== 0) return 'after_saving';
  const codPaid = (ctx.money.codState ?? ctx.money.state) === 'settled';
  const diff = money((codPaid ? newCod - oldCod - (codFee(newCod) - codFee(oldCod)) : 0) - fee);
  return diff === 0 ? null : diff;
}
