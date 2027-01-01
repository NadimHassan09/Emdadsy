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
  id: '2027-01-01-stock-warehouses',
  date: '2027-01-01',
  title: { ar: 'تحسينات في المخزون والمستودعات', en: 'Better stock and warehouse pages' },
  text: {
    ar: 'المنتجات التي نفد مخزونها تبقى ظاهرة في قائمة المخزون مع كل حركاتها.',
    en: 'Products that are out of stock stay in the stock list, with all their movements.',
  },
  more: [
    {
      title: { ar: 'كل المستودعات في مكان واحد', en: 'All warehouses in one place' },
      text: {
        ar: 'طلبات الوارد والصادر وسجل المخزون تعرض كل المستودعات، مع فلتر لاختيار مستودع معيّن.',
        en: 'Inbound orders, outbound orders and the inventory ledger show every warehouse. Use the filter to pick one.',
      },
    },
    {
      title: { ar: 'حركة المرتجع أوضح', en: 'Clearer return movements' },
      text: {
        ar: 'تعرض رقم المرتجع ورقم الطلب، وتفتح الصفحة الصحيحة.',
        en: 'They show the return number and the order number, and open the right page.',
      },
    },
    {
      title: { ar: 'الكمية الصحيحة في حركة الوارد', en: 'The right quantity on an inbound movement' },
      text: {
        ar: 'إذا دخلت 100 قطعة وبيع منها 98، تعرض الحركة 100، وليس 2 المتبقية.',
        en: 'If 100 pieces came in and 98 were sold, the movement shows 100, not the 2 that are left.',
      },
    },
  ],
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
