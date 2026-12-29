/**
 * P-007 (client 2026-12-19): the client copy of a settlement as an A4 document. Every order is listed once (the
 * separate collection table repeated them), in one table with its city and status, sorted and grouped as the admin
 * chose. Built from `buildClientCopy`, so it can only show what the client may see.
 * D-180: one part per currency. The lira part comes first and names no dollar; the dollars start on a new page.
 */
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';

import { toDecimal } from '../../common/money/money';
import { currencyText } from '../../common/money/order-currency';
import { resolveBranding } from '../../pdf/branding';
import { PdfService } from '../../pdf/pdf.service';
import {
  amountText,
  escapeReportHtml as esc,
  fitWidth,
  ltr,
  plainMoney,
  REPORT_PDF_OPTIONS,
  reportDocument,
  reportFooterTemplate,
  reportSection,
  signedMoney,
  statusWord,
  type ReportBrand,
  type ReportColumn,
  type ReportLang,
  type ReportTone,
} from '../../pdf/report-document';
import { groupRows, sortRows } from '../../pdf/report-order';
import type { buildClientCopy } from './settlement-client-copy';
import { STANDARD_PDF_LAYOUT, type SettlementPdfLayout } from './settlement-pdf-layout';

export type SettlementClientCopy = ReturnType<typeof buildClientCopy>;
type Part = SettlementClientCopy['parts'][number];
type Row = Part['statement']['tables'][number]['rows'][number];

const TEXT = {
  ar: {
    title: 'كشف تسوية',
    client: 'العميل',
    period: 'الفترة',
    status: 'الحالة',
    payment: 'مرجع الدفع',
    statuses: { draft: 'مسودة', issued: 'صادرة', settled: 'مسددة', cancelled: 'ملغاة' } as Record<string, string>,
    draftNote: 'هذه مسودة، وقد تتغير المبالغ قبل إصدار التسوية.',
    cancelledNote: 'هذه التسوية ملغاة.',
    owesYou: 'مستحق لكم لدى إمداد',
    youOwe: 'مستحق عليكم لإمداد',
    even: 'لا يوجد مبلغ مستحق',
    paidToYou: 'مبلغ مدفوع لكم من إمداد',
    paidByYou: 'مبلغ مدفوع منكم لإمداد',
    notPayable: 'مبلغ ملغى وغير مستحق',
    cod: 'المبالغ المحصّلة من زبائنكم',
    charges: 'رسوم إمداد',
    adjustments: 'تعديلات',
    currency: { USD: 'جميع المبالغ بالدولار الأمريكي.', SYP_NEW: 'جميع المبالغ بالليرة السورية الجديدة.' },
    part: (n: number, of: number) => `الجزء ${n} من ${of}`,
    orders: 'الطلبات',
    inbound: 'طلبات الوارد',
    outbound: 'طلبات الصادر',
    subscription: 'الاشتراك',
    other: 'تعديلات وبنود أخرى',
    count: (n: number) => `العدد: ${n}`,
    total: 'المجموع',
    order: 'رقم الطلب',
    recipient: 'المستلم',
    city: 'المدينة',
    products: 'المنتج',
    codAmount: 'التحصيل',
    codFee: 'رسوم التحصيل',
    shippingFee: 'الشحن',
    fulfillmentFee: 'التجهيز',
    subscriptionFee: 'الاشتراك',
    adjustment: 'تعديل',
    amount: 'المبلغ',
    from: 'من',
    to: 'إلى',
    until: 'حتى',
    correction: (n: string) => `تصحيح على ${ltr(n)}`,
    net: 'الصافي',
    item: 'البيان',
    empty: 'لا توجد بنود في هذه التسوية.',
    noCity: 'بدون مدينة',
    noDay: 'بدون تاريخ',
    created: 'أُنشئ',
    shipped: 'شُحن',
    subscriptionLine: (a: string, b: string) => `اشتراك من ${ltr(a)} إلى ${ltr(b)}`,
    orderStatuses: {
      delivered: 'مسلّم',
      returned: 'مرتجع',
      waiting_for_confirmation: 'بانتظار التأكيد',
      confirmed_waiting_for_admin_approval: 'بانتظار موافقة الإدارة',
      ready_to_ship: 'جاهز للشحن',
      out_for_delivery: 'خارج للتسليم',
      failed_delivery: 'خارج للتسليم',
      cancelled: 'ملغي',
      fallback: 'قيد المعالجة',
    } as Record<string, string>,
  },
  en: {
    title: 'Settlement statement',
    client: 'Client',
    period: 'Period',
    status: 'Status',
    payment: 'Payment reference',
    statuses: { draft: 'Draft', issued: 'Issued', settled: 'Settled', cancelled: 'Cancelled' } as Record<string, string>,
    draftNote: 'This is a draft. The amounts can change before the settlement is issued.',
    cancelledNote: 'This settlement is cancelled.',
    owesYou: 'Emdad owes you',
    youOwe: 'You owe Emdad',
    even: 'Nothing is owed',
    paidToYou: 'Paid to you by Emdad',
    paidByYou: 'Paid by you to Emdad',
    notPayable: 'Cancelled, not payable',
    cod: 'Collected from your customers',
    charges: 'Emdad fees',
    adjustments: 'Adjustments',
    currency: { USD: 'All amounts are in US dollars.', SYP_NEW: 'All amounts are in new Syrian pounds.' },
    part: (n: number, of: number) => `Part ${n} of ${of}`,
    orders: 'Orders',
    inbound: 'Inbound orders',
    outbound: 'Outbound orders',
    subscription: 'Subscription',
    other: 'Adjustments and other items',
    count: (n: number) => `Count: ${n}`,
    total: 'Total',
    order: 'Order',
    recipient: 'Recipient',
    city: 'City',
    products: 'Product',
    codAmount: 'Collected',
    codFee: 'Collection fee',
    shippingFee: 'Shipping',
    fulfillmentFee: 'Fulfillment',
    subscriptionFee: 'Subscription',
    adjustment: 'Adjustment',
    amount: 'Amount',
    from: 'from',
    to: 'to',
    until: 'until',
    correction: (n: string) => `Correction of ${ltr(n)}`,
    net: 'Net',
    item: 'Item',
    empty: 'This settlement has no items.',
    noCity: 'No city',
    noDay: 'No date',
    created: 'Created',
    shipped: 'Shipped',
    subscriptionLine: (a: string, b: string) => `Subscription from ${ltr(a)} to ${ltr(b)}`,
    orderStatuses: {
      delivered: 'Delivered',
      returned: 'Returned',
      waiting_for_confirmation: 'Waiting for confirmation',
      confirmed_waiting_for_admin_approval: 'Waiting for approval',
      ready_to_ship: 'Ready for shipping',
      out_for_delivery: 'Out for delivery',
      failed_delivery: 'Out for delivery',
      cancelled: 'Cancelled',
      fallback: 'Processing',
    } as Record<string, string>,
  },
} as const;

const AMOUNTS = ['codAmount', 'codFee', 'shippingFee', 'fulfillmentFee', 'subscriptionFee', 'adjustment', 'net'] as const;
type AmountKey = (typeof AMOUNTS)[number];
/** The narrowest each amount column may be, in percent: room for its heading. */
const LEAST: Record<AmountKey, number> = { codAmount: 9, codFee: 8.5, shippingFee: 8.5, fulfillmentFee: 10, subscriptionFee: 10, adjustment: 10, net: 9.5 };
/** Fees are stored positive; on the page they are taken off. */
const IS_FEE = new Set<AmountKey>(['codFee', 'shippingFee', 'fulfillmentFee', 'subscriptionFee']);
const effect = (key: AmountKey, amount: number) => (IS_FEE.has(key) ? -amount : amount);
const sumOf = (rows: Row[], key: AmountKey) => rows.reduce((s, r) => s.plus(toDecimal(r[key])), toDecimal(0));

/** Raw statuses that read the same to the client. */
const SAME_STATUS: Record<string, string> = { completed: 'delivered', return_pending_receipt: 'returned' };
const statusOf = (r: Row) => SAME_STATUS[r.orderStatus ?? ''] ?? r.orderStatus ?? '';
/** Delivered orders first, returned ones after them. */
const rank = (r: Row) => (statusOf(r) === 'delivered' ? 0 : statusOf(r) === 'returned' ? 2 : 1);

const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);
/** The day of a moment as people in Syria read it (UTC+3 all year). */
const syriaDay = (d: Date | null) => (d ? day(new Date(new Date(d).getTime() + 3 * 3_600_000)) : null);
/** "Wax ×2, Drops ×1": each product on its own line, its quantity kept beside it. */
const productsHtml = (products: string | null) => {
  const items = [...(products ?? '').matchAll(/(.+?) ×([\d.]+)(?:, |$)/g)];
  if (items.length === 0) return esc(products || '—');
  return items.map(([, name, qty]) => `<span class="line"><bdi>${esc(name)}</bdi> ${ltr(`×${qty}`)}</span>`).join('');
};
/** "Order OMS-2026-09749" → "OMS-2026-09749"; any other text stays as written. */
const orderNumber = (description: string) => /^[A-Za-z ]+ (\S*\d\S*)$/.exec(description.trim())?.[1] ?? description;

/** What each choice sorts or groups the online orders by. */
const SORT_KEY: Record<SettlementPdfLayout['sort'], (r: Row) => string | number | Date | null> = {
  status: rank,
  number: (r) => orderNumber(r.description),
  date: (r) => r.doneAt,
  created: (r) => r.orderCreatedAt,
  shipped: (r) => r.shippedAt,
  city: (r) => r.city,
  recipient: (r) => r.recipient?.trim() ?? null,
  cod: (r) => Number(r.codAmount),
  net: (r) => Number(r.net),
};
/** Grouped by the value it is also sorted by, the groups follow that direction; otherwise they ascend. */
const GROUP_SORT = { status: 'status', city: 'city', day: 'date' } as const;

/** The amounts of one currency: the result, the totals and a table for each kind of line. */
function partHtml(copy: SettlementClientCopy, part: Part, lang: ReportLang, layout: SettlementPdfLayout): string {
  const t = TEXT[lang];
  const { statement, currency } = part;
  const lira = currency === 'SYP_NEW';
  const decimals = lira ? 0 : 2;
  const signed = (value: number) => signedMoney(value, decimals);
  /** With lira on the settlement every table names its currency; dollars alone read as they always did. */
  const several = copy.parts.length > 1;
  const named = (title: string) => (lira || several ? `${title} · ${currencyText(currency, lang)}` : title);
  const rowsOf = (key: string) => statement.tables.find((x) => x.key === key)?.rows ?? [];

  type Text = { label: string; width: number; kind?: ReportColumn['kind']; cell: (r: Row) => string };
  const name = (value: string | null | undefined) => `<bdi>${esc(value?.trim() || '—')}</bdi>`;
  const order: Text = {
    label: t.order,
    width: fitWidth(15, statement.tables.flatMap((x) => (x.key === 'subscription' || x.key === 'other' ? [] : x.rows.map((r) => orderNumber(r.description))))),
    kind: 'code',
    cell: (r) => ltr(orderNumber(r.description)),
  };
  const recipient: Text = { label: t.recipient, width: 14, cell: (r) => name(r.recipient) };
  const city: Text = { label: t.city, width: 11.5, cell: (r) => name(r.city) };
  const products: Text = { label: t.products, width: 20, cell: (r) => productsHtml(r.products) };
  /** The status stands small under the order number, never as a section of its own. */
  const STATE = { delivered: 'done', returned: 'returned' } as Record<string, 'done' | 'returned'>;
  const statusText = (r: Row) => t.orderStatuses[statusOf(r)] ?? t.orderStatuses.fallback;
  /** The date the orders are sorted by is shown, or their order would look random. */
  const when = (r: Row) => {
    const { sort, group } = layout;
    const date = syriaDay(sort === 'date' && group !== 'day' ? r.doneAt : sort === 'created' ? r.orderCreatedAt : sort === 'shipped' ? r.shippedAt : null);
    if (!date) return '';
    const label = sort === 'date' ? '' : `${esc(sort === 'created' ? t.created : t.shipped)} `;
    return ` <span class="when">${label}${ltr(date)}</span>`;
  };
  const orderAndStatus: Text = {
    ...order,
    cell: (r) => `${order.cell(r)}<span class="under">${statusWord(statusText(r), STATE[statusOf(r)] ?? 'other')}${when(r)}</span>`,
  };
  const GROUPS: Record<'status' | 'city' | 'day', { key: (r: Row) => string | null; title: (r: Row) => string }> = {
    status: { key: (r) => `${rank(r)}${statusText(r)}`, title: (r) => esc(statusText(r)) },
    city: { key: (r) => r.city, title: (r) => (r.city ? `<bdi>${esc(r.city)}</bdi>` : esc(t.noCity)) },
    day: { key: (r) => syriaDay(r.doneAt), title: (r) => (r.doneAt ? ltr(syriaDay(r.doneAt)!) : esc(t.noDay)) },
  };
  const describe = (text: string): string => {
    const correction = /^Correction of (\S+): (.+)$/s.exec(text);
    if (correction) return `${t.correction(correction[1])}: ${describe(correction[2])}`;
    const period = /^Subscription (\S+) to (\S+)$/.exec(text);
    if (period) return t.subscriptionLine(period[1], period[2]);
    const source = /^(?:Order|Inbound|Outbound) (\S+)$/.exec(text);
    return source ? ltr(source[1]) : `<bdi>${esc(text)}</bdi>`;
  };
  const item: Text = {
    label: t.item,
    width: 50,
    cell: (r) => `<b>${describe(r.description)}</b>${r.reason ? `<span class="note"><bdi>${esc(r.reason)}</bdi></span>` : ''}`,
  };

  /** `always`: the amounts shown even at zero. Any other amount gets its column only when a row has it. */
  const section = (tone: ReportTone, title: string, all: Row[], texts: Text[], always: AmountKey[], opts: { amountLabel?: string; layout?: SettlementPdfLayout } = {}) => {
    if (all.length === 0) return '';
    const { sort, dir, group } = opts.layout ?? { sort: 'number', dir: 'asc', group: 'none' };
    const sorted = sortRows(all, SORT_KEY[sort], dir, SORT_KEY.number);
    const groups = group === 'none' ? null : groupRows(sorted, GROUPS[group].key, GROUP_SORT[group] === sort ? dir : 'asc');
    const rows = groups?.flat() ?? sorted;
    const amounts = AMOUNTS.filter((key) => always.includes(key) || rows.some((r) => Number(r[key]) !== 0)).filter(
      (key, _, keys) => key !== 'net' || keys.length > 2,
    );
    const value = (r: Row, key: AmountKey) => effect(key, Number(r[key]));
    const total = (key: AmountKey, of = rows) => effect(key, sumOf(of, key).toNumber());
    const widths = amounts.map((key) => fitWidth(LEAST[key], [...rows.map((r) => value(r, key)), ...(groups ?? []).map((g) => total(key, g)), total(key)].map((v) => amountText(v, decimals))));
    return reportSection({
      tone,
      title: named(title),
      count: t.count(rows.length),
      net: sumOf(rows, 'net').toFixed(decimals),
      columns: [
        ...texts.map((x) => ({ label: x.label, kind: x.kind, width: x.width })),
        ...amounts.map((key, i) => ({ label: amounts.length === 1 && opts.amountLabel ? opts.amountLabel : t[key], width: widths[i], kind: 'number' as const })),
      ],
      rows: rows.map((r) => [...texts.map((x) => x.cell(r)), ...amounts.map((key) => signed(value(r, key)))]),
      groups:
        groups && group !== 'none'
          ? groups.map((g) => ({
              title: GROUPS[group].title(g[0]),
              count: t.count(g.length),
              size: g.length,
              cells: amounts.map((key) => signed(total(key, g))),
            }))
          : undefined,
      total: { label: t.total, span: texts.length, cells: amounts.map((key) => signed(total(key))) },
    });
  };

  const orderFees: AmountKey[] = ['shippingFee', 'fulfillmentFee', 'net'];

  // One table for every order: returns are not set apart (client 2026-12-22), their status is a small word.
  const sections = [
    section('plus', t.orders, rowsOf('oms'), [orderAndStatus, recipient, city, products], ['codAmount', ...orderFees], { layout }),
    section('neutral', t.inbound, rowsOf('inbound'), [order, products], ['fulfillmentFee', 'net']),
    section('neutral', t.outbound, rowsOf('outbound'), [order, products], orderFees),
    section('neutral', t.subscription, rowsOf('subscription'), [item], ['subscriptionFee', 'net'], { amountLabel: t.amount }),
    section('neutral', t.other, rowsOf('other'), [item], ['adjustment', 'net'], { amountLabel: t.amount }),
  ].join('');

  const { summary, fees } = statement;
  const feeParts = (
    [
      ['shippingFee', fees.shipping],
      ['fulfillmentFee', fees.fulfillment],
      ['codFee', fees.codFee],
      ['subscriptionFee', fees.subscription],
    ] as const
  )
    .filter(([, v]) => Number(v) !== 0)
    .map(([key, v]) => `<span>${esc(t[key])} ${plainMoney(Number(v), decimals)}</span>`)
    .join('');
  const sum = [
    `<tr><td>${esc(t.cod)}</td><td>${signed(Number(summary.codCollected))}</td></tr>`,
    `<tr><td>${esc(t.charges)}${feeParts ? `<small>${feeParts}</small>` : ''}</td><td>${signed(-Number(summary.charges))}</td></tr>`,
    Number(summary.adjustments) === 0 ? '' : `<tr><td>${esc(t.adjustments)}</td><td>${signed(Number(summary.adjustments))}</td></tr>`,
  ].join('');

  const net = Number(part.net);
  const { paid } = part;
  const resultText =
    net === 0 ? t.even : copy.status === 'cancelled' ? t.notPayable : net > 0 ? (paid ? t.paidToYou : t.owesYou) : paid ? t.paidByYou : t.youOwe;
  const amount = Math.abs(net).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const amountHtml = lira ? `<bdi dir="ltr">${amount}</bdi> <span>${esc(currencyText(currency, lang))}</span>` : `<bdi dir="ltr">$${amount}</bdi>`;
  const result = `<div class="result"><span>${esc(resultText)}</span><strong>${amountHtml}</strong></div>`;
  const reference = several && part.paymentReference ? `<tr><td>${esc(t.payment)} <b><bdi>${esc(part.paymentReference)}</bdi></b></td><td></td></tr>` : '';
  return `${result}
  <table class="sum"><tbody>${sum}${reference}<tr><td><small style="margin:0">${esc(t.currency[currency])}</small></td><td></td></tr></tbody></table>
  ${sections || `<p class="empty">${esc(t.empty)}</p>`}`;
}

/** Its own heading, so the page a part starts on can be read alone. It never names the other currency. */
function partHeading(copy: SettlementClientCopy, index: number, lang: ReportLang): string {
  const t = TEXT[lang];
  const which = `${t.part(index + 1, copy.parts.length)} · ${currencyText(copy.parts[index].currency, lang)}`;
  const whose = index === 0 ? '' : ` <span style="font-size:9pt;font-weight:600;color:#55655d">${ltr(copy.number)} · <bdi>${esc(copy.company.name)}</bdi></span>`;
  return `<h2 style="margin:5mm 0 0;font-size:13pt;color:#08452c">${esc(which)}${whose}</h2>`;
}

export function buildSettlementClientHtml(
  copy: SettlementClientCopy,
  lang: ReportLang,
  brand: ReportBrand,
  layout: SettlementPdfLayout = STANDARD_PDF_LAYOUT,
): string {
  const t = TEXT[lang];
  const parts = copy.parts.map((p) => partHtml(copy, p, lang, layout));
  const note = copy.status === 'draft' ? t.draftNote : copy.status === 'cancelled' ? t.cancelledNote : '';

  const [from, to] = [day(copy.periodFrom), day(copy.periodTo)];
  const facts: { label: string; html: string }[] = [{ label: t.client, html: `<bdi>${esc(copy.company.name)}</bdi>` }];
  const period = from && to ? `${ltr(from)} ${t.to} ${ltr(to)}` : from ? `${t.from} ${ltr(from)}` : to ? `${t.until} ${ltr(to)}` : '';
  if (period) facts.push({ label: t.period, html: period });
  facts.push({ label: t.status, html: esc(t.statuses[copy.status] ?? copy.status) });
  // With two currencies each part has its own reference: this page must not name the other currency.
  if (copy.paymentReference && parts.length === 1) facts.push({ label: t.payment, html: `<bdi>${esc(copy.paymentReference)}</bdi>` });

  return reportDocument({
    lang,
    brand,
    title: t.title,
    subtitle: copy.number,
    facts,
    body: `${note ? `<p class="notice">${esc(note)}</p>` : ''}${
      parts.length === 1
        ? parts[0]
        : parts.map((html, i) => `<div class="part"${i ? ' style="break-before:page"' : ''}>${partHeading(copy, i, lang)}${html}</div>`).join('')
    }`,
  });
}

export function settlementPdfFilename(number: string, clientName: string): string {
  const client = clientName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return `${number}${client ? `_${client}` : ''}.pdf`;
}

export function sendPdf(res: Response, { buffer, filename }: { buffer: Buffer; filename: string }): void {
  const ascii = filename.replace(/[^\x20-\x7E]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(buffer);
}

@Injectable()
export class SettlementClientPdfService {
  constructor(
    private readonly pdf: PdfService,
    private readonly config: ConfigService,
  ) {}

  async render(copy: SettlementClientCopy, lang: ReportLang, layout: SettlementPdfLayout): Promise<{ buffer: Buffer; filename: string }> {
    const { companyName, companyNameAr } = resolveBranding(this.config);
    const brand: ReportBrand = { companyName, companyNameAr, logoDataUri: this.pdf.logo, fontFaceCss: this.pdf.fontFaceCss };
    const buffer = await this.pdf.renderHtml(buildSettlementClientHtml(copy, lang, brand, layout), {
      ...REPORT_PDF_OPTIONS,
      footerTemplate: reportFooterTemplate({ lang, brand, reference: copy.number }),
    });
    return { buffer, filename: settlementPdfFilename(copy.number, copy.company.name) };
  }
}
