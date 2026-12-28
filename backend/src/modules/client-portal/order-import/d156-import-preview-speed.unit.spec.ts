// eslint-disable-next-line @typescript-eslint/no-require-imports
const XLSX = require('xlsx');

import { ProductUom } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { checkOmsDeliveryLocationLocally, resolveOmsDeliveryLocation } from '../../oms/oms-delivery-resolution';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { OmsClientImportService } from './oms-client-import.service';
import { OMS_TEMPLATE_STAMP, OMS_TEMPLATE_VERSION } from './oms-import-template-stamp';

/**
 * D-156: two previews in production took 14 s and 16 s. The preview asked the map service for every address, one at
 * a time and at least 1.1 s apart, only to learn that the address is known.
 */
const client = { id: 'u', companyId: 'co-1', companyName: 'C', fullName: 'A', role: 'client_admin', email: 'a@example.com' } as ClientPrincipal;
const HEADERS = ['Order Ref', 'Recipient Name *', 'Phone *', 'Country Code', 'Governorate *', 'City *', 'Neighborhood *', 'Street / Building', 'SKU *', 'Product Name', 'Quantity *', 'Unit Price (USD) *', 'Payment Method *', 'Ship Day', 'Ship Month', 'Ship Year', 'Notes'];
const PLACES = [
  ['دمشق', 'دمشق', 'حي الروضة - دمشق'],
  ['حلب', 'الحاضر', 'العيس'],
];
const row = ([gov, city, hood]: string[], i: number) => ['', 'سامر الحلبي', `09441234${50 + i}`, '963 Syria', gov, city, hood, '', 'SKU-1', '', 1, 100, 'COD', '', '', '', ''];

function file(rows: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['ORDER'], HEADERS, ...rows]), 'Orders');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['stamp', OMS_TEMPLATE_STAMP], ['version', OMS_TEMPLATE_VERSION]]), '_emdad');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function setup(lookupBoundary: jest.Mock) {
  const create = jest.fn(async () => ({ orderNumber: 'ORD-1' }));
  const oms = {
    resolveImportCompanyId: () => 'co-1',
    assertBillingAllowed: async () => undefined,
    newOrderCurrency: async () => 'USD',
    findProductsBySkus: async () => [{ id: 'p1', sku: 'SKU-1', uom: ProductUom.piece }],
    findExistingByExternalReference: async () => null,
    findPossibleDuplicateOrders: async () => [],
    create,
  };
  const geo = { lookupBoundary, containsPoint: () => false };
  return { create, service: new OmsClientImportService(oms as unknown as OmsOrdersService, geo as unknown as ShippingGeoService) };
}

describe('D-156 the import preview does not wait for the map', () => {
  it('answers while the map service never answers, and every known address is ready', async () => {
    const { service } = setup(jest.fn(() => new Promise(() => undefined)));
    const res = await service.previewFile(client, file(PLACES.map(row)), 'orders.xlsx');
    expect(res).toMatchObject({ ordersDetected: 2, ready: 2, withErrors: 0 });
  });

  it('searches the addresses behind the preview one at a time, so other orders are not blocked by a file', async () => {
    let running = 0;
    let most = 0;
    const lookup = jest.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return null;
    });
    const { service } = setup(lookup);
    await service.previewFile(client, file(PLACES.map(row)), 'orders.xlsx');
    await new Promise((r) => setTimeout(r, 60));
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('previewing again replaces the old list, and still only one search runs at a time (Neon review)', async () => {
    let running = 0;
    let most = 0;
    const asked: string[] = [];
    const lookup = jest.fn(async (q: { governorate: string }) => {
      asked.push(q.governorate);
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 40));
      running -= 1;
      return null;
    });
    const { service } = setup(lookup);
    const first = file([PLACES[0]!, PLACES[1]!, PLACES[1]!, PLACES[1]!].map(row));
    await service.previewFile(client, first, 'orders.xlsx');
    await service.previewFile(client, first, 'orders.xlsx');
    await service.previewFile(client, file([row(PLACES[0]!, 0)]), 'orders.xlsx');
    await new Promise((r) => setTimeout(r, 400));
    expect(most).toBe(1);
    expect(asked.length).toBeLessThan(9);
    expect(asked[asked.length - 1]).toBe('دمشق');
  });

  it('an order with an error is not searched on the map', async () => {
    const lookup = jest.fn(async () => null);
    const { service } = setup(lookup);
    const noPhone = row(PLACES[0]!, 0);
    noPhone[2] = '';
    const res = await service.previewFile(client, file([noPhone]), 'orders.xlsx');
    await new Promise((r) => setTimeout(r, 20));
    expect(res.withErrors).toBe(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('a map failure behind the preview is not an error for anybody', async () => {
    const { service } = setup(jest.fn(async () => Promise.reject(new Error('map down'))));
    await expect(service.previewFile(client, file(PLACES.map(row)), 'orders.xlsx')).resolves.toMatchObject({ ready: 2 });
    await new Promise((r) => setTimeout(r, 10));
  });

  it('an address that does not exist is still refused, and the import itself still asks the map', async () => {
    const lookup = jest.fn(async () => null);
    const { service, create } = setup(lookup);
    const bad = await service.previewFile(client, file([row(['باريس', 'باريس', 'x'], 0)]), 'orders.xlsx');
    expect(bad.withErrors).toBe(1);
    lookup.mockClear();
    await service.importFile(client, file([row(PLACES[0]!, 0)]), 'orders.xlsx');
    expect(lookup).toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('the quick check gives the same address as the full one', async () => {
    const geo = { lookupBoundary: async () => null, containsPoint: () => false } as unknown as ShippingGeoService;
    for (const [governorate, city, neighborhood] of PLACES) {
      const place = { governorate, city, neighborhood, street: 'شارع 1' };
      expect(checkOmsDeliveryLocationLocally(place)).toEqual(await resolveOmsDeliveryLocation(geo, place));
    }
    expect(checkOmsDeliveryLocationLocally({ governorate: 'باريس', city: 'x', neighborhood: 'y' })).toBeNull();
  });
});

describe('D-156 the map search', () => {
  afterEach(() => jest.restoreAllMocks());

  it('two callers with the same address share one search', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(
      async () =>
        ({ ok: true, json: async () => [{ display_name: 'x', boundingbox: ['33', '34', '36', '37'] }] }) as unknown as Response,
    );
    const geo = new ShippingGeoService();
    const place = { governorate: 'دمشق', city: 'دمشق', neighborhood: 'المزة' };
    const [a, b] = await Promise.all([geo.lookupBoundary(place), geo.lookupBoundary(place)]);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
