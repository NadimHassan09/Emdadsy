import { test, expect } from '@playwright/test';
import { currencyLeaks } from '../../lib/client-money';
import { note } from '../../lib/tags';

test('[UT-CUR-002] the currency check of the shop answers catches every leak and passes right rows @blocking @P0', () => {
  note('S: D-160, D-169', 'each wrong row is named once; right lira rows and right dollar rows pass');
  const lira = { currency: 'SYP', codAmount: '3000', shippingFee: null, shippingFeeEstimate: '300', clientShippingRateWeightKg: '2' };
  const dollar = { currency: 'USD', codAmount: '45.50', shippingFee: '4' };
  expect(currencyLeaks({ data: { items: [lira, dollar, { ...lira, shippingFee: '350' }] } })).toEqual([]);
  expect(currencyLeaks({ ...lira, currency: 'SYP_NEW' })).toEqual(['currency: the database code SYP_NEW']);
  expect(currencyLeaks({ ...lira, note: '$2.50' })).toEqual(['note: dollars on a lira row']);
  expect(currencyLeaks({ ...lira, lines: [{ text: '3 USD' }] })).toEqual(['lines[0].text: dollars on a lira row']);
  expect(currencyLeaks({ ...lira, feeEstimateRate: '140' })).toEqual(['feeEstimateRate: an exchange rate on a lira row']);
  expect(currencyLeaks({ ...lira, shippingFee: '4' })).toEqual(['shippingFee: 4 is not a lira fee (they are rounded to 10)']);
  expect(currencyLeaks({ ...dollar, note: '3,000 ل.س' })).toEqual(['note: lira on a dollar row']);
  // One answer with both currencies, each total with its own.
  expect(currencyLeaks({ totals: [{ currency: 'SYP', amount: '3000' }, { currency: 'USD', amount: '45.50' }] })).toEqual([]);
});
