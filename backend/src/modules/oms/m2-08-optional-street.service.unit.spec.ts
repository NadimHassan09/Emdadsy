import { Prisma, OmsOrderStatus, OmsPaymentMethod, ProductUom } from '@prisma/client';

import { OmsOrdersService } from './oms-orders.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CreateOmsOrderDto } from './dto/oms-order.dto';

/**
 * M2-08 — the street is optional when orders are saved (admin, client portal and API all
 * create through OmsOrdersService.create; Excel import checks with assertImportCreateReady
 * first; admin and client edits go through update).
 *
 * A blank street is stored as NULL (production never stores '' — keep it that way), a
 * short street is kept as typed (trimmed), and clearing a street must also remove it from
 * the saved destination address that carriers receive.
 */
describe('M2-08 optional street — saving orders', () => {
  const admin: AuthPrincipal = {
    id: 'user-admin-1',
    companyId: 'co-1',
    role: 'super_admin',
    email: 'admin@emdad.test',
    tenantScope: 'restricted',
    authorizedCompanyIds: ['co-1'],
  };

  const OLD_STREET = 'شارع فايز منصور - بناء 14 طابق 2';

  const baseDto: CreateOmsOrderDto = {
    companyId: 'co-1',
    requiredShipDate: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10),
    recipientName: 'سامر الحلبي',
    recipientPhone: '0944123456',
    city: 'دمشق',
    district: 'دمشق',
    addressLine1: 'حي الروضة - دمشق',
    addressLine2: OLD_STREET,
    paymentMethod: OmsPaymentMethod.COD,
    lines: [{ productId: 'prod-1', requestedQuantity: 2, unitPrice: 500 }],
  };

  function makeExisting(overrides: Record<string, unknown> = {}) {
    return {
      id: 'oms-order-1',
      companyId: 'co-1',
      orderNumber: 'ORD-99999',
      status: OmsOrderStatus.waiting_for_confirmation,
      recipientName: 'سامر الحلبي',
      recipientPhone: '0944123456',
      city: 'دمشق',
      district: 'دمشق',
      addressLine1: 'حي الروضة - دمشق',
      addressLine2: OLD_STREET,
      destinationAddress: `حي الروضة - دمشق, دمشق, دمشق, ${OLD_STREET}`,
      paymentMethod: OmsPaymentMethod.COD,
      subtotal: new Prisma.Decimal(1000),
      codAmount: new Prisma.Decimal(1000),
      codStatus: null,
      needsInformation: false,
      lines: [
        {
          id: 'line-1',
          productId: 'prod-1',
          requestedQuantity: new Prisma.Decimal(2),
          unitPrice: new Prisma.Decimal(500),
          lineTotal: new Prisma.Decimal(1000),
          product: { id: 'prod-1', weightKg: new Prisma.Decimal(1), volumeCbm: new Prisma.Decimal(0.01) },
        },
      ],
      ...overrides,
    };
  }

  let existing: ReturnType<typeof makeExisting>;
  let txCreate: jest.Mock;
  let txUpdate: jest.Mock;
  let service: OmsOrdersService;

  beforeEach(() => {
    existing = makeExisting();
    txCreate = jest.fn().mockImplementation(({ data }: any) =>
      Promise.resolve({
        id: 'oms-order-1',
        orderNumber: data.orderNumber || 'ORD-99999',
        status: OmsOrderStatus.waiting_for_confirmation,
        ...data,
        lines: (data.lines?.create || []).map((l: any, idx: number) => ({
          id: `line-${idx + 1}`,
          ...l,
          product: { id: l.productId, sku: `SKU-${l.productId}`, name: 'Test Product', uom: ProductUom.piece },
        })),
      }),
    );
    txUpdate = jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...existing, ...data }));

    const prisma = {
      product: {
        findMany: jest.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(
            (where?.id?.in || []).map((id: string) => ({
              id,
              companyId: 'co-1',
              status: 'ACTIVE',
              uom: ProductUom.piece,
              sku: `SKU-${id}`,
              weightKg: 1,
              lengthCm: 10,
              widthCm: 8,
              heightCm: 4,
              volumeCbm: 0.01,
            })),
          ),
        ),
      },
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'co-1', name: 'Test Co' }) },
      omsOrder: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn().mockImplementation(() => Promise.resolve(existing)),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn().mockImplementation(async (callback: any) =>
        callback({
          $executeRaw: jest.fn().mockResolvedValue(0),
          $queryRaw: jest.fn().mockResolvedValue([]),
          moneySettings: { findUnique: jest.fn().mockResolvedValue({ orderCurrency: 'USD' }) }, // D-160: new orders in dollars
          omsOrder: {
            findUnique: jest.fn().mockImplementation(() => Promise.resolve(existing)),
            findFirst: jest.fn().mockResolvedValue(null),
            update: txUpdate,
            create: txCreate,
          },
          omsOrderEvent: { create: jest.fn().mockResolvedValue({ id: 'event-1' }) },
        }),
      ),
    };

    service = Object.create(OmsOrdersService.prototype);
    Object.assign(service, {
      prisma,
      companyAccess: {
        resolveWriteCompanyId: jest.fn().mockReturnValue('co-1'),
        validateResourceOwnership: jest.fn().mockReturnValue(undefined),
      },
      geo: {
        lookupBoundary: jest.fn().mockResolvedValue(null),
        containsPoint: jest.fn().mockReturnValue(false),
        findGovernorateByName: jest.fn().mockResolvedValue(null),
        findCityByName: jest.fn().mockResolvedValue(null),
      },
      outbound: { findById: jest.fn().mockResolvedValue({ id: 'out-1', companyId: 'co-1', destinationAddress: 'دمشق' }) },
      billingAccess: { assertOperationalBilling: jest.fn().mockResolvedValue(undefined) },
      allocation: {},
      audit: { logTx: jest.fn().mockResolvedValue(undefined), logBestEffort: jest.fn().mockResolvedValue(undefined), fromPrincipal: jest.fn((_u: unknown, e: unknown) => e) },
      events: { record: jest.fn().mockResolvedValue(undefined) },
      sync: {},
      realtime: {},
      cod: {},
      shipping: { assertLiveCarrierSelection: jest.fn().mockResolvedValue(undefined) },
      shippingTracking: {},
      autoReturn: {},
      shippingFees: { syncClientRate: jest.fn().mockResolvedValue({ applied: false }) },
      emitOms: jest.fn(),
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
  });

  /** The destination address carriers receive: no "null"/"undefined" text, no empty parts. */
  function expectCleanDestination(dest: unknown) {
    expect(typeof dest).toBe('string');
    const s = dest as string;
    expect(s).not.toMatch(/undefined|null/i);
    expect(s).not.toMatch(/,\s*,|^\s*,|,\s*$/);
    expect(s).toContain('حي الروضة - دمشق');
  }

  function savedUpdateData(): Record<string, unknown> {
    expect(txUpdate).toHaveBeenCalledTimes(1);
    return txUpdate.mock.calls[0][0].data;
  }

  describe('create (admin page, client portal, external API)', () => {
    it.each([
      ['missing', undefined],
      ['null', null],
      ['empty', ''],
      ['spaces only', '    '],
      ['tab and newline only', '\t\n '],
    ])('A1/A2: a %s street is saved as NULL', async (_label, street) => {
      const result = await service.create(admin, { ...baseDto, addressLine2: street as any });
      expect(result.addressLine2).toBeNull();
      expectCleanDestination(result.destinationAddress);
    });

    it.each([
      ['5', '5'],
      ['  شارع 3  ', 'شارع 3'],
      ['-', '-'],
    ])('A3: the short street %j is saved as %j', async (street, stored) => {
      const result = await service.create(admin, { ...baseDto, addressLine2: street });
      expect(result.addressLine2).toBe(stored);
    });

    it('A5: Arabic digits and emoji are kept exactly', async () => {
      const street = 'شارع ٢٣ 🏠 بناء ١٢';
      const result = await service.create(admin, { ...baseDto, addressLine2: street });
      expect(result.addressLine2).toBe(street);
    });

    it('A6: a multi-line street keeps its inner line breaks', async () => {
      const street = 'شارع النيل\nبناء الوفاء\nطابق 2';
      const result = await service.create(admin, { ...baseDto, addressLine2: `  ${street}\n` });
      expect(result.addressLine2).toBe(street);
    });

    it('A4: a long street is still saved and appears in the destination address', async () => {
      const result = await service.create(admin, baseDto);
      expect(result.addressLine2).toBe(OLD_STREET);
      expect(result.destinationAddress).toContain(OLD_STREET);
    });

    it('E1: an unknown neighbourhood is still refused when the street is empty', async () => {
      await expect(
        service.create(admin, { ...baseDto, addressLine1: 'حي غير موجود إطلاقا 12345', addressLine2: undefined }),
      ).rejects.toThrow(/Unknown neighborhood/i);
    });
  });

  describe('Excel import pre-check (assertImportCreateReady)', () => {
    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['short', '12'],
    ])('A1/A3/A7: a %s street passes the pre-check', async (_label, street) => {
      await expect(
        service.assertImportCreateReady(admin, { ...baseDto, addressLine2: street as any }),
      ).resolves.toBeUndefined();
    });
  });

  describe('edits (admin form, client portal before Confirm)', () => {
    it('B1: clearing the street with "" saves NULL and drops it from the destination address', async () => {
      await service.update('oms-order-1', admin, { addressLine2: '' });
      const data = savedUpdateData();
      expect(data.addressLine2).toBeNull();
      expectCleanDestination(data.destinationAddress);
      expect(data.destinationAddress).not.toContain('فايز منصور');
    });

    it('B2: clearing the street with null saves NULL and drops it from the destination address', async () => {
      await service.update('oms-order-1', admin, { addressLine2: null as any });
      const data = savedUpdateData();
      expect(data.addressLine2).toBeNull();
      expectCleanDestination(data.destinationAddress);
      expect(data.destinationAddress).not.toContain('فايز منصور');
    });

    it('B2: clearing with null while a screen also sends the city as destination does not keep the old street', async () => {
      // The bulk shipping window sends destinationAddress = order.city.
      await service.update('oms-order-1', admin, { addressLine2: null as any, destinationAddress: 'دمشق' });
      const data = savedUpdateData();
      expect(data.addressLine2).toBeNull();
      expect(String(data.destinationAddress ?? '')).not.toContain('فايز منصور');
    });

    it('B1: clearing with spaces only is the same as clearing', async () => {
      await service.update('oms-order-1', admin, { addressLine2: '   ' });
      expect(savedUpdateData().addressLine2).toBeNull();
    });

    it('A3: an edit to a short street is saved', async () => {
      await service.update('oms-order-1', admin, { addressLine2: ' 5 ' });
      expect(savedUpdateData().addressLine2).toBe('5');
    });

    it('B3: an edit that does not send the street leaves it unchanged', async () => {
      await service.update('oms-order-1', admin, { notes: 'اتصل قبل الوصول' });
      const data = savedUpdateData();
      expect(data.addressLine2).toBeUndefined();
      expect(data.destinationAddress).toBeUndefined();
    });

    it('B5: an order that needs information is completed without a street', async () => {
      existing = makeExisting({
        needsInformation: true,
        addressLine1: null,
        addressLine2: null,
        destinationAddress: 'دمشق',
      });
      await service.update('oms-order-1', admin, {
        city: 'دمشق',
        district: 'دمشق',
        addressLine1: 'حي الروضة - دمشق',
      });
      const data = savedUpdateData();
      expect(data.needsInformation).toBe(false);
      expect(data.addressLine2).toBeNull();
      expectCleanDestination(data.destinationAddress);
    });
  });

  // Owner 2026-12-12: the map pin stayed on the old address after the area was changed in the edit form.
  describe('owner 2026-12-12 coordinates follow an edited address', () => {
    const OLD = { shippingReceiverLat: new Prisma.Decimal('35.93'), shippingReceiverLng: new Prisma.Decimal('36.63') };
    function newAreaPoint() {
      // The new area's boundary: its centre is the point used when no new pin is sent.
      (service as any).geo.lookupBoundary.mockResolvedValue({ bbox: { south: 36, north: 37, west: 40, east: 41 } });
      (service as any).geo.containsPoint.mockReturnValue(true);
    }

    it('a changed town without a new pin replaces the old coordinates with the new area point', async () => {
      existing = makeExisting(OLD);
      newAreaPoint();
      await service.update('oms-order-1', admin, { city: 'الحسكة', district: 'الحسكة', addressLine1: '16 تشرين' });
      const data = savedUpdateData();
      expect(Number(data.shippingReceiverLat)).toBeCloseTo(36.5);
      expect(Number(data.shippingReceiverLng)).toBeCloseTo(40.5);
    });

    it('a changed town with a new pin keeps the new pin', async () => {
      existing = makeExisting(OLD);
      newAreaPoint();
      await service.update('oms-order-1', admin, {
        city: 'الحسكة', district: 'الحسكة', addressLine1: '16 تشرين',
        shippingReceiverLat: 36.51, shippingReceiverLng: 40.74,
      } as any);
      const data = savedUpdateData();
      expect(Number(data.shippingReceiverLat)).toBe(36.51);
      expect(Number(data.shippingReceiverLng)).toBe(40.74);
    });

    it('the same area re-sent (only the street changed) keeps the placed pin', async () => {
      existing = makeExisting(OLD);
      newAreaPoint();
      await service.update('oms-order-1', admin, {
        city: 'دمشق', district: 'دمشق', addressLine1: 'حي الروضة - دمشق', addressLine2: 'شارع جديد',
      });
      const data = savedUpdateData();
      expect(String(data.shippingReceiverLat)).toBe('35.93');
      expect(String(data.shippingReceiverLng)).toBe('36.63');
    });

    it('a changed town that has no known point clears the old coordinates instead of keeping them', async () => {
      existing = makeExisting(OLD);
      await service.update('oms-order-1', admin, { city: 'الحسكة', district: 'الحسكة', addressLine1: '16 تشرين' });
      const data = savedUpdateData();
      expect(String(data.shippingReceiverLat ?? 'none')).not.toBe('35.93');
      expect(String(data.shippingReceiverLng ?? 'none')).not.toBe('36.63');
    });
  });
});
