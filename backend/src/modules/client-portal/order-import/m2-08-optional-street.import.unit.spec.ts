// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require('xlsx');

import { ProductUom } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { OmsClientImportService } from './oms-client-import.service';
import { OMS_CLIENT_IMPORT_REQUIRED_COLUMNS } from './oms-client-import.schema';
import { buildOmsImportTemplateXlsx } from './import-template-xlsx';
import { OMS_TEMPLATE_STAMP, OMS_TEMPLATE_VERSION } from './oms-import-template-stamp';
import { canonicalApiDocs } from '../external-api/canonical-api-docs';

/**
 * M2-08 — Excel import with an optional street.
 * Clients fill the template by hand: empty cells, numbers typed as numbers (a building
 * number "12" arrives as the number 12), short streets and spaces-only cells are all real.
 * The street column stays in the template (column changes are still an open owner topic),
 * but neither the column nor its value may be required.
 */
describe('M2-08 optional street — Excel import', () => {
  const client: ClientPrincipal = {
    id: 'user-1',
    companyId: 'co-1',
    companyName: 'Company 1',
    fullName: 'Client Admin',
    role: 'client_admin',
    email: 'client@example.com',
  };

  const HEADERS = [
    'order_number',
    'required_ship_date',
    'recipient_name',
    'country_code',
    'recipient_phone',
    'governorate',
    'city',
    'neighborhood',
    'street',
    'payment_method',
    'sku',
    'quantity',
    'unit_price',
  ];

  function row(orderNumber: string, street: unknown): unknown[] {
    return [
      orderNumber,
      '2099-01-15',
      'سامر الحلبي',
      '963',
      '944123456',
      'دمشق',
      'دمشق',
      'حي الروضة - دمشق',
      street,
      'COD',
      'SKU-1',
      1,
      100,
    ];
  }

  function xlsxBuffer(rows: unknown[][]): Buffer {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Orders');
    // M2-04: only files made from our template (fixed stamp) are accepted.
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

  let created: Array<Record<string, unknown>>;
  let service: OmsClientImportService;

  beforeEach(() => {
    created = [];
    const oms = {
      resolveImportCompanyId: jest.fn().mockReturnValue('co-1'),
      assertBillingAllowed: jest.fn().mockResolvedValue(undefined),
      newOrderCurrency: jest.fn().mockResolvedValue('USD'),
      findProductsBySkus: jest
        .fn()
        .mockResolvedValue([{ id: 'prod-1', sku: 'SKU-1', uom: ProductUom.piece }]),
      findExistingByExternalReference: jest.fn().mockResolvedValue(null),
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

  const streetOf = (orderNumber: string) =>
    created.find((p) => p.externalReference === orderNumber)?.addressLine2 ?? null;

  it('A1/A2/A3/A7: imports every order whatever the street cell holds', async () => {
    const file = xlsxBuffer([
      HEADERS,
      row('EMPTY-1', ''),
      row('NUMBER-1', 12),
      row('SHORT-1', '5'),
      row('SPACES-1', '    '),
      row('LONG-1', 'شارع فايز منصور - بناء 14 طابق 2'),
    ]);

    const summary = await service.importFile(client, file, 'orders.xlsx');

    expect(summary.errors).toEqual([]);
    expect(summary.created).toBe(5);
    expect(streetOf('EMPTY-1')).toBeNull();
    expect(streetOf('NUMBER-1')).toBe('12');
    expect(streetOf('SHORT-1')).toBe('5');
    expect(streetOf('SPACES-1')).toBeNull();
    expect(streetOf('LONG-1')).toBe('شارع فايز منصور - بناء 14 طابق 2');
  });

  it('A7: a file without the street column is imported', async () => {
    const noStreetHeaders = HEADERS.filter((h) => h !== 'street');
    const r = row('NOCOL-1', 'x');
    r.splice(HEADERS.indexOf('street'), 1);

    const summary = await service.importFile(client, xlsxBuffer([noStreetHeaders, r]), 'orders.xlsx');

    expect(summary.errors).toEqual([]);
    expect(summary.created).toBe(1);
    expect(streetOf('NOCOL-1')).toBeNull();
  });

  it('E1: a missing neighbourhood is still refused', async () => {
    const r = row('NOHOOD-1', '');
    r[HEADERS.indexOf('neighborhood')] = '';
    const summary = await service.importFile(client, xlsxBuffer([HEADERS, r]), 'orders.xlsx');
    expect(summary.created).toBe(0);
    expect(summary.errors.some((e) => e.field === 'neighborhood')).toBe(true);
  });

  it('D4: street is not a required column', () => {
    expect(OMS_CLIENT_IMPORT_REQUIRED_COLUMNS).not.toContain('street');
  });

  it('D4: the template help (ar/en) no longer says the street is required or more than 10 characters', async () => {
    const { buffer } = await buildOmsImportTemplateXlsx([]);
    const wb = XLSX.read(buffer, { type: 'buffer' });
    // M2-04: the guide sheet is now "How to fill".
    const text = (XLSX.utils.sheet_to_json(wb.Sheets['How to fill'], { header: 1 }) as unknown[][])
      .flat()
      .map(String)
      .join('\n');
    expect(text).not.toMatch(/more than 10|أطول من 10|10 أحرف/);
    expect(text).not.toMatch(/street[^\n]*required|الشارع[^\n]*إلزامي/i);
    const requiredLine = text.split('\n').find((l) => /Required columns|الأعمدة الإلزامية/.test(l)) ?? '';
    expect(requiredLine).not.toMatch(/\bstreet\b/);
  });

  it('D4: the API docs say the street is optional', () => {
    const docs = JSON.stringify(canonicalApiDocs('oms' as never));
    expect(docs).not.toMatch(/street[^"]*required and must be more than 10/i);
    expect(docs).toMatch(/street[^"]*optional/i);
  });
});
