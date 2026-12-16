import { FinancialCarrierCostsService } from './financial-carrier-costs.service';

/**
 * Owner 2026-12-16, Finance → Carrier Internal Costs: "the filters don't work" and only 25 of 2,678
 * shipments could be seen. Codes are stored upper case (BABEL_EXPRESS) and the screen sent lower case,
 * so the provider filter never matched; the list now also gives the filter its real providers and the
 * paid / unpaid counts.
 */
function prismaMock() {
  const calls: { count: any[]; findMany: any[]; groupBy: any[] } = { count: [], findMany: [], groupBy: [] };
  const prisma = {
    carrierShipment: {
      count: jest.fn(async (args: any) => {
        calls.count.push(args);
        return args.where?.costPaidAt === null ? 2678 : 0;
      }),
      findMany: jest.fn(async (args: any) => {
        calls.findMany.push(args);
        return [];
      }),
      groupBy: jest.fn(async (args: any) => {
        calls.groupBy.push(args);
        return [
          { providerCode: 'SILA_SY', _count: { _all: 1065 } },
          { providerCode: 'BABEL_EXPRESS', _count: { _all: 1602 } },
          { providerCode: 'FATIH_CARGO', _count: { _all: 11 } },
        ];
      }),
    },
    shippingProvider: {
      findMany: jest.fn(async () => [
        { code: 'BABEL_EXPRESS', name: 'Babel Express' },
        { code: 'SILA_SY', name: 'Sila-SY.com' },
        { code: 'FATIH_CARGO', name: 'الفاتح للشحن (Fatih Cargo)' },
      ]),
    },
  };
  return { prisma, calls };
}

describe('Carrier Internal Costs list', () => {
  it('CC1 the provider filter matches whatever the letter case (the screen sent babel_express)', async () => {
    const { prisma, calls } = prismaMock();
    await new FinancialCarrierCostsService(prisma as never).listCarrierCosts({ providerCode: 'babel_express' });
    expect(calls.findMany[0].where.providerCode).toEqual({ equals: 'babel_express', mode: 'insensitive' });
  });

  it('CC2 search also finds the client name, besides AWB, tracking and order numbers', async () => {
    const { prisma, calls } = prismaMock();
    await new FinancialCarrierCostsService(prisma as never).listCarrierCosts({ search: '  Mr Zakaria ' });
    const or = calls.findMany[0].where.OR;
    expect(or).toContainEqual({ outboundOrder: { company: { name: { contains: 'Mr Zakaria', mode: 'insensitive' } } } });
    expect(or).toContainEqual({ externalAwb: { contains: 'Mr Zakaria', mode: 'insensitive' } });
  });

  it('CC3 the response lists every carrier that has shipments (most first) with its name and count', async () => {
    const { prisma } = prismaMock();
    const r = await new FinancialCarrierCostsService(prisma as never).listCarrierCosts({});
    expect(r.providers).toEqual([
      { code: 'BABEL_EXPRESS', name: 'Babel Express', count: 1602 },
      { code: 'SILA_SY', name: 'Sila-SY.com', count: 1065 },
      { code: 'FATIH_CARGO', name: 'الفاتح للشحن (Fatih Cargo)', count: 11 },
    ]);
  });

  it('CC4 paid / unpaid counts follow the other filters, not the payment filter itself', async () => {
    const { prisma, calls } = prismaMock();
    const r = await new FinancialCarrierCostsService(prisma as never).listCarrierCosts({ providerCode: 'SILA_SY', paidStatus: 'paid' });
    expect(r.counts).toEqual({ paid: 0, unpaid: 2678 });
    const countWheres = calls.count.map((c) => c.where);
    expect(countWheres).toContainEqual({ providerCode: { equals: 'SILA_SY', mode: 'insensitive' }, costPaidAt: null });
    expect(countWheres).toContainEqual({ providerCode: { equals: 'SILA_SY', mode: 'insensitive' }, costPaidAt: { not: null } });
  });

  it('CC5 pages: page 3 of 50 skips 100 rows; the size is capped at 100', async () => {
    const { prisma, calls } = prismaMock();
    const service = new FinancialCarrierCostsService(prisma as never);
    await service.listCarrierCosts({ page: 3, limit: 50 });
    expect(calls.findMany[0]).toMatchObject({ skip: 100, take: 50 });
    await service.listCarrierCosts({ page: 1, limit: 5000 });
    expect(calls.findMany[1]).toMatchObject({ skip: 0, take: 100 });
  });
});
