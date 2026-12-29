import ExcelJS from 'exceljs';

import hierarchyJson from '../../../data/syria-locations/syria-address-hierarchy.json';
import { excelColumnLetter } from './excel-column-letter';
import { outsideCode, type OrderCurrency } from '../../../common/money/order-currency';
import {
  OMS_CURRENCY_TEMPLATE_VERSION,
  OMS_TEMPLATE_FILENAME,
  OMS_TEMPLATE_STAMP,
  OMS_TEMPLATE_STAMP_SHEET,
  OMS_TEMPLATE_VERSION,
} from './oms-import-template-stamp';
import { OMS_TEMPLATE_COLUMNS, OMS_TEMPLATE_HEADER_ROW, omsTemplateColumns, type OmsTemplateColumnKey } from './oms-import-template.columns';

/**
 * M2-04 — the online-orders Excel template a trader downloads.
 * - English one-line headers in row 2 under a section band; data from row 3.
 * - Every closed list is a strict drop-down (Stop): country, governorate, city (by governorate),
 *   neighborhood (by city), the trader's own SKUs, payment, ship day / month / year.
 * - Live hints: amber for an empty required cell in a started row, red for a bad ship date.
 * - Works in old Excel: no sheet wider than 256 columns and no IFERROR.
 * - A fixed stamp + version in a very hidden sheet, checked on upload.
 */
type Hierarchy = Record<string, Record<string, string[]>>;
const HIERARCHY = hierarchyJson as Hierarchy;

export type TemplateProduct = { sku: string; name: string };

const FONT = 'Calibri';
const C = {
  brand: 'FF1B6B3A',
  ink: 'FF1F2937',
  muted: 'FF6B7280',
  headerFill: 'FFF1F5F2',
  autoFill: 'FFF7F8F8',
  line: 'FFD5DED8',
  required: 'FFB42318',
  amber: 'FFFEF3C7',
  redFill: 'FFFEE2E2',
  redText: 'FF991B1B',
  white: 'FFFFFFFF',
};
const FIRST = OMS_TEMPLATE_HEADER_ROW + 1;
/** Same as CLIENT_IMPORT_MAX_ROWS. */
const ROWS = 2000;
const LAST = FIRST + ROWS - 1;

const COUNTRY = [
  '963 Syria',
  '961 Lebanon',
  '962 Jordan',
  '964 Iraq',
  '966 Saudi Arabia',
  '971 UAE',
  '20 Egypt',
  '90 Turkey',
  '49 Germany',
  '44 United Kingdom',
  '33 France',
  '1 USA / Canada',
];
const PAYMENT = ['COD', 'Prepaid', 'Credit'];
const SAMPLE_PRODUCTS: TemplateProduct[] = [
  { sku: 'SKU-A', name: 'Sample product A' },
  { sku: 'SKU-B', name: 'Sample product B' },
  { sku: 'SKU-C', name: 'Sample product C' },
];

const ar = (a: string, b: string) => a.localeCompare(b, 'ar');
const solid = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = { style: 'thin' as const, color: { argb: C.line } };
const align = (kind: string): 'left' | 'right' | 'center' =>
  kind === 'number' || kind === 'money' ? 'right' : kind === 'date' ? 'center' : 'left';

const ORDER = OMS_TEMPLATE_COLUMNS.map((c) => c.key);
const COL = Object.fromEntries(ORDER.map((k, i) => [k, excelColumnLetter(i + 1)])) as Record<
  OmsTemplateColumnKey,
  string
>;
const FIELD = Object.fromEntries(OMS_TEMPLATE_COLUMNS.map((c) => [c.key, c])) as Record<
  OmsTemplateColumnKey,
  (typeof OMS_TEMPLATE_COLUMNS)[number]
>;

function addLists(
  wb: ExcelJS.Workbook,
  products: TemplateProduct[],
  years: number[],
): { governorateCount: number; cityCount: number; areaCount: number } {
  const choices = wb.addWorksheet('Choices', { state: 'veryHidden' });
  const cities = wb.addWorksheet('Cities', { state: 'veryHidden' });
  const areas = wb.addWorksheet('Areas', { state: 'veryHidden' });

  const governorates = Object.keys(HIERARCHY).sort(ar);
  const lists: Array<[string, Array<string | number>]> = [
    ['CountryCodes', COUNTRY],
    ['PayMethods', PAYMENT],
    ['Days', Array.from({ length: 31 }, (_, i) => i + 1)],
    ['Months', Array.from({ length: 12 }, (_, i) => i + 1)],
    ['Years', years],
    ['Governorates', governorates],
  ];
  if (products.length) lists.push(['ProductSkus', products.map((p) => p.sku)]);
  lists.forEach(([name, values], i) => {
    const col = excelColumnLetter(i + 1);
    choices.getCell(`${col}1`).value = name;
    values.forEach((v, r) => (choices.getCell(`${col}${r + 2}`).value = v));
    // ExcelJS takes (range, name).
    wb.definedNames.add(`Choices!$${col}$2:$${col}$${values.length + 1}`, name);
  });
  if (products.length) {
    const skuCol = excelColumnLetter(lists.length + 1);
    const nameCol = excelColumnLetter(lists.length + 2);
    choices.getCell(`${skuCol}1`).value = 'sku';
    choices.getCell(`${nameCol}1`).value = 'name';
    products.forEach((p, r) => {
      choices.getCell(`${skuCol}${r + 2}`).value = p.sku;
      choices.getCell(`${nameCol}${r + 2}`).value = p.name;
    });
    wb.definedNames.add(`Choices!$${skuCol}$2:$${nameCol}$${products.length + 1}`, 'Products');
  }

  // Neighborhood lists stacked in one column (old .xls stops at 256 columns; Syria has 286 cities).
  let areaRow = 1;
  let cityCount = 0;
  areas.getCell('A1').value = 'neighborhoods (one named block per city)';
  governorates.forEach((gov, g) => {
    const col = excelColumnLetter(g + 1);
    const cityNames = Object.keys(HIERARCHY[gov] ?? {}).sort(ar);
    cities.getCell(`${col}1`).value = gov;
    cityNames.forEach((c, r) => (cities.getCell(`${col}${r + 2}`).value = c));
    wb.definedNames.add(`Cities!$${col}$2:$${col}$${Math.max(cityNames.length + 1, 2)}`, `Cities_${g}`);
    cityNames.forEach((city, c) => {
      const hoods = [...new Set(HIERARCHY[gov]![city] ?? [])].sort(ar);
      const top = areaRow + 1;
      (hoods.length ? hoods : ['']).forEach((h) => (areas.getCell(`A${++areaRow}`).value = h));
      wb.definedNames.add(`Areas!$A$${top}:$A$${areaRow}`, `N_${g}_${c}`);
    });
    cityCount += cityNames.length;
  });
  return { governorateCount: governorates.length, cityCount, areaCount: areaRow - 1 };
}

function drawHeader(ws: ExcelJS.Worksheet, currency: OrderCurrency): void {
  const columns = omsTemplateColumns(currency);
  ws.getRow(1).height = 22;
  // The lira price heading has two lines.
  ws.getRow(OMS_TEMPLATE_HEADER_ROW).height = currency === 'SYP_NEW' ? 38 : 32;
  // Column styles first: ExcelJS copies a column style onto every existing cell in it.
  columns.forEach((f, i) => {
    const col = ws.getColumn(i + 1);
    col.width = f.width;
    col.font = { name: FONT, size: 11, color: { argb: f.kind === 'auto' ? C.muted : C.ink }, italic: f.kind === 'auto' };
    col.alignment = { vertical: 'middle', horizontal: align(f.kind), indent: align(f.kind) === 'left' ? 1 : 0 };
    if (f.kind === 'text') col.numFmt = '@';
    if (f.kind === 'money') col.numFmt = currency === 'SYP_NEW' ? '#,##0' : '#,##0.00';
    if (f.kind === 'number' || f.kind === 'date') col.numFmt = '0';
    if (f.kind === 'auto') col.fill = solid(C.autoFill);
  });
  // Section band.
  let start = 1;
  const sections: Array<{ title: string; count: number }> = [];
  for (const f of columns) {
    const last = sections[sections.length - 1];
    if (last && last.title === f.section) last.count++;
    else sections.push({ title: f.section, count: 1 });
  }
  for (const s of sections) {
    const end = start + s.count - 1;
    for (let c = start; c <= end; c++) {
      const band = ws.getCell(1, c);
      band.value = c === start ? s.title : null;
      band.fill = solid(C.brand);
      band.font = { name: FONT, size: 9, bold: true, color: { argb: C.white } };
      band.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      band.border = c === end ? { right: { style: 'medium', color: { argb: C.white } } } : {};
    }
    if (end > start) ws.mergeCells(1, start, 1, end);
    start = end + 1;
  }
  // Column headers.
  columns.forEach((f, i) => {
    const h = ws.getCell(OMS_TEMPLATE_HEADER_ROW, i + 1);
    h.value = f.required
      ? {
          richText: [
            { text: f.label, font: { name: FONT, size: 11, bold: true, color: { argb: C.ink } } },
            { text: ' *', font: { name: FONT, size: 11, bold: true, color: { argb: C.required } } },
          ],
        }
      : f.label;
    h.font = { name: FONT, size: 11, bold: true, italic: false, color: { argb: f.required ? C.ink : C.muted } };
    h.fill = solid(C.headerFill);
    h.alignment = {
      vertical: 'middle',
      horizontal: align(f.kind),
      indent: align(f.kind) === 'left' ? 1 : 0,
      ...(f.label.includes('\n') ? { wrapText: true } : {}),
    };
    h.border = { bottom: { style: 'medium', color: { argb: C.brand } }, right: thin };
    h.note = `${f.required ? 'Required.' : 'Optional.'} ${f.what}\n\n${f.ar}`;
  });
}

function addRules(orders: ExcelJS.Worksheet, hasProducts: boolean, currency: OrderCurrency): void {
  const range = (key: OmsTemplateColumnKey) => `${COL[key]}${FIRST}:${COL[key]}${LAST}`;
  const stop = (errorTitle: string, error: string) => ({
    showErrorMessage: true,
    errorStyle: 'stop' as const,
    errorTitle,
    error,
  });
  const prompt = (promptTitle: string, text: string) => ({ showInputMessage: true, promptTitle, prompt: text });
  const rules = (orders as unknown as { dataValidations: unknown }).dataValidations as {
    add: (address: string, v: ExcelJS.DataValidation) => void;
  };
  const list = (key: OmsTemplateColumnKey, formula: string, title: string, error: string, p?: object) =>
    rules.add(range(key), { type: 'list', allowBlank: true, formulae: [formula], ...stop(title, error), ...(p ?? {}) });
  const g = `$${COL.governorate}${FIRST}`;
  const c = `$${COL.city}${FIRST}`;
  const govIdx = `(MATCH(${g},Governorates,0)-1)`;
  list('country_code', 'CountryCodes', 'Country code', 'Pick a country code from the list, or leave it empty for Syria.\nاختر من القائمة أو اتركه فارغاً لسوريا.');
  list('governorate', 'Governorates', 'Governorate', 'Pick a governorate from the list.\nاختر محافظة من القائمة.');
  list('city', `INDIRECT("Cities_"&${govIdx})`, 'City', 'Pick the governorate first, then one of its cities.\nاختر المحافظة أولاً ثم المدينة.');
  list(
    'neighborhood',
    `INDIRECT("N_"&${govIdx}&"_"&(MATCH(${c},INDIRECT("Cities_"&${govIdx}),0)-1))`,
    'Neighborhood',
    'Pick the city first, then one of its neighborhoods.\nاختر المدينة أولاً ثم الحي.',
  );
  if (hasProducts) {
    list('sku', 'ProductSkus', 'SKU', 'This SKU is not one of your products. Pick from the list.\nاختر رمز المنتج من القائمة.');
  }
  list('payment_method', 'PayMethods', 'Payment method', 'Pick COD, Prepaid or Credit.\nاختر طريقة الدفع من القائمة.');
  list('ship_day', 'Days', 'Ship day', 'Pick a day from 1 to 31.', prompt('Ship date', 'Optional. Leave day, month and year empty to ship today.'));
  list('ship_month', 'Months', 'Ship month', 'Pick a month from 1 to 12.', prompt('Month', '1 Jan  2 Feb  3 Mar  4 Apr  5 May  6 Jun  7 Jul  8 Aug  9 Sep  10 Oct  11 Nov  12 Dec'));
  list('ship_year', 'Years', 'Ship year', 'Pick the year from the list.');
  rules.add(range('quantity'), {
    type: 'decimal',
    operator: 'greaterThan',
    allowBlank: true,
    formulae: [0],
    ...stop('Quantity', 'Quantity must be a number above 0.\nالكمية رقم أكبر من صفر.'),
  });
  const lira = currency === 'SYP_NEW';
  rules.add(range('unit_price'), {
    type: lira ? 'whole' : 'decimal',
    operator: 'greaterThanOrEqual',
    allowBlank: true,
    formulae: [0],
    ...stop(
      'Unit price',
      lira
        ? 'The price is in new Syrian pounds: a whole number, 0 or more.\nالسعر بالليرة السورية الجديدة: رقم صحيح بدون كسور.'
        : 'Price must be a number, 0 or more.\nالسعر رقم صفر أو أكثر.',
    ),
  });
  rules.add(range('recipient_phone'), {
    type: 'custom',
    allowBlank: true,
    formulae: ['TRUE'],
    ...prompt('Phone', 'Type it as you have it, e.g. 0944 123 456 or +963 944 123 456.'),
  });
  rules.add(range('order_ref'), {
    type: 'custom',
    allowBlank: true,
    formulae: ['TRUE'],
    ...prompt('Order ref (optional)', 'Same ref on several rows = one order with several products. Empty = each row is its own order.'),
  });

  // Product name follows the SKU (IF/ISNA instead of IFERROR so Excel 2003 works too).
  const nameCol = COL.product_name;
  const sku = COL.sku;
  for (let r = FIRST; r <= LAST; r++) {
    orders.getCell(`${nameCol}${r}`).value = hasProducts
      ? {
          formula: `IF($${sku}${r}="","",IF(ISNA(VLOOKUP($${sku}${r},Products,2,FALSE)),"Unknown SKU",VLOOKUP($${sku}${r},Products,2,FALSE)))`,
        }
      : null;
  }

  // Live hints.
  const inUse = `OR($${COL.recipient_name}${FIRST}<>"",$${COL.recipient_phone}${FIRST}<>"",$${COL.governorate}${FIRST}<>"",$${COL.sku}${FIRST}<>"")`;
  for (const f of OMS_TEMPLATE_COLUMNS.filter((x) => x.required)) {
    // D-159: a prepaid order has no amount, so its empty price is not a missing cell.
    const needed = f.key === 'unit_price' ? `,$${COL.payment_method}${FIRST}<>"Prepaid"` : '';
    orders.addConditionalFormatting({
      ref: range(f.key),
      rules: [
        {
          type: 'expression',
          priority: 2,
          formulae: [`AND(${inUse},${COL[f.key]}${FIRST}=""${needed})`],
          style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: C.amber } } },
        },
      ],
    });
  }
  const d = `$${COL.ship_day}${FIRST}`;
  const m = `$${COL.ship_month}${FIRST}`;
  const y = `$${COL.ship_year}${FIRST}`;
  const date = `DATE(${y},${m},${d})`;
  const badDate = `AND(COUNTA(${d}:${y})>0,IF(COUNTA(${d}:${y})<3,TRUE,IF(ISERROR(${date}),TRUE,OR(DAY(${date})<>${d},${date}<TODAY()))))`;
  orders.addConditionalFormatting({
    ref: `${COL.ship_day}${FIRST}:${COL.ship_year}${LAST}`,
    rules: [
      {
        type: 'expression',
        priority: 1,
        formulae: [badDate],
        style: {
          fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: C.redFill } },
          font: { color: { argb: C.redText } },
        },
      },
    ],
  });
  orders.addConditionalFormatting({
    ref: `${nameCol}${FIRST}:${nameCol}${LAST}`,
    rules: [
      {
        type: 'expression',
        priority: 1,
        formulae: [`${nameCol}${FIRST}="Unknown SKU"`],
        style: { font: { color: { argb: C.redText }, italic: false, bold: true } },
      },
    ],
  });
}

function addGuide(guide: ExcelJS.Worksheet, hasProducts: boolean, currency: OrderCurrency): void {
  const W = { col: 18, req: 11, what: 62, ex: 22, ar: 46 };
  [2, W.col, W.req, W.what, W.ex, W.ar].forEach((w, i) => (guide.getColumn(i + 1).width = w));
  const put = (addr: string, value: ExcelJS.CellValue, font: Partial<ExcelJS.Font> = {}, alignment: Partial<ExcelJS.Alignment> = {}) => {
    const cell = guide.getCell(addr);
    cell.value = value;
    cell.font = { name: FONT, size: 11, color: { argb: C.ink }, ...font };
    cell.alignment = { vertical: 'middle', ...alignment };
    return cell;
  };
  guide.getRow(1).height = 10;
  put('B2', 'Online orders import template', { size: 18, bold: true });
  guide.getRow(2).height = 30;
  put(
    'B3',
    'Fill in the Orders sheet, one row per product, then upload this same file from the Online orders page. The Example sheet shows a filled-in order.',
    { color: { argb: C.muted } },
  );
  guide.getRow(3).height = 20;

  let r = 5;
  put(`B${r}`, 'LEGEND', { size: 9, bold: true, color: { argb: C.brand } });
  const legend: Array<[ExcelJS.CellValue, string, string]> = [
    [
      {
        richText: [
          { text: 'Name', font: { name: FONT, bold: true, color: { argb: C.ink } } },
          { text: ' *', font: { name: FONT, bold: true, color: { argb: C.required } } },
        ],
      },
      C.headerFill,
      'Required column.',
    ],
    [{ richText: [{ text: 'Name', font: { name: FONT, bold: true, color: { argb: C.muted } } }] }, C.headerFill, 'Optional column.'],
    ['Auto', C.autoFill, 'Filled in for you. No need to type.'],
    ['', C.amber, 'A required cell is still empty in a row you started.'],
    ['', C.redFill, 'The ship date is incomplete, not a real date, or in the past.'],
  ];
  for (const [sample, fill, text] of legend) {
    r++;
    const s = guide.getCell(`B${r}`);
    s.value = sample;
    s.fill = solid(fill);
    s.font = { name: FONT, size: 11, color: { argb: C.muted }, italic: sample === 'Auto' };
    s.alignment = { vertical: 'middle', indent: 1 };
    s.border = { top: thin, bottom: thin, left: thin, right: thin };
    put(`C${r}`, text, {}, { indent: 1 });
    guide.mergeCells(`C${r}:E${r}`);
    guide.getRow(r).height = 20;
  }

  r += 2;
  put(`B${r}`, 'COLUMNS', { size: 9, bold: true, color: { argb: C.brand } });
  r++;
  ['Column', 'Required', 'What to enter', 'Example', 'بالعربية'].forEach((t, i) => {
    const cell = guide.getCell(r, i + 2);
    cell.value = t;
    cell.font = { name: FONT, size: 11, bold: true, color: { argb: C.ink } };
    cell.fill = solid(C.headerFill);
    cell.border = { bottom: { style: 'medium', color: { argb: C.brand } } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: i === 4 ? 'right' : i === 1 ? 'center' : 'left',
      indent: i === 1 ? 0 : 1,
      readingOrder: i === 4 ? 'rtl' : 'ltr',
    };
  });
  guide.getRow(r).height = 26;
  for (const f of omsTemplateColumns(currency)) {
    r++;
    const what = f.key === 'sku' && !hasProducts ? 'Add your products in EMDAD first, then download this template again.' : f.what;
    const example = f.key === 'ship_year' ? String(new Date().getFullYear() + 1) : f.example;
    const cells = [f.label.split('\n')[0]!, f.required ? 'Yes' : f.kind === 'auto' ? 'Auto' : 'No', what, example, f.ar];
    cells.forEach((v, i) => {
      const cell = guide.getCell(r, i + 2);
      cell.value = v;
      cell.font = { name: FONT, size: 11, color: { argb: i === 0 || (i === 1 && v === 'Yes') ? C.ink : C.muted }, bold: i === 0 };
      cell.alignment = {
        vertical: 'middle',
        wrapText: i === 2 || i === 4,
        horizontal: i === 4 ? 'right' : i === 1 ? 'center' : 'left',
        indent: i === 1 ? 0 : 1,
        readingOrder: i === 4 ? 'rtl' : 'ltr',
      };
      cell.border = { bottom: thin };
    });
    const lines = Math.max(Math.ceil(what.length / (W.what * 1.1)), Math.ceil(f.ar.length / (W.ar * 1.15)), 1);
    guide.getRow(r).height = Math.max(22, lines * 15 + 7);
  }

  r += 2;
  put(`B${r}`, 'GOOD TO KNOW', { size: 9, bold: true, color: { argb: C.brand } });
  for (const t of [
    'Upload this file as it is. Other files, CSV files and older versions of this template are not accepted.',
    'Pick governorate, then city, then neighborhood. Each list only shows what belongs to the one before it.',
    'Do not rename the column headers or the sheets, and do not copy the rows into another file.',
    ...(currency === 'SYP_NEW' ? ['Prices in this file are in new Syrian pounds. Do not copy dollar prices from an older file.'] : []),
  ]) {
    r++;
    put(`B${r}`, `•  ${t}`);
    guide.getRow(r).height = 20;
  }
}

function addExample(example: ExcelJS.Worksheet, products: TemplateProduct[], nextYear: number, currency: OrderCurrency): void {
  const [first, second] = currency === 'SYP_NEW' ? [1500, 800] : [12.5, 8];
  const [p1, p2, p3] = [0, 1, 2].map((i) => products[i] ?? products[0] ?? SAMPLE_PRODUCTS[i]!);
  const base = {
    recipient_name: 'أحمد علي',
    recipient_phone: '0944 123 456',
    governorate: 'حلب',
    city: 'أتارب',
    neighborhood: 'أرناز',
    street: 'شارع المتنبي، بناء 4',
    payment_method: 'COD',
  };
  const rows: Array<Partial<Record<OmsTemplateColumnKey, string | number>>> = [
    { ...base, order_ref: 'A-1042', sku: p1!.sku, product_name: p1!.name, quantity: 2, unit_price: first },
    { ...base, order_ref: 'A-1042', sku: p2!.sku, product_name: p2!.name, quantity: 1, unit_price: second },
    {
      ...base,
      recipient_name: 'سارة حسن',
      recipient_phone: '+963 933 000 222',
      country_code: '963 Syria',
      street: '',
      sku: p3!.sku,
      product_name: p3!.name,
      quantity: 1,
      payment_method: 'Prepaid',
      ship_day: 5,
      ship_month: 1,
      ship_year: nextYear,
      notes: 'Call before delivery',
    },
  ];
  rows.forEach((row, i) => {
    ORDER.forEach((key, c) => {
      const v = row[key];
      example.getCell(FIRST + i, c + 1).value = v === undefined || v === '' ? null : v;
    });
    example.getRow(FIRST + i).height = 20;
  });
  const tipRow = FIRST + rows.length + 1;
  const tip = example.getCell(tipRow, 1);
  tip.value =
    'Rows 1 and 2 share the ref A-1042, so they are one order with two products. Row 3 has no ref, so it is its own order and ships on the date given. It is prepaid, so it has no price. Fill in your orders on the Orders sheet.';
  tip.font = { name: FONT, size: 11, italic: true, color: { argb: C.muted } };
  example.mergeCells(tipRow, 1, tipRow, 9);
  tip.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
  example.getRow(tipRow).height = 34;
}

export async function buildOmsImportTemplateXlsx(products: TemplateProduct[], currency: OrderCurrency = 'USD'): Promise<{
  filename: string;
  buffer: Buffer;
  meta: { governorateCount: number; cityCount: number; areaCount: number };
}> {
  const thisYear = new Date().getFullYear();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EMDAD';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const guide = wb.addWorksheet('How to fill', {
    properties: { tabColor: { argb: 'FF9CA3AF' } },
    views: [{ showGridLines: false }],
  });
  const orders = wb.addWorksheet('Orders', {
    properties: { tabColor: { argb: C.brand } },
    views: [
      {
        state: 'frozen',
        ySplit: OMS_TEMPLATE_HEADER_ROW,
        topLeftCell: `A${FIRST}`,
        activeCell: `A${FIRST}`,
        zoomScale: 100,
      },
    ],
  });
  const example = wb.addWorksheet('Example', {
    properties: { tabColor: { argb: 'FF9CA3AF' } },
    views: [{ state: 'frozen', ySplit: OMS_TEMPLATE_HEADER_ROW, topLeftCell: `A${FIRST}`, activeCell: `A${FIRST}` }],
  });
  // Open on the Orders sheet.
  wb.views = [{ x: 0, y: 0, width: 20000, height: 12000, firstSheet: 0, activeTab: 1, visibility: 'visible' }];

  const meta = addLists(wb, products, [thisYear, thisYear + 1]);
  drawHeader(orders, currency);
  drawHeader(example, currency);
  addRules(orders, products.length > 0, currency);
  orders.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `1:${OMS_TEMPLATE_HEADER_ROW}`,
  };
  addGuide(guide, products.length > 0, currency);
  addExample(example, products, thisYear + 1, currency);

  const mark = wb.addWorksheet(OMS_TEMPLATE_STAMP_SHEET, { state: 'veryHidden' });
  mark.getCell('A1').value = 'stamp';
  mark.getCell('B1').value = OMS_TEMPLATE_STAMP;
  mark.getCell('A2').value = 'version';
  mark.getCell('B2').value = currency === 'USD' ? OMS_TEMPLATE_VERSION : OMS_CURRENCY_TEMPLATE_VERSION;
  mark.getCell('A3').value = 'currency';
  mark.getCell('B3').value = outsideCode(currency);

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { filename: OMS_TEMPLATE_FILENAME, buffer, meta };
}
