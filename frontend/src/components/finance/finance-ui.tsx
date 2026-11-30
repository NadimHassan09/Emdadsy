import { Badge, Card } from '@ds';

import type { SettlementStatus } from '../../api/settlements';
import { settlementLabel, type SettlementLabelKey } from '../../lib/settlement-view';

export function isArabicUi(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl')
  );
}

/** Label helper bound to the current UI language. */
export function useFinanceLabels() {
  const ar = isArabicUi();
  return {
    isArabic: ar,
    L: (key: SettlementLabelKey) => settlementLabel(key, ar),
    t: (en: string, arText: string) => (ar ? arText : en),
  };
}

/** USD with two decimals; an empty value shows a dash, never $0. */
export function usd(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const STATUS_TONE: Record<SettlementStatus, 'neutral' | 'info' | 'success' | 'danger'> = {
  draft: 'neutral',
  issued: 'info',
  settled: 'success',
  cancelled: 'danger',
};

export function SettlementStatusBadge({ status }: { status: SettlementStatus }) {
  const { L } = useFinanceLabels();
  return <Badge tone={STATUS_TONE[status]}>{L(status)}</Badge>;
}

export function KpiCard({
  title,
  value,
  sub,
  tone = 'default',
}: {
  title: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  const toneClass = {
    default: 'text-text-strong',
    success: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-amber-600 dark:text-amber-400',
    danger: 'text-red-600 dark:text-red-400',
  }[tone];
  return (
    <Card padding="md" className="flex flex-col justify-between">
      <p className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{title}</p>
      <p className={`mt-2 text-2xl font-bold tabular-nums ${toneClass}`}>{value}</p>
      {sub ? <p className="mt-2 text-xs text-text-muted">{sub}</p> : null}
    </Card>
  );
}

/** Plain-language text for a "needs attention" reason code. */
export function attentionReasonText(reason: string, ar: boolean): string {
  const map: Record<string, [string, string]> = {
    cancelled_with_open_cod: ['Cancelled, but its COD is still open', 'ملغى ولكن مبلغ الدفع عند الاستلام ما زال مفتوحاً'],
    cancelled_after_dispatch: ['Cancelled after it left the warehouse', 'أُلغي بعد خروجه من المستودع'],
    paid_out_outside_settlement: ['COD marked paid out without a settlement', 'تم تعليم المبلغ كمدفوع بدون تسوية'],
    delivered_with_returned_cod: ['Delivered, but its COD is marked returned', 'تم التسليم لكن المبلغ معلّم كمرتجع'],
    cod_record_missing: ['Delivered COD order without a COD record', 'طلب دفع عند الاستلام مُسلَّم بدون سجل مبلغ'],
    returned_with_collected_cod: ['Returned, but its COD is marked collected', 'مرتجع لكن المبلغ معلّم كمحصَّل'],
    cod_amount_not_in_usd: ['COD in Syrian pounds without a USD value', 'مبلغ بالليرة السورية بدون قيمة بالدولار'],
  };
  const key = reason.replace(/^after_settlement_/, '');
  const pair = map[key];
  const text = pair ? (ar ? pair[1] : pair[0]) : key.replace(/_/g, ' ');
  return reason.startsWith('after_settlement_') ? `${text} ${ar ? '(بعد التسوية)' : '(after settlement)'}` : text;
}
