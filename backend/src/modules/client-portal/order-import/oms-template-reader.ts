import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

import type { OrderCurrency } from '../../../common/money/order-currency';
import { normalizeHeader } from '../../oms/oms-orders-csv.util';
import { mapHeaderRow, rowValues } from './order-import.grouping';
import { CLIENT_IMPORT_MAX_FILE_BYTES, CLIENT_IMPORT_MAX_ROWS } from './order-import.limits';
import type { SpreadsheetRow } from './order-import.types';
import {
  OMS_CLIENT_IMPORT_ALIASES,
  OMS_CLIENT_IMPORT_REQUIRED_COLUMNS,
} from './oms-client-import.schema';
import { LIRA_PRICE_HEADING } from './oms-import-template.columns';
import {
  OMS_TEMPLATE_STAMP_SHEET,
  readTemplateStamp,
  templateCurrency,
  templateRequiredError,
} from './oms-import-template-stamp';

type SheetJs = {
  read: (data: Buffer, opts: Record<string, unknown>) => { SheetNames: string[]; Sheets: Record<string, any> };
  utils: {
    sheet_to_json: (sheet: unknown, opts: Record<string, unknown>) => unknown[][];
    decode_range: (ref: string) => { s: { r: number; c: number } };
  };
};

const ORDERS_SHEET = 'Orders';
/** The header row is row 2 in our template (row 1 is the section band); look a little further to be safe. */
const HEADER_SCAN_ROWS = 10;

function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return String(value).trim();
}

/** "Recipient Name *" → "Recipient Name". */
function cleanHeader(raw: string): string {
  return raw.replace(/\s*\*+\s*$/, '').trim();
}

/**
 * M2-04 — reads an uploaded online-orders file. Only our template is accepted: the fixed stamp
 * must be there with the current version, otherwise the upload window is told what to do
 * (IMPORT_TEMPLATE_REQUIRED / IMPORT_TEMPLATE_OUTDATED). Only the Orders and stamp sheets are
 * parsed (the hidden location lists are skipped), and rows keep their real Excel row numbers.
 * The answer says in which currency the prices were typed (D-166).
 */
export function readOmsTemplate(fileBuffer: Buffer, originalName?: string): { currency: OrderCurrency; rows: SpreadsheetRow[] } {
  if (fileBuffer.byteLength > CLIENT_IMPORT_MAX_FILE_BYTES) {
    throw new PayloadTooLargeException('Import file must be 5 MB or smaller.');
  }
  if (!fileBuffer.byteLength) {
    throw new BadRequestException('Import file is empty.');
  }
  if ((originalName ?? '').toLowerCase().endsWith('.csv')) throw templateRequiredError();

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const XLSX = require('xlsx') as SheetJs;
  let workbook: { SheetNames: string[]; Sheets: Record<string, any> };
  try {
    workbook = XLSX.read(fileBuffer, {
      type: 'buffer',
      cellDates: true,
      sheets: [ORDERS_SHEET, OMS_TEMPLATE_STAMP_SHEET],
    });
  } catch {
    throw templateRequiredError();
  }
  const currency = templateCurrency(readTemplateStamp(workbook.Sheets[OMS_TEMPLATE_STAMP_SHEET]));

  const sheet = workbook.Sheets[ORDERS_SHEET];
  if (!sheet || !sheet['!ref']) {
    throw new BadRequestException(
      'The Orders sheet is missing or empty. Fill in your orders on the Orders sheet of the template.',
    );
  }
  const firstRow = XLSX.utils.decode_range(sheet['!ref']).s.r + 1;
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: true });
  const rows = raw.map((r) => (Array.isArray(r) ? r.map(cellText) : []));

  let headerIndex = -1;
  let indexByField: Record<string, number> = {};
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN_ROWS); i++) {
    const mapped = mapHeaderRow(rows[i]!.map(cleanHeader), OMS_CLIENT_IMPORT_ALIASES).indexByField;
    const found = OMS_CLIENT_IMPORT_REQUIRED_COLUMNS.filter((f) => mapped[f] != null).length;
    if (found >= 3) {
      headerIndex = i;
      indexByField = mapped;
      break;
    }
  }
  if (headerIndex < 0) {
    throw new BadRequestException(
      'Could not find the column headers. Do not rename or delete the header row of the Orders sheet.',
    );
  }
  for (const field of OMS_CLIENT_IMPORT_REQUIRED_COLUMNS) {
    if (indexByField[field] == null) {
      const shown = rows[headerIndex]!.find((h) => normalizeHeader(cleanHeader(h)) === field) ?? field;
      throw new BadRequestException(
        `Missing required column: ${shown}. Download the import template for the supported format.`,
      );
    }
  }

  // D-166: the heading the shop read while typing must say the same currency as the stamp.
  const priceHeading = cleanHeader(rows[headerIndex]![indexByField.unit_price!] ?? '');
  const readsLira = normalizeHeader(priceHeading) === normalizeHeader(LIRA_PRICE_HEADING);
  if (readsLira !== (currency === 'SYP_NEW')) throw templateRequiredError();

  const ignored = new Set(['product_name']);
  const dataRows: SpreadsheetRow[] = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const values = rowValues(rows[i]!, indexByField);
    const used = Object.entries(values).some(([field, v]) => !ignored.has(field) && v.trim() !== '');
    if (!used) continue;
    dataRows.push({ rowNumber: firstRow + i, values });
  }
  if (dataRows.length === 0) {
    throw new BadRequestException('The Orders sheet has no orders yet. Fill in at least one row.');
  }
  if (dataRows.length > CLIENT_IMPORT_MAX_ROWS) {
    throw new BadRequestException(
      `Import has ${dataRows.length} data rows; maximum is ${CLIENT_IMPORT_MAX_ROWS}.`,
    );
  }
  return { currency, rows: dataRows };
}
