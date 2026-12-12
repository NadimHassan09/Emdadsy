import { describe, expect, it } from 'vitest';

import { carrierFeeCell, moneyCell } from './order-money-cell';

describe('OMS list carrier fee (owner 2026-12-12: Babel showed a blank)', () => {
  it('USD when known', () => {
    expect(carrierFeeCell('3.8', { amount: '3.80', currency: 'USD' })).toEqual({ text: '3.80 USD', pending: false });
  });
  it('an SYP_NEW fee without a rate shows as charged, like the order page', () => {
    expect(carrierFeeCell(null, { amount: '425.00', currency: 'SYP_NEW', missing: 'no_rate' })).toEqual({
      text: '425.00 SYP_NEW · rate needed',
      pending: true,
    });
    expect(carrierFeeCell(null, { amount: '425', currency: 'SYP_NEW' }, true).text).toBe('425.00 SYP_NEW · يلزم سعر الصرف');
  });
  it('a fee with no stated currency says so', () => {
    expect(carrierFeeCell(null, { amount: '3', currency: null, missing: 'no_currency' }).text).toBe('3.00 · currency unknown');
  });
  it('no fee at all is a dash', () => {
    expect(carrierFeeCell(null, null)).toEqual({ text: '—', pending: false });
    expect(moneyCell(undefined, 'USD')).toBe('—');
  });
});
