import { bilingualPart } from '../../../shared/lib/bilingual';

/** True in Arabic mode (the shell sets <html dir="rtl">). */
export function isArabicUi(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
}

/** Picks the wording for the current UI language: tr('Save', 'حفظ'). Call it while rendering. */
export function tr(en: string, ar: string): string {
  return isArabicUi() ? ar : en;
}

/** The server writes some messages as "English / العربية"; this keeps the half the person reads. */
export function serverText(message: string): string {
  return bilingualPart(message, isArabicUi());
}
