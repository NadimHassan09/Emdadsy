/**
 * Owner 2026-12-11 (memo item 2): bulk shipping window: rates on demand, remove a row, simpler filters.
 */
import { describe, expect, it } from 'vitest';

import {
  activeHiddenFilterCount,
  canRemoveBulkRow,
  ratesNotFetched,
  rowsNeedingRates,
} from './bulk-shipping-loading';

const row = (over: Partial<{ outboundOrderId: string; selectedProviderCode: string; assignmentState: string; status: string; quotesLoading: boolean; ratesRequested: boolean }> = {}) => ({
  outboundOrderId: 'out-1',
  selectedProviderCode: '',
  assignmentState: 'UNASSIGNED',
  status: 'pending',
  quotesLoading: false,
  ratesRequested: false,
  ...over,
});

describe('bulk shipping: rates on demand', () => {
  it('a new row has no rates until asked, a manual row never needs them', () => {
    expect(ratesNotFetched(row())).toBe(true);
    expect(ratesNotFetched(row({ ratesRequested: true }))).toBe(false);
    expect(ratesNotFetched(row({ quotesLoading: true }))).toBe(false);
    expect(ratesNotFetched(row({ selectedProviderCode: 'manual' }))).toBe(false);
  });

  it('"Fetch carrier rates" skips manual, sent, confirmed, loading and unlinked rows', () => {
    const rows = [
      row({ outboundOrderId: 'a' }),
      row({ outboundOrderId: 'b', selectedProviderCode: 'manual' }),
      row({ outboundOrderId: 'c', status: 'success' }),
      row({ outboundOrderId: 'd', assignmentState: 'CONFIRMED' }),
      row({ outboundOrderId: 'e', quotesLoading: true }),
      row({ outboundOrderId: '' }),
      row({ outboundOrderId: 'f', ratesRequested: true }),
    ];
    expect(rowsNeedingRates(rows).map((r) => r.outboundOrderId)).toEqual(['a', 'f']);
  });

  it('a row can be removed unless it is being sent or was sent', () => {
    expect(canRemoveBulkRow({ status: 'pending' })).toBe(true);
    expect(canRemoveBulkRow({ status: 'failed' })).toBe(true);
    expect(canRemoveBulkRow({ status: 'sending' })).toBe(false);
    expect(canRemoveBulkRow({ status: 'success' })).toBe(false);
  });

  it('counts the hidden filters that are set', () => {
    expect(activeHiddenFilterCount({ delivery: 'mixed', currency: 'all', collection: 'all' })).toBe(0);
    expect(activeHiddenFilterCount({ delivery: 'hub', currency: 'USD', collection: 'all' })).toBe(2);
  });
});
