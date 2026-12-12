/** Manual shipping never needs carrier prices, so it never waits for quotes. */
export function isManualRow(row: { selectedProviderCode?: string | null }): boolean {
  return row.selectedProviderCode === 'manual';
}

/** True when the row is still waiting for carrier quotes (never for manual rows). */
export function isRowWaitingForQuotes(row: {
  quotesLoading: boolean;
  selectedProviderCode?: string | null;
}): boolean {
  return row.quotesLoading && !isManualRow(row);
}

/** The global "Fetching rates" bar is pointless when the company filter is Manual. */
export function showRatesProgressBar(companyFilter: string): boolean {
  return companyFilter !== 'manual';
}

/**
 * Owner 2026-12-11: carrier rates are never fetched when the window opens (100 manual orders must not
 * call every carrier). A row shows "Fetch rates" until someone asks for its rates.
 */
export function ratesNotFetched(row: {
  ratesRequested?: boolean;
  quotesLoading: boolean;
  selectedProviderCode?: string | null;
}): boolean {
  return !row.ratesRequested && !row.quotesLoading && !isManualRow(row);
}

/** Rows that "Fetch carrier rates" (all rows) asks rates for: open, linked, not manual, not sent. */
export function rowsNeedingRates<
  T extends {
    outboundOrderId: string;
    selectedProviderCode?: string | null;
    assignmentState: string;
    status: string;
    quotesLoading: boolean;
  },
>(rows: T[]): T[] {
  return rows.filter(
    (r) =>
      Boolean(r.outboundOrderId) &&
      !isManualRow(r) &&
      !r.quotesLoading &&
      r.assignmentState !== 'CONFIRMED' &&
      r.status !== 'success' &&
      r.status !== 'completed' &&
      r.status !== 'sending',
  );
}

/** A row may leave the window unless it is being sent or was already sent. */
export function canRemoveBulkRow(row: { status: string }): boolean {
  return row.status !== 'sending' && row.status !== 'success' && row.status !== 'completed';
}

/** Owner 2026-12-11: the important filters stay visible; the others are behind "More filters". */
export type BulkHiddenFilters = { delivery: string; currency: string; collection: string };
export const BULK_HIDDEN_FILTER_DEFAULTS: BulkHiddenFilters = { delivery: 'mixed', currency: 'all', collection: 'all' };

/** How many of the hidden filters are not at their default (shown on the "More filters" button). */
export function activeHiddenFilterCount(f: BulkHiddenFilters): number {
  return (
    Number(f.delivery !== BULK_HIDDEN_FILTER_DEFAULTS.delivery) +
    Number(f.currency !== BULK_HIDDEN_FILTER_DEFAULTS.currency) +
    Number(f.collection !== BULK_HIDDEN_FILTER_DEFAULTS.collection)
  );
}
