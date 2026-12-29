import { moneyText } from '../../../shared/lib/money-text';
import { omsCommercialStatusLabel } from './oms-commercial-status';
import type { CurrencyFigure, SettlementEvent, SettlementLine, SettlementPart, SettlementStatus, WhoOwes } from '../api/settlements';
import { rateText } from './exchange-rate';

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
export function adminOwesText(adminAmount: string, whoOwes: WhoOwes, isArabic: boolean, currency = 'USD'): string {
  const abs = adminAmount.replace(/^-/, '');
  const amount = currency === 'USD' ? `$${abs}` : moneyText(abs, currency, isArabic ? 'ar' : 'en');
  if (whoOwes === 'even') return isArabic ? 'لا مستحقات' : 'Nothing owed';
  if (whoOwes === 'client_owes_emdad') return isArabic ? `العميل يدين لإمداد بـ ${amount}` : `Client owes Emdad ${amount}`;
  return isArabic ? `إمداد تدين للعميل بـ ${amount}` : `Emdad owes the client ${amount}`;
}

/** D-179: "2,480 SYP" and "$85.00". An amount of the old code SYP has the note that it was saved before the change. */
export function figureLines(figure: CurrencyFigure, isArabic: boolean): Array<{ text: string; note: string }> {
  return figure.byCurrency.map(({ currency, amount }) => ({
    text: moneyText(amount, currency, isArabic ? 'ar' : 'en'),
    note: currency === 'SYP' ? (isArabic ? ' (حُفظ قبل التغيير)' : ' (saved before the change)') : '',
  }));
}

/** D-184: one amount per currency that has any, or $0.00: the texts of a dashboard card. */
export function amountTexts(rows: ReadonlyArray<{ currency: string; amount?: string }>, isArabic: boolean): string[] {
  const some = rows.filter((r) => Number(r.amount ?? 0) !== 0);
  const byCurrency = (some.length ? some : [{ currency: 'USD', amount: '0' }]) as CurrencyFigure['byCurrency'];
  return figureLines({ byCurrency }, isArabic).map((l) => l.text + l.note);
}

/** "Paid" or "Open" beside an amount, while both currencies of an issued settlement are paid one by one (D-175). */
export function partStateText(s: { status: SettlementStatus; parts: unknown[] }, paid: boolean, isArabic: boolean): string | null {
  if (s.status !== 'issued' || s.parts.length < 2) return null;
  if (paid) return isArabic ? 'مدفوع' : 'Paid';
  return isArabic ? 'مفتوح' : 'Open';
}

export const REASON_MIN = 3;

export function reasonProblem(reason: string, required: boolean, isArabic: boolean): string | null {
  if (!required && reason.trim() === '') return null;
  return reason.trim().length >= REASON_MIN ? null : isArabic ? 'اذكر سبباً من 3 أحرف على الأقل.' : 'Give a reason of at least 3 characters.';
}

/** Custom and correction amounts: signed, at most 2 decimals, never 0. */
export function signedAmountProblem(amount: string, isArabic: boolean, currency?: string): string | null {
  const t = amount.trim();
  // D-176: lira has no cents.
  if (currency === 'SYP_NEW' && !/^-?\d+$/.test(t)) return isArabic ? 'أدخل عدداً صحيحاً من الليرات، مثل 500 أو ‎-500.' : 'Enter a whole number of SYP, like 500 or -500.';
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return isArabic ? 'أدخل مبلغاً مثل 12.50 أو ‎-12.50.' : 'Enter an amount like 12.50 or -12.50.';
  if (Number(t) === 0) return isArabic ? 'لا يمكن أن يكون المبلغ 0.' : 'The amount cannot be 0.';
  return null;
}

/** D-176: was this fee of the line typed by hand on the settlement? */
export function isTypedAmount(line: Pick<SettlementLine, 'shippingFeeEdited' | 'amountOverrides'>, field: string): boolean {
  return field === 'shippingFee' ? line.shippingFeeEdited : line.amountOverrides?.[field] !== undefined;
}

/** Typed fees that a cancelled settlement takes with it. The shipping fee of a dollar order is saved on the order. */
export function losesTypedAmounts(line: Pick<SettlementLine, 'currency' | 'shippingFeeEdited' | 'amountOverrides'>): boolean {
  return Object.keys(line.amountOverrides ?? {}).length > 0 || (line.currency === 'SYP_NEW' && line.shippingFeeEdited);
}

type PartPayment = Pick<SettlementPart, 'currency' | 'payment'>;

/** D-175: the currency that is paid while the other one is open; null in every other case. */
export function halfPaid(s: { status: SettlementStatus; parts?: PartPayment[] }): PartPayment | null {
  if (s.status !== 'issued') return null;
  return s.parts?.find((p) => p.payment) ?? null;
}

/** "SYP paid", "Dollars paid". */
export function currencyPaidLabel(currency: string | undefined, isArabic: boolean): string {
  if (currency === 'USD') return isArabic ? 'الدولار مدفوع' : 'Dollars paid';
  return isArabic ? 'الليرة السورية مدفوعة' : 'SYP paid';
}

/** The status in words: "Issued", or "Issued. SYP paid, dollars open". */
export function settlementStatusText(s: { status: SettlementStatus; parts?: PartPayment[] }, isArabic: boolean): string {
  const status = SETTLEMENT_STATUS_LABEL[s.status][isArabic ? 'ar' : 'en'];
  const paid = halfPaid(s);
  if (!paid) return status;
  const open = paid.currency === 'USD' ? (isArabic ? 'والليرة السورية مفتوحة' : ', SYP open') : isArabic ? 'والدولار مفتوح' : ', dollars open';
  return `${status}. ${currencyPaidLabel(paid.currency, isArabic)}${isArabic ? ' ' : ''}${open}`;
}

/** The payment reference; of a half paid settlement "SYP: R-1". */
export function settlementPaymentText(s: { status: SettlementStatus; paymentReference: string | null; parts?: PartPayment[] }): string | null {
  const paid = halfPaid(s);
  return s.paymentReference ?? (paid?.payment ? `${paid.currency === 'USD' ? 'USD' : 'SYP'}: ${paid.payment.reference}` : null);
}

/** D-175: "SYP paid: R-1 · Rana". Null for every other entry. */
export function currencyPaidEventText(e: SettlementEvent, isArabic: boolean): string | null {
  if (e.action !== 'currency_paid') return null;
  const { currency, paymentReference } = (e.details ?? {}) as { currency?: string; paymentReference?: string };
  return `${currencyPaidLabel(currency, isArabic)}${paymentReference ? `: ${paymentReference}` : ''}${e.actorName ? ` · ${e.actorName}` : ''}`;
}

/** D-174: the mark of a settlement that does not follow the global exchange rate. */
export const SPECIAL_RATE_LABEL = { en: 'Special rate', ar: 'سعر خاص' };

/** D-174: "Special exchange rate: from 140 to 130 · Rana". Null for every other entry. */
export function specialRateEventText(e: SettlementEvent, isArabic: boolean): string | null {
  if (e.action !== 'special_rate_changed') return null;
  const { from, to, special } = (e.details ?? {}) as { from?: string | null; to?: string | null; special?: boolean };
  const title = special
    ? isArabic ? 'سعر صرف خاص' : 'Special exchange rate'
    : isArabic ? 'العودة إلى سعر الصرف العام' : 'Back to the global exchange rate';
  const change = from && to ? (isArabic ? `من ${rateText(from)} إلى ${rateText(to)}` : `from ${rateText(from)} to ${rateText(to)}`) : to ? rateText(to) : null;
  return `${title}${change ? `: ${change}` : ''}${e.actorName ? ` · ${e.actorName}` : ''}`;
}

export const SETTLEMENT_EVENT_LABEL: Record<string, string> = {
  created: 'Created',
  lines_added: 'Items added',
  line_removed: 'Line removed',
  custom_line_added: 'Custom line added',
  correction_line_added: 'Correction line added',
  shipping_fee_edited: 'Shipping fee edited',
  amounts_edited: 'Amounts edited',
  carrier_cost_edited: 'Carrier cost edited (internal)',
  line_refreshed: 'Line updated from its source',
  rate_changed: 'Exchange rate changed',
  issued: 'Issued',
  settled: 'Settled',
  cancelled: 'Cancelled',
};

/** Milestone 11: statement tables (R-130) and their column labels. */
export const TABLE_LABEL: Record<string, { en: string; ar: string }> = {
  oms: { en: 'OMS orders', ar: 'طلبات OMS' },
  inbound: { en: 'Inbound orders', ar: 'طلبات الوارد' },
  outbound: { en: 'Outbound orders', ar: 'طلبات الصادر' },
  subscription: { en: 'Subscription', ar: 'الاشتراك' },
  other: { en: 'Other lines', ar: 'سطور أخرى' },
};

export const COLUMN_LABEL: Record<string, { en: string; ar: string }> = {
  // Owner request (2026-12-07): the invoice-sheet columns.
  recipient: { en: 'Recipient', ar: 'المستلم' },
  products: { en: 'Products', ar: 'المنتج' },
  orderStatus: { en: 'Order status', ar: 'حالة الطلب' },
  codAmount: { en: 'COD', ar: 'التحصيل' },
  fulfillmentFee: { en: 'Fulfillment', ar: 'التجهيز' },
  shippingFee: { en: 'Shipping', ar: 'الشحن' },
  codFee: { en: 'COD fee', ar: 'رسوم التحصيل' },
  subscriptionFee: { en: 'Subscription', ar: 'الاشتراك' },
  adjustment: { en: 'Adjustment', ar: 'التعديل' },
  carrierCost: { en: 'Carrier cost', ar: 'تكلفة الناقل' },
  margin: { en: 'Margin', ar: 'الهامش' },
  net: { en: 'Net', ar: 'الصافي' },
};

/** FIN-0127: flags shown to the admin only. */
export const FLAG_LABEL: Record<string, { en: string; ar: string }> = {
  zero_fee: { en: 'Fee is 0', ar: 'الرسوم 0' },
  missing_carrier_cost: { en: 'No carrier cost', ar: 'لا توجد تكلفة ناقل' },
  negative_margin: { en: 'Negative margin', ar: 'هامش سالب' },
  source_changed: { en: 'Source changed', ar: 'تغير المصدر' },
};

/** The sign each audience reads: the admin + = the client owes Emdad; the client + = Emdad owes you. */
export function netCaption(audience: 'admin' | 'client', isArabic: boolean): string {
  if (audience === 'admin') return isArabic ? 'الصافي (+ العميل يدين لإمداد)' : 'Net (+ client owes Emdad)';
  return isArabic ? 'الصافي (+ إمداد تدين لك)' : 'Net (+ Emdad owes you)';
}

/** Text (not money) columns of the per-type statement tables. */
export const TEXT_COLUMNS: ReadonlySet<string> = new Set(['recipient', 'products', 'orderStatus']);

/** The order status shown on a statement line: OMS uses the OMS labels; other orders a readable form. */
export function statementStatusLabel(table: string, status: string | null | undefined, isArabic: boolean): string {
  if (!status) return '—';
  if (table === 'oms') return omsCommercialStatusLabel(status, isArabic);
  return status.replace(/_/g, ' ');
}
