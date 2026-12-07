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
