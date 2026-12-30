import type { RateSource } from '../api/money';
import type { LocalizedMessage } from './ui-i18n';

/** 138.5 is written "138.50", 145 is written "145": the way people say a rate. */
export function rateText(newSypPerUsd: string | number): string {
  const n = Number(newSypPerUsd);
  return n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 4 });
}

/** The same rule as the server: Western digits, at most 4 decimals, 20 to 2,000 new lira for one dollar. */
export function isRateTyped(text: string): boolean {
  const typed = text.trim();
  return /^\d{1,4}(\.\d{1,4})?$/.test(typed) && Number(typed) >= 20 && Number(typed) <= 2_000;
}

export const RATE_RANGE_TEXT: LocalizedMessage = ['Between 20 and 2,000 SYP for one dollar', 'بين 20 و \u20662,000 SYP\u2069 لكل دولار'];

/** Where the global rate comes from. */
export function rateSourceText(rate: { source: RateSource; sourceName: string | null }): LocalizedMessage {
  if (rate.source === 'manual') return ['Typed by hand', 'أُدخل يدويًا'];
  if (rate.source === 'cbs_bulletin') return ['Central Bank of Syria', 'مصرف سورية المركزي'];
  return rate.sourceName ?? ['Own API', 'مصدر مضاف'];
}

/** Why a rate could not be read, by the reason the server gives (`RATE_API_…` in an answer, bare in the settings). */
const API_REASON: Record<string, LocalizedMessage> = {
  address_refused: ['This address cannot be used. It must be a public address that starts with https://.', 'لا يمكن استخدام هذا العنوان. يجب أن يكون عنوانًا عامًا يبدأ بـ https://.'],
  redirect_refused: ['The service sends to another address. Enter its final address.', 'تحوّل الخدمة إلى عنوان آخر. أدخل عنوانها النهائي.'],
  unreachable: ['The service does not answer.', 'الخدمة لا تستجيب.'],
  timeout: ['The service took more than 15 seconds to answer.', 'استغرقت الخدمة أكثر من 15 ثانية للرد.'],
  too_big: ['The answer is too big to be a rate.', 'الرد أكبر من أن يكون سعر صرف.'],
  key_refused: ['The service refused the key.', 'رفضت الخدمة المفتاح.'],
  service_error: ['The service answered with an error.', 'ردّت الخدمة بخطأ.'],
  not_json: ['The answer is not JSON, so no number can be read from it.', 'الرد ليس بصيغة JSON، فلا يمكن قراءة رقم منه.'],
  no_value: ['There is no number at this place in the answer.', 'لا يوجد رقم في هذا المكان من الرد.'],
  not_a_number: ['At this place there is a text, not a number.', 'يوجد نص في هذا المكان وليس رقمًا.'],
  out_of_range: ['The number is not a rate between 20 and 2,000 SYP for one dollar.', 'الرقم ليس سعرًا بين 20 و \u20662,000 SYP\u2069 لكل دولار.'],
  old_lira: ['This service still counts in old lira.', 'هذه الخدمة ما زالت تحسب بالليرة القديمة.'],
  page_changed: ['The Central Bank page looks different, so its rate was not read.', 'تغيّر شكل صفحة المصرف المركزي، لذلك لم يُقرأ السعر.'],
};

export function apiReasonText(code: string | null | undefined): LocalizedMessage | null {
  if (!code) return null;
  return API_REASON[code.replace(/^RATE_API_/, '').toLowerCase()] ?? null;
}
