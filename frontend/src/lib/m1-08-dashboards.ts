import type { OpenOrdersChartSide } from '../api/dashboard';
import type { OmsOrdersListFilters } from './oms-orders-list-filters';

export type OmsOrderDateMode = 'created' | 'closed';

const WAITING = new Set([
  'draft',
  'waiting_for_confirmation',
  'confirmed_waiting_for_admin_approval',
  'pending_approval',
]);
const PENDING_FULFILLMENT = new Set([
  'pending',
  'approved',
  'confirmed',
  'processing',
  'allocated',
  'picking',
  'packing',
  'ready_to_ship',
]);
// M1-01 (D-127): legacy 'shipped' / 'failed_delivery' rows count as Out for delivery.
const OUT_FOR_DELIVERY = new Set(['shipped', 'out_for_delivery', 'failed_delivery']);
const DELIVERED = new Set(['delivered', 'completed']);
const RETURNED = new Set(['returned', 'return_pending_receipt']);
const CANCELLED_OR_FAILED = new Set(['cancelled', 'rejected']);

export type OmsOrderBucketSummary = {
  total: number;
  waiting: number;
  pending: number;
  out: number;
  delivered: number;
  returned: number;
  cancelled: number;
};

/** Partition all OMS status rows into the 6 mutually exclusive Order Summary buckets. */
export function summarizeOmsOrderBuckets(
  rows: Array<{ status: string; count: number }> | undefined,
  explicitTotal?: number,
): OmsOrderBucketSummary {
  let waiting = 0;
  let pending = 0;
  let out = 0;
  let delivered = 0;
  let returned = 0;
  let cancelled = 0;

  for (const row of rows ?? []) {
    const n = Number(row.count) || 0;
    if (WAITING.has(row.status)) waiting += n;
    else if (PENDING_FULFILLMENT.has(row.status)) pending += n;
    else if (OUT_FOR_DELIVERY.has(row.status)) out += n;
    else if (DELIVERED.has(row.status)) delivered += n;
    else if (RETURNED.has(row.status)) returned += n;
    else if (CANCELLED_OR_FAILED.has(row.status)) cancelled += n;
  }

  const bucketSum = waiting + pending + out + delivered + returned + cancelled;
  const total = typeof explicitTotal === 'number' && Number.isFinite(explicitTotal)
    ? explicitTotal
    : bucketSum;

  return { total, waiting, pending, out, delivered, returned, cancelled };
}

/** Build a deep link to /orders/oms preserving status, dateMode, date range, and companyId. */
export function buildOmsOrdersDrilldownUrl(params: {
  status?: string;
  dateMode?: OmsOrderDateMode;
  createdFrom?: string;
  createdTo?: string;
  companyId?: string;
  /** M1-01 (D-127): open Out for delivery with the "With a failed attempt" sub-filter on. */
  failedAttempt?: boolean;
  /** Owner 2026-12-13: open the list with "Waiting for measurements only" on. */
  needsMeasuring?: boolean;
}): string {
  const sp = new URLSearchParams();
  if (params.status?.trim()) sp.set('status', params.status.trim());
  if (params.dateMode === 'created' || params.dateMode === 'closed') {
    sp.set('dateMode', params.dateMode);
  }
  if (params.createdFrom?.trim()) sp.set('createdFrom', params.createdFrom.trim());
  if (params.createdTo?.trim()) sp.set('createdTo', params.createdTo.trim());
  if (params.companyId?.trim()) sp.set('companyId', params.companyId.trim());
  if (params.failedAttempt) sp.set('failedAttempt', 'true');
  if (params.needsMeasuring) sp.set('needsMeasuring', 'true');
  const qs = sp.toString();
  return qs ? `/orders/oms?${qs}` : '/orders/oms';
}

/** The "Out for delivery - with a failed attempt" tile: its count and the list link with the sub-filter on. */
export function buildOutForDeliveryFailedAttemptTile(
  oms: { outForDeliveryFailedAttempt?: number } | undefined,
  companyId?: string,
): { value: number; to: string } {
  return {
    value: Number(oms?.outForDeliveryFailedAttempt) || 0,
    to: buildOmsOrdersDrilldownUrl({ status: 'shipped', failedAttempt: true, companyId }),
  };
}

/** Parse supported drilldown query params from /orders/oms URL. */
export function parseOmsOrdersSearchParams(
  search: URLSearchParams,
): Partial<OmsOrdersListFilters> {
  const patch: Partial<OmsOrdersListFilters> = {};
  const status = search.get('status')?.trim();
  if (status) patch.status = status;

  const dateMode = search.get('dateMode')?.trim();
  if (dateMode === 'created' || dateMode === 'closed') {
    patch.dateMode = dateMode;
  }

  const createdFrom = (search.get('createdFrom') ?? search.get('dateFrom'))?.trim();
  if (createdFrom && /^\d{4}-\d{2}-\d{2}$/.test(createdFrom)) {
    patch.createdFrom = createdFrom;
  }

  const createdTo = (search.get('createdTo') ?? search.get('dateTo'))?.trim();
  if (createdTo && /^\d{4}-\d{2}-\d{2}$/.test(createdTo)) {
    patch.createdTo = createdTo;
  }

  const companyId = search.get('companyId')?.trim();
  if (companyId) patch.companyId = companyId;

  // Dashboard carrier performance: `provider:<CODE>` or `sila:<courierId>`.
  const carrier = search.get('carrier')?.trim();
  if (carrier) patch.carrier = carrier;

  // M1-01 (D-127): the "With a failed attempt" sub-filter of Out for delivery.
  if (search.get('failedAttempt')?.trim().toLowerCase() === 'true') patch.failedAttempt = true;

  // Owner 2026-12-13: a link to /orders/oms?needsMeasuring=true opens "Waiting for measurements only"
  // (it was only read from the saved filters, so a fresh tab showed every order).
  if (search.get('needsMeasuring')?.trim().toLowerCase() === 'true') patch.needsMeasuring = true;

  // Owner 2026-12-19: a link to one batch (old /oms/batches/:id links land here too).
  const batchId = search.get('batch')?.trim();
  if (batchId) patch.batchId = batchId;

  return patch;
}

export type OutboundPipelineStageItem = {
  key: 'picking' | 'packing' | 'ready';
  label: string;
  count: number;
  to: string;
  tone: 'blue' | 'purple' | 'green';
};

/**
 * Mutually exclusive Outbound Pipeline stages (Picking / Packing / Ready).
 * Sums cleanly to open outbound count without double-counting `notInProgress`.
 */
export function buildOutboundPipelineStages(
  outbound: OpenOrdersChartSide | undefined,
): OutboundPipelineStageItem[] {
  const picking = outbound?.stages.find((s) => s.key === 'picking')?.count ?? 0;
  const packing = outbound?.stages.find((s) => s.key === 'packing')?.count ?? 0;
  const ready = outbound?.stages.find((s) => s.key === 'shipping')?.count ?? 0;

  return [
    { key: 'picking', label: 'Picking', count: picking, to: '/orders/outbound?status=picking', tone: 'blue' },
    { key: 'packing', label: 'Packing', count: packing, to: '/orders/outbound?status=packing', tone: 'purple' },
    { key: 'ready', label: 'Ready', count: ready, to: '/orders/outbound?status=ready_to_ship', tone: 'green' },
  ];
}
