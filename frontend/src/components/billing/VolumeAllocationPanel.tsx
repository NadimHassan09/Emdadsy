import type { BillingCapacitySummary, CompanyStorageSummary } from '../../api/billing';
import { formatDecimal } from '../../lib/billing-plan-overview';
import { missingDimensionsText, VOLUME_INFORMATIONAL_NOTE } from '../../lib/storage-volume';
import { tr } from '../../lib/ui-text';

type Props = {
  capacity?: BillingCapacitySummary;
  storage?: CompanyStorageSummary;
  /** Fallback reserved volume when company storage not loaded yet */
  reservedVolume?: string;
  loading?: boolean;
  title?: string;
  description?: string;
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-sunken px-4 py-3">
      <dt className="text-xs font-medium uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="mt-1 text-lg font-semibold text-text-strong">{value}</dd>
    </div>
  );
}

/**
 * Inventory-based storage utilization (product CBM × on-hand qty).
 * Does not use warehouse location/rack/bin dimensions.
 */
export function VolumeAllocationPanel({
  capacity,
  storage,
  reservedVolume,
  loading,
  title = tr('Storage utilization', 'استخدام التخزين'),
  description = tr('Used storage is calculated from current inventory quantity × product volume (CBM). Location dimensions are not used.', 'يُحسب التخزين المستخدم من كمية المخزون الحالية × حجم المنتج (م³). لا تُستخدم أبعاد المواقع.'),
}: Props) {
  if (loading) {
    return <p className="text-sm text-text-muted">{tr('Loading storage utilization…', 'جارٍ تحميل استخدام التخزين…')}</p>;
  }

  const used = storage?.usedStorageCbm ?? capacity?.usedStorageCbm ?? capacity?.allocatedVolumeCbm ?? '0';
  const reserved =
    storage?.reservedStorageCbm ??
    capacity?.reservedStorageCbm ??
    reservedVolume ??
    capacity?.totalWarehouseVolumeCbm ??
    '0';
  const remaining =
    storage?.remainingStorageCbm ?? capacity?.remainingStorageCbm ?? capacity?.remainingAllocatableCbm ?? '0';
  const utilization =
    storage?.storageUsagePercent ?? capacity?.storageUsagePercent ?? 0;
  const missing = storage?.missingDimensionProducts ?? [];

  return (
    <section className="rounded-lg border border-border bg-surface-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold text-text-strong">{title}</h3>
      <p className="mt-1 text-xs text-text-muted">{description}</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={tr('Reserved Storage', 'التخزين المحجوز')} value={`${formatDecimal(reserved, 4)} CBM`} />
        <Stat label={tr('Used Storage', 'التخزين المستخدم')} value={`${formatDecimal(used, 4)} CBM`} />
        <Stat label={tr('Remaining Storage', 'التخزين المتبقي')} value={`${formatDecimal(remaining, 4)} CBM`} />
        <Stat label={tr('Storage Utilization', 'نسبة استخدام التخزين')} value={`${Number(utilization).toFixed(1)}%`} />
      </dl>
      <p className="mt-3 text-xs text-text-muted">{tr(VOLUME_INFORMATIONAL_NOTE, 'يُعرض الحجم للمعلومية فقط ولا تُفرض عليه رسوم. التخزين المستخدم = المخزون الفعلي × حجم المنتج.')}</p>
      {missing.length > 0 ? (
        <div
          role="status"
          className="mt-3 rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
        >
          <p className="font-medium">{missingDimensionsText(missing.length)}</p>
          <ul className="mt-1 list-disc ps-5 text-xs">
            {missing.slice(0, 20).map((p) => (
              <li key={p.productId}>
                <span className="font-mono">{p.sku}</span> {p.name} ({p.quantity} {tr('in stock', 'في المخزون')})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
