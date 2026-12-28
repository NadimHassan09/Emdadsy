// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require('xlsx');

import { BadRequestException } from '@nestjs/common';
import { OmsPaymentMethod, ProductUom } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { calendarTodayYmdServerLocal } from '../../../common/utils/order-planning-date';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { OmsClientImportService } from './oms-client-import.service';
import { matchImportPaymentMethod, parseImportChoices } from './oms-client-import.validation';
import { OMS_TEMPLATE_STAMP, OMS_TEMPLATE_VERSION } from './oms-import-template-stamp';

/**
 * M2-04 part 2 — check the file before anything is created.
 * Cases approved with the user on 2026-12-01:
 * P1 payment written in words; V1 preview first; V2 every problem listed;
 * V3 confirm re-checks and creates only ready orders; V4 corrections notice;
 * V5 possible duplicate of an existing order (no ref).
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
const KEYS = ['ref', 'name', 'phone', 'country', 'gov', 'city', 'hood', 'street', 'sku', 'pname', 'qty', 'price', 'pay', 'day', 'month', 'year', 'notes'] as const;
type Row = Partial<Record<(typeof KEYS)[number], unknown>>;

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
  return KEYS.map((k) => base[k]);
}

function ourFile(rows: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([BAND, HEADERS, ...rows]), 'Orders');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['stamp', OMS_TEMPLATE_STAMP],
      ['version', OMS_TEMPLATE_VERSION],
    ]),
    '_emdad',
  );
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/** Row 3 is the first data row of the template. */
const ROW = (i: number) => i + 3;

/** An order whose city needs the trader's choice (الحاضب → الحاجب or الحاضر). */
const needsCity = (over: Row = {}) => line({ gov: 'حلب', city: 'الحاضب', hood: 'العيس', phone: '0933000111', ...over });

describe('M2-04 part 2: payment written in words (P1)', () => {
  it.each(['cash on delivery', 'Cash On Delivery', 'cash', 'الدفع عند الاستلام', 'كاش'])('"%s" is COD', (w) => {
    expect(matchImportPaymentMethod(w)).toEqual({ ok: true, value: OmsPaymentMethod.COD, corrected: true });
  });

  it.each(['prepaid', 'paid', 'مدفوع', 'مدفوع مسبقاً'])('"%s" is Prepaid', (w) => {
    const r = matchImportPaymentMethod(w);
    expect(r).toMatchObject({ ok: true, value: OmsPaymentMethod.PREPAID });
  });

  it.each(['credit', 'آجل', 'اجل'])('"%s" is Credit', (w) => {
    expect(matchImportPaymentMethod(w)).toMatchObject({ ok: true, value: OmsPaymentMethod.CREDIT });
  });

  it.each([
    ['COD', OmsPaymentMethod.COD],
    ['Prepaid', OmsPaymentMethod.PREPAID],
    ['Credit', OmsPaymentMethod.CREDIT],
  ])('the drop-down value "%s" is not a correction', (w, value) => {
    expect(matchImportPaymentMethod(w)).toEqual({ ok: true, value, corrected: false });
  });

  it('anything else is an error naming the 3 options', () => {
    const r = matchImportPaymentMethod('bank transfer');
    expect(r.ok).toBe(false);
    const message = (r as { message: string }).message;
    for (const option of ['COD', 'Prepaid', 'Credit']) expect(message).toContain(option);
  });

  it('empty is required', () => {
    expect(matchImportPaymentMethod('  ')).toEqual({ ok: false, message: 'Payment method is required.' });
  });
});

describe('M2-04 part 2: the trader’s choices sent with the file', () => {
  it('nothing sent means no choices', () => {
    expect(parseImportChoices(undefined)).toEqual([]);
    expect(parseImportChoices('')).toEqual([]);
  });

  it('a JSON list of row, column and value is read', () => {
    expect(parseImportChoices('[{"row":4,"field":"city","value":"الحاضر"}]')).toEqual([
      { row: 4, field: 'city', value: 'الحاضر' },
    ]);
  });

  it.each([
    ['broken JSON', '[{"row":4'],
    ['not a list', '{"row":4}'],
    ['an unknown column', '[{"row":4,"field":"sku","value":"X"}]'],
    ['a row that is not a number', '[{"row":"4","field":"city","value":"X"}]'],
    ['an empty value', '[{"row":4,"field":"city","value":""}]'],
  ])('%s is refused', (_label, raw) => {
    expect(() => parseImportChoices(raw)).toThrow(BadRequestException);
  });
});

describe('M2-04 part 2: preview before import', () => {
  let created: Array<Record<string, any>>;
  let createSpy: jest.Mock;
  let possibleDuplicates: jest.Mock;
  let service: OmsClientImportService;

  beforeEach(() => {
    created = [];
    possibleDuplicates = jest.fn().mockResolvedValue([]);
    createSpy = jest.fn().mockImplementation((_u: unknown, payload: Record<string, unknown>) => {
      created.push(payload);
      return Promise.resolve({ orderNumber: `ORD-${created.length}` });
    });
    const oms = {
      resolveImportCompanyId: jest.fn().mockReturnValue('co-1'),
      assertBillingAllowed: jest.fn().mockResolvedValue(undefined),
      newOrderCurrency: jest.fn().mockResolvedValue('USD'),
      findProductsBySkus: jest.fn().mockResolvedValue([
        { id: 'prod-1', sku: 'SKU-1', uom: ProductUom.piece },
        { id: 'prod-2', sku: 'SKU-2', uom: ProductUom.piece },
      ]),
      findExistingByExternalReference: jest.fn().mockResolvedValue(null),
      findPossibleDuplicateOrders: possibleDuplicates,
      create: createSpy,
    };
    const geo = {
      lookupBoundary: jest.fn().mockResolvedValue(null),
      containsPoint: jest.fn().mockReturnValue(false),
    };
    service = new OmsClientImportService(
      oms as unknown as OmsOrdersService,
      geo as unknown as ShippingGeoService,
    );
  });

  const preview = (buf: Buffer, choices?: string) => service.previewFile(client, buf, 'orders.xlsx', choices);
  const confirm = (buf: Buffer, choices?: string) => service.importFile(client, buf, 'orders.xlsx', choices);

  describe('V1: uploading shows a preview and creates nothing', () => {
    it('each order is ready, needs your choice, or has errors', async () => {
      const file = ourFile([line(), needsCity(), line({ name: '', sku: 'SKU-2' })]);

      const p = await preview(file);

      expect(createSpy).not.toHaveBeenCalled();
      expect(p.orders.map((o) => [o.key, o.status])).toEqual([
        [ROW(0), 'ready'],
        [ROW(1), 'needs_choice'],
        [ROW(2), 'error'],
      ]);
      expect(p).toMatchObject({ totalRows: 3, ordersDetected: 3, ready: 1, needsChoice: 1, withErrors: 1 });
    });

    it('a needed choice names the cell and its options', async () => {
      const p = await preview(ourFile([needsCity()]));
      expect(p.orders[0]!.choices).toEqual([
        {
          rowNumber: ROW(0),
          field: 'city',
          input: 'الحاضب',
          kind: 'choose',
          options: expect.arrayContaining(['الحاجب', 'الحاضر']),
        },
      ]);
    });

    it('a file that is not our template is still refused at preview', async () => {
      const csv = Buffer.from('a,b\n1,2\n', 'utf8');
      await expect(service.previewFile(client, csv, 'orders.csv')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('V2: every problem in every row is listed', () => {
    it('one row with many problems lists all of them', async () => {
      const p = await preview(
        ourFile([
          line({ name: '', phone: '12', pay: 'bank transfer', gov: 'باريس', sku: 'NOPE', qty: 0, day: 31, month: 2, year: 2030 }),
        ]),
      );
      const fields = p.orders[0]!.problems.map((e) => e.field);
      expect(fields).toEqual(
        expect.arrayContaining(['recipient_name', 'recipient_phone', 'payment_method', 'governorate', 'sku', 'quantity', 'ship_date']),
      );
      expect(p.orders[0]!.status).toBe('error');
    });

    it('problems on different product rows of one order keep their own row numbers', async () => {
      const p = await preview(
        ourFile([line({ ref: 'MULTI', sku: 'NOPE' }), line({ ref: 'MULTI', sku: 'SKU-2', price: 'free' })]),
      );
      expect(p.orders[0]!.problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ rowNumber: ROW(0), field: 'sku' }),
          expect.objectContaining({ rowNumber: ROW(1), field: 'unit_price' }),
        ]),
      );
    });
  });

  describe('V3: confirm re-checks the file with the choices and creates the ready orders', () => {
    it('ready orders and orders whose choice was made are created; orders with errors are left out and listed', async () => {
      const file = ourFile([line(), needsCity(), line({ name: '', sku: 'SKU-2' })]);
      const choices = JSON.stringify([{ row: ROW(1), field: 'city', value: 'الحاضر' }]);

      const summary = await confirm(file, choices);

      expect(summary.created).toBe(2);
      expect(created[1]).toMatchObject({ city: 'حلب', district: 'الحاضر', addressLine1: 'العيس' });
      expect(summary.invalid).toBe(1);
      expect(summary.errors).toEqual([expect.objectContaining({ rowNumber: ROW(2), field: 'recipient_name' })]);
    });

    it('an order still waiting for a choice is left out and listed', async () => {
      const summary = await confirm(ourFile([line(), needsCity()]));
      expect(summary.created).toBe(1);
      expect(summary.needsChoice).toBe(1);
      expect(summary.errors).toEqual([expect.objectContaining({ rowNumber: ROW(1), field: 'city' })]);
    });

    it('a choice that is not one of the offered names is not trusted', async () => {
      const choices = JSON.stringify([{ row: ROW(0), field: 'city', value: 'أتارب' }]);
      const summary = await confirm(ourFile([needsCity()]), choices);
      expect(summary.created).toBe(0);
      expect(summary.needsChoice).toBe(1);
    });

    it('the choices also settle the preview, so the trader sees the order become ready', async () => {
      const choices = JSON.stringify([{ row: ROW(0), field: 'city', value: 'الحاضر' }]);
      const p = await preview(ourFile([needsCity()]), choices);
      expect(p.orders[0]!.status).toBe('ready');
      expect(createSpy).not.toHaveBeenCalled();
    });
  });

  describe('V4: values that did not come from the template lists are reported', () => {
    it('a clean file has nothing to report', async () => {
      const p = await preview(ourFile([line()]));
      expect(p.valuesCorrected).toBe(false);
      expect(p.orders[0]!.corrections).toEqual([]);
    });

    it('spelling fixes and payment words are listed as corrections and raise the notice', async () => {
      const p = await preview(
        ourFile([line({ gov: 'حماه', city: 'مدينة حماة', hood: 'أبو منسف', pay: 'كاش' })]),
      );
      expect(p.valuesCorrected).toBe(true);
      expect(p.orders[0]!.status).toBe('ready');
      expect(p.orders[0]!.corrections).toEqual(
        expect.arrayContaining([
          { rowNumber: ROW(0), field: 'governorate', from: 'حماه', to: 'حماة' },
          { rowNumber: ROW(0), field: 'payment_method', from: 'كاش', to: 'COD' },
        ]),
      );
    });

    it('a value that needs a guess or a choice also raises the notice', async () => {
      const p = await preview(ourFile([needsCity()]));
      expect(p.valuesCorrected).toBe(true);
    });

    it('the corrected values are what gets saved', async () => {
      await confirm(ourFile([line({ gov: 'حماه', city: 'مدينة حماة', hood: 'أبو منسف', pay: 'كاش' })]));
      expect(created[0]).toMatchObject({ city: 'حماة', district: 'مدينة حماة', paymentMethod: OmsPaymentMethod.COD });
    });
  });

  describe('V5: an order without a ref that looks like an existing one', () => {
    it('is flagged as a possible duplicate, not an error', async () => {
      possibleDuplicates.mockResolvedValue([{ orderNumber: 'ORD-77' }]);
      const p = await preview(ourFile([line({ sku: 'SKU-2', qty: 2 })]));

      expect(possibleDuplicates).toHaveBeenCalledWith(expect.anything(), 'co-1', {
        recipientPhone: '+963944123456',
        requiredShipDate: calendarTodayYmdServerLocal(),
        productIds: ['prod-2'],
      });
      expect(p.orders[0]).toMatchObject({
        status: 'ready',
        warnings: [expect.objectContaining({ code: 'possible_duplicate', orderNumbers: ['ORD-77'] })],
      });
      expect(p.possibleDuplicates).toBe(1);
    });

    it('can still be imported', async () => {
      possibleDuplicates.mockResolvedValue([{ orderNumber: 'ORD-77' }]);
      const summary = await confirm(ourFile([line()]));
      expect(summary.created).toBe(1);
    });

    it('an order with a ref is checked by its ref instead', async () => {
      await preview(ourFile([line({ ref: 'A-1' })]));
      expect(possibleDuplicates).not.toHaveBeenCalled();
    });
  });
});
