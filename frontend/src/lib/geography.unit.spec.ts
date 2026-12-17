import { describe, expect, it } from 'vitest';

import { COUNTRIES, DEFAULT_WAREHOUSE_COUNTRY, OTHER_COUNTRY } from './geography';

describe('warehouse country list', () => {
  it('offers Syria (SY), first in the list', () => {
    const sy = COUNTRIES.find((c) => c.code === 'SY');
    expect(sy).toBeDefined();
    expect(sy?.name).toBe('Syria');
    expect(sy?.nameAr).toBe('سوريا');
    expect(COUNTRIES[0].code).toBe('SY');
  });

  it('lists the main Syrian cities for the city picker', () => {
    const sy = COUNTRIES.find((c) => c.code === 'SY');
    for (const city of ['Damascus', 'Aleppo', 'Homs', 'Latakia']) {
      expect(sy?.cities).toContain(city);
    }
  });

  it('defaults a new warehouse to Syria', () => {
    expect(DEFAULT_WAREHOUSE_COUNTRY).toBe('SY');
    expect(COUNTRIES.some((c) => c.code === DEFAULT_WAREHOUSE_COUNTRY)).toBe(true);
  });

  it('keeps the existing countries, each with a unique 2-letter code and an Arabic name', () => {
    const codes = COUNTRIES.map((c) => c.code);
    for (const code of ['SA', 'AE', 'EG', 'KW', 'BH', 'OM', 'QA', 'JO', 'US']) {
      expect(codes).toContain(code);
    }
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of COUNTRIES) {
      expect(c.code).toMatch(/^[A-Z]{2}$/);
      expect(c.nameAr.length).toBeGreaterThan(0);
    }
    expect(codes).not.toContain(OTHER_COUNTRY);
  });
});
