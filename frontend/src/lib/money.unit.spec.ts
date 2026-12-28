import { describe, expect, it } from 'vitest';
import { allCurrencyValues, convertMoney, currencyFamily, formatEquivalents, formatMoney, normalizeCurrency } from './money';

const RATE = 13000;

describe('money', () => {
  it('keeps old pound, new pound and dollar apart', () => {
    expect(normalizeCurrency('SYP')).toBe('SYP');
    expect(normalizeCurrency('SYP_NEW')).toBe('SYP_NEW');
    expect(normalizeCurrency('USD')).toBe('USD');
    expect(currencyFamily('SYP_NEW')).toBe('SYP');
  });

  it('converts with 100 old = 1 new and the platform rate', () => {
    expect(convertMoney(300, 'SYP_NEW', 'SYP', RATE)).toBe(30000);
    expect(convertMoney(20, 'USD', 'SYP_NEW', RATE)).toBe(2600);
    expect(convertMoney(5, 'SYP_NEW', 'SYP_NEW', null)).toBe(5);
    expect(convertMoney(5, 'USD', 'SYP', null)).toBeNull();
  });

  it('shows one value in all three currencies', () => {
    const v = allCurrencyValues(300, 'SYP_NEW', RATE);
    expect(v.SYP).toBe(30000);
    expect(v.USD).toBeCloseTo(2.3077, 3);
  });

  // D-160: there is one Syrian lira for people, and its name is SYP. Nothing shows the old pound any more.
  it('labels the unit of every pound amount', () => {
    expect(formatMoney(300, 'SYP_NEW')).toBe('300 SYP');
    expect(formatMoney(30000, 'SYP')).toBe('30,000 SYP');
    expect(formatMoney(2.5, 'USD')).toBe('$2.50');
    expect(formatEquivalents(300, 'SYP_NEW', RATE)).toBe('≈ $2.31');
    expect(formatEquivalents(20, 'USD', RATE)).toBe('≈ 2,600 SYP');
    // An amount stored with the old code never shows a second SYP number beside it.
    expect(formatEquivalents(30000, 'SYP', RATE)).toBe('≈ $2.31');
  });
});
