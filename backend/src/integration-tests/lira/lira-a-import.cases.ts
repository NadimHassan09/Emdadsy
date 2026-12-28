/** D-166 (task A8): an Excel or CSV file says its currency; an old dollar file never becomes lira. */
import assert from 'node:assert/strict';

import ExcelJS from 'exceljs';

import { OmsClientImportService } from '../../modules/client-portal/order-import/oms-client-import.service';
import { OmsOrdersCsvService } from '../../modules/oms/oms-orders-csv.service';
import { ShippingGeoService } from '../../modules/shipping/shipping-geo.service';
import { at, refusalOf } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { setOrderCurrency, type LiraCase } from './lira-harness';

const imports = (w: LiraWorld) => {
  w.app.get(ShippingGeoService).lookupBoundary = async () => null as never; // no map searches from a test
  return w.app.get(OmsClientImportService);
};
type Row = { price?: number | string; quantity?: number; payment?: string };

/** The template the shop downloads now, filled in like a person does it. */
async function filled(w: LiraWorld, rows: Row[], touch?: (book: ExcelJS.Workbook) => void): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load((await imports(w).getImportTemplateXlsx(w.company.id)).buffer as never);
  const sheet = book.getWorksheet('Orders')!;
  rows.forEach((r, i) => {
    const put = (col: string, v: string | number | undefined) => { if (v !== undefined) sheet.getCell(`${col}${3 + i}`).value = v; };
    put('B', `Import Test ${'ABC'[i]}`);
    put('C', `094412345${i}`);
    put('E', 'دمشق');
    put('F', 'دمشق');
    put('G', 'أبو رمانة');
    put('I', w.sku);
    put('K', r.quantity ?? 2);
    put('L', r.price);
    put('M', r.payment ?? 'COD');
  });
  touch?.(book);
  return Buffer.from(await book.xlsx.writeBuffer());
}
const stampCell = (cell: string, value: unknown) => (book: ExcelJS.Workbook) => { book.getWorksheet('_emdad')!.getCell(cell).value = value as never; };
const run = (w: LiraWorld, file: Buffer) => imports(w).importFile(w.client, file, 'orders.xlsx');
const savedOf = async (w: LiraWorld, numbers: string[]) =>
  (await w.prisma.omsOrder.findMany({ where: { orderNumber: { in: numbers } } })).map((o) => [o.currency, o.codAmount === null ? null : Number(o.codAmount)]);

const CSV_HEAD =
  'external_reference,required_ship_date,recipient_name,recipient_phone,city,district,address_line1,payment_method,currency,product_sku,quantity,unit_price';
let ref = 0;
const csv = (w: LiraWorld, currency: string | null, price: string) => {
  const cols = CSV_HEAD.split(',');
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const values = [`${w.tag}-${(ref += 1)}`, day, 'Csv Test', '0944123456', 'دمشق', 'دمشق', 'أبو رمانة', 'COD', currency ?? '', w.sku, '2', price];
  const keep = cols.map((c, i) => [c, values[i]] as const).filter(([c]) => currency !== null || c !== 'currency');
  return Buffer.from(`${keep.map(([c]) => c).join(',')}\n${keep.map(([, v]) => v).join(',')}\n`);
};

export const liraImportCases: LiraCase[] = [
  {
    name: 'A8 1: switch on dollars: files from before (version 1) and a file that says dollars become dollar orders',
    run: at('USD', 120, async (w) => {
      const now = await filled(w, [{ price: 45.5 }]);
      const saysDollars = await filled(w, [{ price: 45.5 }], (b) => { stampCell('B2', 2)(b); stampCell('A3', 'currency')(b); stampCell('B3', 'USD')(b); });
      const old = await filled(w, [{ price: 45.5 }], (b) => { stampCell('A3', null)(b); stampCell('B3', null)(b); });
      for (const file of [now, saysDollars, old]) {
        const res = await run(w, file);
        assert.deepEqual([res.created, await savedOf(w, res.createdOrderNumbers)], [1, [['USD', 91]]], JSON.stringify(res.errors));
      }
    }),
  },
  {
    name: 'A8 2, 6: switch on lira: 2 x 1,500 from the new template is 3,000 lira; a prepaid row needs no price',
    run: at('SYP_NEW', 120, async (w) => {
      const res = await run(w, await filled(w, [{ price: 1500 }, { payment: 'Prepaid' }]));
      assert.deepEqual([res.created, res.errors], [2, []]);
      assert.deepEqual(await savedOf(w, res.createdOrderNumbers), [['SYP_NEW', 3000], ['SYP_NEW', null]]);
    }),
  },
  {
    name: 'A8 3, 4: a dollar file is refused once the switch is on lira, in the preview and in the import after an old preview; and the other way round',
    run: at('USD', 120, async (w) => {
      const dollars = await filled(w, [{ price: 45 }]);
      assert.equal((await imports(w).previewFile(w.client, dollars, 'a.xlsx')).ready, 1);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const before = await w.countOrders();
      assert.equal((await refusalOf(run(w, dollars))).code, 'IMPORT_TEMPLATE_CURRENCY');
      assert.equal((await refusalOf(imports(w).previewFile(w.client, dollars, 'a.xlsx'))).code, 'IMPORT_TEMPLATE_CURRENCY');
      const lira = await filled(w, [{ price: 1500 }]);
      await setOrderCurrency(w.prisma, 'USD');
      assert.equal((await refusalOf(run(w, lira))).code, 'IMPORT_TEMPLATE_CURRENCY');
      assert.equal(await w.countOrders(), before);
    }),
  },
  {
    name: 'A8 5: a price of 1500.5 in a lira file: that row is refused with its number and column, the other one is imported',
    run: at('SYP_NEW', 120, async (w) => {
      const res = await run(w, await filled(w, [{ price: 1500 }, { price: 1500.5 }]));
      assert.deepEqual([res.created, res.invalid], [1, 1]);
      assert.deepEqual(res.errors.map((e) => [e.rowNumber, e.field]), [[4, 'unit_price']]);
      assert.match(res.errors[0].error, /whole/);
    }),
  },
  {
    name: 'A8 7: a stamp changed by hand is not our template',
    run: at('SYP_NEW', 120, async (w) => {
      await setOrderCurrency(w.prisma, 'USD');
      const noCurrencyDollars = await filled(w, [{ price: 45 }], (b) => { stampCell('B2', 2)(b); stampCell('B3', null)(b); });
      assert.equal((await refusalOf(run(w, noCurrencyDollars))).code, 'IMPORT_TEMPLATE_REQUIRED');
      const asLira = await filled(w, [{ price: 45 }], (b) => { stampCell('B2', 2)(b); stampCell('A3', 'currency')(b); stampCell('B3', 'SYP')(b); });
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const noCurrency = await filled(w, [{ price: 1500 }], stampCell('B3', null));
      const euro = await filled(w, [{ price: 1500 }], stampCell('B3', 'EUR'));
      const versionOne = await filled(w, [{ price: 1500 }], stampCell('B2', 1));
      for (const file of [asLira, noCurrency, euro, versionOne]) assert.equal((await refusalOf(run(w, file))).code, 'IMPORT_TEMPLATE_REQUIRED');
    }),
  },
  {
    name: 'A8 8: the admin CSV must name lira while the switch is on lira: without a currency or with USD the row is refused',
    run: at('SYP_NEW', 120, async (w) => {
      const service = w.app.get(OmsOrdersCsvService);
      const admin = { ...w.admin, companyId: w.company.id } as typeof w.admin;
      for (const currency of [null, '', 'USD', 'EUR']) {
        assert.equal((await service.validateImport(admin, csv(w, currency, '1500'))).validOrders, 0); // said before anything is created
        const res = await service.executeImport(admin, csv(w, currency, '1500'));
        assert.deepEqual([res.imported, res.errors.length, res.errors[0]?.rowNumber], [0, 1, 2], String(currency));
        assert.match(res.errors[0].reason, /SYP/);
      }
      for (const currency of ['SYP', 'ل.س']) {
        const res = await service.executeImport(admin, csv(w, currency, '1500'));
        assert.deepEqual([res.imported, await savedOf(w, res.createdOrderNumbers)], [1, [['SYP_NEW', 3000]]], JSON.stringify(res.errors));
      }
      const uneven = await service.validateImport(admin, csv(w, 'SYP', '1500.5'));
      assert.deepEqual([uneven.validOrders, uneven.errors[0]?.rowNumber], [0, 2]);
      await setOrderCurrency(w.prisma, 'USD');
      assert.equal((await service.executeImport(admin, csv(w, null, '45.5'))).imported, 1);
      assert.equal((await service.executeImport(admin, csv(w, 'SYP', '1500'))).imported, 0);
    }),
  },
  {
    name: 'A8 9: the staff export writes the currency in full; dollar columns of a lira order are filled for a super admin only',
    run: at('USD', 120, async (w) => {
      const dollar = await w.create({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45 }] });
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const lira = await w.create({ currency: 'SYP' });
      const service = w.app.get(OmsOrdersCsvService);
      const out = async (who: typeof w.admin) => {
        const { body } = await service.exportCsv(who, { companyId: w.company.id, limit: 50, offset: 0 } as never, {
          columnIds: ['order_number', 'cod_amount', 'currency', 'shipping_fee'], ids: [dollar.id, lira.id],
        });
        const lines = body.replace(/^\uFEFF/, '').replace(/"/g, '').trim().split(/\r?\n/).slice(1).map((l) => l.split(',').slice(1).join(','));
        return lines.sort();
      };
      assert.deepEqual(await out(w.admin), ['3000,new Syrian pounds,2.5', '45,US dollars,2.5']);
      assert.deepEqual(await out(w.manager), ['3000,new Syrian pounds,', '45,US dollars,2.5']);
    }),
  },
];
