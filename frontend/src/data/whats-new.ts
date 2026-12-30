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
  id: '2026-12-30-lira',
  date: '2026-12-30',
  title: { ar: 'الطلبات بالليرة السورية الجديدة', en: 'Orders in new Syrian pounds' },
  text: {
    ar: 'أنت من يحدد متى تصبح الطلبات الجديدة بالليرة. إلى ذلك الحين يبقى كل شيء بالدولار، والطلبات القديمة تبقى بالدولار دائماً.',
    en: 'You decide when new orders change to lira. Until then everything stays in dollars, and old orders stay in dollars for good.',
  },
  more: [
    {
      title: { ar: 'تسوية واحدة للعملتين', en: 'One settlement for both currencies' },
      text: {
        ar: 'لكل عملة مجموعها ودفعتها، ولا يُجمع الدولار مع الليرة.',
        en: 'Each currency has its own total and its own payment. Dollars and lira are never added together.',
      },
    },
    {
      title: { ar: 'سعر الصرف', en: 'The exchange rate' },
      text: {
        ar: 'تكتبه في صفحة «الناقلون» أو يُقرأ تلقائياً، ويمكنك تحديد سعر خاص لتسوية واحدة. يثبت السعر عند إصدار التسوية.',
        en: 'Type it on the Carriers page or let it be read automatically. One settlement can have its own rate. Issuing the settlement fixes the rate.',
      },
    },
    {
      title: { ar: 'ما يراه المتجر', en: 'What the shop sees' },
      text: {
        ar: 'مبالغ طلبات الليرة بالليرة فقط، وأجرة الشحن تقديرية حتى تصدر التسوية.',
        en: 'Lira orders show lira only. The shipping fee is an estimate until the settlement is issued.',
      },
    },
  ],
  action: { label: { ar: 'عملة الطلبات', en: 'Order currency' }, to: '/settings/order-currency' },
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
