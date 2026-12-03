import type { BillingCapacitySummary, CompanyStorageSummary } from '../../api/billing';
import { formatDecimal } from '../../lib/billing-plan-overview';
import { missingDimensionsText, VOLUME_INFORMATIONAL_NOTE } from '../../lib/storage-volume';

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
  title = 'Storage utilization',
  description = 'Used storage is calculated from current inventory quantity × product volume (CBM). Location dimensions are not used.',
}: Props) {
  if (loading) {
    return <p className="text-sm text-text-muted">Loading storage utilization…</p>;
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
        <Stat label="Reserved Storage" value={`${formatDecimal(reserved, 4)} CBM`} />
        <Stat label="Used Storage" value={`${formatDecimal(used, 4)} CBM`} />
        <Stat label="Remaining Storage" value={`${formatDecimal(remaining, 4)} CBM`} />
        <Stat label="Storage Utilization" value={`${Number(utilization).toFixed(1)}%`} />
      </dl>
      <p className="mt-3 text-xs text-text-muted">{VOLUME_INFORMATIONAL_NOTE}</p>
      {missing.length > 0 ? (
        <div
          role="status"
          className="mt-3 rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg"
        >
          <p className="font-medium">{missingDimensionsText(missing.length)}</p>
          <ul className="mt-1 list-disc ps-5 text-xs">
            {missing.slice(0, 20).map((p) => (
              <li key={p.productId}>
                <span className="font-mono">{p.sku}</span> {p.name} ({p.quantity} in stock)
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
