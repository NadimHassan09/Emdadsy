import {
  clientOmsCommercialStatusBadgeKey,
  clientOmsCommercialStatusLabel,
} from './client-oms-commercial-status';

/** M2-02a: text for the "Contents" and "Latest movement" columns of the client Orders table. */

export type ClientOrderContentsLine = {
  sku: string | null;
  name: string | null;
  quantity: string | number | null;
};

export type ClientLatestMovement =
  | {
      source: 'carrier';
      text: string | null;
      textEn?: string | null;
      reasonAr?: string | null;
      reasonEn?: string | null;
      code: string | null;
      at: string | null;
    }
  | { source: 'status'; status: string; at: string | null };

const clean = (v: string | null | undefined) => (v ?? '').trim();

function fmtQty(q: string | number | null): string {
  const n = Number(q);
  return Number.isFinite(n) ? String(Number(n.toFixed(4))) : clean(String(q ?? ''));
}

export function contentsText(
  contents: readonly ClientOrderContentsLine[] | null | undefined,
  isArabic: boolean,
): string {
  if (!contents?.length) return '—';
  const deleted = isArabic ? 'منتج محذوف' : 'Deleted product';
  return contents
    .map((c) => `${clean(c.name) || clean(c.sku) || deleted} × ${fmtQty(c.quantity)}`)
    .join(isArabic ? '، ' : ', ');
}

/** Carrier tracking codes (shipping NormalizedTrackingStatus), never shown raw. */
const CARRIER_CODE_LABELS: Record<string, { en: string; ar: string }> = {
  in_transit: { en: 'In transit', ar: 'قيد النقل' },
  out_for_delivery: { en: 'Out for delivery', ar: 'خارج للتسليم' },
  delivered: { en: 'Delivered', ar: 'تم التسليم' },
  delivery_failed: { en: 'Delivery failed', ar: 'فشل التسليم' },
  return_created: { en: 'Return created', ar: 'تم إنشاء مرتجع' },
  returning_to_sender: { en: 'Returning to sender', ar: 'قيد الإعادة إلى المرسل' },
  returned_to_sender: { en: 'Returned to sender', ar: 'أعيد إلى المرسل' },
  returned: { en: 'Returned', ar: 'تم الإرجاع' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
};

export function latestMovementText(m: ClientLatestMovement | null | undefined, isArabic: boolean): string {
  if (!m) return '—';
  if (m.source === 'status') return clientOmsCommercialStatusLabel(m.status, isArabic);
  // D-154: the EMDAD step in the portal language, with the reason of a failed contact or delivery.
  const step = clean(isArabic ? m.text : m.textEn) || clean(m.text);
  const reason = clean(isArabic ? m.reasonAr : m.reasonEn);
  if (step) return reason ? `${step}: ${reason}` : step;
  const label = m.code ? CARRIER_CODE_LABELS[m.code] : undefined;
  if (label) return isArabic ? label.ar : label.en;
  return isArabic ? 'تحديث من الشحن' : 'Shipping update';
}

export function latestMovementTime(m: ClientLatestMovement | null | undefined, isArabic: boolean): string {
  if (!m?.at) return '';
  const d = new Date(m.at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(isArabic ? 'ar-SY' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** C4: first product + "+N more", so a row reads at a glance; `full` goes in the hover title. */
export function contentsSummary(
  contents: readonly ClientOrderContentsLine[] | null | undefined,
  isArabic: boolean,
): { first: string; firstQty: string | null; more: number; full: string } {
  if (!contents?.length) return { first: '—', firstQty: null, more: 0, full: '—' };
  const deleted = isArabic ? 'منتج محذوف' : 'Deleted product';
  const head = contents[0];
  return {
    first: clean(head.name) || clean(head.sku) || deleted,
    firstQty: fmtQty(head.quantity),
    more: contents.length - 1,
    full: contentsText(contents, isArabic),
  };
}

/** Carrier code → the Status badge's own key, so the dot means what the badge colours mean. */
const CARRIER_CODE_BADGE: Record<string, string> = {
  in_transit: 'shipped',
  out_for_delivery: 'out for delivery',
  delivered: 'delivered',
  // M1-01 (D-127): a failed attempt is a movement, not a status; the order is still Out for delivery.
  delivery_failed: 'out for delivery',
  return_created: 'return pending receipt',
  returning_to_sender: 'return pending receipt',
  returned_to_sender: 'returned',
  returned: 'returned',
  cancelled: 'cancelled',
};

export function latestMovementTone(m: ClientLatestMovement | null | undefined): string {
  if (!m) return 'draft';
  if (m.source === 'status') return clientOmsCommercialStatusBadgeKey(m.status);
  return (m.code && CARRIER_CODE_BADGE[m.code]) || 'shipped';
}

const RELATIVE_STEPS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['minute', 60],
  ['hour', 60],
  ['day', 24],
];

/** "3 hours ago" / "منذ ٣ ساعات" within a week; after that a short date. Empty when unknown. */
export function latestMovementRelative(
  m: ClientLatestMovement | null | undefined,
  isArabic: boolean,
  now: number = Date.now(),
): string {
  if (!m?.at) return '';
  const t = new Date(m.at).getTime();
  if (Number.isNaN(t)) return '';
  const locale = isArabic ? 'ar-SY' : 'en-GB';
  const seconds = Math.round((t - now) / 1000);
  if (Math.abs(seconds) >= 7 * 24 * 3600) {
    return new Date(t).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return rtf.format(0, 'second');
  let value = seconds / 60;
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  for (const [u, size] of RELATIVE_STEPS.slice(1)) {
    if (Math.abs(value) < size) break;
    value /= size;
    unit = u;
  }
  return rtf.format(Math.round(value), unit);
}
