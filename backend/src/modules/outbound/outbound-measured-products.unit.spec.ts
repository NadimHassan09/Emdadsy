import { OutboundService } from './outbound.service';

const companyId = 'co-1';
const product = (over: Record<string, unknown>) => ({
  id: 'prod-1',
  companyId,
  sku: 'NEW-1',
  status: 'active',
  uom: 'piece',
  weightKg: null,
  lengthCm: null,
  widthCm: null,
  heightCm: null,
  volumeCbm: null,
  ...over,
});

function serviceWith(products: unknown[]) {
  const prisma = { product: { findMany: jest.fn().mockResolvedValue(products) } };
  const companyAccess = { resolveWriteCompanyId: () => companyId };
  const billingAccess = { assertOperationalBilling: async () => undefined };
  const args: unknown[] = Array(12).fill({});
  args[0] = prisma;
  args[8] = companyAccess;
  args[10] = billingAccess;
  return new (OutboundService as unknown as new (...a: unknown[]) => OutboundService)(...args);
}

const dto = {
  companyId,
  destinationAddress: 'Damascus',
  requiredShipDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10),
  lines: [{ productId: 'prod-1', requestedQuantity: 1 }],
};

describe('FIN-0011 outbound orders and unmeasured products', () => {
  it('FIN-0011 a new outbound order with a product that has no weight and dimensions is refused', async () => {
    await expect(serviceWith([product({})]).assertImportCreateReady({} as never, dto as never)).rejects.toThrow(
      /Not measured yet: NEW-1/,
    );
    // Once measured the same order passes this rule (later checks, like stock, are not mocked here).
    const err = await serviceWith([product({ weightKg: 1, lengthCm: 10, widthCm: 8, heightCm: 4 })])
      .assertImportCreateReady({} as never, dto as never)
      .then(() => null, (e: Error) => e);
    expect(String(err?.message ?? '')).not.toMatch(/Not measured/);
  });
});
