/** P-007 (client 2026-12-19): the client copy of a settlement as an A4 document that can be sent to the client. */
import { Prisma } from '@prisma/client';

import { buildClientCopy } from './settlement-client-copy';
import { buildSettlementClientHtml, settlementPdfFilename } from './settlement-client-pdf';

const d = (v: string) => new Prisma.Decimal(v);
const BRAND = {
  companyName: 'EMDAD Logistics & Warehousing',
  companyNameAr: 'إمداد للخدمات اللوجستية والتخزين',
  logoDataUri: 'data:image/png;base64,AAAA',
  fontFaceCss: '',
};

type L = Partial<Record<'cod' | 'ship' | 'fulfil' | 'codFee' | 'sub' | 'adj', string>> & {
  id: string;
  type?: string;
  description: string;
  reason?: string;
};

function line(l: L) {
  const v = (k: keyof L) => d((l[k] as string) ?? '0');
  const net = v('cod').minus(v('ship')).minus(v('fulfil')).minus(v('codFee')).minus(v('sub')).plus(v('adj'));
  return {
    id: l.id,
    lineType: l.type ?? 'oms_order',
    sourceType: l.type ?? 'oms_order',
    sourceId: l.id,
    description: l.description,
    occurredAt: null,
    codAmount: v('cod'),
    fulfillmentFee: v('fulfil'),
    shippingFee: v('ship'),
    codFee: v('codFee'),
    subscriptionFee: v('sub'),
    adjustment: v('adj'),
    carrierCost: d('3.33'),
    net,
    reason: l.reason ?? null,
    correctsLineId: null,
    removedAt: null,
  };
}

function copyOf(lines: ReturnType<typeof line>[], details: Record<string, { status: string; recipient?: string; city?: string }> = {}, over = {}) {
  const net = lines.reduce((s, l) => s.plus(l.net), d('0'));
  return buildClientCopy(
    {
      id: 'x',
      number: 'STL-2026-00002',
      status: 'issued',
      periodFrom: new Date('2026-11-01'),
      periodTo: new Date('2026-11-30'),
      paymentReference: null,
      net,
      company: { id: 'c', name: 'Dala3 <cosmatics>' },
      lines: lines as never,
      ...over,
    },
    new Map(
      Object.entries(details).map(([id, x]) => [
        id,
        { recipient: x.recipient ?? 'محمد جابر', products: 'Product ×1', orderStatus: x.status, city: x.city ?? null },
      ]),
    ),
  );
}

const sample = () =>
  copyOf(
    [
      line({ id: 'r1', description: 'Order OMS-2026-09800', ship: '4' }),
      line({ id: 'd2', description: 'Order OMS-2026-09749', cod: '19', ship: '3', fulfil: '1' }),
      line({ id: 'd1', description: 'Order OMS-2026-09744', cod: '20', ship: '3', fulfil: '1' }),
      line({ id: 's', type: 'subscription_cycle', description: 'Subscription 2026-11-01 to 2026-11-30', sub: '10' }),
      line({ id: 'c', type: 'custom', description: 'خصم خاص', adj: '-2.5', reason: 'اتفاق' }),
    ],
    {
      r1: { status: 'returned', city: 'حمص' },
      d1: { status: 'delivered', city: 'حلب' },
      d2: { status: 'delivered', city: 'دمشق' },
    },
  );

const ar = (c = sample()) => buildSettlementClientHtml(c, 'ar', BRAND);
const times = (html: string, needle: string) => html.split(needle).length - 1;

describe('P-007 settlement client copy PDF', () => {
  it('lists every order once: the separate collection table is gone', () => {
    const html = ar();
    for (const n of ['OMS-2026-09744', 'OMS-2026-09749', 'OMS-2026-09800']) expect(times(html, n)).toBe(1);
  });

  it('keeps all orders in one table, delivered first and returned after them, by order number', () => {
    const html = ar();
    const at = ['OMS-2026-09744', 'OMS-2026-09749', 'OMS-2026-09800'].map((x) => html.indexOf(x));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html.match(/<table class="section/g)).toHaveLength(3); // orders, subscription, other
  });

  it('does not put the returns forward: no heading of their own, no red bar; the status is a small word in a soft colour (client 2026-12-22)', () => {
    const html = ar();
    expect(html).not.toContain('الطلبات المرتجعة');
    expect(html).not.toMatch(/class="section minus/);
    const row = /<tr>(?:(?!<\/tr>).)*OMS-2026-09800(?:(?!<\/tr>).)*<\/tr>/s.exec(html)![0];
    expect(row).toContain('<span class="status returned">مرتجع</span>');
    expect(html).toContain('<span class="status done">مسلّم</span>');
    expect(row).toContain('<span class="minus"><bdi dir="ltr">−4.00</bdi></span>');
  });

  it('has no inbound, outbound, subscription or adjustment section when there is none (client 2026-12-22)', () => {
    const only = (type: string, description: string) => copyOf([line({ id: 'x', type, description, ship: '1', fulfil: '1' })]);
    const titles = (copy: ReturnType<typeof copyOf>) =>
      [...buildSettlementClientHtml(copy, 'ar', BRAND).matchAll(/<tr class="bar">.*?<span>(.*?)<\/span>/gs)].map((m) => m[1]);
    expect(titles(only('oms_order', 'Order OMS-2026-1'))).toEqual(['الطلبات']);
    expect(titles(only('inbound_order', 'Inbound IN-2026-1'))).toEqual(['طلبات الوارد']);
  });

  it('shows the city of every order', () => {
    const html = ar();
    expect(html).toContain('المدينة');
    for (const c of ['حلب', 'دمشق', 'حمص']) expect(html).toContain(c);
  });

  it('marks what is added and what is taken off with its own sign and colour', () => {
    const html = ar();
    expect(html).toMatch(/class="[^"]*\bplus\b[^"]*"[^>]*><bdi dir="ltr">\+39\.00/);
    expect(html).toMatch(/class="[^"]*\bminus\b[^"]*"[^>]*><bdi dir="ltr">−22\.00/);
    expect(html).toMatch(/class="[^"]*\bminus\b[^"]*"[^>]*><bdi dir="ltr">−2\.50/);
  });

  it('never prints a signed zero', () => {
    expect(ar()).not.toMatch(/[+−]0\.00/);
  });

  it('adds up: section totals give the same amount as the settlement', () => {
    const copy = sample();
    const totals = [...ar(copy).matchAll(/data-section-net="(-?[\d.]+)"/g)].map((m) => Number(m[1]));
    expect(totals.reduce((s, n) => s + n, 0).toFixed(2)).toBe(copy.net);
  });

  it('says who owes whom in the client’s words, in both directions and at zero', () => {
    const owed = copyOf([line({ id: 'a', description: 'Order OMS-1', cod: '50' })], { a: { status: 'delivered' } });
    const owes = copyOf([line({ id: 'a', description: 'Order OMS-1', ship: '7' })], { a: { status: 'returned' } });
    expect(ar(owed)).toContain('مستحق لكم لدى إمداد');
    expect(ar(owes)).toContain('مستحق عليكم لإمداد');
    expect(ar(copyOf([]))).toContain('لا يوجد مبلغ مستحق');
  });

  it('does not call an amount owed once it is paid or the settlement is cancelled', () => {
    const plus = [line({ id: 'a', description: 'Order OMS-1', cod: '50' })];
    const minus = [line({ id: 'a', description: 'Order OMS-1', ship: '7' })];
    expect(ar(copyOf(plus, {}, { status: 'settled' }))).toContain('مبلغ مدفوع لكم من إمداد');
    expect(ar(copyOf(minus, {}, { status: 'settled' }))).toContain('مبلغ مدفوع منكم لإمداد');
    expect(ar(copyOf(plus, {}, { status: 'cancelled' }))).toContain('مبلغ ملغى وغير مستحق');
    for (const status of ['settled', 'cancelled']) expect(ar(copyOf(plus, {}, { status }))).not.toContain('مستحق لكم');
  });

  it('with very large amounts sets the table smaller, so names keep their room', () => {
    const big = copyOf([line({ id: 'a', description: 'Order OMS-2026-100001', cod: '1234567.89', ship: '12345.5', fulfil: '1250', codFee: '9999', adj: '-15000' })], { a: { status: 'delivered' } });
    expect(ar(big)).toContain('class="section plus tight"');
    expect(ar()).not.toContain(' tight"');
  });

  it('shows the status of an order that is neither delivered nor returned', () => {
    const html = ar(copyOf([line({ id: 'a', description: 'Order OMS-9', cod: '5' })], { a: { status: 'out_for_delivery' } }));
    expect(html).toContain('خارج للتسليم');
    expect(html).not.toContain('out_for_delivery');
  });

  it('is an A4 page, repeats the headings on every page and never splits a row', () => {
    const html = ar();
    expect(html).toContain('size: A4 portrait');
    expect(html).toContain('thead { display: table-header-group; }');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('dir="rtl"');
  });

  it('works in English, left to right', () => {
    const html = buildSettlementClientHtml(sample(), 'en', BRAND);
    expect(html).toContain('dir="ltr"');
    for (const w of ['>Orders<', 'Delivered', 'Returned', 'City', 'Emdad owes you']) expect(html).toContain(w);
  });

  it('escapes names and carries nothing about the carrier', () => {
    const html = ar();
    expect(html).toContain('Dala3 &lt;cosmatics&gt;');
    expect(html).not.toMatch(/3\.33|carrier|margin-cost|الناقل/i);
  });

  it('an amount staff adjusted on an order has its own column, so the row still adds up', () => {
    const html = ar(copyOf([line({ id: 'a', description: 'Order OMS-1', cod: '20', ship: '3', adj: '-1.5' })], { a: { status: 'delivered' } }));
    expect(html).toContain('>تعديل<');
    expect(html).toContain('−1.50');
    expect(html).toContain('+15.50');
  });

  it('writes a correction, a subscription and a half-open period in the language of the page', () => {
    const c = copyOf([line({ id: 'k', type: 'correction', description: 'Correction of STL-2026-00001: Order OMS-2026-09744', adj: '2' })], {}, { periodTo: null });
    expect(ar(c)).toContain('تصحيح على <bdi dir="ltr">STL-2026-00001</bdi>');
    expect(ar(c)).not.toContain('Correction of');
    expect(ar(c)).toContain('من <bdi dir="ltr">2026-11-01</bdi>');
    expect(buildSettlementClientHtml(c, 'en', BRAND)).toContain('from <bdi dir="ltr">2026-11-01</bdi>');
  });

  it('gives each product of an order its own line, with its quantity kept beside it', () => {
    const c = sample();
    c.statement!.tables[0].rows[0].products = 'Wax, 200 ml ×2, قطارة ×1';
    const html = ar(c);
    expect(html).toContain('<bdi>Wax, 200 ml</bdi> <bdi dir="ltr">×2</bdi>');
    expect(html).toContain('<bdi>قطارة</bdi> <bdi dir="ltr">×1</bdi>');
  });

  it('gives a large amount a wider column instead of letting it run into the next one', () => {
    const width = (cod: string) => {
      const html = ar(copyOf([line({ id: 'a', description: 'Order OMS-1', cod })], { a: { status: 'delivered' } }));
      return [...html.matchAll(/<col style="width:([\d.]+)%"/g)].map((m) => Number(m[1]))[4]; // after the four text columns
    };
    expect(width('1234567.89')).toBeGreaterThan(width('20'));
  });

  it('the client never learns that another company ships: no word for it in either language', () => {
    const hint = /carrier|courier|tracking|waybill|babel|sila|fatih|joud|sena|ناقل|شركة (ال)?شحن|شركات (ال)?شحن|بوليصة|مندوب/i;
    for (const lang of ['ar', 'en'] as const) {
      const text = buildSettlementClientHtml(sample(), lang, BRAND).replace(/<style>[\s\S]*?<\/style>/, '');
      expect(text).toContain('OMS-2026-09744');
      expect(text).not.toMatch(hint);
    }
  });

  it('marks a draft so it is not taken for the final amount', () => {
    expect(ar(copyOf([], {}, { status: 'draft' }))).toContain('مسودة');
  });

  it('names the file after the client and the settlement', () => {
    expect(settlementPdfFilename('STL-2026-00002', 'Dala3 cosmatics')).toBe('STL-2026-00002_Dala3_cosmatics.pdf');
  });
});
