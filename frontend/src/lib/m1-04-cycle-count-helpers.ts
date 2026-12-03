import type { CycleCountStatus, CycleCountVarianceStatus } from '../api/cycle-count';

export interface ExecutionProductLike {
  productId: string;
  pendingCount: number;
  locations: Array<{ lineId: string; status: 'pending' | 'counted' | 'skipped' }>;
}

/**
 * Pick the active product during blind count execution:
 * - If the explicitly selected product still has pending locations, stay on it.
 * - Otherwise auto-advance to the next product that still has pending locations so
 *   workers never get stuck on a finished product with a disabled "Finish & submit" button.
 * - Once all products are finished, keep the selected product (or first product) visible.
 */
export function resolveActiveExecutionProduct<T extends ExecutionProductLike>(
  products: T[],
  activeProductId: string | null,
): T | undefined {
  if (products.length === 0) return undefined;
  if (activeProductId) {
    const selected = products.find((p) => p.productId === activeProductId);
    if (selected && selected.locations.some((l) => l.status === 'pending')) {
      return selected;
    }
    const nextPending = products.find((p) => p.locations.some((l) => l.status === 'pending'));
    if (nextPending) return nextPending;
    return selected ?? products[0];
  }
  return products.find((p) => p.locations.some((l) => l.status === 'pending')) ?? products[0];
}

export interface VarianceLike {
  status: CycleCountVarianceStatus;
  stockAdjustment?: { id: string; status: string } | null;
}

export interface ReconciliationUiState {
  pendingReviewCount: number;
  approvedUnlinkedCount: number;
  approvedLinkedDraftCount: number;
  canBuildReconciliation: boolean;
  canPostReconciliation: boolean;
  canComplete: boolean;
}

export function resolveReconciliationUiState(
  countStatus: CycleCountStatus | undefined,
  variances: VarianceLike[],
): ReconciliationUiState {
  const pendingReviewCount = variances.filter((v) => v.status === 'pending_review').length;
  const approvedUnlinkedCount = variances.filter(
    (v) => v.status === 'approved' && !v.stockAdjustment,
  ).length;
  const approvedLinkedDraftCount = variances.filter(
    (v) => v.status === 'approved' && v.stockAdjustment?.status === 'draft',
  ).length;

  const inReview = countStatus === 'pending_review';
  const hasUnpostedApproved = variances.some((v) => v.status === 'approved');
  const hasDraftAdjustment = approvedLinkedDraftCount > 0;

  return {
    pendingReviewCount,
    approvedUnlinkedCount,
    approvedLinkedDraftCount,
    canBuildReconciliation:
      inReview && pendingReviewCount === 0 && approvedUnlinkedCount > 0 && !hasDraftAdjustment,
    canPostReconciliation: inReview && hasDraftAdjustment,
    canComplete:
      inReview && pendingReviewCount === 0 && !hasUnpostedApproved && !hasDraftAdjustment,
  };
}

export type NewCycleCountValidationError = 'missing_company' | 'missing_warehouse' | null;

export function validateNewCycleCountForm(input: {
  companyId: string;
  warehouseId: string;
}): NewCycleCountValidationError {
  if (!input.companyId.trim()) return 'missing_company';
  if (!input.warehouseId.trim()) return 'missing_warehouse';
  return null;
}

export function formatScheduleTime(runHour: number, runMinute: number): string {
  const hh = String(Math.max(0, Math.min(23, Math.trunc(runHour)))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, Math.trunc(runMinute)))).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function parseScheduleTime(value: string): { runHour: number; runMinute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const runHour = Number(match[1]);
  const runMinute = Number(match[2]);
  if (!Number.isInteger(runHour) || runHour < 0 || runHour > 23) return null;
  if (!Number.isInteger(runMinute) || runMinute < 0 || runMinute > 59) return null;
  return { runHour, runMinute };
}

export type ScheduleFormValidationError =
  | 'missing_company'
  | 'missing_warehouse'
  | 'missing_product'
  | 'invalid_interval'
  | 'invalid_time'
  | null;

export function validateScheduleForm(input: {
  companyId: string;
  warehouseId: string;
  productId?: string;
  requireProduct?: boolean;
  intervalDays: number;
  time: string;
}): ScheduleFormValidationError {
  if (!input.companyId.trim()) return 'missing_company';
  if (!input.warehouseId.trim()) return 'missing_warehouse';
  if (input.requireProduct && !input.productId?.trim()) return 'missing_product';
  if (
    !Number.isInteger(input.intervalDays) ||
    input.intervalDays < 1 ||
    input.intervalDays > 365
  ) {
    return 'invalid_interval';
  }
  if (!parseScheduleTime(input.time)) return 'invalid_time';
  return null;
}

/** Aleppo / Syria timezone (fixed UTC+03:00, IANA `Asia/Damascus`). */
export const ALEPPO_TIMEZONE = 'Asia/Damascus';

/** Format an ISO timestamp in Aleppo time (YYYY-MM-DD HH:MM). */
export function formatAleppoDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ALEPPO_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** Format current wall-clock time in Aleppo (HH:MM:SS). */
export function formatCurrentAleppoTime(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ALEPPO_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
}
