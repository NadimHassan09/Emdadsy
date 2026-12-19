/**
 * Owner request (2026-12-07): nested group-by on the admin OMS orders list (client → city → …). The
 * server sorts the whole filtered list by the chosen levels, so a group is never split across pages,
 * and the export follows the same levels. The labels are the ones the page shows (OmsOrdersListPage
 * `omsGroupLabel`; status = the page's main status, `orderMainStatus`): the same key always lands in
 * the same group on the screen and in the file.
 */
export const OMS_GROUP_KEYS = ['city', 'client', 'product', 'carrier', 'status', 'batch'] as const;
export type OmsGroupKey = (typeof OMS_GROUP_KEYS)[number];

/** Most orders grouped across pages; above this the page groups only its own rows (and says so). */
export const OMS_GROUP_SORT_MAX = 5000;

export type OmsBatchLabelSource = { batchNumber: string; name?: string | null };

/** "BATCH-1012 · Morning shift"; the number alone when the batch has no name (the name is optional). */
export function omsBatchLabel(batch: OmsBatchLabelSource): string {
  const name = batch.name?.trim();
  return name ? `${batch.batchNumber} · ${name}` : batch.batchNumber;
}

/** The fields of a serialized list item the labels read. */
export type OmsGroupSource = {
  status: string;
  city?: string | null;
  company?: { name?: string | null } | null;
  contents?: Array<{ name?: string | null; sku?: string | null }>;
  shippingCarrierName?: string | null;
  carrier?: string | null;
  /** Owner 2026-12-19: the batches of the order (staff only). The list groups one row per batch, so it passes one. */
  batches?: readonly OmsBatchLabelSource[];
  trackingNumber?: string | null;
  linkedOutboundOrder?: { status?: string | null; trackingNumber?: string | null; hasCarrierShipment?: boolean } | null;
};

/** "client,city" or ["client","city"] → unique valid keys, in order (at most one of each). */
export function parseOmsGroupBy(value: unknown): OmsGroupKey[] {
  const parts = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [])
    .map((v) => String(v).trim())
    .filter((v): v is OmsGroupKey => (OMS_GROUP_KEYS as readonly string[]).includes(v));
  return [...new Set(parts)];
}

// Same buckets as the admin page (frontend/src/lib/oms-commercial-status.ts, oms-operational-stage.ts).
const DISPLAY = new Set([
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
  'processing',
  'ready_to_ship',
  'shipped',
  'delivered',
  'cancelled',
  'return_pending_receipt',
  'returned',
]);
const LEGACY_TO_DISPLAY: Record<string, string> = {
  pending_approval: 'confirmed_waiting_for_admin_approval',
  pending: 'processing',
  approved: 'processing',
  confirmed: 'processing',
  allocated: 'processing',
  picking: 'processing',
  packing: 'processing',
  out_for_delivery: 'shipped',
  failed_delivery: 'shipped',
  completed: 'delivered',
  rejected: 'cancelled',
  draft: 'legacy',
};
const PICKING_OUTBOUND = new Set(['picking', 'draft', 'allocated', 'pending_approval', 'confirmed', 'pending_stock']);
const SHIPPING_OUTBOUND = new Set(['waiting_for_shipping_method', 'waiting_for_shipping_details', 'ready_to_ship']);

function displayStatus(status: string): string {
  const s = status.trim().toLowerCase();
  if (DISPLAY.has(s)) return s;
  return LEGACY_TO_DISPLAY[s] ?? 'legacy';
}

/** The page's main status: picking/packing → processing; shipping details/confirmation → ready to ship. */
export function omsMainStatus(o: OmsGroupSource): string {
  const outbound = o.linkedOutboundOrder?.status ?? null;
  if (outbound && SHIPPING_OUTBOUND.has(outbound)) return 'ready_to_ship';
  if (outbound && (PICKING_OUTBOUND.has(outbound) || outbound === 'packing')) return 'processing';
  return displayStatus(o.status);
}

export function omsGroupLabel(o: OmsGroupSource, key: OmsGroupKey): string {
  switch (key) {
    case 'city':
      return o.city?.trim() || '—';
    case 'client':
      return o.company?.name?.trim() || '—';
    case 'product':
      return o.contents?.[0]?.name?.trim() || o.contents?.[0]?.sku?.trim() || '—';
    case 'carrier':
      return (o.shippingCarrierName || o.carrier || '').trim() || '—';
    case 'status':
      return omsMainStatus(o).replace(/_/g, ' ');
    case 'batch':
      return o.batches?.map(omsBatchLabel).join(', ') || '—';
  }
}

/** Stable sort by the group levels ("—" last in each level); rows keep their order inside a group. */
export function sortByOmsGroups<T>(rows: T[], keys: OmsGroupKey[], source: (row: T) => OmsGroupSource): T[] {
  if (keys.length === 0) return rows;
  const labelled = rows.map((row, i) => ({ row, i, labels: keys.map((k) => omsGroupLabel(source(row), k)) }));
  labelled.sort((a, b) => {
    for (let l = 0; l < keys.length; l++) {
      const x = a.labels[l];
      const y = b.labels[l];
      if (x === y) continue;
      if (x === '—') return 1;
      if (y === '—') return -1;
      return x.localeCompare(y);
    }
    return a.i - b.i;
  });
  return labelled.map((r) => r.row);
}
