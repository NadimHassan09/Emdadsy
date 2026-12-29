/**
 * P-007 (client 2026-12-19): the page every money report sent to a client shares (settlement client copy, COD
 * report): A4 portrait, brand head, one large result, and tables whose section bar repeats on every page.
 * Colour belongs to the amounts: green = added to the client, red = taken off. A status word has a softer green or red, to be found at a glance.
 */
import { moneyNumber } from '../common/money/money';

export type ReportLang = 'ar' | 'en';

export type ReportBrand = {
  companyName: string;
  companyNameAr: string;
  logoDataUri: string;
  fontFaceCss: string;
};

export type ReportTone = 'plus' | 'neutral';

export type ReportColumn = {
  label: string;
  /** Percent of the table. A number, code or date gets exactly this; the text columns share the rest in proportion. */
  width: number;
  kind?: 'text' | 'number' | 'code' | 'date';
};

export type ReportSection = {
  tone: ReportTone;
  title: string;
  /** Shown at the end of the bar, e.g. "15 orders". */
  count: string;
  columns: ReportColumn[];
  /** Cells are ready-made HTML: build them with the helpers below, which escape. */
  rows: string[][];
  /** Splits `rows` in order: a light heading over each run of `size` rows, with its own amounts (or a `note`). */
  groups?: { title: string; count: string; size: number; cells?: string[]; note?: string }[];
  /** The closing line: a label over the leading text columns, then one cell per remaining column. */
  total?: { label: string; span: number; cells: string[] };
  /** Lets a test add up the sections. */
  net?: string;
};

export function escapeReportHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function reportLang(value: unknown): ReportLang {
  return value === 'en' ? 'en' : 'ar';
}

/** `decimals`: 2 for dollars, 0 for lira. */
const grouped = (n: number, decimals = 2) => n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** Left-to-right run, so a number or a date is never reversed inside an Arabic line. */
export const ltr = (text: string) => `<bdi dir="ltr">${escapeReportHtml(text)}</bdi>`;

export const plainMoney = (value: number, decimals = 2) => ltr(grouped(moneyNumber(value), decimals));

/** Room for the longest value of an unbroken column, in percent, so a long one never runs into the next column. */
export const fitWidth = (least: number, texts: string[]) =>
  Math.max(least, Math.round((Math.max(0, ...texts.map(roomOf)) + 18) / 0.703) / 10);
/** About how wide a value prints, in CSS pixels: a comma or a point takes half a digit. */
const roomOf = (text: string) => [...text].reduce((t, ch) => t + (/[.,]/.test(ch) ? 3.4 : 6.8), 0);

export const amountText = (value: number, decimals = 2) => {
  const n = moneyNumber(value);
  return n > 0 ? `+${grouped(n, decimals)}` : n < 0 ? `−${grouped(-n, decimals)}` : grouped(0, decimals);
};

/** The amount with its effect on the client: +19.00 green, −3.00 red, 0.00 grey (never "−0.00"). */
export function signedMoney(value: number, decimals = 2): string {
  const n = moneyNumber(value);
  const tone = n > 0 ? 'plus' : n < 0 ? 'minus' : 'zero';
  return `<span class="${tone}">${ltr(amountText(n, decimals))}</span>`;
}

/** A status as a small word: soft green when done, soft red when returned, grey otherwise. */
export const statusWord = (text: string, state: 'done' | 'returned' | 'other') => `<span class="status ${state}">${escapeReportHtml(text)}</span>`;

export function reportSection(s: ReportSection): string {
  const isText = (c: ReportColumn) => (c.kind ?? 'text') === 'text';
  const sum = (list: ReportColumn[]) => list.reduce((t, c) => t + c.width, 0);
  const exact = sum(s.columns.filter((c) => !isText(c)));
  // Very large amounts: the whole table is set smaller, so the names keep a readable width.
  const tight = exact > 68;
  const scale = tight ? 0.8 : 1;
  const share = (100 - exact * scale) / (sum(s.columns.filter(isText)) || 1);
  const cols = s.columns.map((c) => `<col style="width:${(c.width * (isText(c) ? share : scale)).toFixed(2)}%" />`).join('');
  const cls = (c: ReportColumn) => c.kind ?? 'text';
  const heads = s.columns.map((c) => `<th class="${cls(c)}">${escapeReportHtml(c.label)}</th>`).join('');
  const rowHtml = s.rows.map((r) => `<tr>${r.map((cell, i) => `<td class="${cls(s.columns[i])}">${cell}</td>`).join('')}</tr>`);
  let from = 0;
  const rows = s.groups
    ? s.groups
        .map((g) => {
          const cells = g.cells ?? [];
          const head = `<td class="text" colspan="${s.columns.length - cells.length}"><div><span>${g.title} <span class="count">${escapeReportHtml(g.count)}</span></span>${
            g.note ? `<span>${g.note}</span>` : ''
          }</div></td>${cells.map((c) => `<td class="number">${c}</td>`).join('')}`;
          return `<tr class="group">${head}</tr>${rowHtml.slice(from, (from += g.size)).join('')}`;
        })
        .join('')
    : rowHtml.join('');
  const total = s.total
    ? `<tr class="total"><td class="text" colspan="${s.total.span}">${escapeReportHtml(s.total.label)}</td>${s.total.cells
        .map((c) => `<td class="number">${c}</td>`)
        .join('')}</tr>`
    : '';
  return `<table class="section ${s.tone}${tight ? ' tight' : ''}"${s.net != null ? ` data-section-net="${s.net}"` : ''}>
    <colgroup>${cols}</colgroup>
    <thead>
      <tr class="bar"><th colspan="${s.columns.length}"><div><span>${escapeReportHtml(s.title)}</span><span class="count">${escapeReportHtml(s.count)}</span></div></th></tr>
      <tr class="heads">${heads}</tr>
    </thead>
    <tbody>${rows}${total}</tbody>
  </table>`;
}

const REPORT_CSS = `
    * { box-sizing: border-box; }
    @page { size: A4 portrait; }
    html, body { margin: 0; padding: 0; }
    body { color: #1c1c1c; font-family: 'Cairo', 'Noto Naskh Arabic', Arial, sans-serif; font-size: 8.5pt; line-height: 1.45;
      -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    bdi { font-variant-numeric: tabular-nums; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8mm; padding-bottom: 4mm; border-bottom: 1mm solid #08452c; }
    .brand { display: flex; align-items: center; gap: 4mm; }
    .brand img { height: 15mm; width: auto; display: block; }
    .brand b { display: block; font-size: 12pt; font-weight: 700; color: #08452c; line-height: 1.4; }
    .brand span { display: block; font-size: 8.5pt; color: #55655d; }
    .title { text-align: end; }
    .title h1 { margin: 0; font-size: 19pt; line-height: 1.3; font-weight: 800; color: #08452c; }
    .title p { margin: 0; font-size: 10.5pt; font-weight: 600; color: #55655d; }
    .facts { display: flex; flex-wrap: wrap; gap: 2mm 9mm; margin: 5mm 0 0; }
    .facts div { min-width: 24mm; }
    .facts dt { font-size: 8pt; color: #55655d; }
    .facts dd { margin: 0; font-size: 10.5pt; font-weight: 700; }
    .facts .lead dd { font-size: 14pt; line-height: 1.35; }
    .notice { margin: 4mm 0 0; padding: 1.8mm 3mm; border-inline-start: 1.2mm solid #b45309; background: #fdf3e3; color: #7c3a06; font-size: 9pt; font-weight: 600; }
    .result { margin: 5mm 0 0; background: #08452c; color: #fff; padding: 4mm 5mm; display: flex; align-items: center; justify-content: space-between; gap: 6mm; break-inside: avoid; }
    .result span { font-size: 13pt; font-weight: 700; }
    .result strong { font-size: 25pt; line-height: 1.15; font-weight: 800; white-space: nowrap; }
    .sum { width: 100%; border-collapse: collapse; margin: 0 0 6mm; break-inside: avoid; }
    .sum td { padding: 1.7mm 5mm; border-bottom: 0.2mm solid #d5dfd9; font-size: 10pt; vertical-align: baseline; }
    .sum td:last-child { width: 1%; text-align: right; font-size: 11.5pt; font-weight: 700; white-space: nowrap; }
    .sum small { color: #55655d; font-size: 8.5pt; margin-inline-start: 2.5mm; }
    .sum small span { margin-inline-end: 3.5mm; white-space: nowrap; }
    table.section { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0 0 6mm; }
    table.section thead { display: table-header-group; }
    table.section tr { page-break-inside: avoid; break-inside: avoid; }
    /* A section never starts with a single row at the foot of a page, nor leaves its total alone on the next. */
    .section tbody tr:nth-child(-n+2) { break-after: avoid; }
    .section .total { break-before: avoid; }
    .section .bar th { padding: 1.9mm 3mm; color: #fff; text-align: start; font-size: 12.5pt; font-weight: 700; line-height: 1.35; }
    .section .bar div { display: flex; justify-content: space-between; align-items: baseline; }
    .section .bar .count { font-size: 9.5pt; font-weight: 600; }
    .section.plus .bar th { background: #0b6b43; }
    .section.neutral .bar th { background: #3f4e47; }
    .section .heads th { padding: 1.6mm 1.4mm; font-size: 8.5pt; line-height: 1.3; font-weight: 700; text-align: start; vertical-align: bottom; color: #1c1c1c; }
    .section.plus .heads th { background: #dff0e7; }
    .section.neutral .heads th { background: #e6ebe8; }
    .section td { padding: 1.3mm 1.4mm; border-bottom: 0.2mm solid #d9e1dc; vertical-align: middle; overflow-wrap: break-word; }
    .section th:first-child, .section td:first-child { padding-inline-start: 3mm; }
    .section th:last-child, .section td:last-child { padding-inline-end: 3mm; }
    /* To the right in both languages, so the decimals of a column stand in one line. */
    .section .number { text-align: right !important; white-space: nowrap; }
    .section.tight td, .section.tight .heads th { font-size: 6.8pt; padding-inline: 1mm; }
    .section.tight td.code { font-size: 6.4pt; }
    .section .heads .number { white-space: normal; }
    .section td.code { font-weight: 700; font-size: 8pt; white-space: nowrap; }
    .section td.date { white-space: nowrap; }
    .status { font-weight: 600; }
    .status.done { color: #2f8f63; }
    .status.returned { color: #c8605a; }
    .status.other { color: #69756e; font-weight: 400; }
    .section td.code .under { display: block; font-weight: 400; white-space: normal; }
    .under .when { color: #55655d; font-size: 7pt; white-space: nowrap; }
    .section td b { font-weight: 700; }
    .section td .line { display: block; }
    .section td .note { display: block; color: #55655d; font-size: 8pt; }
    .section .group { break-after: avoid; }
    .section .group td { padding-block: 1.5mm; background: #f1f4f2; font-weight: 700; }
    .section .group td div { display: flex; justify-content: space-between; align-items: baseline; gap: 4mm; }
    .section .group .count { margin-inline-start: 2mm; font-weight: 400; font-size: 8pt; color: #55655d; }
    .section .total td { border-bottom: 0; border-top: 0.5mm solid currentColor; font-weight: 700; padding-block: 2mm; }
    .section.plus .total td { background: #eef7f2; border-top-color: #0b6b43; }
    .section.neutral .total td { background: #f1f4f2; border-top-color: #3f4e47; }
    .plus > bdi, span.plus { color: #0a6a41; }
    .minus > bdi, span.minus { color: #a32a1e; }
    .zero { color: #69756e; }
    .empty { padding: 12mm 0; text-align: center; color: #55655d; font-size: 11pt; }
`;

export function reportDocument(p: {
  lang: ReportLang;
  brand: ReportBrand;
  title: string;
  subtitle?: string;
  /** Ready-made HTML values; the first one is the client and is set larger. */
  facts: { label: string; html: string }[];
  body: string;
}): string {
  const dir = p.lang === 'ar' ? 'rtl' : 'ltr';
  const [name, second] = p.lang === 'ar' ? [p.brand.companyNameAr, p.brand.companyName] : [p.brand.companyName, p.brand.companyNameAr];
  const logo = p.brand.logoDataUri ? `<img src="${p.brand.logoDataUri}" alt="EMDAD" />` : '';
  return `<!DOCTYPE html>
<html lang="${p.lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <title>${escapeReportHtml([p.title, p.subtitle].filter(Boolean).join(' '))}</title>
  <style>${p.brand.fontFaceCss}${REPORT_CSS}</style>
</head>
<body>
  <header class="head">
    <div class="brand">${logo}<div><b>${escapeReportHtml(name)}</b><span>${escapeReportHtml(second)}</span></div></div>
    <div class="title"><h1>${escapeReportHtml(p.title)}</h1>${p.subtitle ? `<p>${ltr(p.subtitle)}</p>` : ''}</div>
  </header>
  <dl class="facts">${p.facts
    .map((f, i) => `<div${i === 0 ? ' class="lead"' : ''}><dt>${escapeReportHtml(f.label)}</dt><dd>${f.html}</dd></div>`)
    .join('')}</dl>
  ${p.body}
</body>
</html>`;
}

/** Chromium draws the footer as its own document, so it carries its own font and direction. */
export function reportFooterTemplate(p: { lang: ReportLang; brand: Pick<ReportBrand, 'companyName' | 'companyNameAr' | 'fontFaceCss'>; reference: string }): string {
  const ar = p.lang === 'ar';
  const page = ar ? 'صفحة' : 'Page';
  const of = ar ? 'من' : 'of';
  return `<style>${p.brand.fontFaceCss}</style>
  <div style="width:100%;font-family:'Cairo','Noto Naskh Arabic',Arial,sans-serif;font-size:7.5pt;color:#55655d;padding:0 12mm;box-sizing:border-box;direction:${ar ? 'rtl' : 'ltr'};">
    <div style="border-top:0.3mm solid #08452c;padding-top:1.2mm;display:flex;justify-content:space-between;">
      <span>${escapeReportHtml(ar ? p.brand.companyNameAr : p.brand.companyName)}</span>
      <span>${escapeReportHtml(p.reference)}</span>
      <span>${page} <span class="pageNumber"></span> ${of} <span class="totalPages"></span></span>
    </div>
  </div>`;
}

export const REPORT_PDF_OPTIONS = {
  format: 'A4' as const,
  landscape: false,
  preferCSSPageSize: false,
  margin: { top: '12mm', bottom: '16mm', left: '12mm', right: '12mm' },
};
