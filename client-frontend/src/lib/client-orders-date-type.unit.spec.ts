import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Owner 2026-12-13: the client's "More filters" get the admin's "Date type" — creation date or closing
 * date — for the From / To dates, in Arabic and English. The type is sent only with a date (closing
 * date without any date would silently show closed orders only).
 */
const page = () => readFileSync(resolve(__dirname, '..', 'pages/EcommerceOrdersPage.tsx'), 'utf8');
const service = () => readFileSync(resolve(__dirname, '..', 'services/clientOmsOrdersService.ts'), 'utf8');

describe('Client orders — date type filter', () => {
  it('the filter has a Date type select with Creation date / Closing date, then From / To', () => {
    const src = page();
    expect(src).toMatch(/value=\{draftFilters\.dateMode\}/);
    expect(src).toMatch(/<option value="created">\{t\('Creation date'\)\}<\/option>/);
    expect(src).toMatch(/<option value="closed">\{t\('Closing date'\)\}<\/option>/);
    expect(src.indexOf('draftFilters.dateMode')).toBeLessThan(src.indexOf('draftFilters.createdFrom}'));
  });

  it('every new label has its Arabic text, matching the admin wording', () => {
    const src = page();
    expect(src).toContain("'Date type': 'نوع التاريخ'");
    expect(src).toContain("'Creation date': 'تاريخ الإنشاء'");
    expect(src).toContain("'Closing date': 'تاريخ الإغلاق'");
    expect(src).toContain("From: 'من'");
    expect(src).toContain("To: 'إلى'");
  });

  it('the list asks the server for the closing or shipping date only when a date is set', () => {
    expect(page()).toMatch(
      /dateMode:\s*appliedFilters\.dateMode !== 'created' && \(createdFrom \|\| createdTo\) \? appliedFilters\.dateMode : undefined/,
    );
    expect(service()).toMatch(/dateMode\?: 'created' \| 'closed' \| 'shipped'/);
  });

  it('P-005 (owner 2026-12-22): the shipping date is offered too, worded like the admin', () => {
    expect(page()).toMatch(/<option value="shipped">\{t\('Shipping date'\)\}<\/option>/);
    expect(page()).toContain("'Shipping date': 'تاريخ الشحن'");
    expect(page()).toContain("'Shipped from': 'تاريخ الشحن من'");
    expect(page()).toContain("'Shipped to': 'تاريخ الشحن إلى'");
  });

  it('the active-filter chips name the date type', () => {
    expect(page()).toMatch(/closed: 'Closed'/);
    expect(page()).toContain("'Closed from': 'تاريخ الإغلاق من'");
  });
});

it('the date types are listed in the order they happen: created, shipped, closed (client 2026-12-22)', () => {
  const types = [...page().matchAll(/<option value="(created|shipped|closed)">/g)].map((m) => m[1]);
  expect(types).toEqual(['created', 'shipped', 'closed']);
});
