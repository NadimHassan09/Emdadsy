import { RateApiError } from './rate-api.error';

/** One day of the Central Bank's table, in new lira for one dollar, as the page writes it. */
export type BulletinDay = { date: string; sell: string; buy: string };

/** Date, selling price, buying price: checked by name, so a change in the page never swaps two prices. */
const COLUMNS = ['تاريخ النشر', 'المبيع', 'الشراء'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRICE = /^\d{1,6}(\.\d{1,4})?$/;

const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cells = (html: string, tag: 'th' | 'td') =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => text(m[1]));

function changed(what: string): RateApiError {
  return new RateApiError('page_changed', `The Central Bank page has changed: ${what}.`);
}

/**
 * Reads the table of https://cb.gov.sy/fx/4 (plain HTML), newest day first. An old day that cannot be read is left
 * out; the newest one must be right, because it is the one that is used.
 */
export function parseBulletin(html: string): BulletinDay[] {
  const table = [...html.matchAll(/<table\b[\s\S]*?<\/table>/g)]
    .map((m) => m[0])
    .find((t) => COLUMNS.every((name, i) => cells(t, 'th')[i] === name));
  if (!table) throw changed('no table with the date, selling and buying columns');

  const days = [...table.matchAll(/<tr\b[^>]*\bdata-date="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g)]
    .map(([, date, row]) => ({ date, row }))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (days.length === 0) throw changed('no days in the table');

  const read = ({ date, row }: { date: string; row: string }): BulletinDay | null => {
    const [shown = '', sell = '', buy = ''] = cells(row, 'td');
    const ok =
      DAY.test(date) && shown.startsWith(date) && PRICE.test(sell) && PRICE.test(buy) && Number(buy) > 0 && Number(sell) >= Number(buy);
    return ok ? { date, sell, buy } : null;
  };
  if (!read(days[0])) throw changed(`the row of ${days[0].date} cannot be read`);
  return days.map(read).filter((day): day is BulletinDay => day !== null);
}
