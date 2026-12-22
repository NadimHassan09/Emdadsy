/** P-007 (client 2026-12-19): the COD report names the chosen client and is a readable A4 page. */
import { codReportClientLabel, type CodExportRecord } from './cod-export.util';
import { buildCodReportHtml } from './cod-export-pdf.util';

const BRAND = { companyName: 'EMDAD', companyNameAr: 'إمداد', logoDataUri: 'data:image/png;base64,AAAA', fontFaceCss: '' };
const rec = (o: Partial<CodExportRecord>): CodExportRecord => ({
  id: '1',
  companyName: 'Glow Mart',
  omsOrderId: 'o',
  orderNumber: 'OMS-1',
  outboundOrderNumber: null,
  recipientName: 'هيثم',
  city: 'حلب',
  trackingNumber: null,
  currentAmount: '85',
  currency: 'USD',
  status: 'available',
  availableAt: null,
  paidOutAt: null,
  ...o,
});

describe('P-007 COD report', () => {
  it('uses the filtered client, also when rows are ticked', () => {
    expect(codReportClientLabel('Glow Mart', [])).toBe('Glow Mart');
  });

  it('without a client filter, names the client when every row is his', () => {
    expect(codReportClientLabel(null, [rec({}), rec({ id: '2' })])).toBe('Glow Mart');
  });

  it('says all clients only when the rows really belong to several, or there are none', () => {
    expect(codReportClientLabel(null, [rec({}), rec({ companyName: 'Madino' })])).toBe('All Clients');
    expect(codReportClientLabel(null, [rec({}), rec({ companyName: null })])).toBe('All Clients');
    expect(codReportClientLabel(null, [])).toBe('All Clients');
  });

  it('shows the client in the Arabic report, the city, and Arabic headings', () => {
    const html = buildCodReportHtml({ records: [rec({})], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' });
    for (const w of ['dir="rtl"', 'Glow Mart', 'تقرير التحصيل', 'المدينة', 'حلب', 'size: A4 portrait']) expect(html).toContain(w);
    expect(html).not.toContain('All Clients');
  });

  it('tells the rows apart by client only when there are several clients', () => {
    const one = buildCodReportHtml({ records: [rec({})], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' });
    const many = buildCodReportHtml({ records: [rec({}), rec({ companyName: 'Madino' })], clientLabel: 'All Clients', brand: BRAND, lang: 'ar' });
    expect(one.split('Glow Mart').length - 1).toBe(1);
    expect(many).toContain('Madino');
    expect(many).toContain('كل العملاء');
  });

  it('tells the client that a payout is paid, not how the system recorded it', () => {
    for (const lang of ['ar', 'en'] as const) {
      const html = buildCodReportHtml({ records: [rec({ status: 'paid_out' }), rec({ status: 'settled' })], clientLabel: 'Glow Mart', brand: BRAND, lang });
      expect(html).not.toMatch(/before settlements|قبل التسويات/);
      expect(html).toContain(lang === 'ar' ? '>مدفوع<' : '>Paid out<');
    }
  });

  it('never prints an internal id when the order has no number', () => {
    const html = buildCodReportHtml({ records: [rec({ orderNumber: null, omsOrderId: 'internal-id' })], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' });
    expect(html).not.toContain('internal-id');
  });

  it('a returned order is a word in the soft red of the settlement, a collected one in green (client 2026-12-22)', () => {
    const html = buildCodReportHtml({ records: [rec({ status: 'returned' })], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' });
    expect(html).toContain('<span class="status returned">مرتجع</span>');
    expect(buildCodReportHtml({ records: [rec({})], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' })).toContain('<span class="status done">محصّل</span>');
  });

  it('keeps currencies apart in the totals', () => {
    const html = buildCodReportHtml({ records: [rec({}), rec({ currency: 'SYP', currentAmount: '200' })], clientLabel: 'Glow Mart', brand: BRAND, lang: 'ar' });
    expect(html).toContain('85.00');
    expect(html).toContain('200.00');
    expect(html).not.toContain('285.00');
  });

  describe('sorting and grouping (client 2026-12-22)', () => {
    const rows = [
      rec({ orderNumber: 'OMS-3', city: 'حلب', currentAmount: '30', createdAt: '2026-12-03' }),
      rec({ orderNumber: 'OMS-1', city: 'دمشق', currentAmount: '20', status: 'returned', companyName: 'Madino', createdAt: '2026-12-02' }),
      rec({ orderNumber: 'OMS-10', city: null, currentAmount: '5', status: 'pending', createdAt: '2026-12-01' }),
      rec({ orderNumber: 'OMS-2', city: 'حلب', currentAmount: '7', currency: 'SYP', availableAt: '2026-12-09', createdAt: '2026-11-30' }),
    ];
    const html = (layout?: object) => buildCodReportHtml({ records: rows, clientLabel: 'All Clients', brand: BRAND, lang: 'en', layout });
    const order = (h: string) => [...h.matchAll(/OMS-(\d+)/g)].map((m) => m[1]);
    const groups = (h: string) =>
      [...h.matchAll(/<tr class="group">(.*?)<\/tr>/gs)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

    it('without a choice it follows the list on the page, and the default choice is that list', () => {
      expect(order(html())).toEqual(['3', '1', '10', '2']);
      expect(html({ sort: 'created', dir: 'desc', group: 'none' })).toBe(html());
    });

    it('sorts by number and by amount, and a record without the date stands last', () => {
      expect(order(html({ sort: 'number' }))).toEqual(['1', '2', '3', '10']);
      expect(order(html({ sort: 'amount', dir: 'desc' }))).toEqual(['3', '1', '2', '10']);
      // Only OMS-2 has a collection date; the others follow it by number, whichever way the dates go.
      for (const dir of ['asc', 'desc']) expect(order(html({ sort: 'collected', dir }))).toEqual(['2', '1', '3', '10']);
    });

    it('a group says what was collected in it, and never adds two currencies', () => {
      expect(groups(html({ group: 'city', sort: 'number' }))).toEqual([
        'حلب Count: 2 Collected: 7.00 SYP + 30.00 USD',
        'دمشق Count: 1 Collected: 0.00 USD',
        'No city Count: 1 Collected: 0.00 USD',
      ]);
    });

    it('by status: collected first, returned last, each with its own amount', () => {
      expect(groups(html({ group: 'status' }))).toEqual(['Collected Count: 2 7.00 SYP + 30.00 USD', 'Not collected Count: 1 5.00 USD', 'Returned Count: 1 20.00 USD']);
    });

    it('by client', () => {
      expect(groups(html({ group: 'client' })).map((g) => g.split(' Count')[0])).toEqual(['Glow Mart', 'Madino']);
    });
  });
});
