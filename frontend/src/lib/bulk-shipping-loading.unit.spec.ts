import { describe, expect, it } from 'vitest';
import {
  isRowWaitingForQuotes,
  showRatesProgressBar,
} from './bulk-shipping-loading';

describe('bulk shipping quote loading', () => {
  it('a manual row can be sent while quotes are still loading', () => {
    expect(isRowWaitingForQuotes({ quotesLoading: true, selectedProviderCode: 'manual' })).toBe(false);
  });
  it('a carrier row is still refused while loading', () => {
    expect(isRowWaitingForQuotes({ quotesLoading: true, selectedProviderCode: 'sila' })).toBe(true);
    expect(isRowWaitingForQuotes({ quotesLoading: true, selectedProviderCode: null })).toBe(true);
  });
  it('a carrier row that finished loading is not waiting', () => {
    expect(isRowWaitingForQuotes({ quotesLoading: false, selectedProviderCode: 'sila' })).toBe(false);
  });
  it('spinner/progress hidden for manual', () => {
    expect(showRatesProgressBar('manual')).toBe(false);
    expect(showRatesProgressBar('auto')).toBe(true);
    expect(showRatesProgressBar('sila')).toBe(true);
  });
});
