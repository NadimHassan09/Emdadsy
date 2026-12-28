import type { OrderIntakeChannel, OrderIntakeOutcome, OrderIntakeTransport } from '../api/order-intake-logs';

export const CHANNEL_LABELS: Record<OrderIntakeChannel, { en: string; ar: string }> = {
  api: { en: 'API', ar: 'واجهة API' },
  client_form: { en: 'Client form', ar: 'نموذج العميل' },
  client_import: { en: 'Client import', ar: 'استيراد العميل' },
  admin_form: { en: 'Admin form', ar: 'نموذج الإدارة' },
  admin_import: { en: 'Admin import', ar: 'استيراد الإدارة' },
};

export const OUTCOME_LABELS: Record<OrderIntakeOutcome, { en: string; ar: string }> = {
  created: { en: 'Created', ar: 'تم الإنشاء' },
  duplicate: { en: 'Duplicate', ar: 'مكرر' },
  refused: { en: 'Refused', ar: 'مرفوض' },
  failed: { en: 'Failed', ar: 'فشل' },
  aborted: { en: 'Aborted', ar: 'أُلغي' },
};

export type OutcomeTone = 'success' | 'neutral' | 'warning' | 'danger';

export const OUTCOME_TONES: Record<OrderIntakeOutcome, OutcomeTone> = {
  created: 'success',
  duplicate: 'neutral',
  refused: 'warning',
  failed: 'danger',
  aborted: 'warning',
};

export function channelLabel(channel: string, isArabic = false): string {
  const l = CHANNEL_LABELS[channel as OrderIntakeChannel];
  return l ? (isArabic ? l.ar : l.en) : channel;
}

export function outcomeLabel(outcome: string, isArabic = false): string {
  const l = OUTCOME_LABELS[outcome as OrderIntakeOutcome];
  return l ? (isArabic ? l.ar : l.en) : outcome;
}

export function outcomeTone(outcome: string): OutcomeTone {
  return OUTCOME_TONES[outcome as OrderIntakeOutcome] ?? 'neutral';
}

/** D-167: the currency as it was sent, so nobody has to guess later what an amount meant. */
export function sentCurrencyLabel(currency: string | null | undefined, isArabic = false): string | null {
  if (!currency) return null;
  return currency === 'none' ? (isArabic ? 'بلا عملة' : 'no currency') : currency;
}

/** True when the Content-Length header and the bytes actually received are both known and differ. */
export function hasLengthMismatch(contentLengthHeader: number | null, bytesReceived: number | null): boolean {
  if (contentLengthHeader == null || bytesReceived == null) return false;
  return contentLengthHeader !== bytesReceived;
}

/** Pretty-prints a string if it is valid JSON, otherwise returns it unchanged. */
export function prettyJsonString(raw: string | null | undefined): string {
  if (raw == null) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function prettyJson(value: unknown): string {
  if (value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}

export function formatValue(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return JSON.stringify(value);
  return prettyJson(value);
}

/** Plain-words transport warnings. */
export function transportWarnings(
  transport: OrderIntakeTransport | null,
  isArabic = false,
): string[] {
  if (!transport) return [];
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const out: string[] = [];
  if (transport.clientClosedBeforeResponse || transport.aborted) {
    out.push(t('The client closed the connection before our answer', 'أغلق العميل الاتصال قبل وصول ردنا'));
  }
  if (transport.lengthMismatch) {
    out.push(
      t(
        `Body shorter than its Content-Length (possible lost data): expected ${transport.lengthMismatch.expected} bytes, received ${transport.lengthMismatch.received}`,
        `الجسم أقصر من Content-Length (احتمال فقدان بيانات): المتوقع ${transport.lengthMismatch.expected} بايت، المستلم ${transport.lengthMismatch.received}`,
      ),
    );
  }
  if (transport.bodyParserError) {
    out.push(
      t(
        `Body parser error: ${transport.bodyParserError.type} — ${transport.bodyParserError.message}`,
        `خطأ في قراءة الجسم: ${transport.bodyParserError.type} — ${transport.bodyParserError.message}`,
      ),
    );
  }
  return out;
}

export function formatReceivedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
