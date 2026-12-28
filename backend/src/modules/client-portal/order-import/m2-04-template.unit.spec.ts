// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require('xlsx');
import ExcelJS from 'exceljs';

import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { buildOmsImportTemplateXlsx } from './import-template-xlsx';
import { OmsClientImportService } from './oms-client-import.service';
import {
  OMS_TEMPLATE_FILENAME,
  OMS_TEMPLATE_STAMP,
  OMS_TEMPLATE_VERSION,
} from './oms-import-template-stamp';

/**
 * M2-04 — the online-orders Excel template.
 * Real problems behind these cases:
 * - Excel refused to open the old template (its list names were written the wrong way round).
 * - Traders typed or pasted free text into closed lists (governorate, city, payment, dates).
 * - The template was Arabic, right-to-left and cramped; the user asked for clean English headers.
 * - Only our template may be uploaded, so it carries a fixed hidden stamp and a version.
 * - Some traders run old Excel: the .xls format stops at 256 columns and has no IFERROR.
 */
const PRODUCTS = [
  { sku: 'TSHIRT-RED-M', name: 'قميص أحمر وسط' },
  { sku: 'MUG-01', name: 'Coffee mug' },
];

async function loadExcel(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}

describe('M2-04 online-orders template', () => {
  let built: Awaited<ReturnType<typeof buildOmsImportTemplateXlsx>>;
  let wb: ExcelJS.Workbook;
  let sheetjs: { SheetNames: string[]; Sheets: Record<string, any>; Workbook: any };

  beforeAll(async () => {
    built = await buildOmsImportTemplateXlsx(PRODUCTS);
    wb = await loadExcel(built.buffer);
    sheetjs = XLSX.read(built.buffer, { type: 'buffer', cellFormula: true });
  }, 120_000);

  it('T1: has the guide, Orders and Example sheets; the lists and the stamp are very hidden', () => {
    const state = (name: string) => wb.getWorksheet(name)?.state;
    expect(state('How to fill')).toBe('visible');
    expect(state('Orders')).toBe('visible');
    expect(state('Example')).toBe('visible');
    for (const hidden of ['Choices', 'Cities', 'Areas', '_emdad']) {
      expect(state(hidden)).toBe('veryHidden');
    }
  });

  it('T2: every list name is a real name pointing at a real range (Excel refused the old file)', () => {
    const names: Array<{ Name: string; Ref: string }> = sheetjs.Workbook?.Names ?? [];
    expect(names.length).toBeGreaterThan(300);
    for (const n of names) {
      expect(n.Name).toMatch(/^(_xlnm\.)?[A-Za-z_][A-Za-z0-9_]*$/);
      // Excel's own print-titles name repeats whole rows ('Orders'!$1:$2); our lists are cell ranges.
      const ref = n.Name.startsWith('_xlnm.')
        ? /^('?[A-Za-z _]+'?)!\$(\d+:\$\d+|[A-Z]+\$\d+(:\$[A-Z]+\$\d+)?)$/
        : /^('?[A-Za-z _]+'?)!\$[A-Z]+\$\d+(:\$[A-Z]+\$\d+)?(,.*)?$/;
      expect(n.Ref).toMatch(ref);
    }
  });

  it('T3: English one-line headers in row 2 under a section band; required ones end with *', () => {
    const orders = wb.getWorksheet('Orders')!;
    const text = (v: ExcelJS.CellValue) =>
      typeof v === 'object' && v && 'richText' in v
        ? v.richText.map((r) => r.text).join('')
        : String(v ?? '');
    const headers = (orders.getRow(2).values as ExcelJS.CellValue[]).slice(1).map(text);
    expect(headers).toEqual([
      'Order Ref',
      'Recipient Name *',
      'Phone *',
      'Country Code',
      'Governorate *',
      'City *',
      'Neighborhood *',
      'Street / Building',
      'SKU *',
      'Product Name',
      'Quantity *',
      'Unit Price (USD) *',
      'Payment Method *',
      'Ship Day',
      'Ship Month',
      'Ship Year',
      'Notes',
    ]);
    for (const h of headers) expect(h).not.toMatch(/[؀-ۿ]/);
    expect(text(orders.getCell('A1').value)).toBe('ORDER');
    expect(orders.views[0]?.rightToLeft ?? false).toBe(false);
  });

  it('T4: carries the fixed stamp and the current version in a very hidden sheet', () => {
    const s = sheetjs.Sheets['_emdad'];
    expect(s.A1.v).toBe('stamp');
    expect(s.B1.v).toBe(OMS_TEMPLATE_STAMP);
    expect(s.A2.v).toBe('version');
    expect(s.B2.v).toBe(OMS_TEMPLATE_VERSION);
  });

  it('T5: the downloaded file name shows no version number', () => {
    expect(built.filename).toBe(OMS_TEMPLATE_FILENAME);
    expect(built.filename).toMatch(/\.xlsx$/);
    expect(built.filename).not.toMatch(/v\d|version|\d/i);
  });

  it("T6: the SKU list holds the trader's own products with their names", () => {
    const choices = sheetjs.Sheets['Choices'];
    const cells = Object.keys(choices)
      .filter((k) => !k.startsWith('!'))
      .map((k) => String(choices[k].v));
    for (const p of PRODUCTS) {
      expect(cells).toContain(p.sku);
      expect(cells).toContain(p.name);
    }
    expect(cells).not.toContain('SKU-A');
  });

  it('T7: closed-list columns refuse other values (Stop) and the date has three columns', () => {
    const orders = wb.getWorksheet('Orders')!;
    const rule = (addr: string) => (orders as any).dataValidations.find(addr);
    const expectList = (addr: string, formula: RegExp) => {
      const r = rule(addr);
      expect(r?.type).toBe('list');
      expect(r?.errorStyle ?? 'stop').toBe('stop');
      expect(r?.showErrorMessage).toBe(true);
      expect(String(r?.formulae?.[0])).toMatch(formula);
    };
    for (const row of [3, 2002]) {
      expectList(`D${row}`, /CountryCodes/);
      expectList(`E${row}`, /Governorates/);
      expectList(`F${row}`, /INDIRECT\("Cities_"/);
      expectList(`G${row}`, /INDIRECT\("N_"/);
      expectList(`I${row}`, /ProductSkus/);
      expectList(`M${row}`, /PayMethods/);
      expectList(`N${row}`, /Days/);
      expectList(`O${row}`, /Months/);
      expectList(`P${row}`, /Years/);
    }
    expect(rule('K3')?.type).toBe('decimal');
    expect(rule('L3')?.type).toBe('decimal');
    expect(rule('B3')?.type ?? 'none').not.toBe('list');
    expect(rule('C3')?.type ?? 'none').not.toBe('list');
  });

  it('T8: works in old Excel: no sheet wider than 256 columns, one list per city, no IFERROR', () => {
    for (const name of sheetjs.SheetNames) {
      const ref = sheetjs.Sheets[name]['!ref'];
      if (!ref) continue;
      expect(XLSX.utils.decode_range(ref).e.c).toBeLessThan(256);
    }
    const names: Array<{ Name: string }> = sheetjs.Workbook?.Names ?? [];
    expect(names.filter((n) => n.Name.startsWith('N_')).length).toBe(built.meta.cityCount);

    const formulas: string[] = [];
    wb.eachSheet((ws) => {
      ws.eachRow((row) =>
        row.eachCell((cell) => {
          const v = cell.value as { formula?: string } | null;
          if (v && typeof v === 'object' && v.formula) formulas.push(v.formula);
        }),
      );
      for (const cf of ((ws as any).conditionalFormattings ?? []) as Array<{ rules: Array<{ formulae?: string[] }> }>) {
        for (const r of cf.rules) formulas.push(...(r.formulae ?? []));
      }
    });
    expect(formulas.length).toBeGreaterThan(0);
    expect(formulas.join('\n')).not.toMatch(/IFERROR/i);
  });

  it('T9: a trader with no products still gets a template that opens', async () => {
    const empty = await buildOmsImportTemplateXlsx([]);
    const ewb = await loadExcel(empty.buffer);
    expect(ewb.getWorksheet('Orders')).toBeTruthy();
    const names: Array<{ Name: string; Ref: string }> =
      XLSX.read(empty.buffer, { type: 'buffer' }).Workbook?.Names ?? [];
    for (const n of names) expect(n.Ref).not.toMatch(/\$\d+:\$[A-Z]+\$1$/);
  }, 120_000);

  it("T10: the template a trader downloads lists only that trader's products", async () => {
    const listForTemplate = jest.fn().mockResolvedValue(PRODUCTS);
    const service = new OmsClientImportService(
      { listProductsForImportTemplate: listForTemplate, newOrderCurrency: async () => 'USD' } as unknown as OmsOrdersService,
      {} as ShippingGeoService,
    );
    const file = await service.getImportTemplateXlsx('company-7');
    expect(listForTemplate).toHaveBeenCalledWith('company-7');
    expect(file.filename).toBe(OMS_TEMPLATE_FILENAME);
  }, 120_000);

  describe('D-166: the template in new Syrian pounds', () => {
    let lira: ExcelJS.Workbook;
    beforeAll(async () => {
      lira = await loadExcel((await buildOmsImportTemplateXlsx(PRODUCTS, 'SYP_NEW')).buffer);
    }, 120_000);

    it('L1: the price heading names the new Syrian pound in full, in both sheets, and no text says dollars', () => {
      for (const name of ['Orders', 'Example']) {
        const heading = JSON.stringify(lira.getWorksheet(name)!.getCell('L2').value);
        expect(heading).toContain('سعر القطعة بالليرة السورية الجديدة');
        expect(heading).toContain('SYP');
      }
      const words: string[] = [];
      lira.eachSheet((ws) => ws.name.startsWith('_') || ws.eachRow((row) => row.eachCell((c) => {
        words.push(JSON.stringify(c.value ?? ''), JSON.stringify(c.note ?? ''));
      })));
      const text = words.join('\n');
      expect(text).not.toMatch(/US dollar|\(USD\)|بالدولار|SYP_NEW/);
    });

    it('L2: price cells show whole numbers and Excel itself refuses a fraction', () => {
      const orders = lira.getWorksheet('Orders')!;
      expect(orders.getColumn(12).numFmt).toBe('#,##0');
      expect((orders as any).dataValidations.find('L3')?.type).toBe('whole');
      const examples = [3, 4].map((r) => lira.getWorksheet('Example')!.getCell(`L${r}`).value);
      for (const v of examples) expect(Number.isInteger(v) && Number(v) >= 100).toBe(true);
    });

    it('L3: the stamp says the currency, and its version is one that code from before refuses', () => {
      const s = lira.getWorksheet('_emdad')!;
      expect(s.getCell('A3').value).toBe('currency');
      expect(s.getCell('B3').value).toBe('SYP');
      expect(s.getCell('B2').value).toBeGreaterThan(OMS_TEMPLATE_VERSION);
    });

    it('L4: in dollars the template keeps its version and now says USD', () => {
      const s = wb.getWorksheet('_emdad')!;
      expect([s.getCell('B2').value, s.getCell('B3').value]).toEqual([OMS_TEMPLATE_VERSION, 'USD']);
    });
  });
});
