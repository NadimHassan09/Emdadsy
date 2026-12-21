import { normalizeArabic } from './arabic-text';

/**
 * D-154 (owner 2026-12-21): why a contact or a delivery failed, in EMDAD's own words.
 *
 * A carrier text has three parts: "<step> - <standard reason> - <the courier's own words>". The courier types
 * freely in the last one (production: "سمع بابل وفصل الاتصال", a price agreed with the merchant, a landmark), so
 * removing carrier names is not enough: the client must never learn that an outside carrier exists.
 *
 * This is an ALLOWED LIST. A part of the text must be, word for word, one of the phrases below; the client then
 * gets our sentence, never the carrier's. Anything else gives null and stays with staff. A new carrier phrase
 * therefore shows nothing until it is added here.
 */
export type MovementReasonKey =
  | 'refused'
  | 'not_ordered'
  | 'asked_to_open'
  | 'wrong_number'
  | 'wrong_address'
  | 'address_change'
  | 'not_at_address'
  | 'out_of_coverage'
  | 'no_answer';

type Bilingual = { ar: string; en: string };

/** In the order they win when a text holds more than one. `phrases` are compared after `phraseOf`. */
const REASONS: ReadonlyArray<{ key: MovementReasonKey; phrases: string[] } & Bilingual> = [
  { key: 'refused', ar: 'رفض العميل الاستلام', en: 'the customer refused the delivery', phrases: ['تم الاتصال ورفض الاستلام', 'رفض الاستلام'] },
  { key: 'not_ordered', ar: 'العميل يقول إنه لم يطلب', en: 'the customer says they did not order it', phrases: ['لم يطلب / الطلب ليس له', 'لم يطلب'] },
  { key: 'asked_to_open', ar: 'ألغي التسليم لأن العميل طلب فتح الشحنة', en: 'the delivery was stopped because the customer asked to open the parcel', phrases: ['الغاء التسليم بسبب طلب فتح الشحنة'] },
  { key: 'wrong_number', ar: 'رقم العميل غير صحيح', en: "the customer's number is not correct", phrases: ['تم الاتصال والرقم خطأ', 'الرقم خطأ'] },
  { key: 'wrong_address', ar: 'العنوان غير صحيح', en: 'the address is not correct', phrases: ['العنوان خاطئ / تعديل العنوان', 'العنوان خاطئ'] },
  { key: 'address_change', ar: 'طلب العميل تغيير العنوان', en: 'the customer asked to change the address', phrases: ['طلب المستلم تغيير العنوان'] },
  { key: 'not_at_address', ar: 'العميل غير موجود في العنوان', en: 'the customer was not at the address', phrases: ['تم الاتصال . المستلم غير موجود بالعنوان', 'المستلم غير موجود بالعنوان', 'المستلم غير موجود في العنوان'] },
  { key: 'out_of_coverage', ar: 'رقم العميل خارج التغطية', en: "the customer's number is out of coverage", phrases: ['تم الاتصال . الرقم خارج التغطية', 'الرقم خارج التغطية'] },
  { key: 'no_answer', ar: 'تم الاتصال بالعميل ولم يرد', en: 'the customer was called and did not answer', phrases: ['تم الاتصال ولم يتم الرد', 'لم يتم الرد'] },
];

/** "Pick up at the centre": a centre is the carrier's branch, so the client reads our own step name. */
const PICKUP: Bilingual = { ar: 'سيستلم العميل من نقطة التسليم', en: 'The customer will collect it from the delivery point' };
const PICKUP_PHRASES = ['استلام مركز', 'استلام من المركز', 'سيستلم من المركز', 'مركز', 'استلام مكتب', 'طلب التحويل للمركز', 'وطلب التحويل للمركز'];

const DAYS: ReadonlyArray<Bilingual> = [
  { ar: 'السبت', en: 'Saturday' },
  { ar: 'الأحد', en: 'Sunday' },
  { ar: 'الإثنين', en: 'Monday' },
  { ar: 'الثلاثاء', en: 'Tuesday' },
  { ar: 'الأربعاء', en: 'Wednesday' },
  { ar: 'الخميس', en: 'Thursday' },
  { ar: 'الجمعة', en: 'Friday' },
];

/** One part of a text, ready to compare: spelling forms, punctuation, digits and spaces made equal. */
function phraseOf(text: string): string {
  return normalizeArabic(text)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[.،,/:;!؟?*()"'\u200e\u200f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const REASON_BY_PHRASE = new Map(REASONS.flatMap((r) => r.phrases.map((p) => [phraseOf(p), r] as const)));
const PICKUP_SET = new Set(PICKUP_PHRASES.map(phraseOf));
const DAY_BY_PHRASE = new Map(DAYS.map((d) => [phraseOf(d.ar), d] as const));

/** The parts of a carrier text around " - " (a dash inside a word or a number does not split). */
const partsOf = (text: string | null | undefined) =>
  (text ?? '').split(/\s+[-–—]\s*|\s*[-–—]\s+/).map(phraseOf).filter(Boolean);

function findReason(parts: readonly string[]) {
  let best: (typeof REASONS)[number] | null = null;
  for (const part of parts) {
    const found = REASON_BY_PHRASE.get(part);
    if (found && (!best || REASONS.indexOf(found) < REASONS.indexOf(best))) best = found;
  }
  return best;
}

/** The standard reason a carrier text gives, or null. Used for the title of a contact step too. */
export function movementReasonKey(...texts: Array<string | null | undefined>): MovementReasonKey | null {
  return findReason(texts.flatMap(partsOf))?.key ?? null;
}

/** An agreed time that is certain: "بين 10 و 2", "2 لل 4", a day, the morning. "10-12" may be a date: left out. */
function agreedTime(part: string): Bilingual | null {
  const day = [...DAY_BY_PHRASE].find(([p]) => part === p || part.startsWith(`${p} `));
  const rest = day ? part.slice(day[0].length).trim() : part;
  const range = rest.match(/^(?:بين\s*)?(?:الساعه\s*)?(\d{1,2})\s*(?:و|لل|ل|الي)\s*(?:الساعه\s*)?(\d{1,2})$/);
  let time: Bilingual | null = null;
  if (range) {
    const [from, to] = [Number(range[1]), Number(range[2])];
    if (from < 1 || to < 1 || from > 12 || to > 12) return null;
    time = { ar: `بين ${from} و${to}`, en: `between ${from} and ${to}` };
  } else if (rest === 'الصبح') {
    time = { ar: 'صباحاً', en: 'in the morning' };
  } else if (rest) {
    return null;
  }
  if (!day && !time) return null;
  return {
    ar: `الموعد المتفق عليه: ${[day?.[1].ar, time?.ar].filter(Boolean).join(' ')}`,
    en: `Agreed time: ${[day?.[1].en, time?.en].filter(Boolean).join(' ')}`,
  };
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Steps that can carry a reason: a failed delivery and the contacts with the customer. */
const FAILED_STEP = 'generic_delivery_failed';
const NO_ANSWER_STEP = 'contacted_no_answer';
const AGREED_STEP = 'babel_delivery_contact';
const POSTPONED_STEP = 'delivery_postponed';
const STEPS_WITH_A_REASON: ReadonlySet<string> = new Set([FAILED_STEP, NO_ANSWER_STEP, AGREED_STEP, POSTPONED_STEP]);

/**
 * The line under a step in the client portal, or null. Built only from the sentences in this file (and hours
 * from 1 to 12): no word of the carrier's text is ever copied.
 */
export function clientMovementReason(event: {
  labelKey?: string | null;
  text?: string | null;
  notes?: string | null;
}): Bilingual | null {
  const step = event.labelKey ?? '';
  if (!STEPS_WITH_A_REASON.has(step)) return null;
  const parts = [...partsOf(event.text), ...partsOf(event.notes)];
  const reason = findReason(parts);
  const visited = parts.some((p) => p.includes('بعد الذهاب الي العنوان'));
  // "Agreed to postpone" never stands above "refused" or "no answer".
  if (reason && step === POSTPONED_STEP) return null;
  if (reason) {
    if (visited) return { ar: `ذهب المندوب إلى العنوان، و${reason.ar}`, en: `The courier went to the address: ${reason.en}` };
    // "Contacted the customer, no answer" already says it.
    if (step === NO_ANSWER_STEP && reason.key === 'no_answer') return null;
    return { ar: reason.ar, en: capital(reason.en) };
  }
  if (parts.some((p) => PICKUP_SET.has(p))) return PICKUP;
  if (step === AGREED_STEP || step === POSTPONED_STEP) {
    for (const part of parts) {
      const time = agreedTime(part);
      if (time) return time;
    }
  }
  return null;
}
