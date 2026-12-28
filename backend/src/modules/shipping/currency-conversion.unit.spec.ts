import {
  comparableValueUsd,
  effectiveComparableCost,
  getFxRateSnapshot,
  toComparableUsd,
  FX_SOURCE_ENV,
  FX_SOURCE_NONE,
  rankingValues,
} from './currency-conversion';

describe('currency-conversion', () => {
  const snap = {
    usdToSypRate: 14500,
    source: 'test',
    timestamp: '2026-10-03T00:00:00.000Z',
  };

  it('reads env rate with source metadata', () => {
    const fromEnv = getFxRateSnapshot({ USD_TO_SYP_RATE: '12000' } as NodeJS.ProcessEnv);
    expect(fromEnv.usdToSypRate).toBe(12000);
    expect(fromEnv.source).toBe(FX_SOURCE_ENV);
    expect(fromEnv.timestamp).toMatch(/^\d{4}-/);

    // D-168: no built-in rate stands in for a missing one.
    const none = getFxRateSnapshot({} as NodeJS.ProcessEnv);
    expect(none).toMatchObject({ usdToSypRate: 0, source: FX_SOURCE_NONE });
  });

  it('normalizes SYP vs USD for comparison', () => {
    // D-160: SYP is the new lira, so 100 SYP is about 0.69 USD (it was read as 0.0069).
    expect(toComparableUsd(100, 'SYP', snap)).toBeCloseTo(100 / 145, 6);
    expect(toComparableUsd(2, 'USD', snap)).toBe(2);
    expect(toComparableUsd(100, 'SYP', snap)).toBeLessThan(toComparableUsd(2, 'USD', snap));
  });

  it('ranks dollars and lira by the rate only; one currency by its own amounts', () => {
    const mixed = [{ amount: 3.5, currency: 'USD' }, { amount: 480, currency: 'SYP' }];
    const at = (usdToSypRate: number) => ({ ...snap, usdToSypRate });
    expect(rankingValues(mixed, at(14000))!.map((v) => v.toFixed(2))).toEqual(['3.50', '3.43']);
    expect(rankingValues(mixed, at(0))).toBeNull();
    expect(rankingValues([{ amount: 595, currency: 'SYP' }, { amount: 480, currency: 'SYP_NEW' }], at(0))).toEqual([595, 480]);
    expect(rankingValues([], at(0))).toEqual([]);
  });

  it('effectiveComparableCost prefers preferred currency from prices[]', () => {
    const cost = effectiveComparableCost({
      price: 2,
      currency: 'USD',
      prices: [
        { price: 2, currency: 'USD' },
        { price: 100, currency: 'SYP' },
      ],
      preferredCurrency: 'SYP',
    });
    expect(cost).toEqual({ amount: 100, currency: 'SYP' });
  });

  it('comparableValueUsd uses effective cost not raw mismatched currency', () => {
    const a = comparableValueUsd(
      { price: 100, currency: 'SYP', prices: [{ price: 100, currency: 'SYP' }] },
      snap,
    );
    const b = comparableValueUsd(
      { price: 2, currency: 'USD', prices: [{ price: 2, currency: 'USD' }] },
      snap,
    );
    expect(a).toBeLessThan(b);
  });
});
