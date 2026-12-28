/** New lira, task A2: the exchange rate table of the Central Bank of Syria (https://cb.gov.sy/fx/4). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseBulletin } from './cbs-bulletin';
import { RateApiError } from './rate-api.error';

const PAGE = readFileSync(join(__dirname, '__fixtures__', 'cbs-2026-12-27.html'), 'utf8');
const FIRST = '<td class="num">2026-12-27</td><td class="num">138.50</td><td class="num">137.50</td>';
const row = (sell: string, buy: string) => `<td class="num">2026-12-27</td><td class="num">${sell}</td><td class="num">${buy}</td>`;
const refused = (html: string) => {
  try {
    parseBulletin(html);
  } catch (err) {
    expect(err).toBeInstanceOf(RateApiError);
    return (err as RateApiError).code;
  }
  return 'accepted';
};

describe('(A2) Central Bank page', () => {
  it('reads the real page: newest day first, selling and buying price', () => {
    const rows = parseBulletin(PAGE);
    expect(rows).toHaveLength(30);
    expect(rows[0]).toEqual({ date: '2026-12-27', sell: '138.50', buy: '137.50' });
    expect(rows[1]).toEqual({ date: '2026-12-23', sell: '135.00', buy: '134.00' });
  });

  it('reads a day that carries a correction note beside its date', () => {
    expect(parseBulletin(PAGE)).toContainEqual({ date: '2026-11-30', sell: '135.00', buy: '134.00' });
  });

  it('gives the newest day first even when the page lists the oldest first', () => {
    const rows = PAGE.match(/<tr data-date=.*?<\/tr>/gs)!;
    const turned = PAGE.replace(rows.join(''), [...rows].reverse().join(''));
    expect(turned).not.toBe(PAGE);
    expect(parseBulletin(turned)[0].date).toBe('2026-12-27');
  });

  it.each([
    ['an empty page', ''],
    ['a page without the table', PAGE.replace(/<table.*<\/table>/s, '')],
    ['a table without days', PAGE.replace(/<tr data-date=.*?<\/tr>/gs, '')],
    ['the two price columns swapped', PAGE.replace('المبيع</th><th scope="col">الشراء', 'الشراء</th><th scope="col">المبيع')],
    ['a selling price below the buying price', PAGE.replace(FIRST, row('137.50', '138.50'))],
    ['a price that is not a number', PAGE.replace(FIRST, row('—', '137.50'))],
    ['a price of 0', PAGE.replace(FIRST, row('0', '0'))],
    ['a date that differs from the day of its row', PAGE.replace(FIRST, FIRST.replace('2026-12-27', '2026-12-26'))],
  ])('refuses %s', (_name, html) => {
    expect(html).not.toBe(PAGE);
    expect(refused(html)).toBe('page_changed');
  });

  it('an old day that cannot be read does not stop the newest one', () => {
    const html = PAGE.replace('<td class="num">135.00</td><td class="num">134.00</td>', '<td class="num">?</td><td class="num">134.00</td>');
    const rows = parseBulletin(html);
    expect(rows[0].date).toBe('2026-12-27');
    expect(rows).toHaveLength(29);
  });
});
