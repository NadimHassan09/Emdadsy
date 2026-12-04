import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CycleCountSource,
  CycleCountStatus,
  Prisma,
  UserRole,
} from '@prisma/client';

import { readCompanyIdFilterRequired } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  cycleCountDetailPayload,
  cycleCountListItemPayload,
} from '../realtime/realtime-ops.payload';
import {
  addDays,
  computeNextScheduledRunAt,
  CYCLE_COUNT_ACTIVE_STATUSES,
  CYCLE_COUNT_LOCATION_TYPES,
  DEFAULT_CYCLE_COUNT_INTERVAL_DAYS,
  DEFAULT_CYCLE_COUNT_RUN_HOUR,
  DEFAULT_CYCLE_COUNT_RUN_MINUTE,
  isValidCycleCountInterval,
  isValidCycleCountRunTime,
} from './cycle-count.constants';
import { CycleCountSnapshotService } from './cycle-count-snapshot.service';
import { CycleCountLineMutationService } from './cycle-count-line-mutation.service';
import { CycleCountVarianceDetectionService } from './cycle-count-variance-detection.service';
import { CycleCountVarianceService } from './cycle-count-variance.service';
import { AssignCycleCountDto } from './dto/assign-cycle-count.dto';
import { AssignCycleCountLineDto } from './dto/assign-cycle-count-line.dto';
import { CreateCycleCountDto } from './dto/create-cycle-count.dto';
import {
  ListCycleCountsQueryDto,
  parseDiscrepancyOnly,
} from './dto/list-cycle-counts-query.dto';
import {
  ListProductHistoryQueryDto,
  parseOverdueOnly,
} from './dto/list-product-history-query.dto';
import { SkipCycleCountLineDto } from './dto/skip-cycle-count-line.dto';
import { SubmitLineCountDto } from './dto/submit-line-count.dto';
import { UpsertCycleCountScheduleDto } from './dto/upsert-cycle-count-schedule.dto';
import { UpsertProductCycleCountScheduleDto } from './dto/upsert-product-cycle-count-schedule.dto';

const SCHEDULE_INCLUDE = {
  company: { select: { id: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  creator: { select: { id: true, fullName: true } },
} satisfies Prisma.CycleCountScheduleInclude;

const PRODUCT_SCHEDULE_INCLUDE = {
  company: { select: { id: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  product: { select: { id: true, sku: true, name: true } },
  creator: { select: { id: true, fullName: true } },
} satisfies Prisma.CycleCountProductScheduleInclude;

const COUNT_DETAIL_INCLUDE = {
  company: { select: { id: true, name: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  schedule: { select: { id: true, intervalDays: true } },
  assignedWorker: { select: { id: true, displayName: true } },
  creator: { select: { id: true, fullName: true } },
  lines: {
    include: {
      product: { select: { id: true, sku: true, name: true, barcode: true, uom: true } },
      location: { select: { id: true, name: true, fullPath: true, barcode: true } },
      lot: { select: { id: true, lotNumber: true } },
      assignedWorker: { select: { id: true, displayName: true } },
      counter: { select: { id: true, fullName: true } },
    },
    orderBy: [{ productId: 'asc' }, { locationId: 'asc' }, { lotId: 'asc' }] as const,
  },
} satisfies Prisma.CycleCountInclude;

@Injectable()
export class CycleCountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly snapshot: CycleCountSnapshotService,
    private readonly lineMutation: CycleCountLineMutationService,
    private readonly varianceDetection: CycleCountVarianceDetectionService,
    private readonly variances: CycleCountVarianceService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Schedules
  // ---------------------------------------------------------------------------

  async upsertSchedule(user: AuthPrincipal, dto: UpsertCycleCountScheduleDto) {
    if (!isValidCycleCountInterval(dto.intervalDays)) {
      throw new BadRequestException('intervalDays must be an integer between 1 and 365.');
    }
    const runHour = dto.runHour ?? DEFAULT_CYCLE_COUNT_RUN_HOUR;
    const runMinute = dto.runMinute ?? DEFAULT_CYCLE_COUNT_RUN_MINUTE;
    if (!isValidCycleCountRunTime(runHour, runMinute)) {
      throw new BadRequestException('runHour (0-23) and runMinute (0-59) must be valid.');
    }
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.assertWarehouse(dto.warehouseId);

    const now = new Date();
    const nextRunAt = computeNextScheduledRunAt(now, dto.intervalDays, runHour, runMinute, {
      afterExecution: false,
    });

    return this.prisma.cycleCountSchedule.upsert({
      where: {
        companyId_warehouseId: { companyId, warehouseId: dto.warehouseId },
      },
      create: {
        companyId,
        warehouseId: dto.warehouseId,
        intervalDays: dto.intervalDays,
        runHour,
        runMinute,
        enabled: dto.enabled ?? true,
        includeZeroOnHand: dto.includeZeroOnHand ?? false,
        nextRunAt,
        createdBy: user.id,
      },
      update: {
        intervalDays: dto.intervalDays,
        runHour,
        runMinute,
        nextRunAt,
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.includeZeroOnHand !== undefined
          ? { includeZeroOnHand: dto.includeZeroOnHand }
          : {}),
        updatedAt: now,
      },
      include: SCHEDULE_INCLUDE,
    });
  }

  listSchedules(user: AuthPrincipal, companyIdParam?: string) {
    const companyId = readCompanyIdFilterRequired(
      this.companyAccess,
      user,
      companyIdParam,
    );
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.cycleCountSchedule.findMany({
        where: companyId ? { companyId } : {},
        include: SCHEDULE_INCLUDE,
        orderBy: [{ warehouseId: 'asc' }],
      }),
    );
  }

  listProductSchedules(
    user: AuthPrincipal,
    query?: { companyId?: string; warehouseId?: string },
  ) {
    const companyId = readCompanyIdFilterRequired(
      this.companyAccess,
      user,
      query?.companyId,
    );
    return withTenantRls(this.prisma, user, async (tx) =>
      tx.cycleCountProductSchedule.findMany({
        where: {
          ...(companyId ? { companyId } : {}),
          ...(query?.warehouseId ? { warehouseId: query.warehouseId } : {}),
        },
        include: PRODUCT_SCHEDULE_INCLUDE,
        orderBy: [{ updatedAt: 'desc' }],
      }),
    );
  }

  async upsertProductSchedule(
    user: AuthPrincipal,
    dto: UpsertProductCycleCountScheduleDto,
  ) {
    if (!isValidCycleCountInterval(dto.intervalDays)) {
      throw new BadRequestException('intervalDays must be an integer between 1 and 365.');
    }
    const runHour = dto.runHour ?? DEFAULT_CYCLE_COUNT_RUN_HOUR;
    const runMinute = dto.runMinute ?? DEFAULT_CYCLE_COUNT_RUN_MINUTE;
    if (!isValidCycleCountRunTime(runHour, runMinute)) {
      throw new BadRequestException('runHour (0-23) and runMinute (0-59) must be valid.');
    }
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.assertWarehouse(dto.warehouseId);

    const product = await this.prisma.product.findUnique({
      where: { id: dto.productId },
      select: { id: true, companyId: true },
    });
    if (!product || product.companyId !== companyId) {
      throw new BadRequestException('Product not found for this company.');
    }

    const now = new Date();
    const nextRunAt = computeNextScheduledRunAt(now, dto.intervalDays, runHour, runMinute, {
      afterExecution: false,
    });

    return this.prisma.cycleCountProductSchedule.upsert({
      where: {
        companyId_warehouseId_productId: {
          companyId,
          warehouseId: dto.warehouseId,
          productId: dto.productId,
        },
      },
      create: {
        companyId,
        warehouseId: dto.warehouseId,
        productId: dto.productId,
        intervalDays: dto.intervalDays,
        runHour,
        runMinute,
        enabled: dto.enabled ?? true,
        nextRunAt,
        createdBy: user.id,
      },
      update: {
        intervalDays: dto.intervalDays,
        runHour,
        runMinute,
        nextRunAt,
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        updatedAt: now,
      },
      include: PRODUCT_SCHEDULE_INCLUDE,
    });
  }

  async deleteProductSchedule(user: AuthPrincipal, id: string) {
    const existing = await this.prisma.cycleCountProductSchedule.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) throw new NotFoundException('Product schedule not found.');
    this.companyAccess.validateResourceOwnership(user, existing);
    await this.prisma.cycleCountProductSchedule.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ---------------------------------------------------------------------------
  // Count sessions
  // ---------------------------------------------------------------------------

  async createManual(user: AuthPrincipal, dto: CreateCycleCountDto) {
    const companyId = this.companyAccess.resolveWriteCompanyId(user, dto.companyId);
    await this.assertWarehouse(dto.warehouseId);
    if (dto.assignedWorkerId) {
      await this.assertWorkerForWarehouse(dto.assignedWorkerId, companyId, dto.warehouseId);
    }

    return this.prisma.$transaction(async (tx) => {
      await this.assertNoActiveCount(tx, companyId, dto.warehouseId);

      const snapshotAt = new Date();
      const autoStart = Boolean(dto.assignedWorkerId);
      const count = await tx.cycleCount.create({
        data: {
          companyId,
          warehouseId: dto.warehouseId,
          source: CycleCountSource.manual,
          status: autoStart ? CycleCountStatus.in_progress : CycleCountStatus.scheduled,
          snapshotAt,
          startedAt: autoStart ? snapshotAt : undefined,
          assignedWorkerId: dto.assignedWorkerId,
          createdBy: user.id,
          notes: dto.notes?.trim() || null,
        },
      });

      const rows = await this.snapshot.buildSnapshotRows(tx, {
        companyId,
        warehouseId: dto.warehouseId,
        productIds: dto.productIds,
        includeZeroOnHand: false,
      });
      if (rows.length === 0) {
        throw new BadRequestException(
          'No stock rows match the cycle count scope (check products and warehouse).',
        );
      }
      await this.snapshot.insertLines(tx, count.id, rows, dto.assignedWorkerId);

      const detail = await tx.cycleCount.findUniqueOrThrow({
        where: { id: count.id },
        include: COUNT_DETAIL_INCLUDE,
      });
      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'CYCLE_COUNT_CREATED',
          resourceType: 'cycle_count',
          resourceId: detail.id,
          companyId: detail.companyId,
          newState: {
            status: detail.status,
            warehouseId: detail.warehouseId,
            lineCount: detail.lines.length,
            source: detail.source,
          },
        }),
      );
      return detail;
    }).then(async (detail) => {
      this.emitCycleCountEvent(detail, 'created');
      if (dto.assignedWorkerId) {
        await this.notifyAssignedWorker(detail, dto.assignedWorkerId);
      }
      return detail;
    });
  }

  list(user: AuthPrincipal, query: ListCycleCountsQueryDto) {
    const where: Prisma.CycleCountWhereInput = {};
    const companyId = readCompanyIdFilterRequired(
      this.companyAccess,
      user,
      query.companyId,
    );
    if (companyId) {
      where.companyId = companyId;
    }
    if (query.warehouseId) where.warehouseId = query.warehouseId;
    if (parseDiscrepancyOnly(query.discrepancyOnly)) {
      where.status = CycleCountStatus.pending_review;
    } else if (query.status) {
      where.status = query.status;
    }
    if (query.assignedWorkerId) where.assignedWorkerId = query.assignedWorkerId;
    if (query.createdFrom || query.createdTo) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.createdFrom) createdAt.gte = new Date(`${query.createdFrom}T00:00:00.000Z`);
      if (query.createdTo) createdAt.lte = new Date(`${query.createdTo}T23:59:59.999Z`);
      where.createdAt = createdAt;
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const [items, total] = await Promise.all([
        tx.cycleCount.findMany({
          where,
          include: {
            company: { select: { id: true, name: true } },
            warehouse: { select: { id: true, code: true, name: true } },
            assignedWorker: { select: { id: true, displayName: true } },
            schedule: { select: { id: true, intervalDays: true } },
            _count: { select: { lines: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: query.limit,
          skip: query.offset,
        }),
        tx.cycleCount.count({ where }),
      ]);
      return { items, total, limit: query.limit, offset: query.offset };
    });
  }

  async findById(user: AuthPrincipal, id: string) {
    const row = await this.prisma.cycleCount.findUnique({
      where: { id },
      include: COUNT_DETAIL_INCLUDE,
    });
    if (!row) throw new NotFoundException('Cycle count not found.');
    this.companyAccess.validateResourceOwnership(user, row);
    return row;
  }

  async start(user: AuthPrincipal, id: string) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (count.status !== CycleCountStatus.scheduled) {
      throw new InvalidStateException('Only scheduled cycle counts can be started.');
    }
    const now = new Date();
    return this.prisma.cycleCount.update({
      where: { id },
      data: {
        status: CycleCountStatus.in_progress,
        startedAt: now,
        updatedAt: now,
      },
      include: COUNT_DETAIL_INCLUDE,
    }).then((updated) => {
      this.emitCycleCountEvent(updated, 'updated');
      return updated;
    });
  }

  async assignSession(user: AuthPrincipal, id: string, dto: AssignCycleCountDto) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (
      count.status === CycleCountStatus.completed ||
      count.status === CycleCountStatus.cancelled
    ) {
      throw new InvalidStateException('Cannot assign a closed cycle count.');
    }
    if (dto.assignedWorkerId) {
      await this.assertWorkerForWarehouse(
        dto.assignedWorkerId,
        count.companyId,
        count.warehouseId,
      );
    }
    const now = new Date();
    const shouldAutoStart =
      Boolean(dto.assignedWorkerId) && count.status === CycleCountStatus.scheduled;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.assignedWorkerId) {
        await tx.cycleCountLine.updateMany({
          where: { cycleCountId: id, assignedWorkerId: null },
          data: { assignedWorkerId: dto.assignedWorkerId },
        });
      }
      return tx.cycleCount.update({
        where: { id },
        data: {
          assignedWorkerId: dto.assignedWorkerId ?? null,
          ...(shouldAutoStart
            ? { status: CycleCountStatus.in_progress, startedAt: count.startedAt ?? now }
            : {}),
          updatedAt: now,
        },
        include: COUNT_DETAIL_INCLUDE,
      });
    });

    this.emitCycleCountEvent(updated, 'updated');
    if (dto.assignedWorkerId) {
      await this.notifyAssignedWorker(updated, dto.assignedWorkerId);
    }
    return updated;
  }

  async assignLine(
    user: AuthPrincipal,
    countId: string,
    lineId: string,
    dto: AssignCycleCountLineDto,
  ) {
    const count = await this.requireCount(countId);
    this.companyAccess.validateResourceOwnership(user, count);
    if (
      count.status !== CycleCountStatus.scheduled &&
      count.status !== CycleCountStatus.in_progress
    ) {
      throw new InvalidStateException('Lines can only be assigned while the count is open.');
    }
    const line = await this.prisma.cycleCountLine.findFirst({
      where: { id: lineId, cycleCountId: countId },
    });
    if (!line) throw new NotFoundException('Cycle count line not found.');
    if (dto.assignedWorkerId) {
      await this.assertWorkerForWarehouse(
        dto.assignedWorkerId,
        count.companyId,
        count.warehouseId,
      );
    }
    await this.prisma.cycleCountLine.update({
      where: { id: lineId },
      data: { assignedWorkerId: dto.assignedWorkerId ?? null },
    });
    return this.findById(user, countId);
  }

  async submitLineCount(
    user: AuthPrincipal,
    countId: string,
    lineId: string,
    dto: SubmitLineCountDto,
  ) {
    const count = await this.requireCount(countId);
    this.companyAccess.validateResourceOwnership(user, count);
    if (
      count.status !== CycleCountStatus.scheduled &&
      count.status !== CycleCountStatus.in_progress
    ) {
      throw new InvalidStateException('Counts can only be edited while the session is open.');
    }

    await this.prisma.$transaction(async (tx) => {
      if (count.status === CycleCountStatus.scheduled) {
        const now = new Date();
        await tx.cycleCount.update({
          where: { id: countId },
          data: {
            status: CycleCountStatus.in_progress,
            startedAt: count.startedAt ?? now,
            updatedAt: now,
          },
        });
      }
      await tx.$queryRaw`
        SELECT id FROM cycle_count_lines
         WHERE id = ${lineId}::uuid AND cycle_count_id = ${countId}::uuid
         FOR UPDATE
      `;
      await this.lineMutation.countLine(tx, {
        cycleCountId: countId,
        lineId,
        allowedStatuses: [CycleCountStatus.scheduled, CycleCountStatus.in_progress],
        userId: user.id,
        input: dto,
      });
    });

    const updated = await this.findById(user, countId);
    this.emitCycleCountEvent(updated, 'updated');
    return updated;
  }

  /**
   * Streamlined one-step confirmation: detects variances per exact (product, lot, location),
   * auto-posts the stock adjustment into current_stock + inventory_ledger, locks the cycle
   * count as completed, and updates product count history.
   */
  async confirmAndComplete(user: AuthPrincipal, id: string) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (
      count.status === CycleCountStatus.completed ||
      count.status === CycleCountStatus.cancelled
    ) {
      throw new InvalidStateException('Cycle count is already closed.');
    }

    const pending = await this.prisma.cycleCountLine.count({
      where: { cycleCountId: id, status: 'pending' },
    });
    if (pending > 0) {
      throw new BadRequestException(
        `${pending} line(s) still need an actual quantity before confirming.`,
      );
    }

    // 1. Detect any discrepancies per (product, lot, location)
    await this.prisma.$transaction(async (tx) => {
      await this.varianceDetection.detectFromCount(tx, id);
    });

    // 2. Auto-approve variances & immediately post stock adjustment per (product, lot, location)
    const adjustmentResult = await this.variances.autoApproveAndPostAll(user, id);

    // 3. Complete & lock the cycle count + update product history
    const schedule = count.scheduleId
      ? await this.prisma.cycleCountSchedule.findUnique({
          where: { id: count.scheduleId },
          select: { intervalDays: true },
        })
      : null;
    const intervalDays = schedule?.intervalDays ?? DEFAULT_CYCLE_COUNT_INTERVAL_DAYS;
    const completedAt = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const done = await tx.cycleCount.update({
        where: { id },
        data: {
          status: CycleCountStatus.completed,
          startedAt: count.startedAt ?? completedAt,
          completedAt,
          updatedAt: completedAt,
        },
        include: COUNT_DETAIL_INCLUDE,
      });

      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'CYCLE_COUNT_COMPLETED',
          resourceType: 'cycle_count',
          resourceId: id,
          companyId: count.companyId,
          previousState: { status: count.status },
          newState: {
            status: done.status,
            completedAt: completedAt.toISOString(),
            lineCount: done.lines.length,
            variancesPosted: adjustmentResult.variancesPosted,
            stockAdjustmentId: adjustmentResult.stockAdjustmentId,
          },
        }),
      );

      const productIds = [...new Set(done.lines.map((l) => l.productId))];
      for (const productId of productIds) {
        const nextDueAt = addDays(completedAt, intervalDays);
        await tx.cycleCountProductHistory.upsert({
          where: {
            companyId_warehouseId_productId: {
              companyId: count.companyId,
              warehouseId: count.warehouseId,
              productId,
            },
          },
          create: {
            companyId: count.companyId,
            warehouseId: count.warehouseId,
            productId,
            lastCountedAt: completedAt,
            lastCycleCountId: id,
            nextDueAt,
            completionCount: 1,
          },
          update: {
            lastCountedAt: completedAt,
            lastCycleCountId: id,
            nextDueAt,
            completionCount: { increment: 1 },
            updatedAt: completedAt,
          },
        });
      }

      return done;
    });

    this.emitCycleCountEvent(updated, 'completed');
    return {
      ...updated,
      variancesPosted: adjustmentResult.variancesPosted,
      stockAdjustmentId: adjustmentResult.stockAdjustmentId,
    };
  }

  async skipLine(
    user: AuthPrincipal,
    countId: string,
    lineId: string,
    dto: SkipCycleCountLineDto,
  ) {
    const count = await this.requireCount(countId);
    this.companyAccess.validateResourceOwnership(user, count);
    if (count.status !== CycleCountStatus.in_progress) {
      throw new InvalidStateException('Lines can only be skipped while in progress.');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lineMutation.skipLine(tx, {
        cycleCountId: countId,
        lineId,
        requiredStatus: CycleCountStatus.in_progress,
        userId: user.id,
        countNotes: dto.countNotes,
      });
    });
    return this.findById(user, countId);
  }

  async submitForReview(user: AuthPrincipal, id: string) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (count.status !== CycleCountStatus.in_progress) {
      throw new InvalidStateException('Only in-progress counts can be submitted for review.');
    }
    const pending = await this.prisma.cycleCountLine.count({
      where: { cycleCountId: id, status: 'pending' },
    });
    if (pending > 0) {
      throw new BadRequestException(
        `${pending} line(s) still pending — count or skip each line before review.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.cycleCount.update({
        where: { id },
        data: {
          status: CycleCountStatus.pending_review,
          updatedAt: new Date(),
        },
        include: COUNT_DETAIL_INCLUDE,
      });

      const detected = await this.varianceDetection.detectFromCount(tx, id);
      return { ...updated, variancesDetected: detected };
    }).then((updated) => {
      this.emitCycleCountEvent(updated, 'updated');
      return updated;
    });
  }

  /** Completes review after variances are resolved and any reconciliation is posted. */
  async complete(user: AuthPrincipal, id: string) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (count.status !== CycleCountStatus.pending_review) {
      throw new InvalidStateException('Only counts pending review can be completed.');
    }

    await this.variances.assertCountCanComplete(id);

    const schedule = count.scheduleId
      ? await this.prisma.cycleCountSchedule.findUnique({
          where: { id: count.scheduleId },
          select: { intervalDays: true },
        })
      : null;
    const intervalDays = schedule?.intervalDays ?? 30;
    const completedAt = new Date();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.cycleCount.update({
        where: { id },
        data: {
          status: CycleCountStatus.completed,
          completedAt,
          updatedAt: completedAt,
        },
        include: COUNT_DETAIL_INCLUDE,
      });
      await this.audit.logTx(
        tx,
        this.audit.fromPrincipal(user, {
          action: 'CYCLE_COUNT_COMPLETED',
          resourceType: 'cycle_count',
          resourceId: id,
          companyId: count.companyId,
          previousState: { status: count.status },
          newState: {
            status: updated.status,
            completedAt: completedAt.toISOString(),
            lineCount: updated.lines.length,
          },
        }),
      );

      const productIds = [
        ...new Set(updated.lines.map((l) => l.productId)),
      ];
      for (const productId of productIds) {
        const nextDueAt = addDays(completedAt, intervalDays);
        await tx.cycleCountProductHistory.upsert({
          where: {
            companyId_warehouseId_productId: {
              companyId: count.companyId,
              warehouseId: count.warehouseId,
              productId,
            },
          },
          create: {
            companyId: count.companyId,
            warehouseId: count.warehouseId,
            productId,
            lastCountedAt: completedAt,
            lastCycleCountId: id,
            nextDueAt,
            completionCount: 1,
          },
          update: {
            lastCountedAt: completedAt,
            lastCycleCountId: id,
            nextDueAt,
            completionCount: { increment: 1 },
            updatedAt: completedAt,
          },
        });
      }

      return updated;
    }).then((updated) => {
      this.emitCycleCountEvent(updated, 'completed');
      return updated;
    });
  }

  async cancel(user: AuthPrincipal, id: string) {
    const count = await this.requireCount(id);
    this.companyAccess.validateResourceOwnership(user, count);
    if (
      count.status === CycleCountStatus.completed ||
      count.status === CycleCountStatus.cancelled
    ) {
      throw new InvalidStateException('Cycle count is already closed.');
    }
    return this.prisma.cycleCount.update({
      where: { id },
      data: {
        status: CycleCountStatus.cancelled,
        updatedAt: new Date(),
      },
      include: COUNT_DETAIL_INCLUDE,
    }).then((updated) => {
      this.emitCycleCountEvent(updated, 'updated');
      return updated;
    });
  }

  private emitCycleCountEvent(
    count: Record<string, unknown> & { companyId: string; lines?: unknown[] },
    kind: 'created' | 'updated' | 'completed',
  ): void {
    const withCount = {
      ...count,
      _count: { lines: (count.lines as unknown[] | undefined)?.length ?? 0 },
    };
    const listItem = cycleCountListItemPayload(
      withCount as Parameters<typeof cycleCountListItemPayload>[0],
    );
    const detail = cycleCountDetailPayload(count);
    const payload = { listItem, count: detail };
    switch (kind) {
      case 'created':
        this.realtime.emitCycleCountCreated(count.companyId, payload);
        break;
      case 'updated':
        this.realtime.emitCycleCountUpdated(count.companyId, payload);
        break;
      case 'completed':
        this.realtime.emitCycleCountCompleted(count.companyId, payload);
        break;
    }
  }

  /** Push list/detail patches to connected clients after worker execution mutations. */
  async publishRealtimeUpdate(countId: string): Promise<void> {
    const count = await this.prisma.cycleCount.findUnique({
      where: { id: countId },
      include: COUNT_DETAIL_INCLUDE,
    });
    if (count) this.emitCycleCountEvent(count, 'updated');
  }

  listProductHistory(user: AuthPrincipal, query: ListProductHistoryQueryDto) {
    const companyId = readCompanyIdFilterRequired(
      this.companyAccess,
      user,
      query.companyId,
    );
    const where: Prisma.CycleCountProductHistoryWhereInput = {
      warehouseId: query.warehouseId,
      ...(query.productId ? { productId: query.productId } : {}),
    };
    if (companyId) {
      where.companyId = companyId;
    }
    if (parseOverdueOnly(query.overdueOnly)) {
      where.nextDueAt = { lt: new Date() };
    }
    if (query.lastCountedFrom || query.lastCountedTo) {
      const lastCountedAt: Prisma.DateTimeFilter = {};
      if (query.lastCountedFrom) {
        lastCountedAt.gte = new Date(`${query.lastCountedFrom}T00:00:00.000Z`);
      }
      if (query.lastCountedTo) {
        lastCountedAt.lte = new Date(`${query.lastCountedTo}T23:59:59.999Z`);
      }
      where.lastCountedAt = lastCountedAt;
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const [items, total] = await Promise.all([
        tx.cycleCountProductHistory.findMany({
          where,
          include: {
            product: { select: { id: true, sku: true, name: true } },
          },
          orderBy: { nextDueAt: 'asc' },
          take: query.limit,
          skip: query.offset,
        }),
        tx.cycleCountProductHistory.count({ where }),
      ]);
      return { items, total, limit: query.limit, offset: query.offset };
    });
  }

  // ---------------------------------------------------------------------------
  // Scheduler / internal generation
  // ---------------------------------------------------------------------------

  async findDueProductIds(
    companyId: string,
    warehouseId: string,
    intervalDays: number,
    includeZeroOnHand: boolean,
  ): Promise<string[]> {
    const now = new Date();
    const stockRows = await this.prisma.currentStock.findMany({
      where: {
        companyId,
        warehouseId,
        packageId: null,
        ...(includeZeroOnHand ? {} : { quantityOnHand: { gt: 0 } }),
        location: { type: { in: ['internal', 'fridge', 'quarantine', 'scrap'] } },
      },
      select: { productId: true },
      distinct: ['productId'],
    });
    const productIds = stockRows.map((r) => r.productId);
    if (productIds.length === 0) return [];

    const histories = await this.prisma.cycleCountProductHistory.findMany({
      where: { companyId, warehouseId, productId: { in: productIds } },
    });
    const byProduct = new Map(histories.map((h) => [h.productId, h]));

    return productIds.filter((productId) => {
      const h = byProduct.get(productId);
      if (!h) return true;
      if (h.nextDueAt) return h.nextDueAt.getTime() <= now.getTime();
      return addDays(h.lastCountedAt, intervalDays).getTime() <= now.getTime();
    });
  }

  async generateFromSchedule(
    scheduleId: string,
    createdByUserId: string,
  ): Promise<{ created: boolean; cycleCountId?: string }> {
    const schedule = await this.prisma.cycleCountSchedule.findUnique({
      where: { id: scheduleId },
    });
    if (!schedule || !schedule.enabled) return { created: false };

    let dueProductIds = await this.findDueProductIds(
      schedule.companyId,
      schedule.warehouseId,
      schedule.intervalDays,
      schedule.includeZeroOnHand,
    );

    // Products with their own enabled per-product schedule are governed by that schedule instead.
    if (dueProductIds.length > 0 && this.prisma.cycleCountProductSchedule) {
      const overrides = await this.prisma.cycleCountProductSchedule.findMany({
        where: {
          companyId: schedule.companyId,
          warehouseId: schedule.warehouseId,
          enabled: true,
        },
        select: { productId: true },
      });
      if (overrides.length > 0) {
        const overriddenIds = new Set(overrides.map((o) => o.productId));
        dueProductIds = dueProductIds.filter((id) => !overriddenIds.has(id));
      }
    }

    const now = new Date();
    const runHour = schedule.runHour ?? DEFAULT_CYCLE_COUNT_RUN_HOUR;
    const runMinute = schedule.runMinute ?? DEFAULT_CYCLE_COUNT_RUN_MINUTE;
    const nextRunAt = computeNextScheduledRunAt(now, schedule.intervalDays, runHour, runMinute, {
      afterExecution: true,
    });

    if (dueProductIds.length === 0) {
      await this.prisma.cycleCountSchedule.update({
        where: { id: scheduleId },
        data: { lastRunAt: now, nextRunAt, updatedAt: now },
      });
      return { created: false };
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      const active = await tx.cycleCount.findFirst({
        where: {
          companyId: schedule.companyId,
          warehouseId: schedule.warehouseId,
          status: { in: [...CYCLE_COUNT_ACTIVE_STATUSES] },
        },
        select: { id: true },
      });
      if (active) {
        await tx.cycleCountSchedule.update({
          where: { id: scheduleId },
          data: { lastRunAt: now, nextRunAt, updatedAt: now },
        });
        return { created: false as const };
      }

      const rows = await this.snapshot.buildSnapshotRows(tx, {
        companyId: schedule.companyId,
        warehouseId: schedule.warehouseId,
        productIds: dueProductIds,
        includeZeroOnHand: schedule.includeZeroOnHand,
      });
      if (rows.length === 0) {
        await tx.cycleCountSchedule.update({
          where: { id: scheduleId },
          data: { lastRunAt: now, nextRunAt, updatedAt: now },
        });
        return { created: false as const };
      }

      const snapshotAt = now;
      const count = await tx.cycleCount.create({
        data: {
          scheduleId: schedule.id,
          companyId: schedule.companyId,
          warehouseId: schedule.warehouseId,
          source: CycleCountSource.scheduled,
          status: CycleCountStatus.scheduled,
          snapshotAt,
          createdBy: createdByUserId,
        },
        include: {
          company: { select: { name: true } },
          warehouse: { select: { code: true, name: true } },
        },
      });

      const lineCount = await this.snapshot.insertLines(tx, count.id, rows);

      await tx.cycleCountSchedule.update({
        where: { id: scheduleId },
        data: { lastRunAt: now, nextRunAt, updatedAt: now },
      });

      return {
        created: true as const,
        cycleCountId: count.id,
        companyId: schedule.companyId,
        companyName: count.company?.name ?? 'Client',
        warehouseId: schedule.warehouseId,
        warehouseCode: count.warehouse?.code ?? 'WH',
        warehouseName: count.warehouse?.name ?? 'Warehouse',
        lineCount: lineCount || rows.length,
      };
    });

    if (outcome.created) {
      await this.notifications?.notifyCycleCountDue({
        cycleCountId: outcome.cycleCountId,
        companyId: outcome.companyId,
        companyName: outcome.companyName,
        warehouseId: outcome.warehouseId,
        warehouseCode: outcome.warehouseCode,
        warehouseName: outcome.warehouseName,
        lineCount: outcome.lineCount,
      });
      return { created: true, cycleCountId: outcome.cycleCountId };
    }
    return { created: false };
  }

  /**
   * Ensure every (companyId, warehouseId) holding countable on-hand stock has a schedule,
   * automatically provisioning the built-in default (30 days at 09:00 Asia/Damascus) so no
   * product goes uncounted when staff haven't set up a custom schedule.
   */
  async ensureDefaultSchedulesForStockedPairs(systemUserId: string): Promise<number> {
    const stockedPairs = await this.prisma.currentStock.findMany({
      where: {
        packageId: null,
        quantityOnHand: { gt: 0 },
        location: { type: { in: CYCLE_COUNT_LOCATION_TYPES } },
      },
      select: { companyId: true, warehouseId: true },
      distinct: ['companyId', 'warehouseId'],
    });
    if (stockedPairs.length === 0) return 0;

    const existing = await this.prisma.cycleCountSchedule.findMany({
      select: { companyId: true, warehouseId: true },
    });
    const existingKeys = new Set(existing.map((e) => `${e.companyId}:${e.warehouseId}`));

    const now = new Date();
    const defaultNextRunAt = computeNextScheduledRunAt(
      now,
      DEFAULT_CYCLE_COUNT_INTERVAL_DAYS,
      DEFAULT_CYCLE_COUNT_RUN_HOUR,
      DEFAULT_CYCLE_COUNT_RUN_MINUTE,
      { afterExecution: true },
    );

    let created = 0;
    for (const pair of stockedPairs) {
      const key = `${pair.companyId}:${pair.warehouseId}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      await this.prisma.cycleCountSchedule.create({
        data: {
          companyId: pair.companyId,
          warehouseId: pair.warehouseId,
          intervalDays: DEFAULT_CYCLE_COUNT_INTERVAL_DAYS,
          runHour: DEFAULT_CYCLE_COUNT_RUN_HOUR,
          runMinute: DEFAULT_CYCLE_COUNT_RUN_MINUTE,
          enabled: true,
          includeZeroOnHand: false,
          nextRunAt: defaultNextRunAt,
          createdBy: systemUserId,
        },
      });
      created += 1;
    }
    return created;
  }

  async runDueProductSchedules(systemUserId: string): Promise<number> {
    if (!this.prisma.cycleCountProductSchedule) return 0;
    const now = new Date();
    const due = await this.prisma.cycleCountProductSchedule.findMany({
      where: {
        enabled: true,
        OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }],
      },
      include: {
        product: { select: { id: true, sku: true, name: true } },
        company: { select: { id: true, name: true } },
        warehouse: { select: { id: true, code: true, name: true } },
      },
    });

    let generated = 0;
    for (const sched of due) {
      const nextRunAt = computeNextScheduledRunAt(
        now,
        sched.intervalDays,
        sched.runHour ?? DEFAULT_CYCLE_COUNT_RUN_HOUR,
        sched.runMinute ?? DEFAULT_CYCLE_COUNT_RUN_MINUTE,
        { afterExecution: true },
      );

      const outcome = await this.prisma.$transaction(async (tx) => {
        const activeCoveringProduct = await tx.cycleCount.findFirst({
          where: {
            companyId: sched.companyId,
            warehouseId: sched.warehouseId,
            status: { in: [...CYCLE_COUNT_ACTIVE_STATUSES] },
            lines: { some: { productId: sched.productId } },
          },
          select: { id: true },
        });
        if (activeCoveringProduct) {
          await tx.cycleCountProductSchedule.update({
            where: { id: sched.id },
            data: { lastRunAt: now, nextRunAt, updatedAt: now },
          });
          return { created: false as const };
        }

        const rows = await this.snapshot.buildSnapshotRows(tx, {
          companyId: sched.companyId,
          warehouseId: sched.warehouseId,
          productIds: [sched.productId],
          includeZeroOnHand: false,
        });
        if (rows.length === 0) {
          await tx.cycleCountProductSchedule.update({
            where: { id: sched.id },
            data: { lastRunAt: now, nextRunAt, updatedAt: now },
          });
          return { created: false as const };
        }

        const productLabel = sched.product
          ? `${sched.product.sku} — ${sched.product.name}`
          : sched.productId;
        const count = await tx.cycleCount.create({
          data: {
            companyId: sched.companyId,
            warehouseId: sched.warehouseId,
            source: CycleCountSource.scheduled,
            status: CycleCountStatus.scheduled,
            snapshotAt: now,
            createdBy: systemUserId,
            notes: `Scheduled product count: ${productLabel}`,
          },
        });
        const lineCount = await this.snapshot.insertLines(tx, count.id, rows);

        await tx.cycleCountProductSchedule.update({
          where: { id: sched.id },
          data: { lastRunAt: now, nextRunAt, updatedAt: now },
        });

        return {
          created: true as const,
          cycleCountId: count.id,
          lineCount: lineCount || rows.length,
          productLabel,
        };
      });

      if (outcome.created) {
        generated += 1;
        await this.notifications?.notifyCycleCountDue({
          cycleCountId: outcome.cycleCountId,
          companyId: sched.companyId,
          companyName: sched.company?.name ?? 'Client',
          warehouseId: sched.warehouseId,
          warehouseCode: sched.warehouse?.code ?? 'WH',
          warehouseName: sched.warehouse?.name ?? 'Warehouse',
          lineCount: outcome.lineCount,
          productLabel: outcome.productLabel,
        });
      }
    }
    return generated;
  }

  async runDueSchedules(systemUserId: string): Promise<number> {
    await this.ensureDefaultSchedulesForStockedPairs(systemUserId);

    let generated = 0;
    generated += await this.runDueProductSchedules(systemUserId);

    const now = new Date();
    const due = await this.prisma.cycleCountSchedule.findMany({
      where: {
        enabled: true,
        OR: [{ nextRunAt: null }, { nextRunAt: { lte: now } }],
      },
    });
    for (const s of due) {
      const result = await this.generateFromSchedule(s.id, systemUserId);
      if (result.created) generated += 1;
    }
    return generated;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async notifyAssignedWorker(
    count: {
      id: string;
      company?: { name: string } | null;
      warehouse?: { code: string; name: string } | null;
      lines?: unknown[];
    },
    workerId: string,
  ): Promise<void> {
    if (!this.notifications || !this.prisma.worker) return;
    const worker = await this.prisma.worker.findUnique({
      where: { id: workerId },
      select: { userId: true },
    });
    if (!worker?.userId) return;
    await this.notifications.notifyCycleCountAssigned({
      cycleCountId: count.id,
      userId: worker.userId,
      companyName: count.company?.name ?? 'Client',
      warehouseCode: count.warehouse?.code ?? 'WH',
      warehouseName: count.warehouse?.name ?? 'Warehouse',
      lineCount: count.lines?.length ?? 0,
    });
  }

  private async requireCount(id: string) {
    const count = await this.prisma.cycleCount.findUnique({ where: { id } });
    if (!count) throw new NotFoundException('Cycle count not found.');
    return count;
  }

  private async assertWarehouse(warehouseId: string) {
    const wh = await this.prisma.warehouse.findUnique({
      where: { id: warehouseId },
      select: { id: true },
    });
    if (!wh) throw new NotFoundException('Warehouse not found.');
  }

  private async assertWorkerForWarehouse(
    workerId: string,
    companyId: string,
    warehouseId: string,
  ) {
    const worker = await this.prisma.worker.findFirst({
      where: {
        id: workerId,
        status: 'active',
        AND: [
          { OR: [{ warehouseId: null }, { warehouseId }] },
          {
            OR: [
              { companyId },
              {
                user: {
                  companyId: null,
                  role: UserRole.wh_operator,
                  status: 'active',
                },
              },
            ],
          },
        ],
      },
    });
    if (!worker) {
      throw new BadRequestException('Worker not found or not eligible for this warehouse.');
    }
  }

  private async assertNoActiveCount(
    tx: Prisma.TransactionClient,
    companyId: string,
    warehouseId: string,
  ) {
    const active = await tx.cycleCount.findFirst({
      where: {
        companyId,
        warehouseId,
        status: { in: [...CYCLE_COUNT_ACTIVE_STATUSES] },
      },
      select: { id: true },
    });
    if (active) {
      throw new ConflictException(
        'An active cycle count already exists for this warehouse. Complete or cancel it first.',
      );
    }
  }
}
