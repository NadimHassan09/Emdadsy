/**
 * Notification title and body in the language of the screen, for the admin portal: the staff sentences plus the
 * client ones. The client portal must import notification-text-client.ts instead: these sentences speak about
 * carriers, and everything a portal imports is in the JavaScript anyone can download.
 */
import {
  CLIENT_RULES,
  clientRuleKey,
  company,
  cycleTitle,
  fixed,
  textByRule,
  withRef,
  type Lang,
  type NotificationText,
  type NotificationTextInput,
  type Rule,
} from './notification-text-client';
import { ltrText } from '../../lib/money-text';

export type { NotificationText, NotificationTextInput } from './notification-text-client';

function orderEvent(
  titleEn: string,
  titleAr: string,
  tailEn: string,
  tailAr: string,
): Rule {
  return {
    title: fixed(titleEn, titleAr),
    pattern: new RegExp(`^(?:(.*?): )?order (\\S+?)${tailEn.replace(/[.]/g, '\\.')}$`, 'i'),
    body: (m) => ({
      en: `${company(m[1])}order ${m[2]}${tailEn}`,
      ar: `${company(m[1])}الطلب ${m[2]}${tailAr}`,
    }),
    fallback: (ref) => ({ en: `Order ${ref}`.trim() + tailEn, ar: `الطلب ${ref}`.trim() + tailAr }),
  };
}

function warehouseApproval(kindEn: 'Inbound' | 'Outbound', kindAr: string, titleAr: string): Rule {
  const kind = kindEn.toLowerCase();
  return {
    title: fixed(`${kindEn} order needs approval`, titleAr),
    pattern: new RegExp(`^(.*?): ${kind} order (\\S+) is waiting for your approval\\.$`),
    body: (m) => ({
      en: `${company(m[1])}${kind} order ${m[2]} is waiting for your approval.`,
      ar: `${company(m[1])}الطلب ${kindAr} ${m[2]} بانتظار موافقتك.`,
    }),
    fallback: (ref) => ({
      en: `${kindEn} order ${ref} is waiting for your approval.`,
      ar: `الطلب ${kindAr} ${ref} بانتظار موافقتك.`,
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Finance: missing values
// ---------------------------------------------------------------------------------------------

const FIELD_AR: Record<string, string> = {
  'Order shipping fee (USD)': 'رسوم شحن الطلب (دولار)',
  'Order carrier cost (USD, internal)': 'تكلفة الناقل للطلب (دولار، داخلية)',
  'Billing plan order fee rates (Milestone 8)': 'أسعار رسوم الطلبات في خطة الفوترة',
  'Product weight and dimensions (measure)': 'وزن المنتج وأبعاده (للقياس)',
};

const REASON_AR: Record<string, string> = {
  'no shipping fee rates are set up': 'لم يتم إعداد أسعار رسوم الشحن',
  'the global weight policy is not configured': 'سياسة الوزن العامة غير مضبوطة',
  'no rate group covers the destination': 'لا توجد مجموعة أسعار تغطي الوجهة',
  'a product on the order has no weight': 'أحد منتجات الطلب بلا وزن',
  'the order currency is not USD': 'عملة الطلب ليست الدولار',
  'the plan needs its Milestone 8 order fee rates': 'الخطة تحتاج إلى أسعار رسوم الطلبات',
  'the carrier has not sent a cost': 'لم يرسل الناقل التكلفة',
  'the SYP cost has no exchange rate yet': 'لا يوجد سعر صرف لتكلفة الليرة السورية بعد',
  'the order has no carrier shipment': 'لا توجد شحنة لدى الناقل لهذا الطلب',
};

function missingValueBody(body: string): Lang | null {
  const plans = body.match(/^(\d+) billing plan\(s\) /);
  if (plans) {
    return {
      en: body,
      ar: `${plans[1]} من خطط الفوترة القديمة بلا أسعار لرسوم الطلبات، وتُحتسب طلباتها بقيمة 0 حتى إدخال الأسعار. افتح المالية > تحتاج إلى متابعة وعدّل كل خطة.`,
    };
  }
  const m = body.match(/^(.*?): (.+?) was missing(?: \((.+)\))?; (no value was used|a default was used)\./);
  if (!m) return null;
  const [, what, label, why, used] = m;
  return {
    en: body,
    ar: `${what}: القيمة الناقصة: ${FIELD_AR[label] ?? label}${why ? ` (${REASON_AR[why] ?? why})` : ''}؛ ${
      used === 'a default was used' ? 'استُخدمت قيمة افتراضية' : 'لم تُستخدم أي قيمة'
    }. صحّحها من المالية > تحتاج إلى متابعة.`,
  };
}

// ---------------------------------------------------------------------------------------------
// COD and carrier sentences
// ---------------------------------------------------------------------------------------------

const SENTENCES: Array<[RegExp, string]> = [
  // COD generation
  [/The COD amount is 0, so no COD record was created\. Correct the item prices first\./, 'مبلغ الدفع عند الاستلام يساوي 0، فلم يُنشأ سجل. صحّح أسعار الأصناف أولاً.'],
  [/No USD\/SYP exchange rate is available, so this SYP COD cannot be added to the client account\. Set the rate on Carriers first\./, 'لا يوجد سعر صرف بين الدولار والليرة، لذلك لا يمكن إضافة هذا المبلغ إلى حساب العميل. حدّد السعر من صفحة الناقلين أولاً.'],
  [/COD could not be created:/, 'تعذر إنشاء سجل الدفع عند الاستلام:'],
  [/Fix it, then use Retry COD on the order\./, 'صحّح المشكلة ثم اضغط إعادة محاولة COD في الطلب.'],
  // Carrier event classification
  [/The carrier has not collected the parcel yet\./, 'لم يستلم الناقل الطرد بعد.'],
  [/The carrier has the parcel\./, 'الطرد لدى الناقل.'],
  [/The parcel left our warehouse\./, 'غادر الطرد مستودعنا.'],
  [/Nothing shows the carrier received the parcel\./, 'لا يوجد ما يثبت أن الناقل استلم الطرد.'],
  [/The carrier reported an unclear outcome \(for example lost or damaged\)\./, 'أبلغ الناقل عن نتيجة غير واضحة (مثل فقدان أو تلف).'],
  [/The carrier sent a status that is not in its documentation\./, 'أرسل الناقل حالة غير موجودة في توثيقه.'],
  [/The carrier cancelled after it received the parcel\./, 'ألغى الناقل بعد استلامه الطرد.'],
  [/The carrier cancelled, but its courier has not confirmed\./, 'ألغى الناقل، لكن المندوب لم يؤكد.'],
  [/The carrier does not document when a cancel can happen\./, 'لا يوضح الناقل متى يمكن أن يحدث الإلغاء.'],
  [/The carrier reported having the parcel, but our warehouse never dispatched it\./, 'أبلغ الناقل أن الطرد لديه، لكن مستودعنا لم يرسله.'],
  [/We deleted the shipment at the carrier\./, 'حذفنا الشحنة لدى الناقل.'],
  [/The carrier no longer finds this shipment\./, 'لم يعد الناقل يعثر على هذه الشحنة.'],
  // Carrier event outcome
  [/Nothing was changed automatically\./, 'لم يتغير أي شيء تلقائياً.'],
  [/The order is cancelled; the carrier event was recorded and did not change anything\./, 'الطلب ملغى؛ سُجّل حدث الناقل ولم يغيّر شيئاً.'],
  [/The order is no longer Delivered; nothing was changed\./, 'لم يعد الطلب بحالة مُسلَّم؛ لم يتغير شيء.'],
  [/Carrier updates are stopped for this order; nothing was changed\./, 'تحديثات الناقل موقوفة لهذا الطلب؛ لم يتغير شيء.'],
  [/The COD is (\S+?), so the delivery was not changed\. Check with the carrier and correct it by hand\./, 'حالة مبلغ COD هي $1، لذلك لم يتغير التسليم. راجع الناقل وصحّحه يدوياً.'],
  [/The carrier corrected the delivery of (\S+?); the order is now (\S+?) and its COD is invalidated\./, 'صحّح الناقل تسليم الطلب $1؛ حالته الآن $2 وأُلغي مبلغ COD.'],
  [/The carrier corrected the delivery of (\S+?); the order is now (\S+?)\./, 'صحّح الناقل تسليم الطلب $1؛ حالته الآن $2.'],
  [/The delivery was not changed\./, 'لم يتغير التسليم.'],
];

const translateSentences = (text: string): string =>
  SENTENCES.reduce((out, [en, ar]) => out.replace(en, ar), text);

const CARRIER_TITLES: Record<string, string> = {
  'Carrier event needs a decision': 'حدث من الناقل يحتاج إلى قرار',
  'Carrier event on a cancelled order': 'حدث من الناقل على طلب ملغى',
  'Carrier corrected a delivered order': 'صحّح الناقل طلباً مُسلَّماً',
};

// ---------------------------------------------------------------------------------------------
// One rule per type
// ---------------------------------------------------------------------------------------------

const RULES: Record<string, Rule> = {
  ...CLIENT_RULES,
  admin_oms_pending_approval: {
    ...orderEvent('OMS order needs approval', 'طلب بحاجة للموافقة', ' is waiting for admin approval.', ' بانتظار موافقة الإدارة.'),
  },
  admin_oms_order_delivered: orderEvent('Order delivered', 'تم تسليم الطلب', ' has been delivered.', ' تم تسليمه.'),
  admin_oms_order_returned: orderEvent('Order returned', 'تم إرجاع الطلب', ' has been returned to the warehouse.', ' أُعيد إلى المستودع.'),
  admin_oms_delivery_failed: orderEvent(
    'Delivery attempt failed',
    'فشلت محاولة التسليم',
    ' had a failed delivery attempt and needs follow-up.',
    ' فشلت محاولة تسليمه ويحتاج إلى متابعة.',
  ),
  admin_oms_cancelled_live_shipment: orderEvent(
    'Cancelled order still shipping',
    'طلب ملغى ما زالت شحنته قائمة',
    ' was cancelled but its carrier shipment is still live.',
    ' أُلغي لكن شحنته ما زالت قائمة لدى الناقل.',
  ),
  admin_inbound_pending_approval: warehouseApproval('Inbound', 'الوارد', 'طلب وارد جديد بحاجة للموافقة'),
  admin_outbound_pending_approval: warehouseApproval('Outbound', 'الصادر', 'طلب صادر بحاجة للموافقة'),

  oms_follow_up_needed: {
    title: fixed('Order needs follow-up', 'طلب يحتاج إلى متابعة'),
    pattern: /^(\S+): (\d+) contact failures with the customer/,
    body: (m) => ({
      en: m.input ?? '',
      ar: `${m[1]}: ${m[2]} محاولات تواصل فاشلة مع الزبون (لا يرد أو الهاتف مغلق). لم تتغير الحالة. اتصل بالزبون ثم سجّل النتيجة أو اضغط "تمت المتابعة".`,
    }),
    fallback: withRef('The customer could not be reached. Follow up on the order.', 'تعذر التواصل مع الزبون. تابع الطلب.'),
  },
  cod_generation_failed: {
    title: fixed('COD not created', 'لم يُنشأ مبلغ الدفع عند الاستلام'),
    pattern: /^(\S+): [\s\S]*Retry COD on the order\.$/,
    body: (m) => ({ en: m.input ?? '', ar: translateSentences(m.input ?? '') }),
    fallback: withRef('COD was not created. Fix it, then use Retry COD on the order.', 'لم يُنشأ مبلغ COD. صحّح المشكلة ثم أعد المحاولة من الطلب.'),
  },
  carrier_event_flagged: {
    title: (n) => {
      const en = Object.keys(CARRIER_TITLES).find((k) => k === n.title || CARRIER_TITLES[k] === n.title);
      return en ? { en, ar: CARRIER_TITLES[en] } : { en: 'Carrier event needs a decision', ar: CARRIER_TITLES['Carrier event needs a decision'] };
    },
    pattern: /^(\S+): [\s\S]*\b(?:The|We|Nothing) /,
    body: (m) => ({ en: m.input ?? '', ar: translateSentences(m.input ?? '') }),
    fallback: withRef('The carrier sent an event that needs a decision.', 'أرسل الناقل حدثاً يحتاج إلى قرار.'),
  },
  finance_missing_value: {
    title: fixed('Financial value missing', 'قيمة مالية ناقصة'),
    pattern: /^[\s\S]*(?:was missing|billing plan\(s\))[\s\S]*$/,
    body: (m) => missingValueBody(m.input ?? '') ?? { en: m.input ?? '', ar: m.input ?? '' },
    fallback: withRef('A financial value is missing. Correct it in Finance > Needs attention.', 'توجد قيمة مالية ناقصة. صحّحها من المالية > تحتاج إلى متابعة.'),
  },
  product_needs_measuring: {
    title: fixed('Products to measure', 'منتجات تحتاج إلى قياس'),
    pattern: /^(\d+) received product\(s\)/,
    body: (m) => ({
      en: m.input ?? '',
      ar: `${m[1]} من المنتجات المستلمة بلا وزن وأبعاد. قِسها وأدخلها على المنتج (المالية > تحتاج إلى متابعة). لا يمكن طلبها قبل ذلك.`,
    }),
    fallback: fixed('Received products have no weight and dimensions.', 'توجد منتجات مستلمة بلا وزن وأبعاد.'),
  },

  admin_rate_waiting: {
    title: fixed('New exchange rate waiting', 'سعر صرف جديد بانتظار قرارك'),
    pattern: /^The exchange rate would move from ([\d.]+) to ([\d.]+) SYP\. It waits for your approval\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `سيتغير سعر الصرف من ${m[1]} إلى ${ltrText(`${m[2]} SYP`)}. هو بانتظار موافقتك.` }),
    fallback: fixed('A new exchange rate waits for your approval.', 'سعر صرف جديد بانتظار موافقتك.'),
  },
  admin_rate_silent: {
    title: fixed('Exchange rate not updated for 5 days', 'لم يتحدث سعر الصرف منذ 5 أيام'),
    pattern: /^The exchange rate could not be read for 5 days\. The last rate is still in use\.$/,
    body: (m) => ({ en: m.input ?? '', ar: 'تعذّرت قراءة سعر الصرف منذ 5 أيام. آخر سعر ما زال مستخدمًا.' }),
    fallback: fixed('The exchange rate could not be read for 5 days.', 'تعذّرت قراءة سعر الصرف منذ 5 أيام.'),
  },

  admin_billing_invoice_generated: {
    title: fixed('Invoice generated', 'صدرت فاتورة'),
    pattern: /^(.*?): invoice (\S+) was issued for the billing cycle\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `${company(m[1])}صدرت الفاتورة ${m[2]} لدورة الفوترة.` }),
    fallback: (ref) => ({ en: `Invoice ${ref} was issued.`, ar: `صدرت الفاتورة ${ref}.` }),
  },
  admin_billing_invoice_overdue: {
    title: fixed('Invoice overdue', 'فاتورة متأخرة'),
    pattern: /^(.*?): invoice (\S+) is past payment terms\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `${company(m[1])}الفاتورة ${m[2]} تجاوزت مهلة الدفع.` }),
    fallback: (ref) => ({ en: `Invoice ${ref} is past payment terms.`, ar: `الفاتورة ${ref} تجاوزت مهلة الدفع.` }),
  },
  admin_billing_account_suspended: {
    title: fixed('Account suspended', 'تم تعليق الحساب'),
    pattern: /^(.*?) was restricted/,
    body: (m) => ({ en: m.input ?? '', ar: `تم تقييد ${m[1]} لانتهاء دورة الفوترة دون تجديد.` }),
    fallback: fixed('An account was restricted.', 'تم تقييد أحد الحسابات.'),
  },
  admin_billing_account_renewed: {
    title: fixed('Account renewed', 'تم تجديد الحساب'),
    pattern: /^(.*?): billing cycle renewed automatically\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `${company(m[1])}تم تجديد دورة الفوترة تلقائياً.` }),
    fallback: fixed('A billing cycle was renewed.', 'تم تجديد دورة فوترة.'),
  },
  admin_billing_cycle_expiring: {
    title: cycleTitle,
    pattern: /^(.*?): billing cycle ends (.+?) \((\d+) days remaining\)\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `${company(m[1])}تنتهي دورة الفوترة في ${m[2]} (بقي ${m[3]} يوم).` }),
    fallback: fixed('A billing cycle is about to end.', 'توشك دورة فوترة على الانتهاء.'),
  },

  // Hidden from the lists since 2026-12-08 (order and money focus); translated in case they return.
  admin_sla_breach: {
    title: (n) => {
      const level = n.type.match(/_l(\d+)$/)?.[1] ?? '1';
      return level === '1'
        ? { en: 'Task SLA breached', ar: 'تجاوزت المهمة المهلة المحددة' }
        : { en: `Task SLA breach — escalation ${level}`, ar: `تجاوز مهلة المهمة — تصعيد ${level}` };
    },
    pattern: /^(.*?) task (\S+) at (.*?) \((.*)\) is (\d+) min past its (\d+) min SLA\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `المهمة ${m[2]} (${m[1]}) في ${m[3]} (${m[4]}) متأخرة ${m[5]} دقيقة عن مهلتها البالغة ${m[6]} دقيقة.` }),
    fallback: fixed('A warehouse task is past its deadline.', 'مهمة مستودع تجاوزت مهلتها.'),
  },
  admin_client_product_added: {
    title: fixed('New client product', 'منتج جديد من عميل'),
    pattern: /^(.*?) added product (\S+) — (.*)\.$/,
    body: (m) => ({ en: m.input ?? '', ar: `أضاف ${m[1]} المنتج ${m[2]} — ${m[3]}.` }),
    fallback: fixed('A client added a product.', 'أضاف عميل منتجاً.'),
  },
  cycle_count_due: {
    title: (n) => {
      const what = n.title.split('— ')[1] ?? '';
      return { en: `Cycle count due — ${what}`, ar: `جرد دوري مستحق — ${what}` };
    },
    pattern: /^Scheduled cycle count ready at (.*?) \((.*?)\) for (.*?): (.*?)\. Verify/,
    body: (m) => ({
      en: m.input ?? '',
      ar: `جرد دوري مجدول جاهز في ${m[1]} (${m[2]}) لصالح ${m[3]}: ${m[4].replace('location(s)', 'موقع')}. تحقق من الكميات الفعلية وسجّل أي فروقات.`,
    }),
    fallback: fixed('A scheduled cycle count is ready.', 'يوجد جرد دوري مجدول جاهز.'),
  },
  cycle_count_assigned: {
    title: (n) => {
      const what = n.title.split('— ')[1] ?? '';
      return { en: `Cycle count task assigned — ${what}`, ar: `أُسندت إليك مهمة جرد — ${what}` };
    },
    pattern: /^You have been assigned to count (\d+) location\(s\) at (.*?) \((.*?)\) for (.*?)\. Enter/,
    body: (m) => ({
      en: m.input ?? '',
      ar: `أُسند إليك جرد ${m[1]} موقع في ${m[2]} (${m[3]}) لصالح ${m[4]}. أدخل الكميات الفعلية لكل دفعة ورف ثم أكد لتحديث المخزون.`,
    }),
    fallback: fixed('A cycle count was assigned to you.', 'أُسندت إليك مهمة جرد.'),
  },
};

function ruleKey(type: string): string {
  if (type.startsWith('admin_sla_breach_')) return 'admin_sla_breach';
  if (type.startsWith('admin_billing_cycle_expiring_')) return 'admin_billing_cycle_expiring';
  return clientRuleKey(type);
}

/** Title and body in the requested language. Unknown types are shown as stored. */
export function notificationText(n: NotificationTextInput, isArabic: boolean): NotificationText {
  return textByRule(RULES[ruleKey(n.type)], n, isArabic);
}
