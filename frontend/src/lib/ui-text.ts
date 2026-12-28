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
  return message
    .split('; ')
    .map((part) => {
      const m = /^(.*?) \/ ([^A-Za-z]*[\u0600-\u06FF].*)$/s.exec(part);
      return m ? tr(m[1], m[2]) : part;
    })
    .join('; ');
}
