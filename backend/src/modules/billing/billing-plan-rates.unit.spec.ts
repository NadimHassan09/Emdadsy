/** Billing plan rates: new fields, validation and rate history (A2, A3, A4, A6). */
import { feature } from '../../test-support/feature';

const rates = () => feature<any>('modules/billing/billing-plan-rates');

describe('A2 COD fee percent validation', () => {
  it.each(['0', '1', '1.25', '100'])('accepts %s', (v) => {
    const r = rates();
    expect(() => r.validatePlanRates({ omsOrderFee: '1.00', codFeePercent: v })).not.toThrow();
  });

  it.each(['-1', '100.01', '1.255', 'abc', ''])('rejects %s', (v) => {
    const r = rates();
    expect(() => r.validatePlanRates({ omsOrderFee: '1.00', codFeePercent: v })).toThrow(/cod/i);
  });

  it('rejects a negative OMS fee', () => {
    const r = rates();
    expect(() => r.validatePlanRates({ omsOrderFee: '-0.01', codFeePercent: '0' })).toThrow(/oms/i);
  });
});

describe('A4 zero-priced plan', () => {
  it('a plan where every rate is 0 is valid', () => {
    expect(() =>
      rates().validatePlanRates({ omsOrderFee: '0', codFeePercent: '0', inboundOrderFee: '0', outboundOrderFee: '0', fixedSubscriptionFee: '0' }),
    ).not.toThrow();
  });
});

describe('A3 starting values for existing plans', () => {
  it('OMS fee starts at the plan outbound fee and COD percent at 0', () => {
    expect(rates().initialNewRatesForExistingPlan({ outboundOrderFee: '1.5000', outboundBaseFee: '1.50' })).toEqual({
      omsOrderFee: '1.50',
      codFeePercent: '0.00',
    });
  });
});

describe('A6 the rate in force when the order was created', () => {
  const revisions = [
    { effectiveFrom: new Date('2026-11-01T00:00:00Z'), omsOrderFee: '1.00', codFeePercent: '1.00', inboundOrderFee: '2.00', outboundOrderFee: '1.00' },
    { effectiveFrom: new Date('2026-11-15T00:00:00Z'), omsOrderFee: '1.50', codFeePercent: '1.00', inboundOrderFee: '2.00', outboundOrderFee: '1.00' },
  ];

  it('an order created on 14 November uses $1', () => {
    expect(rates().ratesEffectiveAt(revisions, new Date('2026-11-14T23:59:59Z'))).toMatchObject({ omsOrderFee: '1.00' });
  });

  it('an order created on 15 November uses $1.50', () => {
    expect(rates().ratesEffectiveAt(revisions, new Date('2026-11-15T00:00:00Z'))).toMatchObject({ omsOrderFee: '1.50' });
  });

  it('an order older than every revision uses the earliest one', () => {
    expect(rates().ratesEffectiveAt(revisions, new Date('2025-01-01T00:00:00Z'))).toMatchObject({ omsOrderFee: '1.00' });
  });

  it('revisions given out of order still resolve correctly', () => {
    expect(rates().ratesEffectiveAt([...revisions].reverse(), new Date('2026-11-20T00:00:00Z'))).toMatchObject({ omsOrderFee: '1.50' });
  });
});
