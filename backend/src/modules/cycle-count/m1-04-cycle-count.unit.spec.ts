import { BadRequestException, ConflictException } from '@nestjs/common';
import { CycleCountStatus, Prisma, ProductUom, UserRole } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  computeNextScheduledRunAt,
  DEFAULT_CYCLE_COUNT_INTERVAL_DAYS,
  DEFAULT_CYCLE_COUNT_RUN_HOUR,
  DEFAULT_CYCLE_COUNT_RUN_MINUTE,
  isValidCycleCountInterval,
} from './cycle-count.constants';
import { CycleCountLineMutationService } from './cycle-count-line-mutation.service';
import { CycleCountService } from './cycle-count.service';

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';
const WH_ID = '33333333-3333-4333-8333-333333333333';
const WORKER_ID = '44444444-4444-4444-8444-444444444444';
const PRODUCT_X = '55555555-5555-4555-8555-555555555555';
const COUNT_ID = '66666666-6666-4666-8666-666666666666';
const LINE_ID = '77777777-7777-4777-8777-777777777777';
const LOC_ID = '88888888-8888-4888-8888-888888888888';

const superAdmin: AuthPrincipal = {
  id: 'admin-1',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

function makeCompanyAccess(readCompany: string | undefined = undefined): CompanyAccessService {
  return {
    requireReadTenantScope: jest.fn((_u, q) => q ?? readCompany),
    resolveWriteCompanyId: jest.fn((_u, body) => body ?? COMPANY_A),
    validateResourceOwnership: jest.fn(),
  } as unknown as CompanyAccessService;
}

describe('M1-04 Cycle Count — flexible intervals & Asia/Damascus schedule math', () => {
  it('accepts integer intervals from 1 to 365 days and rejects invalid values', () => {
    expect(isValidCycleCountInterval(1)).toBe(true);
    expect(isValidCycleCountInterval(3)).toBe(true);
    expect(isValidCycleCountInterval(7)).toBe(true);
    expect(isValidCycleCountInterval(30)).toBe(true);
    expect(isValidCycleCountInterval(90)).toBe(true);
    expect(isValidCycleCountInterval(365)).toBe(true);

    expect(isValidCycleCountInterval(0)).toBe(false);
    expect(isValidCycleCountInterval(-5)).toBe(false);
    expect(isValidCycleCountInterval(366)).toBe(false);
    expect(isValidCycleCountInterval(2.5)).toBe(false);
  });

  it('defines default schedule constants (30 days at 09:00 Asia/Damascus)', () => {
    expect(DEFAULT_CYCLE_COUNT_INTERVAL_DAYS).toBe(30);
    expect(DEFAULT_CYCLE_COUNT_RUN_HOUR).toBe(9);
    expect(DEFAULT_CYCLE_COUNT_RUN_MINUTE).toBe(0);
  });

  it('schedules TODAY at runHour:runMinute (Aleppo UTC+3) when creating a schedule whose time has not passed yet', () => {
    // 2026-12-03 20:00 UTC = 2026-12-03 23:00 Aleppo
    const from = new Date('2026-12-03T20:00:00.000Z');
    // Setting 23:04 Aleppo (4 mins in the future) -> must fire TODAY at 20:04 UTC!
    const next = computeNextScheduledRunAt(from, 1, 23, 4, { afterExecution: false });
    expect(next.toISOString()).toBe('2026-12-03T20:04:00.000Z');
  });

  it('schedules +intervalDays at runHour:runMinute (Aleppo UTC+3) when today time already passed or after execution', () => {
    // 2026-12-03 20:10 UTC = 2026-12-03 23:10 Aleppo (past 23:04)
    const pastToday = new Date('2026-12-03T20:10:00.000Z');
    expect(computeNextScheduledRunAt(pastToday, 1, 23, 4, { afterExecution: false }).toISOString()).toBe(
      '2026-12-04T20:04:00.000Z',
    );

    // 2026-12-03 10:00 UTC = 2026-12-03 13:00 Aleppo; afterExecution=true -> +3 days at 16:00 Aleppo (13:00Z)
    const from = new Date('2026-12-03T10:00:00.000Z');
    const next = computeNextScheduledRunAt(from, 3, 16, 0, { afterExecution: true });
    expect(next.toISOString()).toBe('2026-12-06T13:00:00.000Z');
  });
});

describe('M1-04 Cycle Count — global admin listing without tenantCompanyId', () => {
  it('lists counts across all clients when super_admin omits companyId', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma: any = {
      $transaction: jest.fn((cb: any) => cb(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(undefined),
      cycleCount: { findMany, count },
    };
    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(undefined),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitCycleCountCreated: jest.fn(), emitCycleCountUpdated: jest.fn(), emitCycleCountCompleted: jest.fn() } as never,
    );

    await svc.list(superAdmin, { warehouseId: WH_ID, limit: 25, offset: 0 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { warehouseId: WH_ID },
      }),
    );
  });

  it('lists schedules across all clients when super_admin omits companyId', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma: any = {
      $transaction: jest.fn((cb: any) => cb(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(undefined),
      cycleCountSchedule: { findMany },
    };
    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(undefined),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      {} as never,
    );

    await svc.listSchedules(superAdmin, undefined);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
  });
});

describe('M1-04 Cycle Count — cross-tenant warehouse worker assignment', () => {
  it('allows assigning an active system wh_operator for the warehouse even if worker.companyId differs', async () => {
    const detail = {
      id: COUNT_ID,
      companyId: COMPANY_B,
      warehouseId: WH_ID,
      status: CycleCountStatus.scheduled,
      source: 'manual',
      assignedWorkerId: WORKER_ID,
      lines: [{ id: LINE_ID }],
    };
    const workerFindFirst = jest.fn().mockResolvedValue({ id: WORKER_ID });
    const prisma: any = {
      warehouse: { findUnique: jest.fn().mockResolvedValue({ id: WH_ID }) },
      worker: { findFirst: workerFindFirst },
      cycleCount: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: COUNT_ID }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(detail),
      },
      $transaction: jest.fn((cb: any) => cb(prisma)),
    };
    const snapshot: any = {
      buildSnapshotRows: jest.fn().mockResolvedValue([
        { productId: PRODUCT_X, locationId: LOC_ID, lotId: null, expectedQuantity: new Prisma.Decimal(10) },
      ]),
      insertLines: jest.fn().mockResolvedValue(1),
    };
    const realtime: any = {
      emitCycleCountCreated: jest.fn(),
      emitCycleCountUpdated: jest.fn(),
      emitCycleCountCompleted: jest.fn(),
    };
    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_B),
      snapshot,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      realtime,
    );

    const res = await svc.createManual(superAdmin, {
      companyId: COMPANY_B,
      warehouseId: WH_ID,
      assignedWorkerId: WORKER_ID,
    });
    expect(res.id).toBe(COUNT_ID);
    // Must allow system wh_operator backed workers across client tenants, not hardcode companyId only.
    const whereArg = workerFindFirst.mock.calls[0][0].where;
    expect(whereArg.companyId).toBeUndefined();
    expect(whereArg.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([
            { companyId: COMPANY_B },
            expect.objectContaining({
              user: expect.objectContaining({
                companyId: null,
                role: UserRole.wh_operator,
                status: 'active',
              }),
            }),
          ]),
        }),
      ]),
    );
  });

  it('rejects an ineligible or inactive worker', async () => {
    const prisma: any = {
      warehouse: { findUnique: jest.fn().mockResolvedValue({ id: WH_ID }) },
      worker: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_B),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      {} as never,
    );

    await expect(
      svc.createManual(superAdmin, {
        companyId: COMPANY_B,
        warehouseId: WH_ID,
        assignedWorkerId: WORKER_ID,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('M1-04 Cycle Count — hardened admin submitLineCount', () => {
  function makeCountLineSetup(overrides?: { uom?: ProductUom; updateCount?: number }) {
    const uom = overrides?.uom ?? ProductUom.piece;
    const updateCount = overrides?.updateCount ?? 1;
    const countRow = {
      id: COUNT_ID,
      companyId: COMPANY_A,
      warehouseId: WH_ID,
      status: CycleCountStatus.in_progress,
      lines: [],
    };
    const prisma: any = {
      $transaction: jest.fn((cb: any) => cb(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([{ id: LINE_ID }]),
      cycleCount: {
        findUnique: jest.fn().mockResolvedValue(countRow),
      },
      cycleCountLine: {
        findFirst: jest.fn().mockResolvedValue({
          id: LINE_ID,
          cycleCountId: COUNT_ID,
          expectedQuantity: new Prisma.Decimal(10),
          status: 'pending',
          product: { id: PRODUCT_X, uom },
          location: { id: LOC_ID, warehouseId: WH_ID },
        }),
        updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
      },
    };
    const lineMutation = new CycleCountLineMutationService(prisma as PrismaService);
    const realtime: any = {
      emitCycleCountCreated: jest.fn(),
      emitCycleCountUpdated: jest.fn(),
      emitCycleCountCompleted: jest.fn(),
    };
    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(COMPANY_A),
      {} as never,
      lineMutation,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      realtime,
    );
    return { svc, prisma, realtime };
  }

  it('rejects negative quantities on admin submitLineCount', async () => {
    const { svc } = makeCountLineSetup();
    await expect(
      svc.submitLineCount(superAdmin, COUNT_ID, LINE_ID, { actualQuantity: '-1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects fractional quantities on discrete UOM (unit) products', async () => {
    const { svc } = makeCountLineSetup({ uom: ProductUom.piece });
    await expect(
      svc.submitLineCount(superAdmin, COUNT_ID, LINE_ID, { actualQuantity: '9.5' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts zero and integer counts on discrete UOM, allows re-editing until confirmed, and emits realtime update', async () => {
    const { svc, prisma, realtime } = makeCountLineSetup({ uom: ProductUom.piece });
    await svc.submitLineCount(superAdmin, COUNT_ID, LINE_ID, { actualQuantity: '9', countNotes: '1 missing' });
    expect(prisma.cycleCountLine.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: LINE_ID,
          cycleCountId: COUNT_ID,
          status: { in: ['pending', 'counted', 'skipped'] },
        },
        data: expect.objectContaining({
          actualQuantity: new Prisma.Decimal(9),
          discrepancyQuantity: new Prisma.Decimal(-1),
          status: 'counted',
        }),
      }),
    );
    expect(realtime.emitCycleCountUpdated).toHaveBeenCalledTimes(1);
  });

  it('rejects editing a line after the cycle count has been completed', async () => {
    const { svc, prisma } = makeCountLineSetup({ uom: ProductUom.piece });
    prisma.cycleCount.findUnique.mockResolvedValue({
      id: COUNT_ID,
      companyId: COMPANY_A,
      warehouseId: WH_ID,
      status: CycleCountStatus.completed,
      lines: [],
    });
    await expect(
      svc.submitLineCount(superAdmin, COUNT_ID, LINE_ID, { actualQuantity: '8' }),
    ).rejects.toThrow(/open/i);
  });

  it('throws ConflictException when line update matches 0 rows', async () => {
    const { svc } = makeCountLineSetup({ updateCount: 0 });
    await expect(
      svc.submitLineCount(superAdmin, COUNT_ID, LINE_ID, { actualQuantity: '10' }),
    ).rejects.toThrow(ConflictException);
  });
});

describe('M1-04 Cycle Count — automatic default schedule, per-product schedules & notifications', () => {
  it('auto-creates default 30-day schedule for stocked company/warehouse and notifies staff when count is generated', async () => {
    const createdSchedule = {
      id: 'sched-default-1',
      companyId: COMPANY_A,
      warehouseId: WH_ID,
      intervalDays: DEFAULT_CYCLE_COUNT_INTERVAL_DAYS,
      runHour: DEFAULT_CYCLE_COUNT_RUN_HOUR,
      runMinute: DEFAULT_CYCLE_COUNT_RUN_MINUTE,
      enabled: true,
      includeZeroOnHand: false,
      nextRunAt: null,
    };
    const notifyCycleCountDue = jest.fn().mockResolvedValue(2);
    const scheduleCreate = jest.fn().mockResolvedValue(createdSchedule);

    const prisma: any = {
      currentStock: {
        findMany: jest
          .fn()
          // 1st call: ensureDefaultSchedulesForStockedPairs
          .mockResolvedValueOnce([{ companyId: COMPANY_A, warehouseId: WH_ID }])
          // 2nd call: findDueProductIds
          .mockResolvedValueOnce([{ productId: PRODUCT_X }]),
      },
      cycleCountSchedule: {
        findMany: jest
          .fn()
          // 1st call: existing schedules check
          .mockResolvedValueOnce([])
          // 2nd call: due schedules query
          .mockResolvedValueOnce([createdSchedule]),
        create: scheduleCreate,
        findUnique: jest.fn().mockResolvedValue(createdSchedule),
        update: jest.fn().mockResolvedValue(createdSchedule),
      },
      cycleCountProductSchedule: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      cycleCountProductHistory: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      cycleCount: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: COUNT_ID,
          companyId: COMPANY_A,
          warehouseId: WH_ID,
          company: { name: 'Acme' },
          warehouse: { code: 'WH-001', name: 'Aleppo' },
        }),
      },
      $transaction: jest.fn((cb: any) => cb(prisma)),
    };

    const snapshot: any = {
      buildSnapshotRows: jest.fn().mockResolvedValue([
        { productId: PRODUCT_X, locationId: LOC_ID, lotId: null, expectedQuantity: new Prisma.Decimal(10) },
      ]),
      insertLines: jest.fn().mockResolvedValue(1),
    };

    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(undefined),
      snapshot,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitCycleCountCreated: jest.fn(), emitCycleCountUpdated: jest.fn(), emitCycleCountCompleted: jest.fn() } as never,
      { notifyCycleCountDue } as never,
    );

    const generated = await svc.runDueSchedules('admin-1');
    expect(generated).toBe(1);
    expect(scheduleCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: COMPANY_A,
          warehouseId: WH_ID,
          intervalDays: 30,
          runHour: 9,
          runMinute: 0,
          enabled: true,
          nextRunAt: expect.any(Date),
        }),
      }),
    );
    expect(notifyCycleCountDue).toHaveBeenCalledWith(
      expect.objectContaining({
        cycleCountId: COUNT_ID,
        companyId: COMPANY_A,
        warehouseId: WH_ID,
        lineCount: 1,
      }),
    );
  });

  it('generates a product-scoped cycle count and notification when a per-product schedule (e.g. 3 days @ 16:00) is due', async () => {
    const productSched = {
      id: 'psched-1',
      companyId: COMPANY_A,
      warehouseId: WH_ID,
      productId: PRODUCT_X,
      intervalDays: 3,
      runHour: 16,
      runMinute: 0,
      enabled: true,
      nextRunAt: new Date(Date.now() - 60_000),
      product: { id: PRODUCT_X, sku: 'SKU-X', name: 'Product X' },
      company: { id: COMPANY_A, name: 'Acme' },
      warehouse: { id: WH_ID, code: 'WH-001', name: 'Aleppo' },
    };
    const notifyCycleCountDue = jest.fn().mockResolvedValue(3);
    const productSchedUpdate = jest.fn().mockResolvedValue(productSched);

    const prisma: any = {
      currentStock: {
        findMany: jest.fn().mockResolvedValue([{ companyId: COMPANY_A, warehouseId: WH_ID }]),
      },
      cycleCountSchedule: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ companyId: COMPANY_A, warehouseId: WH_ID }])
          .mockResolvedValueOnce([]), // warehouse schedule not due yet
      },
      cycleCountProductSchedule: {
        findMany: jest.fn().mockResolvedValue([productSched]),
        update: productSchedUpdate,
      },
      cycleCount: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: COUNT_ID }),
      },
      $transaction: jest.fn((cb: any) => cb(prisma)),
    };

    const snapshot: any = {
      buildSnapshotRows: jest.fn().mockResolvedValue([
        { productId: PRODUCT_X, locationId: LOC_ID, lotId: null, expectedQuantity: new Prisma.Decimal(10) },
      ]),
      insertLines: jest.fn().mockResolvedValue(1),
    };

    const svc = new CycleCountService(
      prisma as PrismaService,
      makeCompanyAccess(undefined),
      snapshot,
      {} as never,
      {} as never,
      {} as never,
      { log: jest.fn(), logTx: jest.fn(), fromPrincipal: jest.fn((_u, p) => p) } as never,
      { emitCycleCountCreated: jest.fn(), emitCycleCountUpdated: jest.fn(), emitCycleCountCompleted: jest.fn() } as never,
      { notifyCycleCountDue } as never,
    );

    const generated = await svc.runDueSchedules('admin-1');
    expect(generated).toBe(1);
    expect(snapshot.buildSnapshotRows).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ productIds: [PRODUCT_X] }),
    );
    expect(productSchedUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'psched-1' },
        data: expect.objectContaining({ nextRunAt: expect.any(Date) }),
      }),
    );
    expect(notifyCycleCountDue).toHaveBeenCalledWith(
      expect.objectContaining({
        cycleCountId: COUNT_ID,
        productLabel: 'SKU-X — Product X',
      }),
    );
  });
});
