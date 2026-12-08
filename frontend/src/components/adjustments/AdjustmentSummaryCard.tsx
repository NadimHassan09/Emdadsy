import type { ReactNode } from 'react';

import { StatusPill } from '@ds5';

import { ADJUSTMENT_REASON_PENDING, type StockAdjustment } from '../../api/adjustments';
import { isArabicUi } from '../../lib/ui-text';

export function adjustmentStatusLabel(status: StockAdjustment['status'], isArabic: boolean): string {
  switch (status) {
    case 'draft':
      return isArabic ? 'مسودة' : 'Draft';
    case 'approved':
      return isArabic ? 'معتمد' : 'Approved';
    case 'cancelled':
      return isArabic ? 'ملغي' : 'Cancelled';
    default:
      return String(status);
  }
}

export function AdjustmentDetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function AdjustmentSummaryCard({
  adjustment,
  t,
  isArabic = isArabicUi(),
}: {
  adjustment: StockAdjustment;
  t: (en: string, ar: string) => string;
  isArabic?: boolean;
}) {
  const lines = adjustment.lines ?? [];
  const skuSummary =
    lines.length === 0
      ? '—'
      : lines.length === 1
        ? lines[0]!.product.sku
        : `${lines[0]!.product.sku} +${lines.length - 1}`;

  return (
    <section className="ed-card">
      <div className="ed-card-head">
        <h2 className="ed-card-title">{t('Adjustment information', 'معلومات التعديل')}</h2>
      </div>
      <div className="ed-card-body">
        <dl className="ed-facts">
          <AdjustmentDetailField label={t('Movement type', 'نوع الحركة')} value={t('Adjustments', 'تعديلات')} />
          <AdjustmentDetailField
            label={t('Product SKU', 'رمز الصنف')}
            value={<span className="ed-mono">{skuSummary}</span>}
          />
          <AdjustmentDetailField
            label={t('Adjustment ID', 'معرف التعديل')}
            value={<span className="ed-mono">{adjustment.id}</span>}
          />
          <AdjustmentDetailField label={t('Client', 'العميل')} value={adjustment.company?.name ?? '—'} />
          <AdjustmentDetailField
            label={t('Status', 'الحالة')}
            value={<StatusPill status={adjustment.status}>{adjustmentStatusLabel(adjustment.status, isArabic)}</StatusPill>}
          />
          <AdjustmentDetailField
            label={t('Reason', 'السبب')}
            value={
              adjustment.reason === ADJUSTMENT_REASON_PENDING ? (
                <span className="ed-cell-sub" style={{ fontStyle: 'italic' }}>
                  {t('(pending)', '(قيد الانتظار)')}
                </span>
              ) : (
                adjustment.reason
              )
            }
          />
          {adjustment.warehouse ? (
            <AdjustmentDetailField
              label={t('Warehouse', 'المستودع')}
              value={`${adjustment.warehouse.code} — ${adjustment.warehouse.name}`}
            />
          ) : null}
        </dl>
      </div>
    </section>
  );
}
