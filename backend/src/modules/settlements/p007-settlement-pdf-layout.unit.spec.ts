/** P-007 (client 2026-12-22): the admin chooses how the orders of the client's PDF are sorted and grouped. */
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { buildClientCopy } from './settlement-client-copy';
import { buildSettlementClientHtml } from './settlement-client-pdf';
import { loadLineDetails, type LineDetails } from './settlement-line-details';
import {
  chosenPdfLayout,
  SaveSettlementPdfLayoutDto,
  savedPdfLayout,
  SettlementPdfQueryDto,
  STANDARD_PDF_LAYOUT,
  type SettlementPdfLayout,
} from './settlement-pdf-layout';

const d = (v: string) => new Prisma.Decimal(v);
const BRAND = { companyName: 'EMDAD', companyNameAr: 'إمداد', logoDataUri: null, fontFaceCss: '' } as never;

type O = { n: string; status?: string; cod?: string; ship?: string; city?: string | null; name?: string; done?: string; created?: string; shipped?: string };
const ORDERS: O[] = [
  { n: '103', cod: '40', ship: '3', city: 'حلب', name: 'سامر', done: '2026-12-05T10:00:00Z', created: '2026-12-01T10:00:00Z', shipped: '2026-12-02T10:00:00Z' },
  { n: '101', status: 'returned', ship: '2', city: 'دمشق', name: 'أحمد', done: '2026-12-03T10:00:00Z', created: '2026-12-02T10:00:00Z', shipped: '2026-12-04T10:00:00Z' },
  // 22:30 in UTC is already the next day in Syria.
  { n: '102', cod: '25', ship: '3', city: 'حلب', name: 'ليلى', done: '2026-12-04T22:30:00Z', created: '2026-12-03T10:00:00Z', shipped: '2026-12-03T10:00:00Z' },
  { n: '104', status: 'out_for_delivery', cod: '30', city: null, name: 'عمر', created: '2026-12-04T10:00:00Z' },
];

function html(layout?: Partial<SettlementPdfLayout>, lang: 'ar' | 'en' = 'ar', orders = ORDERS) {
  const lines = orders.map((o) => {
    const cod = d(o.cod ?? '0');
    const ship = d(o.ship ?? '0');
    return {
      id: o.n, lineType: 'oms_order', sourceType: 'oms_order', sourceId: o.n, description: `Order OMS-2026-${o.n}`, occurredAt: null,
      codAmount: cod, fulfillmentFee: d('0'), shippingFee: ship, codFee: d('0'), subscriptionFee: d('0'), adjustment: d('0'),
      carrierCost: d('9.99'), net: cod.minus(ship), reason: null, correctsLineId: null, removedAt: null,
    };
  });
  const details = new Map<string, LineDetails>(
    orders.map((o) => [
      o.n,
      {
        recipient: o.name ?? null, products: 'P ×1', orderStatus: o.status ?? 'delivered', city: o.city ?? null,
        doneAt: o.done ? new Date(o.done) : null, createdAt: o.created ? new Date(o.created) : null, shippedAt: o.shipped ? new Date(o.shipped) : null,
      },
    ]),
  );
  const copy = buildClientCopy(
    { id: 'x', number: 'STL-1', status: 'issued', periodFrom: null, periodTo: null, paymentReference: null, net: lines.reduce((s, l) => s.plus(l.net), d('0')), company: { id: 'c', name: 'C' }, lines: lines as never },
    details,
  );
  return buildSettlementClientHtml(copy, lang, BRAND, layout ? { ...STANDARD_PDF_LAYOUT, ...layout } : undefined);
}
const order = (h: string) => [...h.matchAll(/OMS-2026-(\d+)/g)].map((m) => m[1]);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const groups = (h: string) => [...h.matchAll(/<tr class="group">(.*?)<\/tr>/gs)].map((m) => text(m[1]));

describe('P-007 sorting the orders of the PDF', () => {
  it('without a choice it stays as the client approved it: delivered, then the rest, then returned', () => {
    expect(order(html())).toEqual(['102', '103', '104', '101']);
    expect(html()).toBe(html(STANDARD_PDF_LAYOUT));
  });

  it.each<[Partial<SettlementPdfLayout>, string[]]>([
    [{ sort: 'status', dir: 'desc' }, ['101', '104', '102', '103']],
    [{ sort: 'number' }, ['101', '102', '103', '104']],
    [{ sort: 'number', dir: 'desc' }, ['104', '103', '102', '101']],
    [{ sort: 'created', dir: 'desc' }, ['104', '102', '101', '103']],
    [{ sort: 'recipient' }, ['101', '103', '104', '102']],
    [{ sort: 'cod', dir: 'desc' }, ['103', '104', '102', '101']],
    [{ sort: 'net' }, ['101', '102', '104', '103']],
  ])('%j', (layout, expected) => {
    expect(order(html(layout))).toEqual(expected);
  });

  it('order numbers are compared as numbers: 99 comes before 101', () => {
    expect(order(html({ sort: 'number' }, 'ar', [ORDERS[0], ORDERS[1], { n: '99', cod: '1' }]))).toEqual(['99', '101', '103']);
  });

  it('the delivery date is the return date for a returned order, and an order without one stays last both ways', () => {
    expect(order(html({ sort: 'date' }))).toEqual(['101', '102', '103', '104']);
    expect(order(html({ sort: 'date', dir: 'desc' }))).toEqual(['103', '102', '101', '104']);
    expect(order(html({ sort: 'shipped' }))).toEqual(['103', '102', '101', '104']);
    expect(order(html({ sort: 'shipped', dir: 'desc' }))).toEqual(['101', '102', '103', '104']);
    expect(order(html({ sort: 'city', dir: 'desc' })).at(-1)).toBe('104');
  });

  it('shows the date it is sorted by, as the day in Syria, and no date otherwise', () => {
    const byDate = text(html({ sort: 'date' }));
    expect(byDate).toContain('OMS-2026-102 مسلّم 2026-12-05');
    expect(byDate).toContain('OMS-2026-101 مرتجع 2026-12-03');
    expect(text(html({ sort: 'shipped' }, 'en'))).toContain('OMS-2026-103 Delivered Shipped 2026-12-02');
    expect(text(html({ sort: 'created' }, 'en'))).toContain('OMS-2026-104 Out for delivery Created 2026-12-04');
    expect(text(html({ sort: 'number' }))).not.toMatch(/2026-12-0/);
  });
});

describe('P-007 grouping the orders of the PDF', () => {
  it('each group has a light heading with its count and its own amounts, and the totals do not change', () => {
    const h = html({ group: 'city', sort: 'number' });
    expect(groups(h)).toEqual([
      'حلب العدد: 2 +65.00 −6.00 0.00 +59.00',
      'دمشق العدد: 1 0.00 −2.00 0.00 −2.00',
      'بدون مدينة العدد: 1 +30.00 0.00 0.00 +30.00',
    ]);
    expect(order(h)).toEqual(['102', '103', '101', '104']);
    const total = (x: string) => /<tr class="total">.*?<\/tr>/s.exec(x)![0];
    expect(total(h)).toBe(total(html()));
    expect(h.match(/<table class="section/g)).toHaveLength(1);
  });

  it('by status: delivered first, returned last, in the same quiet heading as any other group', () => {
    const h = html({ group: 'status', sort: 'number' });
    expect(groups(h).map((g) => g.split(' العدد')[0])).toEqual(['مسلّم', 'خارج للتسليم', 'مرتجع']);
    expect(h).not.toMatch(/class="section minus|class="group [a-z]/);
  });

  it('by day: the groups follow the direction of the date, and the day is not repeated on each order', () => {
    const h = html({ group: 'day', sort: 'date', dir: 'desc' });
    expect(groups(h).map((g) => g.split(' العدد')[0])).toEqual(['2026-12-05', '2026-12-03', 'بدون تاريخ']);
    expect(text(h).match(/2026-12-03/g)).toHaveLength(1);
  });

  it('makes room for a group amount that is much larger than the total', () => {
    const many = (n: number, o: O): O[] => Array.from({ length: n }, (_, i) => ({ ...o, n: `${o.n}${i}` }));
    const orders = [...many(100, { n: '1', cod: '153', ship: '3' }), ...many(100, { n: '2', status: 'returned', ship: '149.5' })];
    const net = (h: string) => Number([.../<colgroup>(.*?)<\/colgroup>/s.exec(h)![1].matchAll(/width:([\d.]+)%/g)].at(-1)![1]);
    expect(groups(html({ group: 'status' }, 'ar', orders))[0]).toContain('+15,000.00');
    expect(net(html({ group: 'status' }, 'ar', orders))).toBeGreaterThan(net(html({}, 'ar', orders)));
  });

  it('groups only the online orders, and never prints a carrier cost', () => {
    expect(html({ group: 'city' })).not.toContain('9.99');
    expect(groups(html({ group: 'none' }))).toEqual([]);
  });
});

describe('P-007 the choice itself', () => {
  it('a saved choice that is missing or damaged falls back to the approved order', () => {
    expect(savedPdfLayout(null)).toEqual(STANDARD_PDF_LAYOUT);
    expect(savedPdfLayout('x')).toEqual(STANDARD_PDF_LAYOUT);
    expect(savedPdfLayout({ sort: 'carrier', dir: 'desc', group: 'city' })).toEqual({ sort: 'status', dir: 'desc', group: 'city' });
  });

  it('a choice for one PDF wins over the saved one', () => {
    const saved = { sort: 'city', dir: 'asc', group: 'city' };
    expect(chosenPdfLayout({}, saved)).toEqual(saved);
    expect(chosenPdfLayout({ sort: 'number', dir: 'desc', group: 'none' }, saved)).toEqual({ sort: 'number', dir: 'desc', group: 'none' });
  });

  it('refuses a choice that does not exist, and saving needs all three', () => {
    const errors = (dto: object) => validateSync(dto).map((e) => e.property);
    expect(errors(plainToInstance(SettlementPdfQueryDto, { lang: 'ar' }))).toEqual([]);
    expect(errors(plainToInstance(SettlementPdfQueryDto, { sort: 'carrier' }))).toEqual(['sort']);
    expect(errors(plainToInstance(SaveSettlementPdfLayoutDto, { sort: 'city' })).sort()).toEqual(['dir', 'group']);
  });

  it('reads the dates from the order: delivered or returned, whichever it is', async () => {
    const row = (id: string, status: string) => ({
      id, status, recipientName: 'r', city: 'c', lines: [], createdAt: new Date(1), outForDeliveryAt: new Date(2), deliveredAt: new Date(3), returnedAt: new Date(4),
    });
    const db = { omsOrder: { findMany: async () => [row('a', 'delivered'), row('b', 'returned'), row('c', 'out_for_delivery')] } };
    const map = await loadLineDetails(db as never, ['a', 'b', 'c'].map((sourceId) => ({ sourceType: 'oms_order', sourceId })));
    expect(map.get('a')).toMatchObject({ doneAt: new Date(3), createdAt: new Date(1), shippedAt: new Date(2) });
    expect(map.get('b')?.doneAt).toEqual(new Date(4));
    expect(map.get('c')?.doneAt).toBeNull();
  });
});
