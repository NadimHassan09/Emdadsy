/** Milestone 6 (D-016, FIN-0199, FIN-0209): labels for carrier events on the admin order page. */
import type { OmsCarrierEvent } from '../api/oms';

export const CARRIER_UPDATES_REASON_MIN = 3;

/** Only super_admin and wh_manager may stop / restart carrier updates and review flags (Q-34). */
export function canSwitchCarrierUpdates(role: string | null | undefined): boolean {
  return role === 'super_admin' || role === 'wh_manager';
}

export function classificationLabel(c: OmsCarrierEvent['classification'], isArabic = false): string {
  switch (c) {
    case 'pre_handover':
      return isArabic ? 'قبل التسليم لشركة الشحن' : 'Before handover';
    case 'post_handover':
      return isArabic ? 'مع شركة الشحن' : 'With the carrier';
    case 'ambiguous':
      return isArabic ? 'غير واضح' : 'Unclear';
    default:
      return isArabic ? 'غير مصنف' : 'Not classified';
  }
}

export function classificationTone(c: OmsCarrierEvent['classification']): string {
  switch (c) {
    case 'pre_handover':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'post_handover':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'ambiguous':
      return 'bg-amber-50 text-amber-900 border-amber-300';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200';
  }
}

/** What happened to the event, in staff words. */
export function eventOutcomeText(e: OmsCarrierEvent, isArabic = false): string {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  if (e.missedWhileStopped) return t('Received while carrier updates were stopped. Not applied.', 'وصل أثناء إيقاف تحديثات شركة الشحن. لم يُطبق.');
  // M1-01b (D-127): the carrier's webhook switch was off, or a poll / catch-up sync stored it.
  if (e.recordStatus === 'ignored_carrier_disabled') return t('Received while webhook updates were off for this carrier. Not applied.', 'وصل أثناء إيقاف تحديثات الويب هوك لهذه الشركة. لم يُطبق.');
  if (e.recordStatus === 'recorded_store_only') return t('Catch-up sync. Stored only, not applied.', 'مزامنة تعويضية. سُجل فقط ولم يُطبق.');
  if (e.recordStatus === 'recorded_order_cancelled') return t('The order is cancelled. Recorded only.', 'الطلب ملغى. سُجل فقط.');
  if (e.recordStatus === 'ignored_superseded') return t('Old shipment. Recorded only.', 'شحنة قديمة. سُجلت فقط.');
  if (e.classification === 'ambiguous') return t('Needs a decision. Nothing was changed automatically.', 'يحتاج قراراً. لم يتغير شيء تلقائياً.');
  return t('Applied.', 'طُبق.');
}
