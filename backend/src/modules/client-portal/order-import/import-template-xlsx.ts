import ExcelJS from 'exceljs';
import type { Response } from 'express';

import { sanitizeExcelText } from '../../../common/utils/excel-export.util';
import { INBOUND_CLIENT_IMPORT_HEADERS } from './inbound-client-import.schema';
import { OUTBOUND_CLIENT_IMPORT_HEADERS } from './outbound-client-import.schema';

export { excelColumnLetter } from './excel-column-letter';
/** M2-04: the online-orders template lives in its own file. */
export { buildOmsImportTemplateXlsx } from './oms-import-template-xlsx';

const INBOUND_SAMPLE_ROWS: string[][] = [
  ['INB-1001', '9/01/2026', '', 'Sample product A', 'SKU-A', '10'],
  ['INB-1001', '9/01/2026', '', 'Sample product B', 'SKU-B', '5'],
  ['INB-1002', '9/02/2026', 'PO-88', 'Sample product A', 'SKU-A', '3'],
];

const OUTBOUND_SAMPLE_ROWS: string[][] = [
  ['OUT-1001', '2026-09-01', 'Damascus warehouse dock A', '', 'SKU-A', '2'],
  ['OUT-1001', '', '', '', 'SKU-B', '3'],
  ['OUT-1002', '2026-09-02', 'Aleppo store 12', '', 'SKU-A', '1'],
];

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.height = 22;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1B6B3A' },
    };
    cell.alignment = { vertical: 'middle', wrapText: true };
  }
}

function addInstructionsSheet(
  workbook: ExcelJS.Workbook,
  lines: Array<{ ar: string; en: string }>,
): void {
  const sheet = workbook.addWorksheet('Instructions', {
    views: [{ rightToLeft: false }],
  });
  sheet.getColumn(1).width = 72;
  sheet.getColumn(2).width = 72;

  const title = sheet.getRow(1);
  title.getCell(1).value = 'تعليمات — Instructions';
  title.getCell(1).font = { name: 'Arial', bold: true, size: 14, color: { argb: 'FF1B6B3A' } };
  title.height = 28;

  const header = sheet.getRow(2);
  header.getCell(1).value = 'العربية';
  header.getCell(2).value = 'English';
  styleHeaderRow(header, 2);

  lines.forEach((line, idx) => {
    const row = sheet.getRow(idx + 3);
    row.getCell(1).value = line.ar;
    row.getCell(2).value = line.en;
    row.getCell(1).alignment = { wrapText: true, vertical: 'top', readingOrder: 'rtl' };
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.height = 36;
  });
}

async function workbookToBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const raw = await workbook.xlsx.writeBuffer();
  return Buffer.from(raw);
}

const INBOUND_INSTRUCTIONS: Array<{ ar: string; en: string }> = [
  {
    ar: 'املأ ورقة Orders فقط. هذا قالب الوارد (Inbound).',
    en: 'Fill the Orders sheet only. This is the inbound template.',
  },
  {
    ar: 'الأعمدة الإلزامية: order_number, expected_arrival_date, sku, quantity.',
    en: 'Required columns: order_number, expected_arrival_date, sku, quantity.',
  },
  {
    ar: 'product_name للتوضيح فقط. التاريخ بنفس صيغ OMS (YYYY-MM-DD أو M/DD/YYYY).',
    en: 'product_name is documentation-only. Dates use the same formats as OMS (YYYY-MM-DD or M/DD/YYYY).',
  },
  {
    ar: 'عدة أسطر بنفس order_number = نفس أمر الوارد بعدة منتجات.',
    en: 'Multiple rows with the same order_number = one inbound order with multiple products.',
  },
];

const OUTBOUND_INSTRUCTIONS: Array<{ ar: string; en: string }> = [
  {
    ar: 'املأ ورقة Orders فقط. هذا قالب الصادر (Outbound).',
    en: 'Fill the Orders sheet only. This is the outbound template.',
  },
  {
    ar: 'الأعمدة الإلزامية: order_number, sku, requested_quantity. العنوان والتاريخ اختياريان على مستوى الطلبية.',
    en: 'Required columns: order_number, sku, requested_quantity. Destination and ship date are optional order-level fields.',
  },
  {
    ar: 'التاريخ: YYYY-MM-DD أو M/DD/YYYY إن وُجد.',
    en: 'Dates: YYYY-MM-DD or M/DD/YYYY when provided.',
  },
];

export async function buildInboundImportTemplateXlsx(): Promise<{
  filename: string;
  buffer: Buffer;
}> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EMDAD 3PL WMS/OMS';
  workbook.created = new Date();
  const orders = workbook.addWorksheet('Orders');
  const headers = [...INBOUND_CLIENT_IMPORT_HEADERS];
  orders.addRow(headers.map((h) => sanitizeExcelText(h)));
  styleHeaderRow(orders.getRow(1), headers.length);
  for (const sample of INBOUND_SAMPLE_ROWS) {
    orders.addRow(sample.map((c) => sanitizeExcelText(c)));
  }
  headers.forEach((_, i) => {
    orders.getColumn(i + 1).width = Math.min(28, Math.max(12, headers[i]!.length + 4));
  });
  addInstructionsSheet(workbook, INBOUND_INSTRUCTIONS);
  const buffer = await workbookToBuffer(workbook);
  return { filename: 'inbound-orders-import-template.xlsx', buffer };
}

export async function buildOutboundImportTemplateXlsx(): Promise<{
  filename: string;
  buffer: Buffer;
}> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EMDAD 3PL WMS/OMS';
  workbook.created = new Date();
  const orders = workbook.addWorksheet('Orders');
  const headers = [...OUTBOUND_CLIENT_IMPORT_HEADERS];
  orders.addRow(headers.map((h) => sanitizeExcelText(h)));
  styleHeaderRow(orders.getRow(1), headers.length);
  for (const sample of OUTBOUND_SAMPLE_ROWS) {
    orders.addRow(sample.map((c) => sanitizeExcelText(c)));
  }
  headers.forEach((_, i) => {
    orders.getColumn(i + 1).width = Math.min(28, Math.max(14, headers[i]!.length + 4));
  });
  addInstructionsSheet(workbook, OUTBOUND_INSTRUCTIONS);
  const buffer = await workbookToBuffer(workbook);
  return { filename: 'outbound-orders-import-template.xlsx', buffer };
}

/** Serve xlsx by default; `?format=csv` keeps the legacy CSV template. */
export async function sendImportTemplateResponse(
  res: Response,
  format: string | undefined,
  getCsv: () => { filename: string; body: string },
  getXlsx: () => Promise<{ filename: string; buffer: Buffer }>,
): Promise<void> {
  if (String(format ?? '').toLowerCase() === 'csv') {
    const result = getCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.body);
    return;
  }
  const result = await getXlsx();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
  res.send(result.buffer);
}

/** M2-04: online orders are imported only from our Excel template, so no CSV template is served. */
export async function sendXlsxTemplateResponse(
  res: Response,
  getXlsx: () => Promise<{ filename: string; buffer: Buffer }>,
): Promise<void> {
  await sendImportTemplateResponse(res, 'xlsx', () => ({ filename: '', body: '' }), getXlsx);
}
