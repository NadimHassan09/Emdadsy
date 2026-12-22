import {
  amountText,
  escapeReportHtml as esc,
  fitWidth,
  ltr,
  plainMoney,
  reportDocument,
  reportSection,
  type ReportBrand,
  type ReportColumn,
  type ReportLang,
} from '../../pdf/report-document';
import {
  ALL_CLIENTS_LABEL,
  buildCodReportView,
  collectionStatusLabel,
  displayRecipientName,
  parseCodAmount,
  payoutStatusLabel,
  type CodCurrencySummary,
  type CodExportRecord,
} from './cod-export.util';

/** P-007 (client 2026-12-19): the COD report on the same A4 page as the settlement client copy, Arabic or English. */
const TEXT = {
  ar: {
    title: 'تقرير التحصيل',
    client: 'العميل',
    allClients: 'كل العملاء',
    records: 'عدد السجلات',
    reportDate: 'تاريخ التقرير',
    collected: 'إجمالي المبالغ المحصّلة',
    paidOut: 'مدفوع للعميل',
    collectedUnpaid: 'محصّل ولم يُدفع بعد',
    uncollected: 'لم يُحصّل بعد',
    returned: 'مرتجع (غير محسوب في المجموع)',
    section: 'سجلات التحصيل',
    count: (n: number) => `العدد: ${n}`,
    order: 'رقم الطلب',
    recipient: 'المستلم',
    city: 'المدينة',
    amount: 'المبلغ',
    collection: 'حالة التحصيل',
    payout: 'الدفع للعميل',
    collectionDate: 'تاريخ التحصيل',
    payoutDate: 'تاريخ الدفع',
    empty: 'لا توجد سجلات تحصيل مطابقة للفلاتر الحالية.',
    status: {
      Collected: 'محصّل',
      Returned: 'مرتجع',
      'Invalidated (delivery reverted)': 'ملغى',
      'Not collected': 'غير محصّل',
      Settled: 'مدفوع',
      'Paid out before settlements': 'مدفوع',
      'Not paid out': 'لم يُدفع',
    } as Record<string, string>,
  },
  en: {
    title: 'COD Report',
    client: 'Client',
    allClients: ALL_CLIENTS_LABEL,
    records: 'Records',
    reportDate: 'Report date',
    collected: 'Total collected',
    paidOut: 'Paid out to the client',
    collectedUnpaid: 'Collected, not yet paid out',
    uncollected: 'Not yet collected',
    returned: 'Returned (not in the total)',
    section: 'COD records',
    count: (n: number) => `Count: ${n}`,
    order: 'OMS Order ID',
    recipient: 'Buyer / Recipient Name',
    city: 'City',
    amount: 'COD Amount',
    collection: 'Collection Status',
    payout: 'Client Payout Status',
    collectionDate: 'Collection Date',
    payoutDate: 'Client Payout Date',
    empty: 'No COD records match the current filters.',
    // The client reads that he was paid; how the system recorded it is staff wording.
    status: { Settled: 'Paid out', 'Paid out before settlements': 'Paid out', 'Invalidated (delivery reverted)': 'Cancelled' } as Record<string, string>,
  },
} as const;

/** The same (UTC) day as the Excel export of these records. */
export function codReportDay(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toISOString().slice(0, 10);
}

export function buildCodReportHtml(params: {
  records: CodExportRecord[];
  clientLabel: string;
  brand: ReportBrand;
  lang?: ReportLang;
  now?: Date;
}): string {
  const lang = params.lang ?? 'en';
  const t = TEXT[lang];
  const view = buildCodReportView(params.records, params.clientLabel);
  const everyone = view.clientLabel === ALL_CLIENTS_LABEL;
  const status = (label: string) => t.status[label] ?? label;
  const empty: CodCurrencySummary = { currency: 'USD', recordCount: 0, collected: 0, paidOut: 0, collectedUnpaid: 0, uncollected: 0, returned: 0 };

  // One block per currency: amounts of different currencies are never added.
  const totals = (view.summary.byCurrency.length ? view.summary.byCurrency : [empty])
    .map((c) => {
      const row = (label: string, value: number, cls = '') => `<tr><td>${esc(label)}</td><td class="${cls}">${plainMoney(value)}</td></tr>`;
      return `<div class="result"><span>${esc(t.collected)}</span><strong><bdi dir="ltr">${plainMoney(c.collected)} ${esc(c.currency)}</bdi></strong></div>
  <table class="sum"><tbody>${row(t.paidOut, c.paidOut)}${row(t.collectedUnpaid, c.collectedUnpaid, 'plus')}${row(t.uncollected, c.uncollected)}${
    c.returned ? row(t.returned, c.returned) : ''
  }</tbody></table>`;
    })
    .join('');

  const orderNumber = (r: CodExportRecord) => r.orderNumber?.trim() || '—';
  type Column = ReportColumn & { cell: (r: CodExportRecord) => string };
  const columns: Column[] = [
    { label: t.order, width: fitWidth(15, view.records.map(orderNumber)), kind: 'code', cell: (r) => ltr(orderNumber(r)) },
    ...(everyone ? [{ label: t.client, width: 15, cell: (r: CodExportRecord) => `<bdi>${esc(r.companyName ?? '—')}</bdi>` }] : []),
    { label: t.recipient, width: 17, cell: (r) => `<bdi>${esc(displayRecipientName(r))}</bdi>` },
    { label: t.city, width: 10, cell: (r) => `<bdi>${esc(r.city?.trim() || '—')}</bdi>` },
    {
      label: t.amount,
      width: fitWidth(12, view.records.map((r) => `${amountText(parseCodAmount(r.currentAmount))}${r.currency}`)),
      kind: 'number',
      cell: (r) => `<b>${plainMoney(parseCodAmount(r.currentAmount))}</b> <small>${esc(r.currency)}</small>`,
    },
    {
      label: t.collection,
      width: 11,
      cell: (r) => {
        const label = collectionStatusLabel(r.status);
        return `<span class="${label === 'Collected' ? 'plus' : label === 'Not collected' ? '' : 'minus'}">${esc(status(label))}</span>`;
      },
    },
    { label: t.payout, width: 12, cell: (r) => esc(status(payoutStatusLabel(r.status))) },
    { label: t.collectionDate, width: 10.5, kind: 'date', cell: (r) => ltr(codReportDay(r.availableAt)) },
    { label: t.payoutDate, width: 11.5, kind: 'date', cell: (r) => ltr(codReportDay(r.paidOutAt)) },
  ];

  return reportDocument({
    lang,
    brand: params.brand,
    title: t.title,
    facts: [
      { label: t.client, html: `<bdi>${esc(everyone ? t.allClients : view.clientLabel)}</bdi>` },
      { label: t.records, html: ltr(String(view.records.length)) },
      { label: t.reportDate, html: ltr(codReportDay(params.now ?? new Date())) },
    ],
    body: `${totals}${
      view.records.length
        ? reportSection({
            tone: 'plus',
            title: t.section,
            count: t.count(view.records.length),
            columns,
            rows: view.records.map((r) => columns.map((c) => c.cell(r))),
          })
        : `<p class="empty">${esc(t.empty)}</p>`
    }`,
  });
}
