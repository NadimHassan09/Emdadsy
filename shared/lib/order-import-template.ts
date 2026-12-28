/**
 * M2-04 — online orders are imported only from the EMDAD Excel template. Both portals show the
 * same notice before upload, accept the same file type, and explain the same refusals the
 * server sends (IMPORT_TEMPLATE_REQUIRED / IMPORT_TEMPLATE_OUTDATED / IMPORT_TEMPLATE_CURRENCY).
 */

export type ImportUiLanguage = 'en' | 'ar';
export type TemplateProblem = 'required' | 'outdated' | 'currency';
export type ImportUiText = { title: string; body: string };

export const IMPORT_TEMPLATE_REQUIRED = 'IMPORT_TEMPLATE_REQUIRED';
export const IMPORT_TEMPLATE_OUTDATED = 'IMPORT_TEMPLATE_OUTDATED';
export const IMPORT_TEMPLATE_CURRENCY = 'IMPORT_TEMPLATE_CURRENCY';

/** Fallback name when the download response has no file name. */
export const ONLINE_ORDERS_TEMPLATE_FILENAME = 'EMDAD-online-orders-template.xlsx';

/** File picker filter: the template is an .xlsx workbook, nothing else. */
export const ONLINE_ORDERS_IMPORT_ACCEPT =
  '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const NOTICE: Record<ImportUiLanguage, ImportUiText> = {
  en: {
    title: 'Fill in your orders in the EMDAD Excel template',
    body:
      'Download the template, fill in your orders on the Orders sheet and upload that same file. ' +
      'Other files, CSV files and older versions of the template are not accepted. ' +
      'Download a fresh copy each time so you always have the latest version.',
  },
  ar: {
    title: 'املأ طلباتك في قالب إمداد (Excel)',
    body:
      'نزّل القالب، واملأ طلباتك في ورقة Orders، ثم ارفع الملف نفسه. ' +
      'الملفات الأخرى وملفات CSV والنسخ القديمة من القالب لا تُقبل. ' +
      'نزّل نسخة جديدة في كل مرة لتعمل دائماً على أحدث نسخة.',
  },
};

const PROBLEM: Record<TemplateProblem, Record<ImportUiLanguage, ImportUiText>> = {
  required: {
    en: {
      title: 'This file is not the EMDAD template',
      body:
        'Online orders are only accepted in the EMDAD Excel template. ' +
        'Download the template, copy your orders into the Orders sheet and upload it again.',
    },
    ar: {
      title: 'هذا الملف ليس قالب إمداد',
      body:
        'تُقبل الطلبات الإلكترونية فقط في قالب إمداد (Excel). ' +
        'نزّل القالب، وانسخ طلباتك إلى ورقة Orders، ثم ارفعه من جديد.',
    },
  },
  outdated: {
    en: {
      title: 'This template is out of date',
      body:
        'You used an older version of the EMDAD template. ' +
        'Download the latest template, copy your orders into it and upload it again.',
    },
    ar: {
      title: 'نسخة القالب قديمة',
      body:
        'استخدمت نسخة قديمة من قالب إمداد. ' +
        'نزّل أحدث قالب، وانسخ طلباتك إليه، ثم ارفعه من جديد.',
    },
  },
  // D-166: copying the old prices is exactly the mistake, so this text asks to type them again.
  currency: {
    en: {
      title: 'The prices in this file are in another currency',
      body:
        'New orders use a different currency than this file. ' +
        'Download the latest template, copy your orders into it and type the prices again in the currency shown on the price column.',
    },
    ar: {
      title: 'أسعار هذا الملف بعملة أخرى',
      body:
        'الطلبات الجديدة بعملة غير عملة هذا الملف. ' +
        'نزّل أحدث قالب، وانسخ طلباتك إليه، واكتب الأسعار من جديد بالعملة المكتوبة على عمود السعر.',
    },
  },
};

export function onlineOrdersTemplateNotice(lang: ImportUiLanguage): ImportUiText {
  return NOTICE[lang];
}

export function templateProblemMessage(problem: TemplateProblem, lang: ImportUiLanguage): ImportUiText {
  return PROBLEM[problem][lang];
}

/** Which template problem an API error reports, if any (the error carries the server's `code`). */
export function templateProblemOf(err: unknown): TemplateProblem | null {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === IMPORT_TEMPLATE_REQUIRED) return 'required';
  if (code === IMPORT_TEMPLATE_OUTDATED) return 'outdated';
  if (code === IMPORT_TEMPLATE_CURRENCY) return 'currency';
  return null;
}
