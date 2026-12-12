import { describe, expect, it } from 'vitest';

import { addressAreaChanged } from './address-area';

// Owner 2026-12-12: the old map pin is removed when a different area is picked in the dropdowns.
describe('addressAreaChanged', () => {
  const idlib = { city: 'إدلب', district: 'إدلب', addressLine1: 'المركز' };

  it('is true when the governorate, city/region or town changes', () => {
    expect(addressAreaChanged(idlib, { ...idlib, city: 'الحسكة' })).toBe(true);
    expect(addressAreaChanged(idlib, { ...idlib, district: 'أريحا' })).toBe(true);
    expect(addressAreaChanged(idlib, { ...idlib, addressLine1: '16 تشرين' })).toBe(true);
  });

  it('is false for the same area (spaces and letter case ignored), so a placed pin stays', () => {
    expect(addressAreaChanged(idlib, { city: ' إدلب ', district: 'إدلب', addressLine1: 'المركز ' })).toBe(false);
    expect(addressAreaChanged({ city: 'Idlib', district: 'a', addressLine1: 'b' }, { city: 'IDLIB', district: 'A', addressLine1: 'B' })).toBe(false);
  });
});
