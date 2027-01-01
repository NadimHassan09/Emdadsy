/**
 * "What's new" window: what everyone at Emdad reads once after an update (2026-12-26; for all staff since 2027-01-01).
 *
 * For every update that changes something people will notice: replace WHATS_NEW and give it a new `id`
 * (the date and a word). The new id is what shows the window again. Write what they can do now, in plain
 * words, three extra items at most. An update with only small fixes keeps the old note, so nothing is shown.
 * All staff read it: no dollar price or cost of Emdad, and the button shows only to those who can open its page.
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
  id: '2027-01-01-lira',
  date: '2027-01-01',
  title: { ar: 'الطلبات بالليرة السورية الجديدة', en: 'Orders in new Syrian pounds' },
  text: {
    ar: 'صار النظام جاهزاً للعمل بالليرة السورية الجديدة. تبقى الطلبات الجديدة بالدولار حتى يبدّل مدير النظام العملة، والطلبات القديمة تبقى بالدولار دائماً.',
    en: 'The system is ready for new Syrian pounds. New orders stay in dollars until the super admin changes the currency, and old orders stay in dollars for good.',
  },
  more: [
    {
      title: { ar: 'كل مبلغ بعملته', en: 'Every amount in its own currency' },
      text: {
        ar: 'يظهر SYP أو $ بجانب المبلغ، ولا يُجمع الدولار مع الليرة في أي مجموع.',
        en: 'SYP or $ stands next to the amount. Dollars and pounds are never added together.',
      },
    },
    {
      title: { ar: 'تسوية واحدة للعملتين', en: 'One settlement for both currencies' },
      text: {
        ar: 'لكل عملة مجموعها ودفعتها. يثبت سعر الصرف عند إصدار التسوية.',
        en: 'Each currency has its own total and its own payment. Issuing the settlement fixes the exchange rate.',
      },
    },
    {
      title: { ar: 'المتاجر ترى شرحاً للتغيير', en: 'Shops get a short guide' },
      text: {
        ar: 'بعد تبديل العملة، يرى كل متجر عند دخوله شرحاً قصيراً مرة واحدة: ماذا يتغير في API وفي ملف Excel وعند إضافة الطلب.',
        en: 'Once the currency changes, each shop sees a short guide when it signs in: what is different for the API, for Excel and when adding an order.',
      },
    },
  ],
  action: { label: { ar: 'عملة الطلبات', en: 'Order currency' }, to: '/settings/order-currency' },
};

/** After this many days a note is old news and is shown to nobody. */
export const WHATS_NEW_DAYS = 30;

export function shouldShowWhatsNew(
  note: WhatsNewNote | null,
  user: { whatsNewSeen?: string | null } | null,
  now: Date,
): boolean {
  if (!note || !user || user.whatsNewSeen === note.id) return false;
  return now.getTime() - Date.parse(`${note.date}T00:00:00Z`) <= WHATS_NEW_DAYS * 86_400_000;
}
