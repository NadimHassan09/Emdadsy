import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { streetForCreate } from '../../../shared/lib/order-street';

/**
 * M2-08 — client portal create page (D3): an order saves with an empty or short street,
 * and the page no longer tells clients the street must be more than 10 characters.
 */

const page = readFileSync(
  fileURLToPath(new URL('../pages/CreateEcommerceOrderPage.tsx', import.meta.url)),
  'utf8',
);

describe('M2-08 client create page', () => {
  it.each([
    ['', undefined],
    ['  ', undefined],
    ['5', '5'],
    [' شارع 3 ', 'شارع 3'],
  ])('D3: the street %j is sent as %j', (typed, sent) => {
    expect(streetForCreate(typed)).toBe(sent);
  });

  it('D3/D4: no "required" or "more than 10" street rule (ar/en)', () => {
    expect(page).not.toMatch(/more than 10|يتجاوز 10|أكثر من 10/);
    expect(page).not.toMatch(/Street \/ detailed address is required/i);
  });

  it('D5: the street field is not marked required', () => {
    const field = page.slice(page.indexOf("label={t('Street / Detailed Address"));
    const tag = field.slice(0, field.indexOf('/>'));
    expect(tag).not.toMatch(/\brequired\b/);
  });
});
