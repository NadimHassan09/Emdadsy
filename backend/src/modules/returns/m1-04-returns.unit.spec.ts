import { BadRequestException } from '@nestjs/common';
import {
  LedgerRefType,
  MovementType,
  OutboundOrderStatus,
  Prisma,
  ProductStatus,
  ProductTrackingType,
  ProductUom,
  ReturnOrderStatus,
  UserRole,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ReturnQuantityValidation } from './return-quantity.validation';
import { ReturnsService } from './returns.service';

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const WH_ID = '22222222-2222-4222-8222-222222222222';
const OUTBOUND_ID = '33333333-3333-4333-8333-333333333333';
const OUTBOUND_LINE_ID = '44444444-4444-4444-8444-444444444444';
const PRODUCT_LOT = '55555555-5555-4555-8555-555555555555';
const PRODUCT_STD = '66666666-6666-4666-8666-666666666666';
const LOT_ID = '77777777-7777-4777-8777-777777777777';
const RETURN_ID = '88888888-8888-4888-8888-888888888888';
const RETURN_LINE_ID = '99999999-9999-4999-8999-999999999999';

const superAdmin: AuthPrincipal = {
  id: 'admin-1',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

function makeCompanyAccess(readCompany?: string): CompanyAccessService {
  return {
    requireReadTenantScope: jest.fn((_u, q) => q ?? readCompany),
    resolveWriteCompanyId: jest.fn((_u, body) => body ?? COMPANY_A),
    validateResourceOwnership: jest.fn(),
  } as unknown as CompanyAccessService;
}

describe('M1-04 Outbound Order Returns — strict OMS isolation', () => {
  it('rejects creating a normal return for an outbound order linked to an OMS order', async () => {
    const prisma: any = {
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: OUTBOUND_ID,
          companyId: COMPANY_A,
          omsOrder: { id: 'oms-1', orderNumber: 'OMS-2026-00001' },
        }),
      },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      new ReturnQuantityValidation(prisma as PrismaService),
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitReturnCreated: jest.fn() } as never,
    );

    await expect(
      svc.create(superAdmin, {
        companyId: COMPANY_A,
        warehouseId: WH_ID,
        originalOutboundOrderId: OUTBOUND_ID,
        lines: [{ productId: PRODUCT_STD, expectedQuantity: 1 }],
      }),
    ).rejects.toThrow(/OMS Returns/i);
  });

  it('allows internal OMS Returns workflow to create linked warehouse return via allowOmsLinkedOutbound', async () => {
    const createdReturn = {
      id: RETURN_ID,
      companyId: COMPANY_A,
      orderNumber: 'RTN-2026-00001',
      status: ReturnOrderStatus.draft,
      lines: [{ id: RETURN_LINE_ID, productId: PRODUCT_STD, expectedQuantity: new Prisma.Decimal(1), receivedQuantity: new Prisma.Decimal(0), disposition: null, product: { sku: 'STD-1' } }],
    };
    const prisma: any = {
      $transaction: jest.fn((cb: any) => cb(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([{ id: OUTBOUND_ID }]),
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: OUTBOUND_ID,
          companyId: COMPANY_A,
          status: OutboundOrderStatus.shipped,
          omsOrder: { id: 'oms-1', orderNumber: 'OMS-2026-00001' },
          lines: [{ id: OUTBOUND_LINE_ID, productId: PRODUCT_STD, specificLotId: null, pickedQuantity: new Prisma.Decimal(2) }],
        }),
      },
      warehouse: { findUnique: jest.fn().mockResolvedValue({ id: WH_ID, status: 'active' }) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          { id: PRODUCT_STD, companyId: COMPANY_A, sku: 'STD-1', status: ProductStatus.active, trackingType: ProductTrackingType.none, uom: ProductUom.piece },
        ]),
      },
      returnOrderLine: { findMany: jest.fn().mockResolvedValue([]) },
      returnOrder: { create: jest.fn().mockResolvedValue(createdReturn) },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      new ReturnQuantityValidation(prisma as PrismaService),
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitReturnCreated: jest.fn() } as never,
    );

    const res = await svc.create(
      superAdmin,
      {
        companyId: COMPANY_A,
        warehouseId: WH_ID,
        originalOutboundOrderId: OUTBOUND_ID,
        lines: [{ productId: PRODUCT_STD, outboundOrderLineId: OUTBOUND_LINE_ID, expectedQuantity: 1 }],
      },
      { allowOmsLinkedOutbound: true },
    );
    expect(res.id).toBe(RETURN_ID);
  });

  it('rejects getOutboundReturnQuota for an outbound order linked to an OMS order', async () => {
    const prisma: any = {
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: OUTBOUND_ID,
          companyId: COMPANY_A,
          omsOrder: { id: 'oms-1', orderNumber: 'OMS-2026-00001' },
        }),
      },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      new ReturnQuantityValidation(prisma as PrismaService),
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      {} as never,
    );

    await expect(svc.getOutboundReturnQuota(superAdmin, OUTBOUND_ID)).rejects.toThrow(/OMS Returns/i);
  });

  it('listEligibleOutbounds returns only shipped standalone outbounds (omsOrder: null)', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: OUTBOUND_ID, orderNumber: 'OUT-2026-00001', status: OutboundOrderStatus.shipped },
    ]);
    const prisma: any = {
      outboundOrder: { findMany },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const rows = await svc.listEligibleOutbounds(superAdmin, { companyId: COMPANY_A, warehouseId: WH_ID });
    expect(rows).toHaveLength(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: COMPANY_A,
          status: OutboundOrderStatus.shipped,
          omsOrder: null,
        }),
      }),
    );
  });
});

describe('M1-04 Outbound Order Returns — lot resolution after shipping & concurrency lock', () => {
  it('resolves lotId from inventoryLedger (outbound_pick) when stock reservations were released after shipping', async () => {
    const createdReturn = {
      id: RETURN_ID,
      companyId: COMPANY_A,
      orderNumber: 'RTN-2026-00002',
      status: ReturnOrderStatus.draft,
      lines: [
        {
          id: RETURN_LINE_ID,
          productId: PRODUCT_LOT,
          lotId: LOT_ID,
          expectedQuantity: new Prisma.Decimal(1),
          receivedQuantity: new Prisma.Decimal(0),
          disposition: null,
          product: { sku: 'LOT-1' },
        },
      ],
    };
    const queryRaw = jest.fn().mockResolvedValue([{ id: OUTBOUND_ID }]);
    const ledgerFindFirst = jest.fn().mockResolvedValue({ lotId: LOT_ID });
    const returnCreate = jest.fn().mockResolvedValue(createdReturn);

    const prisma: any = {
      $transaction: jest.fn((cb: any) => cb(prisma)),
      $queryRaw: queryRaw,
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: OUTBOUND_ID,
          companyId: COMPANY_A,
          status: OutboundOrderStatus.shipped,
          omsOrder: null,
          lines: [
            {
              id: OUTBOUND_LINE_ID,
              productId: PRODUCT_LOT,
              specificLotId: null,
              pickedQuantity: new Prisma.Decimal(2),
            },
          ],
        }),
      },
      outboundOrderLine: {
        findUnique: jest.fn().mockResolvedValue({
          specificLotId: null,
          outboundOrderId: OUTBOUND_ID,
          productId: PRODUCT_LOT,
        }),
      },
      stockReservation: { findFirst: jest.fn().mockResolvedValue(null) },
      inventoryLedger: { findFirst: ledgerFindFirst },
      lot: {
        findUnique: jest.fn().mockResolvedValue({
          id: LOT_ID,
          productId: PRODUCT_LOT,
          product: { id: PRODUCT_LOT, companyId: COMPANY_A },
        }),
      },
      warehouse: { findUnique: jest.fn().mockResolvedValue({ id: WH_ID, status: 'active' }) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: PRODUCT_LOT,
            companyId: COMPANY_A,
            sku: 'LOT-1',
            status: ProductStatus.active,
            trackingType: ProductTrackingType.lot,
            uom: ProductUom.piece,
          },
        ]),
      },
      returnOrderLine: { findMany: jest.fn().mockResolvedValue([]) },
      returnOrder: { create: returnCreate },
    };

    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      new ReturnQuantityValidation(prisma as PrismaService),
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitReturnCreated: jest.fn() } as never,
    );

    const res = await svc.create(superAdmin, {
      companyId: COMPANY_A,
      warehouseId: WH_ID,
      originalOutboundOrderId: OUTBOUND_ID,
      lines: [{ productId: PRODUCT_LOT, outboundOrderLineId: OUTBOUND_LINE_ID, expectedQuantity: 1 }],
    });

    expect(res.id).toBe(RETURN_ID);
    expect(ledgerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          referenceType: LedgerRefType.outbound_order,
          referenceId: OUTBOUND_ID,
          movementType: MovementType.outbound_pick,
          productId: PRODUCT_LOT,
          lotId: { not: null },
        }),
      }),
    );
    // Must lock outbound row inside transaction during create
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(queryRaw).toHaveBeenCalled();
  });

  it('rejects manual return of lot-tracked product when no lotId is supplied', async () => {
    const prisma: any = {
      warehouse: { findUnique: jest.fn().mockResolvedValue({ id: WH_ID, status: 'active' }) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: PRODUCT_LOT,
            companyId: COMPANY_A,
            sku: 'LOT-1',
            status: ProductStatus.active,
            trackingType: ProductTrackingType.lot,
            uom: ProductUom.piece,
          },
        ]),
      },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      new ReturnQuantityValidation(prisma as PrismaService),
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      {} as never,
    );

    await expect(
      svc.create(superAdmin, {
        companyId: COMPANY_A,
        warehouseId: WH_ID,
        lines: [{ productId: PRODUCT_LOT, expectedQuantity: 1 }],
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('M1-04 Outbound Order Returns — cross-bucket quota & discrete UOM receiving', () => {
  it('counts prior product-only (unlinked line) returns in getOutboundReturnQuota and assertWithinShippedLimits', async () => {
    const prisma: any = {
      outboundOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: OUTBOUND_ID,
          orderNumber: 'OUT-2026-00001',
          status: OutboundOrderStatus.shipped,
          lines: [
            {
              id: OUTBOUND_LINE_ID,
              productId: PRODUCT_STD,
              specificLotId: null,
              pickedQuantity: new Prisma.Decimal(2),
              product: { sku: 'STD-1' },
            },
          ],
        }),
      },
      returnOrderLine: {
        // Prior active return had outboundOrderLineId: null, productId: PRODUCT_STD, expectedQuantity: 1
        findMany: jest.fn().mockResolvedValue([
          {
            outboundOrderLineId: null,
            productId: PRODUCT_STD,
            lotId: null,
            expectedQuantity: new Prisma.Decimal(1),
          },
        ]),
      },
      product: {
        findUnique: jest.fn().mockResolvedValue({ sku: 'STD-1' }),
      },
    };
    const validator = new ReturnQuantityValidation(prisma as PrismaService);

    const quota = await validator.getOutboundReturnQuota(OUTBOUND_ID);
    expect(quota.lines[0].alreadyReturned).toBe('1');
    expect(quota.lines[0].remaining).toBe('1');

    // Requesting 1 (exact remaining) succeeds
    await expect(
      validator.assertWithinShippedLimits(OUTBOUND_ID, [
        {
          productId: PRODUCT_STD,
          outboundOrderLineId: OUTBOUND_LINE_ID,
          expectedQuantity: new Prisma.Decimal(1),
        },
      ]),
    ).resolves.toBeUndefined();

    // Requesting 2 (exceeds remaining 1) fails
    await expect(
      validator.assertWithinShippedLimits(OUTBOUND_ID, [
        {
          productId: PRODUCT_STD,
          outboundOrderLineId: OUTBOUND_LINE_ID,
          expectedQuantity: new Prisma.Decimal(2),
        },
      ]),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects fractional quantity in receiveLine for discrete UOM (unit) products', async () => {
    const prisma: any = {
      returnOrder: {
        findUnique: jest.fn().mockResolvedValue({
          id: RETURN_ID,
          companyId: COMPANY_A,
          status: ReturnOrderStatus.receiving,
          lines: [
            {
              id: RETURN_LINE_ID,
              productId: PRODUCT_STD,
              expectedQuantity: new Prisma.Decimal(5),
              receivedQuantity: new Prisma.Decimal(0),
              product: { id: PRODUCT_STD, sku: 'STD-1', uom: ProductUom.piece },
            },
          ],
        }),
      },
    };
    const svc = new ReturnsService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      {} as never,
      {} as never,
      { log: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      {} as never,
    );

    await expect(
      svc.receiveLine(superAdmin, RETURN_ID, RETURN_LINE_ID, { quantity: 1.5 }),
    ).rejects.toThrow(BadRequestException);
  });
});
