/** D-189: the lira sign is SYP in both languages, as $ is. The words "ليرة سورية" stay, and an uploaded file may still say ل.س. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

import { currencyMark, pricesClearedText } from '../../../shared/lib/order-form-currency';
import { ltrText, moneyText } from '../../../shared/lib/money-text';
import { RATE_RANGE_TEXT } from './exchange-rate';
import { formatMoney } from './money';
import { carrierFeeCell } from './order-money-cell';

const ROOT = join(__dirname, '../../..');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === 'node_modules' ? [] : e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.(unit\.spec|cases)\./.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('D-189 one lira sign', () => {
  it('an amount reads the same in both languages', () => {
    expect(['3000', -2480].map((n) => moneyText(n, 'SYP_NEW', 'en'))).toEqual(['3,000 SYP', '-2,480 SYP']);
    // In Arabic with the marks that stop the browser from drawing "SYP 2,480-".
    expect(['3000', -2480].map((n) => moneyText(n, 'SYP', 'ar'))).toEqual(['\u20663,000 SYP\u2069', '\u2066-2,480 SYP\u2069']);
    expect([moneyText(2.5, 'USD', 'ar'), formatMoney(3000, 'SYP_NEW'), currencyMark('SYP')]).toEqual(['$2.50', '3,000 SYP', 'SYP']);
  });

  it('the parts of a sentence that are not made by moneyText carry the marks too', () => {
    expect(RATE_RANGE_TEXT[1]).toContain(ltrText('2,000 SYP'));
    expect(carrierFeeCell(null, { amount: '425', currency: 'SYP_NEW' }, true).text).toBe(ltrText('425.00 SYP'));
  });

  it('a sentence keeps the word for lira', () => {
    expect(pricesClearedText('SYP', true)).toContain('بالليرة السورية (SYP)');
  });

  it('no screen, message or paper writes ل.س; only the reader of uploaded files knows it', () => {
    const files = ['shared', 'frontend/src', 'client-frontend/src', 'backend/src'].flatMap((d) => sources(join(ROOT, d)));
    expect(files.length).toBeGreaterThan(500);
    const found = files.filter((f) => /ل\s*\.\s*س/.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f).replace(/\\/g, '/'));
    expect(found).toEqual(['backend/src/common/money/order-currency.ts']);
  });
});
