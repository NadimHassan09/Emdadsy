/** The server writes some messages as "English / العربية"; this keeps the half the person reads. */
export function bilingualPart(message: string, isArabic: boolean): string {
  return message
    .split('; ')
    .map((part) => {
      const m = /^(.*?) \/ ([^A-Za-z]*[\u0600-\u06FF].*)$/s.exec(part);
      return m ? (isArabic ? m[2] : m[1]) : part;
    })
    .join('; ');
}
