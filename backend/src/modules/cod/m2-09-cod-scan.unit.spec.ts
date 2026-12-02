import { BadRequestException, NotFoundException } from '@nestjs/common';

import { CodRecordsService } from './cod-records.service';

/**
 * M2-09: "Paid out" can no longer be set by scan, and scanning first only LOOKS UP the order
 * (read-only); the page applies the status once the employee confirms the list.
 */
const CLIENT_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CLIENT_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

const admin = () => ({
  id: 'user-1',
  role: 'super_admin' as const,
  companyId: null,
  tenantScope: 'all' as const,
  authorizedCompanyIds: [],
  email: 'admin@example.com',
});
const restricted = () => ({
  id: 'user-2',
  role: 'wh_operator' as const,
  companyId: CLIENT_A,
  tenantScope: 'restricted' as const,
  authorizedCompanyIds: [CLIENT_A],
  email: 'op@example.com',
});

type Order = {
  id: string;
  companyId: string;
  orderNumber: string;
  clientReference?: string;
  trackingNumber?: string;
  company: { name: string };
};

/** A tiny in-memory OMS: findFirst honours `companyId` and the OR of equality filters, like Prisma. */
function fakePrisma(orders: Order[], codByOrder: Record<string, { id: string; status: string; companyId: string }>) {
  const eq = (a?: string, b?: { equals: string }) => !!a && !!b && a.toLowerCase() === b.equals.toLowerCase();
  const omsFindFirst = jest.fn(async ({ where }: any) => {
    return (
      orders.find((o) => {
        if (where.companyId && o.companyId !== where.companyId) return false;
        return (where.OR as any[]).some(
          (c) =>
            (c.id && c.id === o.id) ||
            eq(o.orderNumber, c.orderNumber) ||
            eq(o.clientReference, c.clientReference) ||
            eq(o.trackingNumber, c.trackingNumber),
        );
      }) ?? null
    );
  });
  const update = jest.fn();
  const eventCreate = jest.fn();
  return {
    omsOrder: { findFirst: omsFindFirst, update: jest.fn() },
    outboundOrder: { findFirst: jest.fn().mockResolvedValue(null) },
    carrierShipment: { findFirst: jest.fn().mockResolvedValue(null) },
    codRecord: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.omsOrderId) return codByOrder[where.omsOrderId] ?? null;
        const rec = Object.values(codByOrder).find((r) => r.id === where.id);
        return rec ? { ...rec, availableAt: null, paidOutAt: null, omsOrderId: 'oms-1' } : null;
      }),
      update,
    },
    omsOrderEvent: { create: eventCreate },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) =>
      fn({
        $executeRaw: jest.fn(),
        $executeRawUnsafe: jest.fn(),
        codRecord: { update },
        omsOrderEvent: { create: eventCreate },
        omsOrder: { update: jest.fn() },
      }),
    ),
  };
}

function build(prisma: any) {
  const companyAccess = {
    validateResourceOwnership: jest.fn((user: any, res: { companyId: string }) => {
      if (user.tenantScope !== 'all' && res.companyId !== user.companyId) throw new NotFoundException('Resource not found.');
    }),
    requireReadTenantScope: jest.fn((user: any) => (user.tenantScope === 'all' ? undefined : user.companyId)),
    assertCompanyAccess: jest.fn(),
  };
  const service = new CodRecordsService(
    prisma,
    companyAccess as any,
    { emitCodUpdated: jest.fn() } as any,
    { logo: '', fontFaceCss: '', renderHtml: jest.fn() } as any,
    { get: jest.fn() } as any,
  );
  return { service, companyAccess };
}

const ORDER_A: Order = {
  id: 'oms-1',
  companyId: CLIENT_A,
  orderNumber: 'EMD-2025-00001',
  trackingNumber: '990000000001',
  company: { name: 'Client A' },
};
const COD_A = { 'oms-1': { id: 'cod-1', status: 'available', companyId: CLIENT_A } };

describe('M2-09 B — paid out cannot be set by scan', () => {
  it('B1: status-by-scan with paid_out → 400 (en + ar), record unchanged, no event written', async () => {
    const prisma = fakePrisma([ORDER_A], COD_A);
    const { service } = build(prisma);
    const call = service.setStatusByScan(admin() as any, 'EMD-2025-00001', 'paid_out' as any);
    await expect(call).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setStatusByScan(admin() as any, 'EMD-2025-00001', 'paid_out' as any)).rejects.toThrow(
      /Pending or Available[\s\S]*معلق/,
    );
    expect(prisma.codRecord.update).not.toHaveBeenCalled();
    expect(prisma.omsOrderEvent.create).not.toHaveBeenCalled();
  });

  // FIN-0043: only Pending and Available can be set by staff; Returned comes from the return flow.
  it.each(['pending', 'available'])('B2: status-by-scan with %s works as before', async (status) => {
    const prisma = fakePrisma([ORDER_A], { 'oms-1': { id: 'cod-1', status: 'paid_out', companyId: CLIENT_A } });
    const { service } = build(prisma);
    const setStatus = jest.spyOn(service, 'setStatus').mockResolvedValue({} as any);
    const res = await service.setStatusByScan(admin() as any, 'EMD-2025-00001', status as any);
    expect(res.action).toBe('updated');
    expect(setStatus).toHaveBeenCalledWith('cod-1', expect.anything(), status);
  });

  it('FIN-0043 B3: paid_out by hand is refused on the record page and for selected records; nothing written', async () => {
    const prisma = fakePrisma([ORDER_A], COD_A);
    const { service } = build(prisma);
    await expect(service.setStatus('cod-1', admin() as any, 'paid_out' as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.codRecord.update).not.toHaveBeenCalled();
  });
  it('FIN-0043 scan path refuses returned', async () => {
    const prisma = fakePrisma([ORDER_A], COD_A);
    const { service } = build(prisma);
    await expect(service.setStatusByScan(admin() as any, 'EMD-2025-00001', 'returned' as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.codRecord.update).not.toHaveBeenCalled();
  });
});

describe('M2-09 B — read-only lookup by scan (the list is built before anything is changed)', () => {
  it.each([
    ['order number', 'EMD-2025-00001'],
    ['carrier tracking number', '990000000001'],
    ['waybill URL QR', 'https://admin.example/o/EMD-2025-00001'],
  ])('B4: by %s → the order, its COD record and current status; nothing written', async (_label, code) => {
    const prisma = fakePrisma([ORDER_A], COD_A);
    const { service } = build(prisma);
    const res = await (service as any).lookupByScan(admin() as any, code);
    expect(res).toEqual({
      codRecordId: 'cod-1',
      omsOrderId: 'oms-1',
      orderNumber: 'EMD-2025-00001',
      clientName: 'Client A',
      status: 'available',
    });
    expect(prisma.codRecord.update).not.toHaveBeenCalled();
    expect(prisma.omsOrderEvent.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('B5: unknown code → clear not-found message', async () => {
    const { service } = build(fakePrisma([ORDER_A], COD_A));
    await expect((service as any).lookupByScan(admin() as any, 'EMD-2025-99999')).rejects.toThrow(/no order found.*EMD-2025-99999/i);
  });

  it('B5: order without a COD record → clear message', async () => {
    const { service } = build(fakePrisma([ORDER_A], {}));
    await expect((service as any).lookupByScan(admin() as any, 'EMD-2025-00001')).rejects.toThrow(/EMD-2025-00001 has no COD record/);
  });

  it("B6: company-limited admin, a reference another company also uses → finds their own order, not 'forbidden'", async () => {
    const other: Order = { id: 'oms-9', companyId: CLIENT_B, orderNumber: 'X-9', clientReference: 'REF-77', company: { name: 'Client B' } };
    const mine: Order = { id: 'oms-1', companyId: CLIENT_A, orderNumber: 'X-1', clientReference: 'REF-77', company: { name: 'Client A' } };
    const prisma = fakePrisma([other, mine], { 'oms-1': { id: 'cod-1', status: 'pending', companyId: CLIENT_A } });
    const { service } = build(prisma);
    const res = await (service as any).lookupByScan(restricted() as any, 'REF-77');
    expect(res.orderNumber).toBe('X-1');
    // and the scan endpoint finds the same one
    jest.spyOn(service, 'setStatus').mockResolvedValue({} as any);
    const scan = await service.setStatusByScan(restricted() as any, 'REF-77', 'available' as any);
    expect(scan.orderNumber).toBe('X-1');
  });

  it("B7: company-limited admin scanning another company's order → not found, nothing about that company revealed", async () => {
    const other: Order = { id: 'oms-9', companyId: CLIENT_B, orderNumber: 'EMD-2025-00009', company: { name: 'Client B' } };
    const prisma = fakePrisma([other], { 'oms-9': { id: 'cod-9', status: 'pending', companyId: CLIENT_B } });
    const { service } = build(prisma);
    const err = await (service as any).lookupByScan(restricted() as any, 'EMD-2025-00009').catch((e: unknown) => e as any);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(String(err.message)).not.toMatch(/Client B/);
  });
});
