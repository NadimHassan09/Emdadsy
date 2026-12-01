/**
 * M2-04 part 2 — online-orders import checks the file first (preview). Both portals show the same
 * statuses, notices and prompts, and send the trader's picks the same way.
 */
import type { ImportUiLanguage, ImportUiText } from './order-import-template';

export type ImportPreviewStatus = 'ready' | 'needs_choice' | 'error';
export type ImportChoiceField = 'governorate' | 'city' | 'neighborhood';

export type ImportPreviewChoice = {
  rowNumber: number;
  field: ImportChoiceField;
  input: string;
  kind: 'suggested' | 'choose';
  options: string[];
};

export type ImportPreviewOrder = {
  key: number;
  rowNumbers: number[];
  orderRef: string | null;
  recipientName: string | null;
  status: ImportPreviewStatus;
  problems: Array<{ rowNumber: number; field: string | null; message: string }>;
  corrections: Array<{ rowNumber: number; field: string; from: string; to: string }>;
  choices: ImportPreviewChoice[];
  warnings: Array<{ code: 'possible_duplicate'; message: string; orderNumbers: string[] }>;
};

export type ImportPreview = {
  totalRows: number;
  ordersDetected: number;
  ready: number;
  needsChoice: number;
  withErrors: number;
  possibleDuplicates: number;
  valuesCorrected: boolean;
  orders: ImportPreviewOrder[];
};

/** The trader's picks, one per order row and column. */
export type ImportPicks = Record<string, string>;

const pickKey = (row: number, field: ImportChoiceField) => `${row}:${field}`;
const BELOW: Record<ImportChoiceField, ImportChoiceField[]> = {
  governorate: ['city', 'neighborhood'],
  city: ['neighborhood'],
  neighborhood: [],
};

/** Records a pick. A new governorate or city drops the picks below it on that order. */
export function withPick(picks: ImportPicks, row: number, field: ImportChoiceField, value: string): ImportPicks {
  const next = { ...picks, [pickKey(row, field)]: value };
  for (const below of BELOW[field]) delete next[pickKey(row, below)];
  return next;
}

export function pickedValue(picks: ImportPicks, row: number, field: ImportChoiceField): string | undefined {
  return picks[pickKey(row, field)];
}

/** Undoes a pick (and the picks below it), so the names are offered again. */
export function withoutPick(picks: ImportPicks, row: number, field: ImportChoiceField): ImportPicks {
  const next = { ...picks };
  for (const f of [field, ...BELOW[field]]) delete next[pickKey(row, f)];
  return next;
}

export function rowsLabel(rows: number[], lang: ImportUiLanguage): string {
  const first = rows[0] ?? 0;
  const last = rows[rows.length - 1] ?? first;
  if (rows.length <= 1) return lang === 'ar' ? `الصف ${first}` : `Row ${first}`;
  return lang === 'ar' ? `الصفوف ${first}–${last}` : `Rows ${first}–${last}`;
}

/** The multipart `choices` field: a JSON list of `{ row, field, value }`. */
export function choicesPayload(picks: ImportPicks): string {
  const list = Object.entries(picks).map(([key, value]) => {
    const [row, field] = key.split(':');
    return { row: Number(row), field: field as ImportChoiceField, value };
  });
  const order = ['governorate', 'city', 'neighborhood'];
  list.sort((a, b) => a.row - b.row || order.indexOf(a.field) - order.indexOf(b.field));
  return JSON.stringify(list);
}

const NOTICE: Record<ImportUiLanguage, ImportUiText> = {
  en: {
    title: "Some values didn't come from the template lists",
    body: "We corrected them below, please check. This shouldn't happen when you pick from the drop-downs.",
  },
  ar: {
    title: 'بعض القيم لم تأتِ من قوائم القالب',
    body: 'صحّحناها في الأسفل، يرجى مراجعتها. لا يحدث هذا عند الاختيار من القوائم المنسدلة.',
  },
};

export function correctionsNotice(lang: ImportUiLanguage): ImportUiText {
  return NOTICE[lang];
}

const STATUS: Record<ImportPreviewStatus, Record<ImportUiLanguage, string>> = {
  ready: { en: 'Ready', ar: 'جاهز' },
  needs_choice: { en: 'Needs your choice', ar: 'يحتاج اختيارك' },
  error: { en: 'Has errors', ar: 'فيه أخطاء' },
};

export function previewStatusLabel(status: ImportPreviewStatus, lang: ImportUiLanguage): string {
  return STATUS[status][lang];
}

const FIELD: Record<string, Record<ImportUiLanguage, string>> = {
  order_number: { en: 'Order ref', ar: 'مرجع الطلب' },
  recipient_name: { en: 'Recipient name', ar: 'اسم المستلم' },
  recipient_phone: { en: 'Phone', ar: 'الهاتف' },
  country_code: { en: 'Country code', ar: 'رمز الدولة' },
  governorate: { en: 'Governorate', ar: 'المحافظة' },
  city: { en: 'City', ar: 'المدينة' },
  neighborhood: { en: 'Neighborhood', ar: 'الحي' },
  address: { en: 'Address', ar: 'العنوان' },
  street: { en: 'Street', ar: 'الشارع' },
  sku: { en: 'SKU', ar: 'رمز المنتج' },
  quantity: { en: 'Quantity', ar: 'الكمية' },
  unit_price: { en: 'Unit price', ar: 'سعر الوحدة' },
  payment_method: { en: 'Payment method', ar: 'طريقة الدفع' },
  ship_date: { en: 'Ship date', ar: 'تاريخ الشحن' },
};

/** Column name for a problem; unknown keys are shown as they are. */
export function importFieldLabel(field: string, lang: ImportUiLanguage): string {
  return FIELD[field]?.[lang] ?? field;
}

/** Keeps a name in its own direction inside a sentence (Arabic names in English text and back). */
const isolate = (text: string) => `⁨${text}⁩`;

export function choicePrompt(choice: ImportPreviewChoice, lang: ImportUiLanguage): string {
  const column = importFieldLabel(choice.field, lang);
  const typed = isolate(choice.input);
  if (choice.kind === 'suggested') {
    const option = isolate(choice.options[0] ?? '');
    return lang === 'ar'
      ? `${column}: كُتب «${typed}». هل تقصد «${option}»؟`
      : `${column}: “${typed}” was typed. Did you mean ${option}?`;
  }
  return lang === 'ar'
    ? `اختر ${column} المقصودة بـ «${typed}»`
    : `Pick the ${column.toLowerCase()} meant by “${typed}”`;
}

export function possibleDuplicateText(orderNumbers: string[], lang: ImportUiLanguage): string {
  const list = orderNumbers.join(lang === 'ar' ? '، ' : ', ');
  return lang === 'ar'
    ? `قد يكون مكرراً للطلب ${list}: نفس الهاتف والمنتجات ويوم الشحن. سيُستورد رغم ذلك.`
    : `Possible duplicate of ${list}: same phone, products and ship day. It will still be imported.`;
}

export function confirmImportLabel(ready: number, lang: ImportUiLanguage): string {
  if (lang === 'ar') {
    // Arabic counts: one, two (dual), 3–10 (plural), 11+ (singular accusative).
    if (ready === 1) return 'استيراد طلب جاهز واحد';
    if (ready === 2) return 'استيراد طلبين جاهزين';
    if (ready >= 3 && ready <= 10) return `استيراد ${ready} طلبات جاهزة`;
    return `استيراد ${ready} طلباً جاهزاً`;
  }
  return `Import ${ready} ready order${ready === 1 ? '' : 's'}`;
}
