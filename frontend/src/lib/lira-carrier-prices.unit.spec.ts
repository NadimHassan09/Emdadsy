/** D-168 (task A12): "SYP" is the new lira for every carrier, and prices are compared by the real rate only. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { annotateQuotesForUi, cannotCompare, carrierSypUnit, toComparableUsd } from './shipping-compare';

const at = (newSypPerUsd: number) => ({ usdToSypRate: newSypPerUsd * 100, source: 'manual', timestamp: '2026-12-28T00:00:00Z' });
const quotes = [
  { serviceId: 'dollars', price: 3.5, currency: 'USD' },
  { serviceId: 'lira', price: 480, currency: 'SYP' },
];

describe('carrier prices', () => {
  it('480 SYP is cheaper than $3.50 at 140', () => {
    const out = annotateQuotesForUi(quotes, at(140));
    expect(out.map((q) => [q.serviceId, q.isRecommended])).toEqual([['lira', true], ['dollars', false]]);
    expect(out[0].comparableValueUsd).toBeCloseTo(3.43, 2);
  });
  it('without a rate: the order they came in, nothing recommended, and the screen can say why', () => {
    const out = annotateQuotesForUi(quotes, at(0));
    expect(out.map((q) => [q.serviceId, q.isRecommended, q.isCheapest])).toEqual([['dollars', false, false], ['lira', false, false]]);
    expect(cannotCompare(quotes, at(0))).toBe(true);
    expect(cannotCompare(quotes, at(140))).toBe(false);
  });
  it('without a rate, prices in one currency are still ranked', () => {
    const lira = [{ serviceId: 'a', price: 600, currency: 'SYP_NEW' }, { serviceId: 'b', price: 480, currency: 'SYP' }];
    expect(annotateQuotesForUi(lira, at(0)).map((q) => [q.serviceId, q.isRecommended])).toEqual([['b', true], ['a', false]]);
    expect(cannotCompare(lira, at(0))).toBe(false);
  });
  it.each(['SILA_SY', 'FATIH_CARGO', 'DELIVERY_JOUD', 'BABEL_EXPRESS', null])('%s: 595 SYP is $4.25 at 140', (code) => {
    expect(toComparableUsd(595, 'SYP', at(140), carrierSypUnit(code))).toBeCloseTo(4.25, 2);
    expect(toComparableUsd(595, 'SYP_NEW', at(140))).toBeCloseTo(4.25, 2);
  });
  it('no built-in exchange rate is left in the code of either portal or the server', () => {
    const code = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
        const path = join(dir, f.name);
        if (f.isDirectory()) return f.name === 'integration-tests' ? [] : code(path);
        return /\.tsx?$/.test(f.name) && !/\.(spec|test)\./.test(f.name) ? [path] : [];
      });
    const root = join(__dirname, '../../..');
    const files = ['frontend/src', 'client-frontend/src', 'backend/src', 'shared'].flatMap((d) => code(join(root, d)));
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => /\b14[_,]?500\b/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
