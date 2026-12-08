import { describe, expect, it } from 'vitest';

import { compareFees, evenParts, volumeFromDimensions } from './shipping-calculator';

describe('shipping fee calculator', () => {
  it('turns dimensions and pieces into volume and cartons', () => {
    expect(volumeFromDimensions(50, 40, 20, 2)).toBe(0.08);
    expect(volumeFromDimensions(50, 0, 20, 1)).toBeNull();
    expect(evenParts(9, 3)).toEqual([{ weight: 3 }, { weight: 3 }, { weight: 3 }]);
    expect(evenParts(9, 1)).toBeUndefined();
  });

  it('shows the margin in USD without needing a rate', () => {
    expect(compareFees({ price: 3, currency: 'USD' }, { amount: 5, currency: 'USD' }, null)).toEqual({
      priceUsd: 3,
      ourInPriceCurrency: 5,
      difference: 2,
      differenceUsd: 2,
    });
  });

  it('converts a pound price with the managed rate in the carrier unit', () => {
    // Old-unit platform rate 13000, carrier works in the new pound: 130 per USD.
    const result = compareFees({ price: 390, currency: 'SYP_NEW', sypUnit: 'new' }, { amount: 5, currency: 'USD' }, 13000);
    expect(result.priceUsd).toBeCloseTo(3);
    expect(result.ourInPriceCurrency).toBeCloseTo(650);
    expect(result.difference).toBeCloseTo(260);
    expect(result.differenceUsd).toBeCloseTo(2);
  });

  it('never invents a rate or a fee', () => {
    expect(compareFees({ price: 390, currency: 'SYP' }, { amount: 5, currency: 'USD' }, null)).toEqual({
      priceUsd: null,
      ourInPriceCurrency: null,
      difference: null,
      differenceUsd: null,
    });
    expect(compareFees({ price: 3, currency: 'USD' }, null, 13000).difference).toBeNull();
  });
});
