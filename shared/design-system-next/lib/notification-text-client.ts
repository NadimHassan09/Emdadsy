/**
 * Notification title and body in the language of the screen: the sentences a client may read, and the parts the
 * staff sentences are built from (notification-text.ts).
 *
 * Rows are stored once, as text. The type plus the values inside the stored text (order numbers,
 * counts, amounts) are enough to rebuild the sentence, so old rows are translated too, without a
 * database change. Names and free text (company, product, status, staff notes) stay as written.
 *
 * This file is in the client portal's JavaScript, which anyone can read: staff sentences go in
 * notification-text.ts (CI: client-frontend/scripts/check-no-carrier-text.mjs).
 */

import { ltrText } from '../../lib/money-text';
export type NotificationTextInput = {
  type: string;
  title: string;
  body: string;
  referenceType?: string | null;
};

export type NotificationText = { title: string; body: string };

export type Lang = { en: string; ar: string };

const ARABIC = /[؀-ۿ]/;
const ORDER_REF = /\b[A-Z]{2,6}(?:-[A-Z0-9]+)*-\d[A-Z0-9-]*\b/;

export type Rule = {
  title: (n: NotificationTextInput) => Lang;
  /** The English sentence the backend stores. */
  pattern: RegExp;
  body: (m: RegExpMatchArray) => Lang;
  /** Used when the stored sentence is not recognised (another language or an older wording). */
  fallback: (ref: string) => Lang;
};

export const fixed = (en: string, ar: string) => (): Lang => ({ en, ar });
/** Arabic prefix with the order / document number, when the stored text has one. */
export const withRef = (en: string, ar: string) => (ref: string): Lang => ({
  en: ref ? `${ref}: ${en}` : en,
  ar: ref ? `${ref}: ${ar}` : ar,
});
export const company = (name: string | undefined) => (name ? `${name.trim()}: ` : '');

function clientOrder(titleEn: string, titleAr: string, kind: string, tailEn: string, kindAr: string, tailAr: string): Rule {
  return {
    title: fixed(titleEn, titleAr),
    pattern: new RegExp(`^Your ${kind} order (\\S+) ${tailEn}\\.$`),
    body: (m) => ({ en: `Your ${kind} order ${m[1]} ${tailEn}.`, ar: `طلبك ${kindAr} ${m[1]} ${tailAr}.` }),
    fallback: (ref) => ({ en: `Your ${kind} order ${ref} ${tailEn}.`, ar: `طلبك ${kindAr} ${ref} ${tailAr}.` }),
  };
}

/** Owner 2026-12-16: the client's OMS order steps ("Your order OMS-… is out for delivery."). */
function clientOmsOrder(titleEn: string, titleAr: string, tailEn: string, tailAr: string): Rule {
  return {
    title: fixed(titleEn, titleAr),
    pattern: new RegExp(`^Your order (\\S+) ${tailEn}\\.$`),
    body: (m) => ({ en: `Your order ${m[1]} ${tailEn}.`, ar: `طلبك ${m[1]} ${tailAr}.` }),
    fallback: (ref) => ({ en: `Your order ${ref} ${tailEn}.`, ar: `طلبك ${ref} ${tailAr}.` }),
  };
}

const days = (n: string) => `${n} day${n === '1' ? '' : 's'}`;
export const cycleTitle = (n: NotificationTextInput): Lang => {
  const d = n.type.match(/_(\d+)d$/)?.[1] ?? '';
  return { en: `Billing cycle expiring in ${days(d)}`, ar: `دورة الفوترة تنتهي خلال ${d} يوم` };
};

/** D-180: a result with SYP: one or both currencies, or a sentence for each direction. The server writes it (settlement-dashboard.ts). */
const RESULT_WORDS_AR: Array<[RegExp, string]> = [
  [/^Emdad owes you /i, 'إمداد تدين لك بـ '],
  [/^you owe Emdad /i, 'أنت تدين لإمداد بـ '],
  [/^Emdad paid you /i, 'دفعت لك إمداد '],
  [/^you paid Emdad /i, 'دفعت أنت لإمداد '],
  [/^nothing was owed$/i, 'لم تكن هناك مبالغ مستحقة'],
];
const resultByCurrencyAr = (r: string): string =>
  r
    .split('. ')
    .map((sentence) => {
      const words = RESULT_WORDS_AR.find(([en]) => en.test(sentence));
      return (words ? sentence.replace(words[0], words[1]) : sentence).replace(/[\d,]+ SYP\b/g, ltrText).replace(' and ', ' و ');
    })
    .join('. ');

const settlementResultAr = (r: string): string => {
  if (/ SYP\b/.test(r)) return resultByCurrencyAr(r);
  if (r === 'nothing is owed') return 'لا توجد مبالغ مستحقة';
  const owesYou = r.match(/^Emdad owes you (.+)$/);
  if (owesYou) return `المبلغ المستحق لك على إمداد ${owesYou[1]}`;
  const youOwe = r.match(/^you owe Emdad (.+)$/);
  return youOwe ? `المبلغ المستحق عليك لإمداد ${youOwe[1]}` : r;
};
const settlementNumber = (n: NotificationTextInput): string => n.title.match(ORDER_REF)?.[0] ?? n.body.match(ORDER_REF)?.[0] ?? '';

/** One rule per type a client can receive. */
export const CLIENT_RULES: Record<string, Rule> = {
  // Client 2026-12-21: sent when the parcel leaves our warehouse, about a day before the courier takes it to the
  // customer, so it never says "مع المندوب" (that is the last-mile movement step).
  client_oms_order_out_for_delivery: clientOmsOrder('Order out for delivery', 'طلبك خرج للتسليم', 'is out for delivery', 'خرج للتسليم'),
  client_oms_order_delivered: clientOmsOrder('Order delivered', 'تم تسليم طلبك', 'has been delivered', 'تم تسليمه بنجاح'),
  client_oms_order_delivery_failed: clientOmsOrder('Delivery attempt failed', 'تعذّر تسليم طلبك', 'had a failed delivery attempt', 'لم تنجح محاولة تسليمه'),
  client_oms_order_returned: clientOmsOrder('Order returned', 'تم إرجاع طلبك', 'has been returned to the warehouse', 'أُعيد إلى المستودع'),
  inbound_order_confirmed: clientOrder('Inbound order confirmed', 'تم تأكيد الطلب الوارد', 'inbound', 'was confirmed by the warehouse', 'الوارد', 'أكده المستودع'),
  outbound_order_confirmed: clientOrder('Outbound order confirmed', 'تم تأكيد الطلب الصادر', 'outbound', 'was confirmed by the warehouse', 'الصادر', 'أكده المستودع'),
  inbound_order_completed: clientOrder('Inbound order completed', 'اكتمل الطلب الوارد', 'inbound', 'has been received and completed', 'الوارد', 'تم استلامه وإكماله'),
  outbound_order_completed: clientOrder('Outbound order shipped', 'تم شحن الطلب الصادر', 'outbound', 'has been shipped', 'الصادر', 'تم شحنه'),
  settlement_issued: {
    title: (n) => ({ en: `Settlement ${settlementNumber(n)} issued`, ar: `صدرت التسوية ${settlementNumber(n)}` }),
    pattern: /^Settlement (\S+) is ready to review: (.+)\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `التسوية ${m[1]} جاهزة للمراجعة: ${settlementResultAr(m[2])}.` }),
    fallback: (ref) => ({ en: `Settlement ${ref} is ready to review.`, ar: `التسوية ${ref} جاهزة للمراجعة.` }),
  },
  settlement_settled: {
    // D-180: with two currencies there is a message for each payment, and it names only the one that was paid.
    title: (n) => {
      const paid = n.title.match(/: (SYP|dollars) paid$/)?.[1];
      if (paid) return { en: n.title, ar: `التسوية ${settlementNumber(n)}: دُفع ${paid === 'SYP' ? 'قسم الليرة السورية' : 'قسم الدولار'}` };
      return { en: `Settlement ${settlementNumber(n)} settled`, ar: `تمت تسوية ${settlementNumber(n)}` };
    },
    pattern: /^(?:Settlement (\S+) is settled|The (SYP|dollar) part of settlement (\S+) is paid) \(payment reference (.*)\): (.+)\.$/,
    body: (m) => ({
      en: m.input ?? '',
      ar: m[2]
        ? `دُفع ${m[2] === 'SYP' ? 'قسم الليرة السورية' : 'قسم الدولار'} من التسوية ${m[3]} (مرجع الدفع ${m[4]}): ${resultByCurrencyAr(m[5])}.`
        : `اكتملت التسوية ${m[1]} (مرجع الدفع ${m[4]}): ${settlementResultAr(m[5])}.`,
    }),
    fallback: (ref) => ({ en: `Settlement ${ref} is settled.`, ar: `اكتملت التسوية ${ref}.` }),
  },
  client_billing_invoice_generated: {
    title: fixed('Invoice generated', 'صدرت فاتورة'),
    pattern: /^Your invoice (\S+) has been generated and is ready for review\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `صدرت فاتورتك ${m[1]} وهي جاهزة للمراجعة.` }),
    fallback: (ref) => ({ en: `Your invoice ${ref} is ready for review.`, ar: `فاتورتك ${ref} جاهزة للمراجعة.` }),
  },
  client_billing_invoice_overdue: {
    title: fixed('Invoice overdue', 'فاتورة متأخرة'),
    pattern: /^Your invoice (\S+) is overdue\./,
    body: (m) => ({ en: m.input ?? '', ar: `فاتورتك ${m[1]} متأخرة. يرجى التواصل مع قسم المالية.` }),
    fallback: (ref) => ({ en: `Your invoice ${ref} is overdue.`, ar: `فاتورتك ${ref} متأخرة.` }),
  },
  client_billing_account_suspended: {
    title: fixed('Account suspended', 'تم تعليق الحساب'),
    pattern: /^Your account has been restricted/,
    body: (m) => ({ en: m.input ?? '', ar: 'تم تقييد حسابك لانتهاء دورة الفوترة. يرجى التجديد لاستعادة الوصول.' }),
    fallback: fixed('Your account has been restricted.', 'تم تقييد حسابك.'),
  },
  client_billing_account_renewed: {
    title: fixed('Account renewed', 'تم تجديد الحساب'),
    pattern: /^Your billing cycle has been renewed\./,
    body: (m) => ({ en: m.input ?? '', ar: 'تم تجديد دورة الفوترة. حسابك ما زال فعالاً.' }),
    fallback: fixed('Your billing cycle has been renewed.', 'تم تجديد دورة الفوترة.'),
  },
  client_billing_cycle_expiring: {
    title: cycleTitle,
    pattern: /^Your billing cycle ends on (.+?)\. /,
    body: (m) => ({ en: m.input ?? '', ar: `تنتهي دورة الفوترة في ${m[1]}. تواصل مع مدير حسابك للتجديد.` }),
    fallback: fixed('Your billing cycle is about to end.', 'توشك دورة الفوترة على الانتهاء.'),
  },
};

/** Title and body by the rule of the type. Without a rule the text is shown as stored. */
export function textByRule(rule: Rule | undefined, n: NotificationTextInput, isArabic: boolean): NotificationText {
  if (!rule) return { title: n.title, body: n.body };

  const lang = isArabic ? 'ar' : 'en';
  const title = rule.title(n)[lang];

  const match = n.body.match(rule.pattern);
  if (match) return { title, body: rule.body(match)[lang] };
  // Not the English wording: keep it when it is already in the screen's language.
  if (n.body && ARABIC.test(n.body) === isArabic) return { title, body: n.body };
  const ref = n.body.match(ORDER_REF)?.[0] ?? '';
  return { title, body: n.body ? rule.fallback(ref)[lang] : '' };
}

/** A type with a number in its name (days left) shares one rule. */
export const clientRuleKey = (type: string): string =>
  type.startsWith('client_billing_cycle_expiring_') ? 'client_billing_cycle_expiring' : type;

/** The client portal's notifications in the requested language. */
export function clientNotificationText(n: NotificationTextInput, isArabic: boolean): NotificationText {
  return textByRule(CLIENT_RULES[clientRuleKey(n.type)], n, isArabic);
}
