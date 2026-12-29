/** D-184 (task B14): a report's written summary quotes no big figure that is not in its own data. */
import { knownFigures, withoutUnknownFigures } from './report-figures';

const data = {
  totalMatched: 1272,
  summaryStats: [{ label: 'Total (USD)', value: 2701.44 }, { label: 'Total (SYP)', value: '159500' }],
  rows: [{ client: 'A', currency: 'SYP', amount: 450000 }, { client: 'B', currency: 'USD', amount: 45.5 }],
};
const clean = (text: string) => withoutUnknownFigures(text, knownFigures([data]));

it('keeps figures of the data, however they are written', () => {
  const text = 'The 1,272 records hold 2,701.44 USD and 159,500 SYP. In Arabic: ٤٥٠٬٠٠٠ ل.س. Rounded: 2,701 USD.';
  expect(clean(text)).toBe(text);
});

it('drops the sentence with a figure that is nowhere in the data, and only that one', () => {
  expect(clean('USD is 2,701.44. Lira is 15,950,000 SYP. Client A leads.')).toBe('USD is 2,701.44. Client A leads.');
  expect(clean('The sum is 162,201.44 in all.')).toBe('');
});

it('leaves small numbers, years, dates and codes alone', () => {
  const text = 'In 2026, 59% of 12 orders (OMS-2026-00548, SKU-9917) closed by 2026-12-29.';
  expect(clean(text)).toBe(text);
});
