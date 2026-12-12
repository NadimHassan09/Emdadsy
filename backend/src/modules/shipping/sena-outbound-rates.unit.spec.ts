import { ShippingProviderConnectionStatus } from '@prisma/client';

import { ShippingService } from './shipping.service';

/**
 * Owner 2026-12-12: Sena was offered in Bulk shipping but hidden on the outbound page. The outbound page
 * asks for rates with the order's USD COD in explicit mode, and an older rule marked Sena unavailable
 * ("collects COD in SYP only") although the server converts the USD COD to Sena's pound on send.
 */
describe('Sena rates on a USD COD order (owner 2026-12-12)', () => {
  function provider(code: string, name: string) {
    return {
      id: `p-${code}`,
      code,
      name,
      enabled: true,
      connection: { status: ShippingProviderConnectionStatus.connected, encryptedUsername: 'u', encryptedPassword: 'p' },
    };
  }

  function build(options: Record<string, Array<{ serviceName: string; price: number; currency: string }>>) {
    const rows = Object.keys(options).map((code) =>
      provider(code, code === 'SENA_EXPRESS' ? 'شركة سينا (SENA Express)' : code),
    );
    const service: any = Object.create(ShippingService.prototype);
    Object.assign(service, {
      prisma: { shippingProvider: { findMany: jest.fn().mockResolvedValue(rows) } },
      encryption: { decrypt: (v: string) => v },
      registry: {
        has: (code: string) => code in options,
        get: (code: string) => ({
          code,
          capabilities: { supportsQuote: true },
          getServiceOptions: jest.fn().mockResolvedValue(
            options[code].map((o, i) => ({ ...o, serviceId: `${code}:${i}`, shippable: true, effectiveDeliveryType: 'address' })),
          ),
          getQuote: jest.fn(),
        }),
      },
      babelAddress: { resolveNeighbourhoodId: jest.fn().mockResolvedValue(null) },
      addressResolve: { resolveFromAddress: () => ({ found: false }) },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
      rateCache: new Map(),
      rateInflight: new Map(),
    });
    service.getConfiguredPickupParty = jest.fn().mockResolvedValue({ name: 'WH', phoneCountry: 'SY', phoneLocal: '944000000', address: 'a', city: 'Damascus' });
    service.resolveReceiverCoordinatesFromAddress = jest.fn().mockReturnValue({ lat: 35.13, lng: 36.75 });
    return service as ShippingService;
  }

  // What the outbound page sends: the order's USD COD, explicit collection.
  const outboundPageRequest = {
    governorate: 'حماة',
    city: 'مدينة حماة',
    neighborhood: 'البارودية',
    packageType: 'box',
    weightKg: 10,
    deliveryType: 'address',
    pickupType: 'address',
    codAmount: 20,
    currency: 'USD',
    collectionMode: 'explicit',
  } as any;

  it('Sena (the server converts its COD) is available on the outbound page request', async () => {
    const service = build({ SENA_EXPRESS: [{ serviceName: 'شركة سينا - حماة', price: 4, currency: 'SYP' }] });
    const res = await service.quoteDestinationRates(outboundPageRequest);
    const sena = res.quotes.find((q) => q.carrierId === 'SENA_EXPRESS');
    expect(sena).toBeDefined();
    expect(sena!.available).toBe(true);
    expect(sena!.unavailableReason ?? null).toBeNull();
  });

  it('the outbound page and Bulk shipping (all mode) now agree on Sena', async () => {
    const opts = { SENA_EXPRESS: [{ serviceName: 'شركة سينا - حماة', price: 4, currency: 'SYP' }] };
    const page = await build(opts).quoteDestinationRates(outboundPageRequest);
    const bulk = await build(opts).quoteDestinationRates({ ...outboundPageRequest, collectionMode: 'all' });
    expect(page.quotes.map((q) => [q.carrierId, q.available])).toEqual(bulk.quotes.map((q) => [q.carrierId, q.available]));
  });

  it('a courier named Sena behind another provider (no conversion there) is still blocked for USD COD', async () => {
    const service = build({ SILA_SY: [{ serviceName: 'Sena courier', price: 3, currency: 'USD' }] });
    const res = await service.quoteDestinationRates(outboundPageRequest);
    const q = res.quotes.find((x) => x.carrierId === 'SILA_SY')!;
    expect(q.available).toBe(false);
    expect(q.unavailableReason).toMatch(/SYP only/);
  });

  it('other documented COD limits are unchanged (Mersal collects USD only)', async () => {
    const service = build({ SILA_SY: [{ serviceName: 'Mersal', price: 3, currency: 'USD' }] });
    const res = await service.quoteDestinationRates({ ...outboundPageRequest, currency: 'SYP_NEW' });
    const q = res.quotes.find((x) => x.carrierId === 'SILA_SY')!;
    expect(q.available).toBe(false);
    expect(q.unavailableReason).toMatch(/USD only/);
  });
});
