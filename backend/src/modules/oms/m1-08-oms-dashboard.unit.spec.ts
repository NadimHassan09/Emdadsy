import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CodRecordStatus, OmsOrderStatus, Prisma, UserRole } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ListOmsOrdersQueryDto } from './dto/list-oms-orders-query.dto';
import { OmsDashboardOrderSummaryQueryDto } from './dto/oms-dashboard-order-summary-query.dto';
import { OmsDashboardService } from './oms-dashboard.service';
import * as StatusFilterUtil from './oms-order-status-filter.util';

const superAdmin: AuthPrincipal = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'admin@example.test',
  role: UserRole.super_admin,
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

/**
 * Pure in-memory evaluator of a Prisma OmsOrderWhereInput against a fixture order row.
 * Lets us verify real-data scenarios (multi-timestamp orders, cross-month transitions,
 * legacy null cancelledAt, updatedAt drift) without depending on implementation internals.
 */
type FakeOrder = {
  id: string;
  status: OmsOrderStatus;
  createdAt: Date;
  updatedAt: Date;
  deliveredAt?: Date | null;
  returnedAt?: Date | null;
  cancelledAt?: Date | null;
  rejectedAt?: Date | null;
  deliveryFailedAt?: Date | null;
  outForDeliveryAt?: Date | null;
  approvedAt?: Date | null;
  confirmedAt?: Date | null;
  submittedAt?: Date | null;
  allocatedAt?: Date | null;
};

function matchesDateFilter(val: Date | null | undefined, filter: unknown): boolean {
  if (filter === null) return val == null;
  if (!filter || typeof filter !== 'object') return true;
  if (val == null) return false;
  const f = filter as { gte?: Date; lte?: Date; gt?: Date; lt?: Date };
  if (f.gte && val.getTime() < f.gte.getTime()) return false;
  if (f.lte && val.getTime() > f.lte.getTime()) return false;
  if (f.gt && val.getTime() <= f.gt.getTime()) return false;
  if (f.lt && val.getTime() >= f.lt.getTime()) return false;
  return true;
}

function matchesWhere(order: FakeOrder, where: Prisma.OmsOrderWhereInput | null | undefined): boolean {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (key === 'OR') {
      const list = cond as Prisma.OmsOrderWhereInput[];
      if (!list.some((sub) => matchesWhere(order, sub))) return false;
      continue;
    }
    if (key === 'AND') {
      const list = Array.isArray(cond) ? cond : [cond];
      if (!list.every((sub) => matchesWhere(order, sub as Prisma.OmsOrderWhereInput))) return false;
      continue;
    }
    if (key === 'status') {
      if (typeof cond === 'string') {
        if (order.status !== cond) return false;
      } else if (cond && typeof cond === 'object' && 'in' in cond) {
        if (!(cond.in as string[]).includes(order.status)) return false;
      }
      continue;
    }
    const fieldVal = (order as Record<string, unknown>)[key] as Date | null | undefined;
    if (!matchesDateFilter(fieldVal, cond)) return false;
  }
  return true;
}

describe('M1-08 OMS dashboard date modes, anti-double-count, and COD accuracy', () => {
  describe('DTO validation for dateMode', () => {
    it('accepts created and closed on OmsDashboardOrderSummaryQueryDto and rejects invalid values', async () => {
      const okCreated = plainToInstance(OmsDashboardOrderSummaryQueryDto, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        dateMode: 'created',
      });
      expect(await validate(okCreated)).toHaveLength(0);
      expect((okCreated as { dateMode?: string }).dateMode).toBe('created');

      const okClosed = plainToInstance(OmsDashboardOrderSummaryQueryDto, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        dateMode: 'closed',
      });
      expect(await validate(okClosed)).toHaveLength(0);
      expect((okClosed as { dateMode?: string }).dateMode).toBe('closed');

      const bad = plainToInstance(OmsDashboardOrderSummaryQueryDto, {
        dateMode: 'updated',
      });
      const errors = await validate(bad);
      expect(errors.some((e) => e.property === 'dateMode')).toBe(true);
    });

    it('accepts created and closed on ListOmsOrdersQueryDto and rejects invalid values', async () => {
      const ok = plainToInstance(ListOmsOrdersQueryDto, {
        createdFrom: '2026-11-01',
        createdTo: '2026-11-30',
        dateMode: 'closed',
      });
      expect(await validate(ok)).toHaveLength(0);
      expect((ok as { dateMode?: string }).dateMode).toBe('closed');

      const bad = plainToInstance(ListOmsOrdersQueryDto, {
        dateMode: 'invalid_mode',
      });
      const errors = await validate(bad);
      expect(errors.some((e) => e.property === 'dateMode')).toBe(true);
    });
  });

  describe('buildOmsOrderDateWhere (created vs closed without double-counting)', () => {
    const octFrom = new Date('2026-10-01T00:00:00.000Z');
    const octTo = new Date('2026-10-31T23:59:59.999Z');
    const novFrom = new Date('2026-11-01T00:00:00.000Z');
    const novTo = new Date('2026-11-30T23:59:59.999Z');

    const getBuilder = () => {
      const fn = (StatusFilterUtil as Record<string, unknown>).buildOmsOrderDateWhere as
        | ((mode: 'created' | 'closed', from?: Date, to?: Date) => Prisma.OmsOrderWhereInput | null)
        | undefined;
      expect(fn).toBeDefined();
      return fn!;
    };

    const fixtures: FakeOrder[] = [
      // 1. Delivered in Nov, created in Oct, later updatedAt in Dec (COD settled)
      {
        id: 'created-oct-delivered-nov',
        status: OmsOrderStatus.delivered,
        createdAt: new Date('2026-10-20T10:00:00.000Z'),
        deliveredAt: new Date('2026-11-03T12:00:00.000Z'),
        updatedAt: new Date('2026-12-01T08:00:00.000Z'),
      },
      // 2. Returned in Nov, ALSO has deliveredAt in Oct (593 orders in prod have both!)
      {
        id: 'returned-nov-with-oct-delivered-at',
        status: OmsOrderStatus.returned,
        createdAt: new Date('2026-10-15T10:00:00.000Z'),
        deliveredAt: new Date('2026-10-25T10:00:00.000Z'),
        returnedAt: new Date('2026-11-05T15:00:00.000Z'),
        updatedAt: new Date('2026-11-05T15:00:00.000Z'),
      },
      // 3. Cancelled in Oct with legacy null cancelledAt but rejectedAt in Oct (47 orders in prod)
      {
        id: 'cancelled-oct-null-cancelled-at-has-rejected-at',
        status: OmsOrderStatus.cancelled,
        createdAt: new Date('2026-10-02T09:00:00.000Z'),
        cancelledAt: null,
        rejectedAt: new Date('2026-10-04T11:00:00.000Z'),
        updatedAt: new Date('2026-11-10T11:00:00.000Z'),
      },
      // 4. Cancelled in Oct with stale returnedAt in Nov (1 order in prod)
      {
        id: 'cancelled-oct-with-stale-returned-at',
        status: OmsOrderStatus.cancelled,
        createdAt: new Date('2026-10-05T09:00:00.000Z'),
        cancelledAt: new Date('2026-10-08T14:00:00.000Z'),
        returnedAt: new Date('2026-11-02T14:00:00.000Z'),
        updatedAt: new Date('2026-11-02T14:00:00.000Z'),
      },
      // 5. Return pending receipt created in Nov with stale deliveredAt in Oct (38 orders in prod; previously vanished!)
      {
        id: 'return-pending-receipt-nov',
        status: OmsOrderStatus.return_pending_receipt,
        createdAt: new Date('2026-11-02T10:00:00.000Z'),
        deliveredAt: new Date('2026-10-28T10:00:00.000Z'),
        updatedAt: new Date('2026-11-06T10:00:00.000Z'),
      },
      // 6. Still shipped / out_for_delivery created in Oct (open order)
      {
        id: 'open-shipped-oct',
        status: OmsOrderStatus.shipped,
        createdAt: new Date('2026-10-29T10:00:00.000Z'),
        outForDeliveryAt: new Date('2026-11-01T10:00:00.000Z'),
        updatedAt: new Date('2026-11-01T10:00:00.000Z'),
      },
      // 7. Delivered with updatedAt drift in Nov (396 orders in prod)
      {
        id: 'delivered-oct-updated-nov',
        status: OmsOrderStatus.delivered,
        createdAt: new Date('2026-10-10T00:00:00.000Z'),
        deliveredAt: new Date('2026-10-18T23:59:59.999Z'),
        updatedAt: new Date('2026-11-20T12:00:00.000Z'),
      },
      // 8. Exact boundary: created at Oct 1 00:00:00.000Z, cancelled at Oct 31 23:59:59.999Z
      {
        id: 'boundary-oct-start-and-end',
        status: OmsOrderStatus.cancelled,
        createdAt: new Date('2026-10-01T00:00:00.000Z'),
        cancelledAt: new Date('2026-10-31T23:59:59.999Z'),
        updatedAt: new Date('2026-10-31T23:59:59.999Z'),
      },
    ];

    it('T1.1 created mode matches strictly by createdAt including return_pending_receipt and open orders', () => {
      const build = getBuilder();
      const novWhere = build('created', novFrom, novTo);
      const octWhere = build('created', octFrom, octTo);

      const inNov = fixtures.filter((o) => matchesWhere(o, novWhere)).map((o) => o.id);
      const inOct = fixtures.filter((o) => matchesWhere(o, octWhere)).map((o) => o.id);

      expect(inNov).toEqual(['return-pending-receipt-nov']);
      expect(inOct).toHaveLength(7);
      expect(inOct).toContain('boundary-oct-start-and-end');
      expect(inOct).toContain('open-shipped-oct');
    });

    it('T1.2-T1.6 closed mode uses each terminal order own closing date, excludes open orders, ignores stale timestamps & updatedAt drift', () => {
      const build = getBuilder();
      const octWhere = build('closed', octFrom, octTo);
      const novWhere = build('closed', novFrom, novTo);

      const closedOct = fixtures.filter((o) => matchesWhere(o, octWhere)).map((o) => o.id);
      const closedNov = fixtures.filter((o) => matchesWhere(o, novWhere)).map((o) => o.id);

      expect(closedOct.sort()).toEqual([
        'boundary-oct-start-and-end',
        'cancelled-oct-null-cancelled-at-has-rejected-at',
        'cancelled-oct-with-stale-returned-at',
        'delivered-oct-updated-nov',
      ]);

      expect(closedNov.sort()).toEqual([
        'created-oct-delivered-nov',
        'returned-nov-with-oct-delivered-at',
      ]);

      expect([...closedOct, ...closedNov]).not.toContain('open-shipped-oct');
      expect([...closedOct, ...closedNov]).not.toContain('return-pending-receipt-nov');
    });

    it('T1.7 anti-double-count invariant: disjoint Oct and Nov ranges have zero overlap and sum equals combined Oct-Nov range in both modes', () => {
      const build = getBuilder();
      for (const mode of ['created', 'closed'] as const) {
        const octIds = new Set(fixtures.filter((o) => matchesWhere(o, build(mode, octFrom, octTo))).map((o) => o.id));
        const novIds = new Set(fixtures.filter((o) => matchesWhere(o, build(mode, novFrom, novTo))).map((o) => o.id));
        const bothIds = new Set(fixtures.filter((o) => matchesWhere(o, build(mode, octFrom, novTo))).map((o) => o.id));

        for (const id of octIds) {
          expect(novIds.has(id)).toBe(false);
        }
        expect(octIds.size + novIds.size).toBe(bothIds.size);
      }
    });

    it('T1.9 handles open-ended ranges, empty dates, and inverted ranges cleanly', () => {
      const build = getBuilder();
      expect(build('created', undefined, undefined)).toBeNull();
      const closedAll = build('closed', undefined, undefined);
      expect(closedAll).not.toBeNull();
      expect(matchesWhere(fixtures[0], closedAll)).toBe(true);
      expect(matchesWhere(fixtures[5], closedAll)).toBe(false);

      const inverted = build('closed', novTo, octFrom);
      expect(fixtures.filter((o) => matchesWhere(o, inverted))).toHaveLength(0);
    });
  });

  describe('OmsDashboardService.summary COD & status reconciliation', () => {
    it('T2.1 computes COD pending and collected from cod_records + cod_adjustments, NOT stale oms_orders.cod_status', async () => {
      const txMock = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        omsOrder: {
          count: jest.fn().mockResolvedValue(0),
          aggregate: jest.fn().mockResolvedValue({ _sum: { subtotal: new Prisma.Decimal(0), codAmount: new Prisma.Decimal(999999) } }),
          groupBy: jest.fn().mockResolvedValue([
            { status: OmsOrderStatus.delivered, _count: { id: 10 } },
            { status: OmsOrderStatus.returned, _count: { id: 5 } },
            { status: OmsOrderStatus.return_pending_receipt, _count: { id: 2 } },
            { status: OmsOrderStatus.failed_delivery, _count: { id: 1 } },
            { status: OmsOrderStatus.draft, _count: { id: 1 } },
            { status: OmsOrderStatus.waiting_for_confirmation, _count: { id: 3 } },
          ]),
          findMany: jest.fn().mockResolvedValue([]),
        },
        omsOrderEvent: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        codRecord: {
          groupBy: jest.fn().mockResolvedValue([
            { status: CodRecordStatus.pending, _count: { _all: 4 }, _sum: { originalAmount: new Prisma.Decimal('400.00') } },
            { status: CodRecordStatus.available, _count: { _all: 2 }, _sum: { originalAmount: new Prisma.Decimal('250.00') } },
            { status: CodRecordStatus.settled, _count: { _all: 3 }, _sum: { originalAmount: new Prisma.Decimal('300.00') } },
            { status: CodRecordStatus.returned, _count: { _all: 50 }, _sum: { originalAmount: new Prisma.Decimal('5000.00') } },
            { status: CodRecordStatus.invalidated, _count: { _all: 5 }, _sum: { originalAmount: new Prisma.Decimal('500.00') } },
          ]),
        },
        codAdjustment: {
          aggregate: jest.fn().mockImplementation(({ where }) => {
            const st = where?.codRecord?.status ?? where?.codRecord?.AND?.find((x: Record<string, unknown>) => x.status)?.status;
            if (st === CodRecordStatus.pending) return Promise.resolve({ _sum: { amount: new Prisma.Decimal('-25.00') } });
            if (st === CodRecordStatus.available) return Promise.resolve({ _sum: { amount: new Prisma.Decimal('-10.00') } });
            return Promise.resolve({ _sum: { amount: new Prisma.Decimal('0') } });
          }),
        },
      };

      const prisma = {
        $transaction: jest.fn((fn: (tx: typeof txMock) => unknown) => fn(txMock)),
      } as unknown as PrismaService;
      const companyAccess = {
        resolveReadCompanyId: jest.fn().mockReturnValue(undefined),
        assertCompanyAccess: jest.fn(),
      } as unknown as CompanyAccessService;

      const svc = new OmsDashboardService(prisma, companyAccess);
      const res = await svc.summary(superAdmin);

      expect(txMock.codRecord.groupBy).toHaveBeenCalled();
      expect(res.codPending).toBe(4);
      expect(Number(res.codPendingAmount)).toBe(375);
      expect(res.codCollected).toBe(2);
      expect(Number(res.codCollectedAmount)).toBe(240);
      expect(res.codSettled).toBe(3);

      expect(res.pendingFulfillment).toBe(0);
      expect(res.pending).toBe(0);
    });
  });

  describe('OmsDashboardService.orderSummary dateMode forwarding', () => {
    it('passes createdAt filter in created mode and terminal closing-date filter in closed mode', async () => {
      const groupBy = jest.fn().mockResolvedValue([
        { status: OmsOrderStatus.delivered, _count: { _all: 3 } },
      ]);
      const txMock = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        omsOrder: { groupBy },
      };
      const prisma = {
        $transaction: jest.fn((fn: (tx: typeof txMock) => unknown) => fn(txMock)),
      } as unknown as PrismaService;
      const companyAccess = {
        resolveReadCompanyId: jest.fn().mockReturnValue(undefined),
        assertCompanyAccess: jest.fn(),
      } as unknown as CompanyAccessService;

      const svc = new OmsDashboardService(prisma, companyAccess);

      await svc.orderSummary(superAdmin, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        dateMode: 'created',
      } as never);

      const createdWhere = groupBy.mock.calls[0][0].where as Prisma.OmsOrderWhereInput;
      expect(createdWhere.createdAt).toEqual({
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lte: new Date('2026-11-30T23:59:59.999Z'),
      });
      expect(createdWhere.OR).toBeUndefined();

      groupBy.mockClear();

      await svc.orderSummary(superAdmin, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        dateMode: 'closed',
      } as never);

      const closedWhere = groupBy.mock.calls[0][0].where as Prisma.OmsOrderWhereInput;
      expect(closedWhere.createdAt).toBeUndefined();
      expect(Array.isArray(closedWhere.OR)).toBe(true);
      const statusesCovered = (closedWhere.OR ?? []).flatMap((clause) => {
        if (!clause.status) return [];
        if (typeof clause.status === 'string') return [clause.status];
        if (typeof clause.status === 'object' && 'in' in clause.status) {
          return clause.status.in as string[];
        }
        return [];
      });
      expect(statusesCovered.sort()).toEqual([
        OmsOrderStatus.cancelled,
        OmsOrderStatus.completed,
        OmsOrderStatus.delivered,
        OmsOrderStatus.rejected,
        OmsOrderStatus.returned,
      ]);
    });
  });
});
