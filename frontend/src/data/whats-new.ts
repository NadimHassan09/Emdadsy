/**
 * "What's new" window: what Emdad's owner reads once after an update (2026-12-26).
 *
 * For every update that changes something people will notice: replace WHATS_NEW and give it a new `id`
 * (the date and a word). The new id is what shows the window again. Write what they can do now, in plain
 * words, three extra items at most. An update with only small fixes keeps the old note, so nothing is shown.
 * The note also needs its picture, or none: see `ART` in components/WhatsNewModal.tsx.
 */
type Text = { ar: string; en: string };

export type WhatsNewNote = {
  /** Lower-case letters, digits and dashes; starts with `date`. */
  id: string;
  /** YYYY-MM-DD, the day it was written. */
  date: string;
  title: Text;
  text: Text;
  more: Array<{ title: Text; text: Text }>;
  action?: { label: Text; to: string };
};

export const WHATS_NEW: WhatsNewNote | null = {
  id: '2026-12-26-prepaid',
  date: '2026-12-26',
  title: { ar: 'الطلب المدفوع مسبقاً بلا مبلغ تحصيل', en: 'Prepaid orders have no COD' },
  text: {
    ar: 'أنشئ الطلب المدفوع مسبقاً من دون سعر. لا يظهر في صفحة التحصيل، وتُطبع على بوليصته عبارة «مدفوع مسبقاً».',
    en: 'Create a prepaid order without a price. It stays off the COD page, and its label is printed as prepaid.',
  },
  more: [
    {
      title: { ar: 'تغيير طريقة الدفع بعد الموافقة', en: 'Payment method changed after approval' },
      text: {
        ar: 'إذا غيّرتها قبل إرسال الشحنة، يصل مبلغ التحصيل الصحيح إلى الناقل.',
        en: 'Change it before the shipment is sent, and the carrier gets the right COD.',
      },
    },
    {
      title: { ar: 'بقية الطلبات كما هي', en: 'Other orders stay the same' },
      text: {
        ar: 'طلبات الدفع عند الاستلام والآجل ما زالت تحتاج إلى سعر.',
        en: 'COD and credit orders still need a price.',
      },
    },
  ],
  action: { label: { ar: 'إنشاء طلب', en: 'Create an order' }, to: '/orders/oms/new' },
};

/**
 * Who sees it: the owner's account only, by id. The id is the same on staging and production, and it is the
 * demo super admin of a seeded database. Other super admins do not see it.
 */
export const WHATS_NEW_READER_IDS = ['00000000-0000-4000-8000-0000000000ab'];

/** After this many days a note is old news and is shown to nobody. */
export const WHATS_NEW_DAYS = 30;

export function shouldShowWhatsNew(
  note: WhatsNewNote | null,
  user: { id: string; whatsNewSeen?: string | null } | null,
  now: Date,
): boolean {
  if (!note || !user || !WHATS_NEW_READER_IDS.includes(user.id) || user.whatsNewSeen === note.id) return false;
  return now.getTime() - Date.parse(`${note.date}T00:00:00Z`) <= WHATS_NEW_DAYS * 86_400_000;
}
