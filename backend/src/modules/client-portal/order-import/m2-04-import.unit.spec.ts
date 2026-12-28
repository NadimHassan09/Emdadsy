// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require('xlsx');

import { BadRequestException } from '@nestjs/common';
import { ProductUom } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { calendarTodayYmdServerLocal } from '../../../common/utils/order-planning-date';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { buildOmsImportTemplateXlsx } from './import-template-xlsx';
import { OmsClientImportService } from './oms-client-import.service';
import { OMS_TEMPLATE_STAMP, OMS_TEMPLATE_VERSION } from './oms-import-template-stamp';

/**
 * M2-04 — reading an uploaded online-orders file.
 * Cases come from the real problems:
 * - only files made from our template are accepted (fixed stamp + version);
 * - traders often have no order ref of their own (46% of real orders);
 * - the ship date was one ambiguous column (5/6/2027 silently read as 6 May);
 * - Arabic digits and decimal prices were refused although the order form accepts them;
 * - the new drop-down country values look like "963 Syria".
 */
const client: ClientPrincipal = {
  id: 'user-1',
  companyId: 'co-1',
  companyName: 'Company 1',
  fullName: 'Client Admin',
  role: 'client_admin',
  email: 'client@example.com',
};

const BAND = ['ORDER', 'RECIPIENT', '', '', 'DELIVERY ADDRESS', '', '', '', 'PRODUCT', '', '', '', 'PAYMENT & SHIPPING', '', '', '', 'NOTES'];
const HEADERS = [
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
];
const COL = Object.fromEntries(
  ['ref', 'name', 'phone', 'country', 'gov', 'city', 'hood', 'street', 'sku', 'pname', 'qty', 'price', 'pay', 'day', 'month', 'year', 'notes'].map(
    (k, i) => [k, i],
  ),
) as Record<string, number>;

type Row = Partial<Record<keyof typeof COL, unknown>>;

function line(over: Row = {}): unknown[] {
  const base: Row = {
    ref: '',
    name: 'سامر الحلبي',
    phone: '0944123456',
    country: '963 Syria',
    gov: 'دمشق',
    city: 'دمشق',
    hood: 'حي الروضة - دمشق',
    street: '',
    sku: 'SKU-1',
    pname: '',
    qty: 1,
    price: 100,
    pay: 'COD',
    day: '',
    month: '',
    year: '',
    notes: '',
    ...over,
  };
  return Object.keys(COL).map((k) => base[k as keyof typeof COL]);
}

function workbook(rows: unknown[][], stamp: unknown[][] | null): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([BAND, HEADERS, ...rows]), 'Orders');
  if (stamp) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(stamp), '_emdad');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

const ourFile = (rows: unknown[][]) =>
  workbook(rows, [
    ['stamp', OMS_TEMPLATE_STAMP],
    ['version', OMS_TEMPLATE_VERSION],
  ]);

async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    if (e instanceof BadRequestException) {
      const r = e.getResponse() as { code?: string };
      return r.code;
    }
    throw e;
  }
  return undefined;
}

describe('M2-04 reading an uploaded online-orders file', () => {
  let created: Array<Record<string, any>>;
  let findExisting: jest.Mock;
  let service: OmsClientImportService;
  const nextYear = new Date().getFullYear() + 1;

  beforeEach(() => {
    created = [];
    findExisting = jest.fn().mockResolvedValue(null);
    const oms = {
      resolveImportCompanyId: jest.fn().mockReturnValue('co-1'),
      assertBillingAllowed: jest.fn().mockResolvedValue(undefined),
      newOrderCurrency: jest.fn().mockResolvedValue('USD'),
      findProductsBySkus: jest.fn().mockResolvedValue([
        { id: 'prod-1', sku: 'SKU-1', uom: ProductUom.piece },
        { id: 'prod-2', sku: 'SKU-2', uom: ProductUom.piece },
        { id: 'prod-kg', sku: 'RICE-KG', uom: ProductUom.kg },
      ]),
      findExistingByExternalReference: findExisting,
      findPossibleDuplicateOrders: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation((_u: unknown, payload: Record<string, unknown>) => {
        created.push(payload);
        return Promise.resolve({ orderNumber: `ORD-${created.length}` });
      }),
    };
    const geo = {
      lookupBoundary: jest.fn().mockResolvedValue(null),
      containsPoint: jest.fn().mockReturnValue(false),
      findGovernorateByName: jest.fn().mockResolvedValue(null),
      findCityByName: jest.fn().mockResolvedValue(null),
    };
    service = new OmsClientImportService(
      oms as unknown as OmsOrdersService,
      geo as unknown as ShippingGeoService,
    );
  });

  const run = (buf: Buffer, name = 'orders.xlsx') => service.importFile(client, buf, name);

  describe('only our template is accepted', () => {
    it('R1: a CSV file is refused with "use the template" and nothing is created', async () => {
      const csv = Buffer.from(`${HEADERS.join(',')}\n${line().join(',')}\n`, 'utf8');
      expect(await errorCode(run(csv, 'orders.csv'))).toBe('IMPORT_TEMPLATE_REQUIRED');
      expect(created).toHaveLength(0);
    });

    it('R2: an Excel file without our stamp (own sheet, old template) is refused', async () => {
      expect(await errorCode(run(workbook([line()], null)))).toBe('IMPORT_TEMPLATE_REQUIRED');
      expect(created).toHaveLength(0);
    });

    it('R3: an older version of our template asks for the newest one', async () => {
      const old = workbook([line()], [
        ['stamp', OMS_TEMPLATE_STAMP],
        ['version', OMS_TEMPLATE_VERSION - 1],
      ]);
      expect(await errorCode(run(old))).toBe('IMPORT_TEMPLATE_OUTDATED');
      expect(created).toHaveLength(0);
    });

    it('R4: an edited stamp is not our template', async () => {
      const edited = workbook([line()], [
        ['stamp', 'SOMETHING-ELSE'],
        ['version', OMS_TEMPLATE_VERSION],
      ]);
      expect(await errorCode(run(edited))).toBe('IMPORT_TEMPLATE_REQUIRED');
    });

    it('R5: the real downloaded template, filled in, is read from its header row (row 2)', async () => {
      const tpl = await buildOmsImportTemplateXlsx([{ sku: 'SKU-1', name: 'Product 1' }]);
      const wb = XLSX.read(tpl.buffer, { type: 'buffer' });
      XLSX.utils.sheet_add_aoa(wb.Sheets.Orders, [line(), line({ name: '' })], { origin: 'A3' });
      const filled = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

      const summary = await run(filled);

      expect(summary.created).toBe(1);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0]).toMatchObject({ rowNumber: 4, field: 'recipient_name' });
    }, 120_000);
  });

  describe('order ref is optional', () => {
    it('R6: rows without a ref are separate orders, saved without a reference', async () => {
      const summary = await run(ourFile([line(), line({ sku: 'SKU-2' })]));
      expect(summary.errors).toEqual([]);
      expect(summary.created).toBe(2);
      expect(created.every((p) => p.externalReference === undefined && p.clientReference === undefined)).toBe(true);
      expect(findExisting).not.toHaveBeenCalled();
    });

    it('R7: rows sharing a ref are one order with several products', async () => {
      const summary = await run(ourFile([line({ ref: 'A-1' }), line({ ref: 'A-1', sku: 'SKU-2', qty: 3 })]));
      expect(summary.created).toBe(1);
      expect(created[0]!.externalReference).toBe('A-1');
      expect(created[0]!.lines).toHaveLength(2);
    });

    it('R8: Arabic digits in a ref become English digits', async () => {
      await run(ourFile([line({ ref: 'A-١٠٤٢' })]));
      expect(created[0]!.externalReference).toBe('A-1042');
      expect(created[0]!.clientReference).toBe('A-1042');
    });

    it('R9: a ref that already exists is still reported as a duplicate', async () => {
      findExisting.mockResolvedValue({ orderNumber: 'ORD-OLD' });
      const summary = await run(ourFile([line({ ref: 'A-9' })]));
      expect(summary.duplicate).toBe(1);
      expect(created).toHaveLength(0);
    });
  });

  describe('ship date in three columns', () => {
    it('R10: day, month and year all empty ship today', async () => {
      await run(ourFile([line()]));
      expect(created[0]!.requiredShipDate).toBe(calendarTodayYmdServerLocal());
    });

    it('R11: 5 / 6 / next year is 5 June, never 6 May', async () => {
      await run(ourFile([line({ day: 5, month: 6, year: nextYear })]));
      expect(created[0]!.requiredShipDate).toBe(`${nextYear}-06-05`);
    });

    it.each([
      ['31 February', { day: 31, month: 2, year: nextYear }],
      ['a day without month and year', { day: 5 }],
      ['a date in the past', { day: 1, month: 1, year: new Date().getFullYear() - 1 }],
      ['text instead of a number', { day: 'five', month: 6, year: nextYear }],
    ])('R12: %s is refused on the ship date', async (_label, over) => {
      const summary = await run(ourFile([line(over as Row)]));
      expect(created).toHaveLength(0);
      expect(summary.errors[0]?.field).toBe('ship_date');
    });

    it('R13: Arabic digits in the date columns are read', async () => {
      await run(ourFile([line({ day: '٥', month: '٦', year: String(nextYear).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]!) })]));
      expect(created[0]!.requiredShipDate).toBe(`${nextYear}-06-05`);
    });
  });

  describe('country code', () => {
    it('R14: the drop-down value "963 Syria" and an empty cell both mean Syria', async () => {
      const summary = await run(ourFile([line({ country: '963 Syria' }), line({ country: '', sku: 'SKU-2' })]));
      expect(summary.errors).toEqual([]);
      expect(created.map((p) => p.recipientPhone)).toEqual(['+963944123456', '+963944123456']);
    });
  });

  describe('numbers are converted, not refused', () => {
    it('R15: Arabic digits and the Arabic decimal sign', async () => {
      const summary = await run(ourFile([line({ qty: '٢', price: '١٢٫٥' })]));
      expect(summary.errors).toEqual([]);
      expect(created[0]!.lines[0]).toMatchObject({ requestedQuantity: 2, unitPrice: 12.5 });
    });

    it('R16: decimal prices, typed as text or stored as numbers', async () => {
      const summary = await run(ourFile([line({ price: '12.50' }), line({ price: 12.5, sku: 'SKU-2' })]));
      expect(summary.errors).toEqual([]);
      expect(created.map((p) => p.lines[0].unitPrice)).toEqual([12.5, 12.5]);
    });

    it('R17: 2.0 of a piece product is 2; 2.5 kg of a weighed product is fine', async () => {
      const summary = await run(ourFile([line({ qty: '2.0' }), line({ qty: 2.5, sku: 'RICE-KG' })]));
      expect(summary.errors).toEqual([]);
      expect(created.map((p) => p.lines[0].requestedQuantity)).toEqual([2, 2.5]);
    });

    it.each([
      ['2.5 of a piece product', { qty: 2.5 }, 'quantity'],
      ['quantity text', { qty: 'abc' }, 'quantity'],
      ['quantity 0', { qty: 0 }, 'quantity'],
      ['quantity -3', { qty: -3 }, 'quantity'],
      ['negative price', { price: -1 }, 'unit_price'],
      ['price with 5 decimals', { price: '1.23456' }, 'unit_price'],
      ['price text', { price: 'free' }, 'unit_price'],
    ])('R18: %s is still refused, naming the column', async (_label, over, field) => {
      const summary = await run(ourFile([line(over as Row)]));
      expect(created).toHaveLength(0);
      expect(summary.errors[0]?.field).toBe(field);
    });
  });
  describe('D-159 a prepaid order has no amount', () => {
    it('an empty price is accepted on a Prepaid order and stays empty (never 0)', async () => {
      const summary = await run(ourFile([line({ pay: 'Prepaid', price: '' })]));
      expect(summary.errors).toEqual([]);
      expect(created).toHaveLength(1);
      expect(created[0]!.paymentMethod).toBe('PREPAID');
      expect(created[0]!.lines[0].unitPrice).toBeUndefined();
    });

    it.each(['COD', 'Credit'])('an empty price is still refused on a %s order, naming the column', async (pay) => {
      const summary = await run(ourFile([line({ pay, price: '' })]));
      expect(created).toHaveLength(0);
      expect(summary.errors[0]?.field).toBe('unit_price');
    });

    it('a price that is not a number is refused on a Prepaid order too', async () => {
      const summary = await run(ourFile([line({ pay: 'Prepaid', price: 'free' })]));
      expect(created).toHaveLength(0);
      expect(summary.errors[0]?.field).toBe('unit_price');
    });
  });
  describe('FIN-0028 shipping fee on the client Excel import (EP-03)', () => {
    it('FIN-0028 every imported order goes through the shared order create (fee step) with no fee from the file', async () => {
      const summary = await run(ourFile([line(), line({ sku: 'SKU-2' })]));
      expect(summary.created).toBe(2);
      expect(created).toHaveLength(2);
      expect(created.every((p) => p.shippingFee === undefined)).toBe(true);
    });
  });
});
