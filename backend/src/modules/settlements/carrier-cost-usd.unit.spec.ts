/** Carrier cost in USD for internal comparison (D8, D9) and guards on the existing webhook logic (D3, D4, D5). */
import { feature } from '../../test-support/feature';
import { decideCarrierCostUpdate } from '../shipping/carrier-cost.update';

const conv = () => feature<any>('modules/settlements/carrier-cost-usd');

// Platform rate is stored as USD -> OLD Syrian pounds. 1 new SYP = 100 old SYP.
const FX = { usdToOldSypRate: 15000, source: 'manual', at: new Date('2026-12-05T00:00:00Z') };

describe('D8 converting a carrier cost to USD', () => {
  it('USD stays as it is', () => {
    expect(conv().carrierCostInUsd({ amount: '2.50', currency: 'USD' }, FX)).toMatchObject({ usd: '2.50', originalAmount: '2.50', originalCurrency: 'USD' });
  });

  it('new Syrian pounds: 150 new SYP at 150 new SYP per USD = $1.00, and the rate, source and time are kept', () => {
    const r = conv().carrierCostInUsd({ amount: '150', currency: 'SYP_NEW' }, FX);
    expect(r).toMatchObject({ usd: '1.00', originalAmount: '150.00', originalCurrency: 'SYP_NEW', rateSource: 'manual' });
    expect(r.rateAt).toEqual(FX.at);
    expect(r.usdToOldSypRate).toBe('15000');
  });

  it('old Syrian pounds: 150,000 old SYP at 15,000 per USD = $10.00 (owner example)', () => {
    expect(conv().carrierCostInUsd({ amount: '150000', currency: 'SYP' }, FX)).toMatchObject({ usd: '10.00' });
  });
});

describe('D9 no exchange rate', () => {
  it('a pound cost without a rate is flagged, never $0', () => {
    const r = conv().carrierCostInUsd({ amount: '150', currency: 'SYP_NEW' }, null);
    expect(r).toMatchObject({ usd: null, missingRate: true });
  });

  it('no carrier cost at all is reported as missing', () => {
    expect(conv().carrierCostInUsd(null, FX)).toMatchObject({ usd: null, missingCost: true });
  });
});

describe('Guards: existing webhook cost rules keep working', () => {
  const stored = { amount: 2.5, currency: 'USD', eventAt: null, appliedEventIds: [] as string[] };

  it('D3 a webhook cost replaces a stored quote (quote has no event time)', () => {
    const d = decideCarrierCostUpdate({ providerCode: 'SILA_SY', raw: { delivery_fee: 3, currency: 'USD' }, externalEventId: 'e1', eventAt: new Date(), stored });
    expect(d).toMatchObject({ action: 'applied', amount: 3, previousAmount: 2.5 });
  });

  it('D4 the same event twice is applied once', () => {
    const d = decideCarrierCostUpdate({
      providerCode: 'SILA_SY',
      raw: { delivery_fee: 3, currency: 'USD' },
      externalEventId: 'e1',
      eventAt: new Date(),
      stored: { ...stored, appliedEventIds: ['e1'] },
    });
    expect(d).toEqual({ action: 'skipped_duplicate' });
  });

  it('D5 a webhook without a cost leaves the stored cost alone', () => {
    const d = decideCarrierCostUpdate({ providerCode: 'BABEL_EXPRESS', raw: { status: 'delivered' }, externalEventId: 'e2', eventAt: new Date(), stored });
    expect(d).toEqual({ action: 'ignored_no_cost' });
  });
});
