import { describe, expect, it } from 'vitest';

import { carrierFeeCell, moneyCell } from './order-money-cell';

/** Owner rule 2026-12-12: the carrier fee is shown in the carrier's own currency (Babel showed "—"). */
describe('OMS list carrier fee', () => {
  it('a USD carrier fee', () => {
    expect(carrierFeeCell('3.8', { amount: '3.80', currency: 'USD' })).toEqual({ text: '3.80 USD', unknown: false });
  });
  // D-160, D-189: both codes read SYP, in Arabic too.
  it('a Syrian pound fee shows in pounds, with or without a USD rate', () => {
    expect(carrierFeeCell(null, { amount: '425.00', currency: 'SYP_NEW', missing: 'no_rate' }).text).toBe('425.00 SYP');
    expect(carrierFeeCell('4.55', { amount: '500', currency: 'SYP_NEW' }).text).toBe('500.00 SYP');
    expect(carrierFeeCell(null, { amount: '45000', currency: 'SYP' }).text).toBe('45000.00 SYP');
    expect(carrierFeeCell(null, { amount: '425', currency: 'SYP_NEW' }, true).text).toBe('\u2066425.00 SYP\u2069');
  });
  it('a fee with no stated currency says so', () => {
    expect(carrierFeeCell(null, { amount: '3', currency: null, missing: 'no_currency' })).toEqual({
      text: '3.00 · currency unknown',
      unknown: true,
    });
  });
  it('no fee at all is a dash', () => {
    expect(carrierFeeCell(null, null)).toEqual({ text: '—', unknown: false });
    expect(moneyCell(undefined, 'USD')).toBe('—');
  });
});
