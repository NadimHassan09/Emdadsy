import ExcelJS from 'exceljs';

import {
  buildInboundImportTemplateXlsx,
  buildOutboundImportTemplateXlsx,
  excelColumnLetter,
} from './import-template-xlsx';
import {
  validateImportCountryCode,
  validateImportRecipientPhone,
} from './oms-client-import.validation';

describe('excelColumnLetter', () => {
  it('maps 1-based indexes to Excel letters', () => {
    expect(excelColumnLetter(1)).toBe('A');
    expect(excelColumnLetter(26)).toBe('Z');
    expect(excelColumnLetter(27)).toBe('AA');
    expect(excelColumnLetter(4)).toBe('D');
  });
});

describe('OMS import template xlsx', () => {
  // The online-orders template is covered by m2-04-template.unit.spec.ts.

  it('builds inbound and outbound xlsx templates with Instructions', async () => {
    const inbound = await buildInboundImportTemplateXlsx();
    const outbound = await buildOutboundImportTemplateXlsx();
    expect(inbound.filename).toContain('inbound');
    expect(outbound.filename).toContain('outbound');

    const wbIn = new ExcelJS.Workbook();
    await wbIn.xlsx.load(inbound.buffer as unknown as ArrayBuffer);
    expect(wbIn.getWorksheet('Orders')).toBeTruthy();
    expect(wbIn.getWorksheet('Instructions')).toBeTruthy();

    const wbOut = new ExcelJS.Workbook();
    await wbOut.xlsx.load(outbound.buffer as unknown as ArrayBuffer);
    expect(wbOut.getWorksheet('Orders')).toBeTruthy();
    expect(wbOut.getWorksheet('Instructions')).toBeTruthy();
  }, 30_000);
});

describe('tolerant phone / country import', () => {
  it('accepts +963 country and local 09 / international phone forms', () => {
    const country = validateImportCountryCode('+963');
    expect(country.ok).toBe(true);
    if (!country.ok) return;

    expect(validateImportRecipientPhone('944000001', country.iso).ok).toBe(true);
    expect(validateImportRecipientPhone('0944000001', country.iso).ok).toBe(true);
    expect(validateImportRecipientPhone('+963944000001', country.iso).ok).toBe(true);
    expect(validateImportRecipientPhone('944 000 001', country.iso).ok).toBe(true);
  });
});
