/** D-188: a dollar part without money is no part of its own, and a super admin reads Emdad's own fees in dollars. */
import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';

import { DOLLAR_FIELDS, hideDollars } from '../../common/money/hide-dollars';
import { clientLineView } from './client-settlements.controller';
import { buildClientCopy } from './settlement-client-copy';
import { buildSettlementClientHtml } from './settlement-client-pdf';
import { buildSettlementExport } from './settlement-export';
import { chargesInDollars } from './settlement-lira';
import { countLines, partOfLine } from './settlement-parts';
import { type StatementLineInput, statementParts } from './settlement-statement';

const d = (v: string | number) => new Prisma.Decimal(v);
type Amounts = Partial<Record<'cod' | 'ship' | 'pack' | 'codFee' | 'sub' | 'adj', number>>;
let seq = 0;
function line(currency: 'SYP_NEW' | 'USD', a: Amounts, over: Partial<StatementLineInput> & Record<string, unknown> = {}) {
  seq += 1;
  const v = (k: keyof Amounts) => d(a[k] ?? 0);
  return {
    id: `l${seq}`, lineType: 'oms_order', sourceType: 'oms_order', sourceId: `o${seq}`, description: `Order ${seq}`, occurredAt: null,
    codAmount: v('cod'), codFee: v('codFee'), shippingFee: v('ship'), fulfillmentFee: v('pack'), subscriptionFee: v('sub'), adjustment: v('adj'), carrierCost: null,
    net: v('cod').minus(v('codFee')).minus(v('ship')).minus(v('pack')).minus(v('sub')).plus(v('adj')),
    shippingFeeUsd: null as Prisma.Decimal | null, fulfillmentFeeUsd: null as Prisma.Decimal | null, subscriptionFeeUsd: null as Prisma.Decimal | null,
    reason: null, correctsLineId: null, removedAt: null as Date | null, currency, ...over,
  };
}
/** 3,000 lira at 140: shipping $2.50, packing $1.00, COD fee 1%. */
const lira = () => line('SYP_NEW', { cod: 3000, codFee: 30, ship: 350, pack: 140 }, { shippingFeeUsd: d('2.50'), fulfillmentFeeUsd: d('1.00'), subscriptionFeeUsd: d(0) });
const freeDelivery = (over = {}) => line('USD', {}, { lineType: 'inbound_order', sourceType: 'inbound_order', description: 'Inbound INB-1', ...over });
const dollar = () => line('USD', { cod: 45, codFee: 0.45, ship: 2.5, pack: 1 });
type Line = ReturnType<typeof line>;

const base = {
  id: 'x', number: 'STL-1', status: 'issued', periodFrom: null, periodTo: null, paymentReference: null, company: { id: 'c', name: 'Shop' },
  sypPaymentReference: null, sypPaidAt: null, usdPaymentReference: null, usdPaidAt: null, rateFixedAt: new Date(),
};
const meta = { ...base, companyName: 'Shop' };
const RATE = d(140);
const partsFor = (lines: Line[], audience: 'admin' | 'client', dollarsAt: Prisma.Decimal | null = null) => statementParts(base, lines, audience, undefined, dollarsAt);
const currencies = (lines: Line[]) => partsFor(lines, 'client').map((p) => p.currency);

async function sheet(lines: Line[], audience: 'admin' | 'client', dollars: boolean) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await buildSettlementExport('xlsx', meta, partsFor(lines, audience, dollars ? RATE : null), dollars)).body as never);
  const rows: unknown[][] = [];
  book.worksheets[0].eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
  return rows;
}
const column = (rows: unknown[][], name: string) => {
  const head = rows.findIndex((r) => r[0] === 'Table');
  const at = rows[head].indexOf(name);
  return at < 0 ? undefined : rows.slice(head + 1).map((r) => r[at]);
};

describe('D-188 a dollar part exists only when a dollar line has money', () => {
  it('a free delivery from before the switch stands with the lira orders, as 0', () => {
    const lines = [lira(), freeDelivery()];
    const parts = partsFor(lines, 'client');
    expect(parts.map((p) => p.currency)).toEqual(['SYP_NEW']);
    expect(parts[0].statement.overview.lineCount).toBe(2);
    expect(parts[0].statement.summary.net).toBe('2480');
    const inbound = parts[0].statement.tables.find((t) => t.key === 'inbound')!;
    expect([inbound.rows.length, inbound.rows[0].fulfillmentFee, inbound.net]).toEqual([1, '0', '0']);
    expect(parts[0].statement.reconciles).toBe(true);
    expect(countLines(lines)).toEqual({ SYP_NEW: 2, USD: 0 });
  });

  it('a dollar total of 0 that has money in its lines is still a part', () => {
    expect(currencies([lira(), line('USD', { cod: 10, ship: 10 })])).toEqual(['SYP_NEW', 'USD']);
    expect(currencies([lira(), line('USD', { adj: 5 }), line('USD', { adj: -5 })])).toEqual(['SYP_NEW', 'USD']);
  });

  it('one dollar line with money keeps every dollar line in the dollar part, the free one too', () => {
    const lines = [lira(), dollar(), freeDelivery()];
    expect(partsFor(lines, 'client').map((p) => [p.currency, p.statement.overview.lineCount])).toEqual([['SYP_NEW', 1], ['USD', 2]]);
    expect(countLines(lines)).toEqual({ SYP_NEW: 1, USD: 2 });
  });

  it('dollars alone stay dollars, also when everything is free', () => {
    expect(currencies([freeDelivery()])).toEqual(['USD']);
    expect(countLines([freeDelivery()])).toEqual({ SYP_NEW: 0, USD: 1 });
  });

  it('a removed line neither makes a part nor changes its currency', () => {
    const gone = { ...dollar(), removedAt: new Date() };
    const lines = [lira(), freeDelivery(), gone];
    expect(currencies(lines)).toEqual(['SYP_NEW']);
    expect([partOfLine(lines)(lines[1]), partOfLine(lines)(gone)]).toEqual(['SYP_NEW', 'USD']);
  });

  it('the shop reads no dollar on the PDF, in its Excel or in the answer of the server', async () => {
    const lines = [lira(), freeDelivery()];
    const copy = buildClientCopy({ ...base, net: d(0), lines });
    for (const lang of ['ar', 'en'] as const) {
      const html = buildSettlementClientHtml(copy, lang, { companyName: 'EMDAD', companyNameAr: 'إمداد', logoDataUri: '', fontFaceCss: '' }).replace(/<style>[\s\S]*?<\/style>/g, '');
      expect(html).not.toMatch(/\$|USD|دولار|dollar|break-before/i);
      expect(html).toContain('INB-1');
    }
    expect(JSON.stringify(await sheet(lines, 'client', false))).not.toMatch(/\$|USD|dollar/i);
    const answer = clientLineView(lines[1] as never, partOfLine(lines)(lines[1]));
    expect([answer.currency, answer.fulfillmentFee, answer.net]).toEqual(['SYP', '0', '0']);
  });
});

describe('D-188 Emdad reads its own fees in dollars', () => {
  it('the total is the sum of the dollars shown beside each fee', () => {
    expect(chargesInDollars({ codFee: '0.21', shipping: '2.50', packing: '1.00', subscription: '0.00' })).toBe('3.71');
  });

  it("the super admin's Excel: a dollar column per fee at the end, and the total under Emdad charges", async () => {
    const rows = await sheet([lira(), freeDelivery()], 'admin', true);
    expect(column(rows, 'Shipping (USD)')).toEqual([2.5, 0]);
    expect(column(rows, 'Fulfillment (USD)')).toEqual([1, 0]);
    expect(column(rows, 'COD fee (USD)')).toEqual([0.21, 0]);
    expect(column(rows, 'Subscription (USD)')).toEqual([0, 0]);
    expect(column(rows, 'Emdad charges (USD)')).toEqual([3.71, 0]);
    // The columns people already read keep their place and their lira.
    expect(column(rows, 'Shipping')).toEqual([350, 0]);
    const totals = rows.find((r) => r.includes('Emdad charges') && !r.includes('Table'))!;
    expect(totals[totals.indexOf('Emdad charges (USD)') + 1]).toBe(3.71);
  });

  it('with both currencies the dollar columns hold the dollar orders too, so the income can be summed', async () => {
    const rows = await sheet([lira(), dollar()], 'admin', true);
    expect(column(rows, 'Emdad charges (USD)')).toEqual([3.71, 3.95]);
    expect(column(rows, 'Currency')).toEqual(['SYP', 'USD']);
  });

  it('a fee typed in lira is turned into dollars at the rate of the settlement', async () => {
    const rows = await sheet([line('SYP_NEW', { cod: 3000, ship: 280 })], 'admin', true);
    expect(column(rows, 'Shipping (USD)')).toEqual([2]);
  });

  it('no dollar fee for a manager or for the shop', async () => {
    for (const rows of [await sheet([lira(), dollar()], 'admin', false), await sheet([lira(), dollar()], 'client', false)]) {
      expect(JSON.stringify(rows)).not.toMatch(/(Shipping|Fulfillment|COD fee|Subscription|charges) \(USD\)/);
    }
    expect(JSON.stringify(partsFor([lira()], 'client', RATE))).not.toMatch(/2\.50|0\.21|3\.71/);
    expect(DOLLAR_FIELDS.has('chargesUsd')).toBe(true);
    expect(hideDollars({ currency: 'SYP_NEW', chargesTotal: '520', chargesUsd: '3.71' })).toEqual({ currency: 'SYP_NEW', chargesTotal: '520', chargesUsd: null });
  });

  it('a settlement in dollars alone gives the file it always gave', async () => {
    const rows = await sheet([dollar()], 'admin', true);
    expect(JSON.stringify(rows)).not.toContain('(USD)');
  });
});
