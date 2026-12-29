/** D-180 (task B10): what the shop receives of a settlement with SYP. The papers, the files and the message. */
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';

import { buildClientCopy } from './settlement-client-copy';
import { buildSettlementClientHtml } from './settlement-client-pdf';
import { settlementMessage } from './settlement-dashboard';
import { buildSettlementExport } from './settlement-export';
import { statementParts, type StatementLineInput } from './settlement-statement';

const d = (v: string | number) => new Prisma.Decimal(v);
const BRAND = { companyName: 'EMDAD', companyNameAr: 'إمداد', logoDataUri: '', fontFaceCss: '' };

type Amounts = Partial<Record<'cod' | 'ship' | 'pack' | 'codFee' | 'sub' | 'adj', number>>;
let seq = 0;
function line(currency: 'SYP_NEW' | 'USD', a: Amounts, over: Partial<StatementLineInput> = {}): StatementLineInput {
  seq += 1;
  const v = (k: keyof Amounts) => d(a[k] ?? 0);
  return {
    id: `l${seq}`, lineType: 'oms_order', sourceType: 'oms_order', sourceId: `o${seq}`, description: `Order ${currency === 'USD' ? 'D' : 'L'}-${seq}`, occurredAt: null,
    codAmount: v('cod'), codFee: v('codFee'), shippingFee: v('ship'), fulfillmentFee: v('pack'), subscriptionFee: v('sub'), adjustment: v('adj'), carrierCost: d('3.33'),
    net: v('cod').minus(v('codFee')).minus(v('ship')).minus(v('pack')).minus(v('sub')).plus(v('adj')),
    reason: null, correctsLineId: null, removedAt: null, currency, ...over,
  };
}
const EXAMPLE: Amounts = { cod: 3000, codFee: 30, ship: 350, pack: 140 };
const example = () => line('SYP_NEW', EXAMPLE);
const dollar = () => line('USD', { cod: 90, codFee: 0.9, ship: 2.5, pack: 1 });

const base = {
  id: 'x', number: 'STL-1', status: 'issued', periodFrom: null, periodTo: null, paymentReference: null as string | null, company: { id: 'c', name: 'Shop' },
  sypPaymentReference: null as string | null, sypPaidAt: null as Date | null, usdPaymentReference: null as string | null, usdPaidAt: null as Date | null, rateFixedAt: new Date() as Date | null,
};
const copyOf = (lines: StatementLineInput[], over: Partial<typeof base> = {}) =>
  buildClientCopy({ ...base, ...over, net: lines.filter((l) => l.currency === 'USD').reduce((s, l) => s.plus(l.net), d(0)), lines });
/** What a person reads on the paper: no style, no tags. */
const read = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const pdf = (lines: StatementLineInput[], lang: 'ar' | 'en' = 'ar', over: Partial<typeof base> = {}) => buildSettlementClientHtml(copyOf(lines, over), lang, BRAND);
/** The pages before and after the page break. */
const pages = (html: string) => html.split(/<div class="part" style="break-before: ?page"/).map(read);

describe('D-180 the PDF of a settlement with SYP', () => {
  it('row 1: the example: 3,000 / 30 / 350 / 140 / 2,480, whole numbers, with the full name of the currency', () => {
    const text = read(pdf([example()]));
    for (const n of ['+3,000', '−30', '−350', '−140', '2,480']) expect(text).toContain(n);
    expect(text).toMatch(/2,480 ليرة سورية جديدة/);
    expect(text).toMatch(/الطلبات · ليرة سورية جديدة/);
    expect(text).toContain('جميع المبالغ بالليرة السورية الجديدة.');
    expect(text).not.toMatch(/\d\.\d/);
    const en = read(pdf([example()], 'en'));
    expect(en).toMatch(/Emdad owes you 2,480 new Syrian pounds/);
    expect(en).toContain('All amounts are in new Syrian pounds.');
  });

  it('row 2: no dollar, no rate, no database code anywhere on it, in both languages', () => {
    for (const lang of ['ar', 'en'] as const) expect(pdf([example()], lang).replace(/<style>[\s\S]*?<\/style>/g, '')).not.toMatch(/\$|USD|دولار|dollar|SYP_NEW|137|\b120\b|2\.5/i);
  });

  it('row 10: SYP and dollars: the SYP pages first and without a dollar, then the dollars on a new page; nothing adds the two', () => {
    const html = pdf([dollar(), example(), line('SYP_NEW', { cod: 3500 })]);
    const [lira, dollars, ...more] = pages(html);
    expect(more).toHaveLength(0);
    expect(lira).toContain('+6,500');
    expect(lira).not.toMatch(/\$|USD|دولار|D-\d/);
    expect(dollars).toContain('+90.00');
    expect(dollars).toContain('$85.60');
    expect(dollars).toContain('دولار أمريكي');
    expect(dollars).not.toMatch(/ليرة|Order L-| L-\d|6,500/);
    expect(read(html)).not.toMatch(/6,?590/);
  });

  it('says which part this is, without naming the other currency', () => {
    const [lira, dollars] = pages(pdf([example(), dollar()], 'en'));
    expect(lira).toContain('Part 1 of 2 · new Syrian pounds');
    expect(dollars).toContain('Part 2 of 2 · US dollars');
    // Page 2 can be read alone.
    expect(dollars).toContain('STL-1');
    expect(read(pdf([example()], 'en'))).not.toContain('Part 1');
  });

  it('row 12: the SYP is paid and the dollars are open: each part says so for itself', () => {
    const [lira, dollars] = pages(pdf([example(), dollar()], 'en', { sypPaymentReference: 'R-1', sypPaidAt: new Date() }));
    expect(lira).toMatch(/Paid to you by Emdad 2,480/);
    expect(lira).toContain('R-1');
    expect(dollars).toContain('Emdad owes you');
    expect(dollars).not.toMatch(/R-1|Paid to you/);
  });

  it('both paid: the reference of the dollars is not on the SYP pages', () => {
    const paid = new Date();
    const [lira, dollars] = pages(pdf([example(), dollar()], 'en', { status: 'settled', paymentReference: 'SYP: R-1 / USD: R-2', sypPaymentReference: 'R-1', sypPaidAt: paid, usdPaymentReference: 'R-2', usdPaidAt: paid }));
    expect([lira.includes('R-1'), lira.includes('R-2'), lira.includes('USD'), dollars.includes('R-2')]).toEqual([true, false, false, true]);
  });

  it('row 9: the shop owes Emdad: the right words and a positive number', () => {
    expect(read(pdf([line('SYP_NEW', { ship: 350, pack: 140 })], 'en'))).toMatch(/You owe Emdad 490 new Syrian pounds/);
  });

  it('a cancelled SYP settlement has no lines left and still names no dollar', () => {
    const text = read(pdf([line('SYP_NEW', EXAMPLE, { removedAt: new Date() })], 'ar', { status: 'cancelled' }));
    expect(text).not.toMatch(/\$|دولار/);
    expect(text).toContain('0 ليرة سورية جديدة');
  });

  it('the groups and the subscription are whole numbers too', () => {
    const html = buildSettlementClientHtml(copyOf([example(), line('SYP_NEW', { sub: 7500 }, { lineType: 'subscription_cycle', description: 'Subscription 2026-11-01 to 2026-11-30' })]), 'en', BRAND, { sort: 'status', dir: 'asc', group: 'status' });
    expect(read(html)).toContain('−7,500');
    expect(read(html)).not.toMatch(/\d\.\d/);
  });
});

const meta = { number: 'STL-1', status: 'issued', companyName: 'Shop', periodFrom: null, periodTo: null, paymentReference: null };
const partsOf = (lines: StatementLineInput[], audience: 'admin' | 'client', over: Partial<typeof base> = {}) => statementParts({ ...base, ...over }, lines, audience);
const csv = async (lines: StatementLineInput[], audience: 'admin' | 'client') =>
  String((await buildSettlementExport('csv', meta, partsOf(lines, audience))).body).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
async function sheet(lines: StatementLineInput[], audience: 'admin' | 'client', over: Partial<typeof base> = {}) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await buildSettlementExport('xlsx', meta, partsOf(lines, audience, over))).body as never);
  const rows: unknown[][] = [];
  book.worksheets[0].eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
  return rows;
}

describe('D-180 the Excel and the CSV of a settlement with SYP', () => {
  it.each(['admin', 'client'] as const)('row 4: a currency column, SYP rows first and in whole numbers (%s)', async (audience) => {
    const [head, first, second] = (await csv([dollar(), example()], audience)).map((r) => r.split(','));
    const at = head.indexOf('Currency');
    expect([first[at], second[at]]).toEqual(['SYP', 'USD']);
    expect(first[head.indexOf('COD')]).toBe('3000');
    expect(second[head.indexOf('Shipping')]).toBe('2.5');
  });

  it('two blocks of totals at the top of the Excel, one per currency, and nothing adds them', async () => {
    const rows = await sheet([dollar(), example()], 'client', { sypPaymentReference: 'R-1', sypPaidAt: new Date() });
    const block = (title: string) => rows[rows.findIndex((r) => r[0] === title) + 1];
    expect(block('Totals in new Syrian pounds')).toEqual(expect.arrayContaining(['COD collected', 3000, 'Emdad charges', 520, 'Net', 2480, 'Emdad owes you']));
    expect(rows.flat()).toContain('R-1');
    expect(block('Totals in US dollars')).toEqual(expect.arrayContaining(['COD collected', 90, 'Emdad charges', 4.4, 'Net', 85.6]));
    expect(rows.findIndex((r) => r[0] === 'Totals in new Syrian pounds')).toBeLessThan(rows.findIndex((r) => r[0] === 'Totals in US dollars'));
  });

  it('SYP alone: one block, and the shop reads no dollar, rate or database code', async () => {
    const rows = await sheet([example()], 'client');
    expect(rows.flat().filter((c) => String(c).startsWith('Totals in'))).toEqual(['Totals in new Syrian pounds']);
    expect(JSON.stringify(rows)).not.toMatch(/\$|USD|dollar|SYP_NEW|rate\b/i);
  });

  it('the staff file says that the carrier cost is in dollars, and gives a SYP row no margin', async () => {
    const [head, first] = (await csv([example()], 'admin')).map((r) => r.split(','));
    expect(head).toContain('Carrier cost (USD)');
    expect([first[head.indexOf('Carrier cost (USD)')], first[head.indexOf('Margin (USD)')]]).toEqual(['3.33', '']);
    expect((await csv([example()], 'client'))[0]).not.toMatch(/Carrier|Margin/);
  });

  it('row 6: dollars alone: the same file as before, without a currency column', async () => {
    const lines = [dollar()];
    const [head] = await csv(lines, 'client');
    expect(head).not.toContain('Currency');
    expect((await sheet(lines, 'client')).flat()).toContain('Summary');
  });
});

describe('D-180 the message', () => {
  const s = { number: 'STL-1' };
  const syp = (net: number) => ({ currency: 'SYP_NEW' as const, net: d(net) });
  const usd = (net: string) => ({ currency: 'USD' as const, net: d(net) });
  it('row 3, 11: one currency, both, and one in each direction', () => {
    const body = (...parts: Array<ReturnType<typeof syp> | ReturnType<typeof usd>>) => settlementMessage(s, 'issued', parts).body;
    const start = 'Settlement STL-1 is ready to review: ';
    expect(body(syp(2480))).toBe(`${start}Emdad owes you 2,480 SYP.`);
    expect(body(syp(2480), usd('85'))).toBe(`${start}Emdad owes you 2,480 SYP and $85.00.`);
    expect(body(syp(-490), usd('-3.5'))).toBe(`${start}you owe Emdad 490 SYP and $3.50.`);
    expect(body(syp(2480), usd('-3.5'))).toBe(`${start}Emdad owes you 2,480 SYP. You owe Emdad $3.50.`);
    expect(body(syp(-490), usd('85'))).toBe(`${start}you owe Emdad 490 SYP. Emdad owes you $85.00.`);
    expect(body(syp(0), usd('85'))).toBe(`${start}Emdad owes you $85.00.`);
    expect(body(syp(0))).toBe(`${start}nothing is owed.`);
  });

  it('row 12: one currency is paid: the message names only that one and does not call the settlement settled', () => {
    expect(settlementMessage(s, 'settled', [syp(2480)], 'R-1', true)).toEqual({
      title: 'Settlement STL-1: SYP paid',
      body: 'The SYP part of settlement STL-1 is paid (payment reference R-1): Emdad paid you 2,480 SYP.',
    });
    expect(settlementMessage(s, 'settled', [usd('-3.5')], 'R-2', true)).toEqual({
      title: 'Settlement STL-1: dollars paid',
      body: 'The dollar part of settlement STL-1 is paid (payment reference R-2): you paid Emdad $3.50.',
    });
  });

  it('dollars alone: word for word as before', () => {
    expect(settlementMessage(s, 'settled', [usd('-1208')], 'R')).toEqual({ title: 'Settlement STL-1 settled', body: 'Settlement STL-1 is settled (payment reference R): you owe Emdad $1208.00.' });
  });
});
