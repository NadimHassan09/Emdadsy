import { ShippingProviderConnectionStatus } from '@prisma/client';

import { ShippingService } from './shipping.service';

/**
 * Owner 2026-12-12: Sena was offered in Bulk shipping but hidden on the outbound page.
 * Owner 2026-12-12 (later): Sena's merchant dashboard shows the account currency USD and Sena refuses SYP
 * ("Currency is not supported for this merchant account"), so Sena is quoted and sent in USD like the order.
 * D-160: the refusal of a lira COD says why in both languages ("collects dollars only").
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
    const adapters: Record<string, any> = {};
    for (const code of Object.keys(options)) {
      adapters[code] = {
        code,
        capabilities: { supportsQuote: true },
        getServiceOptions: jest.fn().mockResolvedValue(
          options[code].map((o, i) => ({ ...o, serviceId: `${code}:${i}`, shippable: true, effectiveDeliveryType: 'address' })),
        ),
        getQuote: jest.fn(),
      };
    }
    const service: any = Object.create(ShippingService.prototype);
    Object.assign(service, {
      prisma: { shippingProvider: { findMany: jest.fn().mockResolvedValue(rows) } },
      encryption: { decrypt: (v: string) => v },
      fx: { usableRate: jest.fn().mockResolvedValue(null) },
      registry: {
        has: (code: string) => code in options,
        get: (code: string) => adapters[code],
      },
      babelAddress: { resolveNeighbourhoodId: jest.fn().mockResolvedValue(null) },
      addressResolve: { resolveFromAddress: () => ({ found: false }) },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
      rateCache: new Map(),
      rateInflight: new Map(),
    });
    service.getConfiguredPickupParty = jest.fn().mockResolvedValue({ name: 'WH', phoneCountry: 'SY', phoneLocal: '944000000', address: 'a', city: 'Damascus' });
    service.resolveReceiverCoordinatesFromAddress = jest.fn().mockReturnValue({ lat: 35.13, lng: 36.75 });
    service.adapters = adapters;
    return service as ShippingService & { adapters: Record<string, any> };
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

  it('Sena is available on the outbound page request (USD COD, explicit)', async () => {
    const service = build({ SENA_EXPRESS: [{ serviceName: 'شركة سينا - حماة', price: 3.8, currency: 'USD' }] });
    const res = await service.quoteDestinationRates(outboundPageRequest);
    const sena = res.quotes.find((q) => q.carrierId === 'SENA_EXPRESS');
    expect(sena).toBeDefined();
    expect(sena!.available).toBe(true);
    expect(sena!.unavailableReason ?? null).toBeNull();
  });

  it('the outbound page and Bulk shipping (all mode) agree on Sena', async () => {
    const opts = { SENA_EXPRESS: [{ serviceName: 'شركة سينا - حماة', price: 3.8, currency: 'USD' }] };
    const page = await build(opts).quoteDestinationRates(outboundPageRequest);
    const bulk = await build(opts).quoteDestinationRates({ ...outboundPageRequest, collectionMode: 'all' });
    expect(page.quotes.map((q) => [q.carrierId, q.available])).toEqual(bulk.quotes.map((q) => [q.carrierId, q.available]));
  });

  it('Sena is blocked when someone explicitly picks SYP COD (its account refuses SYP)', async () => {
    const service = build({ SENA_EXPRESS: [{ serviceName: 'شركة سينا - حماة', price: 3.8, currency: 'USD' }] });
    const res = await service.quoteDestinationRates({ ...outboundPageRequest, currency: 'SYP_NEW' });
    const q = res.quotes.find((x) => x.carrierId === 'SENA_EXPRESS')!;
    expect(q.available).toBe(false);
    expect(q.unavailableReason).toMatch(/dollars only/);
  });

  it('other documented COD limits are unchanged (Mersal collects USD only)', async () => {
    const service = build({ SILA_SY: [{ serviceName: 'Mersal', price: 3, currency: 'USD' }] });
    const res = await service.quoteDestinationRates({ ...outboundPageRequest, currency: 'SYP_NEW' });
    const q = res.quotes.find((x) => x.carrierId === 'SILA_SY')!;
    expect(q.available).toBe(false);
    expect(q.unavailableReason).toMatch(/dollars only/);
  });
});
