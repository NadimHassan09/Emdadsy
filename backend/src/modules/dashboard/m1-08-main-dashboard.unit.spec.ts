import {
  CodRecordStatus,
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
  UserRole,
  WarehouseTaskType,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BillingUsageService } from '../billing/billing-usage.service';
import { DashboardService } from './dashboard.service';

const superAdmin: AuthPrincipal = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.test',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

function makeTxMock() {
  return {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    currentStock: {
      aggregate: jest.fn().mockResolvedValue({
        _sum: { quantityOnHand: new Prisma.Decimal('25046'), quantityAvailable: new Prisma.Decimal('24807') },
      }),
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    product: {
      count: jest.fn().mockResolvedValue(120),
    },
    company: {
      count: jest.fn().mockResolvedValue(26),
    },
    inboundOrder: {
      count: jest.fn().mockResolvedValue(9),
      findMany: jest.fn().mockResolvedValue([]),
    },
    outboundOrder: {
      count: jest.fn().mockResolvedValue(31),
      findMany: jest.fn().mockResolvedValue([]),
    },
    warehouseTask: {
      groupBy: jest.fn().mockResolvedValue([
        { taskType: WarehouseTaskType.pick, _count: 2 },
        { taskType: WarehouseTaskType.shipping_details, _count: 2 },
        { taskType: WarehouseTaskType.dispatch, _count: 25 },
      ]),
      findMany: jest.fn().mockResolvedValue([
        { taskType: WarehouseTaskType.shipping_details },
      ]),
    },
    location: {
      count: jest.fn().mockResolvedValue(10),
    },
    omsOrder: {
      count: jest.fn().mockResolvedValue(12),
      groupBy: jest.fn().mockResolvedValue([
        { status: OmsOrderStatus.waiting_for_confirmation, _count: { _all: 6 } },
        { status: OmsOrderStatus.confirmed_waiting_for_admin_approval, _count: { _all: 5 } },
        { status: OmsOrderStatus.processing, _count: { _all: 1 } },
        { status: OmsOrderStatus.ready_to_ship, _count: { _all: 16 } },
        { status: OmsOrderStatus.shipped, _count: { _all: 502 } },
        { status: OmsOrderStatus.out_for_delivery, _count: { _all: 10 } },
        { status: OmsOrderStatus.delivered, _count: { _all: 2180 } },
        { status: OmsOrderStatus.returned, _count: { _all: 5244 } },
        { status: OmsOrderStatus.return_pending_receipt, _count: { _all: 38 } },
        { status: OmsOrderStatus.cancelled, _count: { _all: 1823 } },
        { status: OmsOrderStatus.failed_delivery, _count: { _all: 2 } },
      ]),
    },
    codRecord: {
      groupBy: jest.fn().mockResolvedValue([
        { status: CodRecordStatus.pending, _count: { _all: 10 }, _sum: { originalAmount: new Prisma.Decimal('1000') } },
        { status: CodRecordStatus.available, _count: { _all: 4 }, _sum: { originalAmount: new Prisma.Decimal('400') } },
      ]),
    },
    codAdjustment: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { amount: new Prisma.Decimal('0') } }),
    },
    billingPlan: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { reservedVolume: new Prisma.Decimal('141') } }),
    },
    workflowInstance: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

describe('M1-08 Main dashboard accuracy, RLS, OMS linkage, stock & catalog parity', () => {
  it('T3.1 executes overview inside withTenantRls ($transaction + set_config app.user_role)', async () => {
    const tx = makeTxMock();
    tx.$queryRaw
      .mockResolvedValueOnce([{ products_in_stock: 112, total_on_hand: '25046', total_available: '24807', used_cbm: '12.5' }])
      .mockResolvedValueOnce([]);
    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const usage = {
      getSystemStorageSnapshot: jest.fn().mockResolvedValue({
        usedStorageCbm: new Prisma.Decimal('12'),
        reservedStorageCbm: new Prisma.Decimal('141'),
        remainingStorageCbm: new Prisma.Decimal('129'),
        storageUsagePercent: 8.5,
      }),
      buildUtilizationSnapshot: jest.fn().mockReturnValue({
        usedStorageCbm: new Prisma.Decimal('12'),
        reservedStorageCbm: new Prisma.Decimal('141'),
        remainingStorageCbm: new Prisma.Decimal('129'),
        storageUsagePercent: 8.5,
      }),
    } as unknown as BillingUsageService;

    const svc = new DashboardService(prisma, usage);
    await svc.overview(superAdmin);

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalled();
  });

  it('T3.2-T3.5 excludes archived products from catalog/stock, includes all open outbound statuses + shipping_details tasks, and returns reconciled OMS stats', async () => {
    const tx = makeTxMock();
    tx.$queryRaw
      .mockResolvedValueOnce([{ products_in_stock: 112, total_on_hand: '25046', total_available: '24807', used_cbm: '12.5' }])
      .mockResolvedValueOnce([]);

    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const usage = {
      getSystemStorageSnapshot: jest.fn().mockResolvedValue({
        usedStorageCbm: new Prisma.Decimal('12.5'),
        reservedStorageCbm: new Prisma.Decimal('141'),
        remainingStorageCbm: new Prisma.Decimal('128.5'),
        storageUsagePercent: 8.9,
      }),
      buildUtilizationSnapshot: jest.fn().mockReturnValue({
        usedStorageCbm: new Prisma.Decimal('12.5'),
        reservedStorageCbm: new Prisma.Decimal('141'),
        remainingStorageCbm: new Prisma.Decimal('128.5'),
        storageUsagePercent: 8.9,
      }),
    } as unknown as BillingUsageService;

    const svc = new DashboardService(prisma, usage);
    const result = (await svc.overview(superAdmin)) as Record<string, unknown>;

    const productCountArg = tx.product.count.mock.calls[0]?.[0];
    expect(productCountArg?.where?.status).toEqual({ in: ['active', 'suspended'] });

    const counters = result.counters as Record<string, number>;
    expect(counters.totalItemsInStock).toBe(25046);
    expect(counters.totalAvailableUnits).toBe(24807);
    expect(counters.productsInStock).toBe(112);
    expect(counters.itemsInCatalog).toBe(120);

    const outboundWhere = tx.outboundOrder.count.mock.calls[0]?.[0]?.where;
    expect(outboundWhere?.status?.in).toEqual(
      expect.arrayContaining([
        OutboundOrderStatus.allocated,
        OutboundOrderStatus.waiting_for_shipping_method,
        OutboundOrderStatus.waiting_for_shipping_details,
        OutboundOrderStatus.ready_to_ship,
      ]),
    );

    const tasks = result.openTasksByType as Array<{ key: string; openCount: number }>;
    expect(tasks.some((t) => t.key === 'shipping_details' && t.openCount === 2)).toBe(true);

    const oms = result.oms as Record<string, unknown>;
    expect(oms).toBeDefined();
    expect(oms.totalOrders).toBe(9827);
    expect(oms.waitingApproval).toBe(11);
    expect(oms.processing).toBe(17);
    // M1-01 (D-127): the 2 leftover failed_delivery rows count as Out for delivery (was 512).
    expect(oms.outForDelivery).toBe(514);
    expect(oms.delivered).toBe(2180);
    expect(oms.returned).toBe(5282);
    expect(oms.cancelled).toBe(1823);
    // M1-01 (D-127): no failedDelivery bucket; the failed-attempt sub-count comes from the movement log
    // (the mocked count() returns 12).
    expect(oms.failedDelivery).toBeUndefined();
    expect(oms.outForDeliveryFailedAttempt).toBe(12);
    // P-012: the tile counts by the same rule as the list it opens (with the "needs follow-up" orders).
    expect(JSON.stringify(tx.omsOrder.count.mock.calls)).toContain('followUpFlags');
    expect(oms.openOrders).toBe(580);
  });

  it('T3.6 forwards warehouseId and companyId filters to stock, catalog, OMS, and orders queries', async () => {
    const tx = makeTxMock();
    tx.$queryRaw
      .mockResolvedValueOnce([{ products_in_stock: 5, total_on_hand: '100', total_available: '90', used_cbm: '1.2' }])
      .mockResolvedValueOnce([]);

    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    const usage = {
      buildUtilizationSnapshot: jest.fn().mockReturnValue({
        usedStorageCbm: new Prisma.Decimal('1.2'),
        reservedStorageCbm: new Prisma.Decimal('10'),
        remainingStorageCbm: new Prisma.Decimal('8.8'),
        storageUsagePercent: 12,
      }),
    } as unknown as BillingUsageService;

    const svc = new DashboardService(prisma, usage);
    const companyId = '11111111-1111-4111-8111-111111111111';
    const warehouseId = '22222222-2222-4222-8222-222222222222';

    await (svc.overview as (u: AuthPrincipal, q?: Record<string, unknown>) => Promise<unknown>)(
      superAdmin,
      { companyId, warehouseId, period: '7' },
    );

    expect(tx.product.count.mock.calls[0]?.[0]?.where?.companyId).toBe(companyId);
    expect(tx.omsOrder.groupBy.mock.calls[0]?.[0]?.where?.companyId).toBe(companyId);
    expect(tx.location.count.mock.calls[0]?.[0]?.where?.warehouseId).toBe(warehouseId);
  });
});
