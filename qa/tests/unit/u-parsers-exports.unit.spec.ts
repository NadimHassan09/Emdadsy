import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveSyriaAddress } from '../../../backend/src/modules/client-portal/external-api/syria-address';
import { foldArabicLetters, normalizeArabicCompare } from '../../../backend/src/common/utils/arabic-text-normalize';
import { normalizeRecipientContact, ingestPastedPhone, evaluateRecipientPhone, normalizeArabicIndicDigits } from '../../../backend/src/common/validators/recipient-contact';
import { parseFlexibleDate, excelSerialToYmd, parseSpreadsheetTable } from '../../../backend/src/modules/client-portal/order-import/spreadsheet.parse';
import { parseImportMdYDate } from '../../../backend/src/modules/client-portal/order-import/oms-client-import.validation';
import { parseCsv, rowsToCsv, mapCsvHeaderRow, OMS_IMPORT_CSV_HEADERS } from '../../../backend/src/modules/oms/oms-orders-csv.util';
import { mapHeaderRow, groupRowsByOrderNumber } from '../../../backend/src/modules/client-portal/order-import/order-import.grouping';
import { OMS_CLIENT_IMPORT_ALIASES, OMS_CLIENT_IMPORT_HEADERS } from '../../../backend/src/modules/client-portal/order-import/oms-client-import.schema';
import { CLIENT_IMPORT_MAX_ROWS } from '../../../backend/src/modules/client-portal/order-import/order-import.limits';
import { buildOmsImportTemplateXlsx } from '../../../backend/src/modules/client-portal/order-import/import-template-xlsx';
import { buildTabularExport } from '../../../backend/src/common/utils/tabular-export.util';
import { sanitizeExcelText } from '../../../backend/src/common/utils/excel-export.util';
import { CLIENT_OMS_EXPORT_COLUMNS, CLIENT_INBOUND_EXPORT_COLUMNS, CLIENT_OUTBOUND_EXPORT_COLUMNS, headerLabels, orderedColumnIds } from '../../../backend/src/modules/client-portal/order-export/client-order-export.columns';
import { qrCodePngDataUri, barcodePngDataUri } from '../../../backend/src/pdf/barcode.util';
import { generateSkuCandidate, generateBarcodeCandidate, generateLotCandidate, slugifyForBarcode } from '../../../backend/src/common/generators/identifiers';
import { note } from '../../lib/tags';

const SRC = path.resolve(__dirname, '../../../backend/src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const hierarchy: Record<string, Record<string, string[]>> = JSON.parse(read('data/syria-locations/syria-address-hierarchy.json'));

test.describe('UT address / phone / date parsers (2.6)', () => {
  test('[UT-ADR-001] resolveSyriaAddress: exact, letter folding, diacritics, typo suggestion, wrong governorate, unknown, empty @blocking @P0', () => {
    note('C: syria-address.ts + arabic-text-normalize.ts', 'exact resolves; أ/ا/إ, ة/ه, ى/ي and harakat fold to the canonical name; typo `حللب` gives a "Did you mean" suggestion containing حلب; empty fields rejected per field', ['typo suggestion text format is `withSuggestions(...)`']);
    expect(foldArabicLetters('أحمد إبراهيم آمنة')).toBe('احمد ابراهيم امنه');
    expect(normalizeArabicCompare('  مَدينة   ')).toBe('مدينه');
    const city = Object.keys(hierarchy['حلب'])[0];
    const hood = hierarchy['حلب'][city][0];
    const exact = resolveSyriaAddress({ governorate: 'حلب', city, neighborhood: hood });
    expect(exact).toMatchObject({ ok: true, value: { governorate: 'حلب', city, neighborhood: hood } });
    const folded = resolveSyriaAddress({ governorate: 'ادلب', city: Object.keys(hierarchy['إدلب'])[0] });
    expect(folded.ok, 'ادلب (no hamza) must resolve to إدلب').toBe(true);
    if (folded.ok) expect(folded.value.governorate).toBe('إدلب');
    const typo = resolveSyriaAddress({ governorate: 'حللب', city });
    expect(typo.ok).toBe(false);
    if (!typo.ok) expect(typo.fields.governorate).toMatch(/حلب/);
    const wrongGov = resolveSyriaAddress({ governorate: 'حمص', city });
    expect(wrongGov.ok).toBe(false);
    const unknownHood = resolveSyriaAddress({ governorate: 'حلب', city, neighborhood: 'حي-غير-موجود-QA' });
    expect(unknownHood.ok).toBe(false);
    if (!unknownHood.ok) expect(unknownHood.fields.neighborhood).toMatch(/Unknown neighborhood/);
    const empty = resolveSyriaAddress({});
    expect(empty).toMatchObject({ ok: false, fields: { governorate: expect.any(String), city: expect.any(String) } });
    expect(resolveSyriaAddress({ governorate: 'Raqqa', city: 'الرقة' }).ok).toBe(true); // English alias
  });

  test('[UT-ADR-002] hierarchy data: every governorate has cities; no duplicate neighbourhood within a city; both copies identical @blocking @P1', () => {
    note('C: syria-address-hierarchy.json (backend/data + external-api + frontends)', '14 governorates, each with >=1 city; no duplicate names inside a city; all copies identical', ['Babel mapped areas existing is covered by backend jest babel-address.adapter spec']);
    expect(Object.keys(hierarchy)).toHaveLength(14);
    const dups: string[] = [];
    for (const [g, cities] of Object.entries(hierarchy)) {
      expect(Object.keys(cities).length, g).toBeGreaterThan(0);
      for (const [c, hoods] of Object.entries(cities)) {
        const seen = new Set<string>();
        for (const h of hoods) { if (seen.has(h)) dups.push(`${g}/${c}/${h}`); seen.add(h); }
      }
    }
    expect(dups, 'duplicate neighbourhoods inside one city').toEqual([]);
    const copies = ['modules/client-portal/external-api/syria-address-hierarchy.json', '../../frontend/src/data/syria-address-hierarchy.json', '../../client-frontend/src/data/syria-address-hierarchy.json'];
    for (const c of copies) expect(JSON.parse(read(c)), c).toEqual(hierarchy);
  });

  test('[UT-PHN-001] phone normaliser: Syrian formats -> E.164; Arabic digits; short/long rejected; non-Syrian handled @blocking @P0', () => {
    note('C: recipient-contact.ts (libphonenumber, default SY)', '+963 99 900 0111, 0999000111, 00963999000111, Arabic digits all -> +963999000111; too short/long -> error; +966 number is E.164 or an error, never Syrian', ['999000111 is a valid SY mobile range per libphonenumber']);
    const e164 = (raw: string, country?: string) => { const r = normalizeRecipientContact({ recipientPhone: raw, shippingPhoneCountry: country }); return r.ok ? r.value.recipientPhone : `ERR:${r.field}`; };
    for (const raw of ['+963 99 900 0111', '0999000111', '00963999000111', '٠٩٩٩٠٠٠١١١', '+٩٦٣ ٩٩ ٩٠٠ ٠١١١', '099-900-0111', '0999 000 111']) expect(e164(raw), raw).toBe('+963999000111');
    expect(e164('0999')).toMatch(/^ERR:/);
    expect(e164('099900011122222')).toMatch(/^ERR:/);
    expect(e164('abc')).toMatch(/^ERR:|^$/);
    const sa = e164('+966501234567');
    expect(sa === '+966501234567' || String(sa).startsWith('ERR:')).toBe(true);
    expect(normalizeArabicIndicDigits('٠١٢٣٤٥٦٧٨٩۰۱۲')).toBe('0123456789012');
    expect(normalizeRecipientContact({ recipientPhone: '' })).toMatchObject({ ok: true, value: { recipientPhone: null } });
    expect(ingestPastedPhone('+963999000111', 'SA')).toMatchObject({ countryIso: 'SY', switchedCountry: true });
    expect(evaluateRecipientPhone('SY', '999000111').state).toBe('valid');
  });

  test('[UT-DAT-001] import date parsers agree: ISO, M/D/Y, D/M/Y when unambiguous, Arabic digits, Excel serial, empty @nonblocking @P1', () => {
    note('C: oms-client-import.validation.parseImportMdYDate vs spreadsheet.parse.parseFlexibleDate', '2026-11-14 and 14/11/2026 -> 2026-11-14; 11/14/2026 must not yield month 14; both parsers resolve the same date; ambiguous 11/12/2026 follows ONE documented rule (M/D/Y template default)', ['A: ambiguous default = M/D/Y']);
    const strict = (r: string) => { const x = parseImportMdYDate(r, 'Date'); return x.ok ? x.ymd : null; };
    expect(strict('2026-11-14')).toBe('2026-11-14');
    expect(strict('14/11/2026')).toBe('2026-11-14');
    expect(strict('11/14/2026')).toBe('2026-11-14');
    expect(strict('٢٠٢٦-١١-١٤')).toBe('2026-11-14');
    expect(strict('')).toBeNull();
    expect(excelSerialToYmd(46340)).toBe('2026-11-14');
    expect(parseFlexibleDate('2026-11-14')).toBe('2026-11-14');
    expect(parseFlexibleDate('14/11/2026')).toBe('2026-11-14');
    expect(parseFlexibleDate('')).toBeNull();
    const flex = parseFlexibleDate('11/14/2026');
    expect.soft(flex, 'parseFlexibleDate reads d/m/y only: 11/14/2026 becomes an impossible month').toBe('2026-11-14');
    expect.soft(parseFlexibleDate('11/12/2026'), 'both parsers must agree on ambiguous dates').toBe(strict('11/12/2026'));
  });
});

test.describe('UT import / export / numbering (2.6)', () => {
  test('[UT-IMP-001] import parsers: header aliases, extra columns, blank rows, BOM, quoted newlines, 10k rows, duplicate refs, ; delimiter @blocking @P1', () => {
    note('C: order-import.grouping + oms-orders-csv.util + spreadsheet.parse', 'aliases map to canonical headers; unknown headers reported; BOM stripped; blank rows dropped; quoted newline stays inside cell; 10k rows parse < 2 s; duplicate order refs grouped; semicolon CSV is not split (documented limitation)', ['Arabic header aliases are not defined in OMS_CLIENT_IMPORT_ALIASES']);
    const { indexByField, unknown } = mapHeaderRow(['Order No', 'customer', 'Phone', 'qty', 'weird col'], OMS_CLIENT_IMPORT_ALIASES);
    expect(indexByField).toMatchObject({ order_number: 0, recipient_name: 1, recipient_phone: 2, quantity: 3 });
    expect(unknown).toEqual(['weird col']);
    const csv = '﻿order_number,notes,sku\r\nA1,"line1\nline2",S1\r\n,,\r\n\r\nA2,"he said ""hi""",S2\r\n';
    const rows = parseCsv(csv);
    expect(rows).toEqual([['order_number', 'notes', 'sku'], ['A1', 'line1\nline2', 'S1'], ['A2', 'he said "hi"', 'S2']]);
    const big = rowsToCsv(['a', 'b'], Array.from({ length: 10_000 }, (_, i) => [`R${i}`, `v${i}`]));
    const t0 = Date.now();
    expect(parseCsv(big)).toHaveLength(10_001);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(mapCsvHeaderRow([OMS_IMPORT_CSV_HEADERS[0].toUpperCase(), 'junk']).unknown).toEqual(['junk']);
    expect(OMS_IMPORT_CSV_HEADERS.length).toBeGreaterThan(5);
    const grouped = groupRowsByOrderNumber([
      { rowNumber: 2, values: { order_number: 'A1', recipient_name: 'X', sku: 'S1' } }, { rowNumber: 3, values: { order_number: ' a1 ', recipient_name: '', sku: 'S2' } },
      { rowNumber: 4, values: { order_number: '', sku: 'S3' } },
    ] as any, 'order_number', ['recipient_name']);
    expect(grouped[0].lines).toHaveLength(2);
    expect(grouped[1].conflict?.error).toMatch(/required/);
    // semicolon-separated CSV (common in AR/EU Excel locales) is not split
    const semi = parseCsv('order_number;sku\nA1;S1');
    test.info().annotations.push({ type: 'observation', description: `semicolon CSV parsed into ${semi[0].length} column(s) (only comma supported)` });
    expect(CLIENT_IMPORT_MAX_ROWS).toBe(2000);
    expect(() => parseSpreadsheetTable(Buffer.alloc(0))).toThrow(/empty/);
    expect(() => parseSpreadsheetTable(Buffer.alloc(5 * 1024 * 1024 + 1))).toThrow(/5 MB/);
  });

  test('[UT-IMP-002] OMS import template xlsx: Orders + Instructions (AR+EN) + hidden Lists/Areas + named ranges + dropdowns @blocking @P1', async () => {
    note('C: import-template-xlsx.ts', 'sheet Orders with the canonical headers; Instructions contains Arabic and English text; Lists and Areas exist and are hidden; Governorates named range; INDIRECT dependent dropdown for city', ['reads the generated workbook with exceljs']);
    const { buffer } = await buildOmsImportTemplateXlsx();
    // eslint-disable-next-line
    const ExcelJS = require('../../../backend/node_modules/exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const names = wb.worksheets.map((w: any) => w.name);
    for (const n of ['Orders', 'Instructions', 'Lists', 'Areas']) expect(names, n).toContain(n);
    const orders = wb.getWorksheet('Orders');
    expect(orders.getRow(1).values.slice(1)).toEqual([...OMS_CLIENT_IMPORT_HEADERS]);
    const ins = wb.getWorksheet('Instructions');
    const text = JSON.stringify(ins.getSheetValues());
    expect(text).toMatch(/[؀-ۿ]/);
    expect(text).toMatch(/[A-Za-z]{4,}/);
    for (const n of ['Lists', 'Areas']) expect(wb.getWorksheet(n).state, `${n} hidden`).not.toBe('visible');
    const dv = JSON.stringify(orders.dataValidations?.model ?? {});
    expect(dv).toMatch(/INDIRECT/);
    expect(dv).toMatch(/Governorates/);
  });

  test('[UT-EXP-001] tabular export: CSV BOM + Arabic + escaping; formula injection neutralised in CSV and xlsx @blocking @P0', async () => {
    note('C: tabular-export.util + excel-export.util.sanitizeExcelText', 'cells starting = + - @ \\t \\r (and a leading apostrophe) are prefixed with an apostrophe; CSV starts with UTF-8 BOM; commas/quotes escaped; numbers stay numbers');
    const evil = ['=SUM(A1)', '+1+1', '-2+3', '@cmd', '\tTAB', '\rCR', "'quoted"];
    // Current guard (SEC-INP-004): a formula trigger gets a leading SPACE (Excel will not evaluate it; OOXML has no \'-escape); a stored leading apostrophe is dropped.
    for (const e of evil) expect(sanitizeExcelText(e), JSON.stringify(e)).toBe(e === "'quoted" ? 'quoted' : ` ${e}`);
    expect(sanitizeExcelText('safe')).toBe('safe');
    expect(sanitizeExcelText(null)).toBe('');
    const cols = [{ header: 'Name', key: 'name' }, { header: 'Amt', key: 'amt' }];
    const rows = [...evil.map((e) => ({ name: e, amt: 1.5 })), { name: 'مرحبا, "عالم"', amt: -3 }];
    const csv = await buildTabularExport({ format: 'csv', baseName: 'qa', sheetName: 's', title: 't', columns: cols, rows });
    const body = String(csv.body);
    expect(body.charCodeAt(0)).toBe(0xfeff);
    expect(body).toContain('"مرحبا, ""عالم"""');
    expect(body).toContain(' =SUM(A1)');
    expect(body).not.toMatch(/^=SUM/m);
    expect(csv.contentType).toMatch(/text\/csv; charset=utf-8/);
    const x = await buildTabularExport({ format: 'xlsx', baseName: 'qa', sheetName: 's', title: 't', columns: cols, rows: [{ name: '=1+1', amt: 2 }] });
    // eslint-disable-next-line
    const ExcelJS = require('../../../backend/node_modules/exceljs');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body as Buffer);
    const flat = JSON.stringify(wb.worksheets[0].getSheetValues());
    expect(flat).toContain(' =1+1');
    expect(flat).not.toContain('"=1+1"');
  });

  test('[UT-EXP-002] export column catalogue: unique ids, EN+AR labels, ordering/whitelist helpers @nonblocking @P2', () => {
    note('C: client-order-export.columns.ts (+ frontend export-filter-parity spec)', 'every column has id, English and Arabic label; ids unique per module; unknown ids dropped; header order follows requested ids', ['UI-table parity itself is asserted by frontend export-filter-parity.unit.spec.ts']);
    for (const [name, cols] of Object.entries({ oms: CLIENT_OMS_EXPORT_COLUMNS, inbound: CLIENT_INBOUND_EXPORT_COLUMNS, outbound: CLIENT_OUTBOUND_EXPORT_COLUMNS })) {
      expect(new Set(cols.map((c) => c.id)).size, `${name} unique ids`).toBe(cols.length);
      for (const c of cols) { expect(c.labelEn, `${name}.${c.id}`).toBeTruthy(); expect(c.labelAr, `${name}.${c.id}`).toMatch(/[؀-ۿ]/); }
      const leaking = cols.filter((c) => /carrier.?cost|margin|profit/i.test(c.id));
      expect(leaking.map((c) => c.id), `${name} columns exposing internal money`).toEqual([]);
    }
    expect(orderedColumnIds(CLIENT_OMS_EXPORT_COLUMNS, ['notes', 'nope', 'order_number'])).toEqual(['notes', 'order_number']);
    expect(headerLabels(CLIENT_OMS_EXPORT_COLUMNS, ['order_number'], true)).toEqual(['رقم الطلب']);
  });

  test('[UT-PDF-001] pdf view-model helpers: QR/barcode payload encodes the text; waybill page size 10x15; AR/EN brand context @nonblocking @P2', async () => {
    note('C: pdf/barcode.util, pdf-context.util, templates', 'QR and Code128 return PNG data URIs for the same text, empty text -> empty string; waybill CSS page size 100mm x 150mm', ['full document snapshots need the headless-Chrome renderer (IT); only data mapping asserted']);
    expect(await qrCodePngDataUri('QA-WB-1')).toMatch(/^data:image\/png;base64,/);
    expect(await barcodePngDataUri('QA-WB-1')).toMatch(/^data:image\/png;base64,/);
    expect(await barcodePngDataUri('  ')).toBe('');
    const tpl = fs.readdirSync(path.join(SRC, 'pdf/templates')).map((f) => fs.readFileSync(path.join(SRC, 'pdf/templates', f), 'utf8')).join('\n') + fs.readFileSync(path.join(SRC, 'modules/oms/oms-waybill.service.ts'), 'utf8');
    expect(tpl).toMatch(/10(0)?\s*(mm|cm)?\s*(x|×)?\s*15(0)?\s*(mm|cm)?|100mm\s+150mm|10cm\s+15cm|width:\s*100mm/i);
    const { brandContext } = require('../../../backend/src/pdf/pdf-context.util');
    const brand: any = { companyName: 'EMDAD', companyNameAr: 'إمداد', tagline: 't', taglineAr: 'ت', phone: '1', email: 'e', website: 'w', addressEn: 'A', addressAr: 'ع' };
    expect(brandContext(brand, 'ar', 'L').name).toBe('إمداد');
    expect(brandContext(brand, 'en', 'L').name).toBe('EMDAD');
  });

  test('[UT-ID-001] number generators: SKU/BCN/LOT formats, uniqueness, barcode slug; document sequence formats @blocking @P1', () => {
    note('C: common/generators/identifiers.ts + sequence format strings in services', 'SKU-XXXXXX-TS, BCN-XXXXXXXX-TS, LOT-YYYYMMDD-XXXX with unambiguous alphabet; 1000 SKU candidates unique; BATCH-<n>, TXN-/PAY-YYYYMMDD-XXXXXX', ['year rollover/concurrency of DB sequences (INB/OUT/OMS/GRN) is database-bound (IT)']);
    const set = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const s = generateSkuCandidate();
      expect(s).toMatch(/^SKU-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}-[0-9A-Z]+$/);
      set.add(s);
    }
    expect(set.size).toBe(1000);
    expect(generateBarcodeCandidate()).toMatch(/^BCN-[A-Z2-9]{8}-[0-9A-Z]+$/);
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    expect(generateLotCandidate()).toMatch(new RegExp(`^LOT-${today}-[A-Z2-9]{4}$`));
    expect(slugifyForBarcode('Hello World! 123')).toMatch(/^[A-Z0-9-]+$/);
    expect(read('modules/financial/financial-payouts.service.ts')).toMatch(/PAY-\$\{dateStr\}-\$\{rand\}/);
    expect(read('modules/oms/oms-batch.service.ts')).toMatch(/`BATCH-\$\{/);
  });
});
