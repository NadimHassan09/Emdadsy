import {
  amountText,
  escapeReportHtml as esc,
  fitWidth,
  ltr,
  plainMoney,
  reportDocument,
  reportSection,
  statusWord,
  type ReportBrand,
  type ReportColumn,
  type ReportLang,
} from '../../pdf/report-document';
import { shownCode } from '../../common/money/currency-totals';
import { currencyText } from '../../common/money/order-currency';
import { groupRows, sortRows } from '../../pdf/report-order';
import type { CodReportLayout } from './cod-report-layout';
import {
  ALL_CLIENTS_LABEL,
  buildCodReportView,
  codCurrencyBlocks,
  collectionStatusLabel,
  displayRecipientName,
  hasLira,
  parseCodAmount,
  payoutStatusLabel,
  summarizeCodRecords,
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
    noCity: 'بدون مدينة',
    noClient: 'بدون عميل',
    groupCollected: 'المحصّل:',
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
    noCity: 'No city',
    noClient: 'No client',
    groupCollected: 'Collected:',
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

const money = (value: number, currency: string) =>
  currency === 'SYP_NEW' ? ltr(value.toLocaleString('en-US', { maximumFractionDigits: 0 })) : plainMoney(value);

type Key = (r: CodExportRecord) => string | number | Date | null;
const dateOf = (value: Date | string | null | undefined) => (value ? new Date(value) : null);
const cityOf = (r: CodExportRecord) => r.city?.trim() || null;
const clientOf = (r: CodExportRecord) => r.companyName?.trim() || null;
const SORT_KEY: Record<CodReportLayout['sort'], Key> = {
  created: (r) => dateOf(r.createdAt),
  number: (r) => r.orderNumber,
  collected: (r) => dateOf(r.availableAt),
  paid: (r) => dateOf(r.paidOutAt),
  client: clientOf,
  city: cityOf,
  recipient: (r) => r.recipientName?.trim() || null,
  amount: (r) => parseCodAmount(r.currentAmount),
};
/** Collected first, returned near the end. */
const STATUS_ORDER = ['Collected', 'Not collected', 'Returned'];
const GROUP_KEY: Record<Exclude<CodReportLayout['group'], 'none'>, Key> = {
  client: clientOf,
  city: cityOf,
  status: (r) => {
    const at = STATUS_ORDER.indexOf(collectionStatusLabel(r.status));
    return at < 0 ? STATUS_ORDER.length : at;
  },
};

export function buildCodReportHtml(params: {
  records: CodExportRecord[];
  clientLabel: string;
  brand: ReportBrand;
  lang?: ReportLang;
  now?: Date;
  /** Without a sort, the records stay as they come: the list on the page. */
  layout?: Partial<CodReportLayout>;
}): string {
  const lang = params.lang ?? 'en';
  const t = TEXT[lang];
  const view = buildCodReportView(params.records, params.clientLabel);
  const everyone = view.clientLabel === ALL_CLIENTS_LABEL;
  const status = (label: string) => t.status[label] ?? label;
  const empty: CodCurrencySummary = { currency: 'USD', recordCount: 0, collected: 0, paidOut: 0, collectedUnpaid: 0, uncollected: 0, returned: 0 };

  // D-165: with lira on the paper every currency has its full name; a report without it stays as it was.
  const named = hasLira(view.records);
  const unit = (currency: string) => (currency === 'SYP_NEW' && lang === 'ar' ? 'ل.س' : shownCode(currency));
  // One block per currency: amounts of different currencies are never added.
  const totals = (view.summary.byCurrency.length ? view.summary.byCurrency : [empty])
    .map((c) => {
      const row = (label: string, value: number, cls = '') => `<tr><td>${esc(label)}</td><td class="${cls}">${money(value, c.currency)}</td></tr>`;
      const amount = named
        ? `${money(c.collected, c.currency)} ${esc(currencyText(c.currency, lang))}`
        : `<bdi dir="ltr">${plainMoney(c.collected)} ${esc(c.currency)}</bdi>`;
      return `<div class="result"><span>${esc(t.collected)}</span><strong>${amount}</strong></div>
  <table class="sum"><tbody>${row(t.paidOut, c.paidOut)}${row(t.collectedUnpaid, c.collectedUnpaid, 'plus')}${row(t.uncollected, c.uncollected)}${
    c.returned ? row(t.returned, c.returned) : ''
  }</tbody></table>`;
    })
    .join('');

  const { sort, dir = 'asc', group = 'none' } = params.layout ?? {};
  /** Per currency. A status group holds one kind of amount; any other group says how much of it was collected. */
  const groupAmount = (list: CodExportRecord[]) => {
    const amounts = summarizeCodRecords(list)
      .byCurrency.map((c) => ({ currency: c.currency, value: group === 'status' ? c.collected + c.uncollected + c.returned : c.collected }))
      .map((c) => `${money(c.value, c.currency)} <small>${esc(unit(c.currency))}</small>`)
      .join(' + ');
    return group === 'status' ? amounts : `${esc(t.groupCollected)} ${amounts}`;
  };
  const groupTitle = (r: CodExportRecord) =>
    group === 'status'
      ? esc(status(collectionStatusLabel(r.status)))
      : group === 'city'
        ? `<bdi>${esc(cityOf(r) ?? t.noCity)}</bdi>`
        : `<bdi>${esc(clientOf(r) ?? t.noClient)}</bdi>`;

  const orderNumber = (r: CodExportRecord) => r.orderNumber?.trim() || '—';
  type Column = ReportColumn & { cell: (r: CodExportRecord) => string };
  const columns: Column[] = [
    { label: t.order, width: fitWidth(15, view.records.map(orderNumber)), kind: 'code', cell: (r) => ltr(orderNumber(r)) },
    ...(everyone ? [{ label: t.client, width: 15, cell: (r: CodExportRecord) => `<bdi>${esc(r.companyName ?? '—')}</bdi>` }] : []),
    { label: t.recipient, width: 17, cell: (r) => `<bdi>${esc(displayRecipientName(r))}</bdi>` },
    { label: t.city, width: 10, cell: (r) => `<bdi>${esc(r.city?.trim() || '—')}</bdi>` },
    {
      label: t.amount,
      width: fitWidth(12, view.records.map((r) => `${amountText(parseCodAmount(r.currentAmount))}${unit(r.currency)}`)),
      kind: 'number',
      cell: (r) => `<b>${money(parseCodAmount(r.currentAmount), r.currency)}</b> <small>${esc(unit(r.currency))}</small>`,
    },
    {
      label: t.collection,
      width: 11,
      cell: (r) => {
        const label = collectionStatusLabel(r.status);
        return statusWord(status(label), label === 'Collected' ? 'done' : label === 'Returned' ? 'returned' : 'other');
      },
    },
    { label: t.payout, width: 12, cell: (r) => esc(status(payoutStatusLabel(r.status))) },
    { label: t.collectionDate, width: 10.5, kind: 'date', cell: (r) => ltr(codReportDay(r.availableAt)) },
    { label: t.payoutDate, width: 11.5, kind: 'date', cell: (r) => ltr(codReportDay(r.paidOutAt)) },
  ];

  const section = (list: CodExportRecord[]) => {
    const sorted = sort ? sortRows(list, SORT_KEY[sort], dir, SORT_KEY.number) : list;
    const groups = group === 'none' ? null : groupRows(sorted, GROUP_KEY[group], group === sort ? dir : 'asc');
    return reportSection({
      tone: 'plus',
      title: named ? `${t.section}: ${currencyText(list[0].currency, lang)}` : t.section,
      count: t.count(list.length),
      columns,
      rows: (groups?.flat() ?? sorted).map((r) => columns.map((c) => c.cell(r))),
      groups: groups?.map((g) => ({ title: groupTitle(g[0]), count: t.count(g.length), size: g.length, note: groupAmount(g) })),
    });
  };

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
        ? codCurrencyBlocks(view.records).map(section).join('')
        : `<p class="empty">${esc(t.empty)}</p>`
    }`,
  });
}
