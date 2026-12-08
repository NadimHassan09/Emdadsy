import { tr } from '../../lib/ui-text';
import type { ReactNode } from 'react';

import { StatusPill, type Tone } from '@ds5';

import type { Product } from '../../api/products';
import { productUomLabel } from '../../lib/ui-labels/products';
import {
  stockHealthLabel,
  stockHealthProgress,
  stockHealthStatus,
  type StockHealthStatus,
} from '../../lib/stock-health';
import { useWmsTranslation } from '../../lib/ui-i18n';

function stockHealthTone(status: StockHealthStatus): Tone {
  switch (status) {
    case 'healthy':
      return 'success';
    case 'low_stock':
      return 'warning';
    case 'critical':
    case 'out_of_stock':
      return 'danger';
    default:
      return 'neutral';
  }
}

function trackingLabel(
  trackingType: Product['trackingType'],
  expiryTracking: boolean,
  t: ReturnType<typeof useWmsTranslation>['t'],
) {
  const base =
    trackingType === 'lot'
      ? t(['Lot', 'دفعة'])
      : trackingType === 'package'
        ? t(['Package', 'حزمة'])
        : t(['None', 'لا شيء']);
  return expiryTracking
    ? `${base} · ${t(['Expiry tracked', 'تتبع تاريخ الانتهاء'])}`
    : base;
}

function display(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const s = String(v).trim();
  return s.length ? s : '—';
}

function ProductDetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function formatDimensions(
  product: Product,
  t: ReturnType<typeof useWmsTranslation>['t'],
): string {
  const l = display(product.lengthCm);
  const w = display(product.widthCm);
  const h = display(product.heightCm);
  if (l === '—' && w === '—' && h === '—') return '—';
  return `${l} × ${w} × ${h} ${t(['cm', 'سم'])}`;
}

export function ProductDetailsCard({ product }: { product: Product }) {
  const { t, isArabic } = useWmsTranslation();
  const summaryText = product.description?.trim() ?? '';
  const onHand = display(product.totalOnHand);
  const reserved = display(product.totalReserved);
  const stockNum = Number(product.totalOnHand ?? 0);
  const health = stockHealthStatus(stockNum, product.minStockThreshold);
  const percent = stockHealthProgress(stockNum, product.minStockThreshold);

  return (
    <div className="ed-detail-grid">
      <section className="ed-card ed-span-all">
        <div className="ed-card-head">
          <div>
            <h2 className="ed-card-title">{product.name}</h2>
            <p className="ed-card-sub ed-mono">{product.sku}</p>
          </div>
          <div className="ed-card-action">
            <StatusPill tone={product.status === 'suspended' ? 'warning' : undefined} status={product.status}>
              {product.status === 'active'
                ? t(['Active', 'نشط'])
                : product.status === 'suspended'
                  ? t(['Suspended', 'موقوف'])
                  : product.status === 'archived'
                    ? t(['Archived', 'مؤرشف'])
                    : product.status}
            </StatusPill>
            {health ? (
              <StatusPill tone={stockHealthTone(health)}>{stockHealthLabel(health, isArabic)}</StatusPill>
            ) : null}
          </div>
        </div>
        <div className="ed-card-body">
          <h3 className="ed-card-sub" style={{ marginBottom: 'var(--ed-space-4)' }}>
            {t(['Product information', 'معلومات المنتج'])}
          </h3>
          <dl className="ed-facts">
            <ProductDetailField label={t(['Client', 'العميل'])} value={product.company?.name ?? '—'} />
            <ProductDetailField label="SKU" value={<span className="ed-mono">{product.sku}</span>} />
            <ProductDetailField
              label={tr('Barcode', 'الباركود')}
              value={product.barcode ? <span className="ed-mono">{product.barcode}</span> : '—'}
            />
            <ProductDetailField label={t(['Unit of measure', 'وحدة القياس'])} value={productUomLabel(product.uom, t)} />
            <ProductDetailField
              label={t(['Tracking', 'التتبع'])}
              value={trackingLabel(product.trackingType, product.expiryTracking, t)}
            />
            <ProductDetailField
              label={t(['Min stock threshold', 'حد المخزون الأدنى'])}
              value={
                Number(product.minStockThreshold) > 0
                  ? display(product.minStockThreshold)
                  : t(['Not configured', 'غير مُعد'])
              }
            />
            <ProductDetailField
              label={t(['Dimensions (L × W × H)', 'الأبعاد (ط × ع × ار)'])}
              value={formatDimensions(product, t)}
            />
            <ProductDetailField label={t(['Weight (kg)', 'الوزن (كغ)'])} value={display(product.weightKg)} />
          </dl>
        </div>
      </section>

      <section className="ed-card">
        <div className="ed-card-head">
          <h3 className="ed-card-title">{t(['Stock', 'المخزون'])}</h3>
        </div>
        <div className="ed-card-body">
          <dl className="ed-facts">
            <ProductDetailField
              label={t(['On hand / Reserved', 'المتوفر / المحجوز'])}
              value={
                <div className="ed-stack-sm">
                  <span className="ed-num">
                    {onHand} / {reserved}
                  </span>
                  {percent != null ? (
                    <div className="ed-meter" data-tone={stockHealthTone(health)}>
                      <span style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
                    </div>
                  ) : null}
                </div>
              }
            />
            <ProductDetailField
              label={t(['Stock health', 'حالة المخزون'])}
              value={
                health ? <StatusPill tone={stockHealthTone(health)}>{stockHealthLabel(health, isArabic)}</StatusPill> : '—'
              }
            />
          </dl>
        </div>
      </section>

      <section className="ed-card">
        <div className="ed-card-head">
          <h3 className="ed-card-title">{t(['Summary', 'ملخص'])}</h3>
        </div>
        <div className="ed-card-body">
          {summaryText ? (
            <p style={{ margin: 0 }}>{summaryText}</p>
          ) : (
            <p className="ed-card-sub" style={{ margin: 0 }}>
              {t(['No description provided for this product.', 'لا يوجد وصف لهذا المنتج.'])}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
