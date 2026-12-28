import { carrierPriceCurrency, carrierSypUnit, rateForCarrierUnit, sypUnitOfRate } from './carrier-currency';
import { resolveCollectionForService } from './provider-cod';
import { comparableValueUsd, toComparableUsd, type FxRateSnapshot } from './currency-conversion';

const snapshot: FxRateSnapshot = { usdToSypRate: 13000, source: 'test', timestamp: '2026-11-03T00:00:00Z' };

describe('carrier SYP unit', () => {
  // D-160, rule C2 (2026-12-27): SYP is the new lira for every carrier. Before, only Babel and Sena were known.
  it.each(['BABEL_EXPRESS', 'babel_express', 'SILA_SY', 'FATIH_CARGO', 'DELIVERY_JOUD', null])('reads the pounds of %s as new lira', (code) => {
    expect(carrierSypUnit(code)).toBe('new');
    expect(carrierPriceCurrency(code, ' syp ')).toBe('SYP_NEW');
    expect(carrierPriceCurrency(code, 'SYP_NEW')).toBe('SYP_NEW');
    expect(carrierPriceCurrency(code, 'usd')).toBe('USD');
  });

  it('reads the unit of a rate from its size and refuses the ambiguous middle', () => {
    expect(sypUnitOfRate(13000)).toBe('old');
    expect(sypUnitOfRate(130)).toBe('new');
    expect(sypUnitOfRate(1500)).toBeNull();
    expect(sypUnitOfRate(0)).toBeNull();
  });

  it('rescales the platform rate into the carrier unit', () => {
    expect(rateForCarrierUnit(13000, 'new')).toBe(130);
    expect(rateForCarrierUnit(13000, 'old')).toBe(13000);
    expect(rateForCarrierUnit(13000, null)).toBe(13000);
    expect(rateForCarrierUnit(130, 'old')).toBe(13000);
    expect(rateForCarrierUnit(1500, 'new')).toBe(1500);
  });

  it('prices Babel 300 new SYP near 2.3 USD instead of 0.023', () => {
    expect(toComparableUsd(300, 'SYP', snapshot, 'new')).toBeCloseTo(2.307, 2);
    // D-160: also when nobody says the unit.
    expect(toComparableUsd(300, 'SYP', snapshot)).toBeCloseTo(2.307, 2);
    expect(
      comparableValueUsd({ price: 300, currency: 'SYP', providerCode: 'BABEL_EXPRESS' }, snapshot),
    ).toBeCloseTo(2.307, 2);
  });

  it('never rescales USD prices', () => {
    expect(toComparableUsd(2.5, 'USD', snapshot, 'new')).toBe(2.5);
  });

  it('collects COD in the carrier pound unit', () => {
    const base = {
      orderAmount: 20,
      orderCurrency: 'USD',
      requestedCurrency: 'SYP',
      mode: 'explicit' as const,
      usdToSypRate: 13000,
    };
    const babel = resolveCollectionForService({ ...base, providerCode: 'BABEL_EXPRESS' });
    const sena = resolveCollectionForService({ ...base, providerCode: 'SENA_EXPRESS' });
    expect(babel.ok && babel.amount).toBe(2600);
    expect(sena.ok && sena.amount).toBe(2600);
  });
});

// Owner 2026-12-12: Sena's merchant dashboard shows the account currency USD and Sena refused the
// converted SYP COD. The 2026-12-09 conversion is removed: Sena gets the USD COD like other carriers.
describe('Sena collects COD in USD, unconverted (owner 2026-12-12)', () => {
  const base = { orderAmount: 20, orderCurrency: 'USD', usdToSypRate: 13000, rateSource: 'manual', rateAt: '2026-12-09' };

  it('sends the USD COD as it is (no conversion to new SYP)', () => {
    const r = resolveCollectionForService({ ...base, providerCode: 'SENA_EXPRESS', mode: 'all' as const });
    expect(r).toMatchObject({ ok: true, amount: 20, currency: 'USD', converted: false });
  });

  it('keeps USD when USD was chosen explicitly', () => {
    const r = resolveCollectionForService({ ...base, providerCode: 'SENA_EXPRESS', mode: 'explicit' as const, requestedCurrency: 'USD' });
    expect(r).toMatchObject({ ok: true, amount: 20, currency: 'USD', converted: false });
  });

  it('needs no exchange rate to send to Sena', () => {
    const r = resolveCollectionForService({ ...base, providerCode: 'SENA_EXPRESS', mode: 'all' as const, usdToSypRate: null });
    expect(r).toMatchObject({ ok: true, amount: 20, currency: 'USD' });
  });

  it('leaves other carriers in USD', () => {
    for (const providerCode of ['BABEL_EXPRESS', 'SILA_SY', 'FATIH_CARGO']) {
      const r = resolveCollectionForService({ ...base, providerCode, mode: 'all' as const });
      expect(r).toMatchObject({ ok: true, amount: 20, currency: 'USD', converted: false });
    }
  });
});

