import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { streetForCreate, streetForUpdate } from '../../../shared/lib/order-street';
import { singleShippingCanSave } from './oms-single-shipping';

/**
 * M2-08 — admin screens: the street is optional.
 * D1 create page + order form, D2 single shipping window, D4 help texts, D5 labels.
 */

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

const ADMIN_STREET_SCREENS = {
  // The creation page and the edit window share this form (D-151).
  'create page and edit window': '../components/oms/OmsOrderFormFields.tsx',
  'shipping details form': '../components/shipping/CarrierShippingDetailsForm.tsx',
  'import window': '../components/oms/OmsOrdersImportModal.tsx',
};

describe('M2-08 street payload (shared by both portals)', () => {
  it.each([
    ['', undefined],
    ['   ', undefined],
    ['\t\n', undefined],
    [' 5 ', '5'],
    ['شارع 3', 'شارع 3'],
    ['شارع النيل\nبناء 2', 'شارع النيل\nبناء 2'],
  ])('D1: create sends %j as %j', (typed, sent) => {
    expect(streetForCreate(typed)).toBe(sent);
  });

  it.each([
    ['', null],
    ['   ', null],
    [' 5 ', '5'],
    ['شارع فايز منصور - بناء 14', 'شارع فايز منصور - بناء 14'],
  ])('B1/D1: an edit sends %j as %j (clearing really clears)', (typed, sent) => {
    expect(streetForUpdate(typed)).toBe(sent);
  });
});

describe('M2-08 single shipping window (D2)', () => {
  const ready = {
    hasForm: true,
    quotesRefreshing: false,
    packingInvalid: false,
    isBabel: false,
    babelValidationError: null as string | null,
    providerCode: 'SILA_SY',
    selectedCarrierAvailable: true,
  };

  it.each(['', '   ', '5', 'شارع 3'])('Save is enabled with the street %j', (street) => {
    expect(singleShippingCanSave({ ...ready, addressLine2: street })).toBe(true);
  });

  it('E1: Save stays disabled without a carrier or while quotes refresh', () => {
    expect(singleShippingCanSave({ ...ready, addressLine2: '', providerCode: '' })).toBe(false);
    expect(singleShippingCanSave({ ...ready, addressLine2: '', quotesRefreshing: true })).toBe(false);
    expect(
      singleShippingCanSave({ ...ready, addressLine2: '', isBabel: true, babelValidationError: 'x' }),
    ).toBe(false);
  });
});

describe('M2-08 admin screen texts (D1, D4, D5)', () => {
  it.each(Object.entries(ADMIN_STREET_SCREENS))('%s no longer asks for more than 10 characters', (_n, file) => {
    const src = read(file);
    expect(src).not.toMatch(/more than 10|أكثر من 10|يتجاوز 10|أطول من 10/);
    expect(src).not.toMatch(/Street \/ Detailed Address is required/i);
  });

  it.each(Object.entries(ADMIN_STREET_SCREENS).slice(0, 2))('D5: %s marks the street as optional', (_n, file) => {
    const src = read(file);
    expect(src).not.toMatch(/label="Street \/ Detailed Address \*"/);
    expect(src).toMatch(/Street \/ Detailed Address \(optional\)/);
  });
});
