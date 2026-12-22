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
});
