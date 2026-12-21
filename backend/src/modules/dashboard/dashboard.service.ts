import { Injectable } from '@nestjs/common';
import {
  CodRecordStatus,
  InboundOrderStatus,
  OmsOrderStatus,
  OutboundOrderStatus,
  Prisma,
  WarehouseTaskStatus,
  WarehouseTaskType,
} from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { BillingUsageService } from '../billing/billing-usage.service';
import { failedAttemptOrFollowUpWhere } from '../oms/oms-failed-attempt-filter';
import type { TaskRunnableShape } from '../warehouse-workflow/task-runnable.util';
import type { DashboardQueryDto } from './dto/dashboard-query.dto';
import {
  buildInboundOpenOrdersChart,
  buildOutboundOpenOrdersChart,
} from './open-orders-chart.util';

export type ChartSlice = { key: string; label: string; count: number };

export type OpenOrdersChartSideDto = {
  stages: ChartSlice[];
  inProgress: number;
  notInProgress: number;
};

export type OpenOrdersChartsDto = {
  inbound: OpenOrdersChartSideDto;
  outbound: OpenOrdersChartSideDto;
};

export type DashboardOmsStatsDto = {
  totalOrders: number;
  openOrders: number;
  ordersToday: number;
  waitingApproval: number;
  processing: number;
  outForDelivery: number;
  delivered: number;
  deliveredToday: number;
  returned: number;
  cancelled: number;
  /** M1-01 (D-127): Out for delivery orders with a failed-attempt movement entry (a sub-count, not a status). */
  outForDeliveryFailedAttempt: number;
  codPendingAmount: string;
  codCollectedAmount: string;
};

export type DashboardDailyPointDto = {
  date: string;
  inbound: number;
  outbound: number;
};

export type DashboardOverviewDto = {
  counters: {
    /** Total physical units on-hand across active/suspended products (qty > 0). */
    totalItemsInStock: number;
    /** Sellable available units across available stock rows (qty > 0). */
    totalAvailableUnits: number;
    /** Distinct products with stock > 0 — matches /inventory/stock total. */
    productsInStock: number;
    /** Non-archived products (active + suspended) — matches /products default total. */
    itemsInCatalog: number;
    /** Active client companies — matches /clients active list. */
    totalCustomers: number;
    /** Suspended or restricted client companies. */
    suspendedCustomers: number;
  };
  openOrders: {
    inbound: number;
    outbound: number;
  };
  oms: DashboardOmsStatsDto;
  dailySeries: DashboardDailyPointDto[];
  openTasksByType: Array<{
    key: string;
    label: string;
    /** Non-completed tasks (pending, assigned, in_progress, blocked, retry_pending). */
    openCount: number;
    /** Open tasks under active progress (assigned with worker, in_progress, blocked, retry_pending). */
    inProgressCount: number;
  }>;
  capacity: {
    usedStorageCbm: string;
    reservedStorageCbm: string;
    remainingStorageCbm: string;
    storageUsagePercent: number;
    /** @deprecated location occupancy — kept for backwards compatibility */
    occupiedLocations: number;
    totalStorageLocations: number;
    consumedPercent: number;
  };
  soonExpiryLots: Array<{
    lotId: string;
    lotNumber: string;
    expiryDate: string | null;
    productId: string;
    productName: string;
    locationId: string;
    locationName: string;
    lotQuantity: number;
    productTotalQuantity: number;
  }>;
  recentOrders: {
    inbound: Array<{ id: string; orderNumber: string; status: string; companyName: string; createdAt: string }>;
    outbound: Array<{ id: string; orderNumber: string; status: string; companyName: string; createdAt: string }>;
  };
};

const INBOUND_OPEN: InboundOrderStatus[] = [
  InboundOrderStatus.draft,
  InboundOrderStatus.pending_approval,
  InboundOrderStatus.confirmed,
  InboundOrderStatus.in_progress,
  InboundOrderStatus.partially_received,
];

/** All non-terminal outbound statuses (includes allocated and shipping-prep stages). */
const OUTBOUND_OPEN: OutboundOrderStatus[] = [
  OutboundOrderStatus.draft,
  OutboundOrderStatus.pending_approval,
  OutboundOrderStatus.pending_stock,
  OutboundOrderStatus.confirmed,
  OutboundOrderStatus.allocated,
  OutboundOrderStatus.picking,
  OutboundOrderStatus.packing,
  OutboundOrderStatus.waiting_for_shipping_method,
  OutboundOrderStatus.waiting_for_shipping_details,
  OutboundOrderStatus.ready_to_ship,
];

const OPEN_TASK_STATUSES: WarehouseTaskStatus[] = [
  WarehouseTaskStatus.pending,
  WarehouseTaskStatus.assigned,
  WarehouseTaskStatus.in_progress,
  WarehouseTaskStatus.blocked,
  WarehouseTaskStatus.retry_pending,
];

const TASK_CARD_MAP = [
  { key: 'receiving', label: 'Receive' },
  { key: 'putaway', label: 'Putaway' },
  { key: 'pick', label: 'Pick' },
  { key: 'pack', label: 'Pack' },
  { key: 'shipping_details', label: 'Shipping details' },
  { key: 'dispatch', label: 'Delivery' },
  { key: 'routing', label: 'Internal' },
] as const;

const TASK_CARD_KEYS = new Set<string>(TASK_CARD_MAP.map((t) => t.key));

/** Task types included in open / in-progress queries (card keys + inbound variants). */
const TASK_TYPES_TRACKED: WarehouseTaskType[] = [
  ...TASK_CARD_MAP.map((t) => t.key as WarehouseTaskType),
  WarehouseTaskType.putaway_quarantine,
];

const OMS_WAITING = new Set<OmsOrderStatus>([
  OmsOrderStatus.draft,
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
  OmsOrderStatus.pending_approval,
]);
const OMS_PROCESSING = new Set<OmsOrderStatus>([
  OmsOrderStatus.pending,
  OmsOrderStatus.approved,
  OmsOrderStatus.confirmed,
  OmsOrderStatus.processing,
  OmsOrderStatus.allocated,
  OmsOrderStatus.picking,
  OmsOrderStatus.packing,
  OmsOrderStatus.ready_to_ship,
]);
// M1-01 (D-127): OMS shipped / failed_delivery are no longer written; legacy rows count as Out for delivery.
const OMS_OUT_FOR_DELIVERY = new Set<OmsOrderStatus>([
  OmsOrderStatus.shipped,
  OmsOrderStatus.out_for_delivery,
  OmsOrderStatus.failed_delivery,
]);
const OMS_DELIVERED = new Set<OmsOrderStatus>([
  OmsOrderStatus.delivered,
  OmsOrderStatus.completed,
]);
const OMS_RETURNED = new Set<OmsOrderStatus>([
  OmsOrderStatus.returned,
  OmsOrderStatus.return_pending_receipt,
]);
const OMS_CANCELLED = new Set<OmsOrderStatus>([
  OmsOrderStatus.cancelled,
  OmsOrderStatus.rejected,
]);

function taskUnderProgressWhere() {
  return {
    OR: [
      { status: WarehouseTaskStatus.in_progress },
      { status: WarehouseTaskStatus.blocked },
      { status: WarehouseTaskStatus.retry_pending },
      {
        status: WarehouseTaskStatus.assigned,
        assignments: { some: { unassignedAt: null } },
      },
    ],
  };
}

function rollupTaskTypeToCardKey(taskType: string): string | null {
  if (taskType === 'putaway_quarantine') return 'putaway';
  return TASK_CARD_KEYS.has(taskType) ? taskType : null;
}

function incrementCardCount(map: Map<string, number>, taskType: string, delta = 1): void {
  const key = rollupTaskTypeToCardKey(taskType);
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + delta);
}

/** Prisma groupBy may return `_count` as a number or `{ _all: number }`. */
function groupByRowCount(row: { _count: unknown }): number {
  const c = row._count;
  if (typeof c === 'number' && Number.isFinite(c)) return c;
  if (c && typeof c === 'object' && '_all' in c) {
    const all = (c as { _all: unknown })._all;
    if (typeof all === 'number' && Number.isFinite(all)) return all;
  }
  return 0;
}

/** UTC calendar day (matches PostgreSQL `DATE` comparisons). */
function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function addUtcMonths(day: Date, months: number): Date {
  const x = new Date(day);
  x.setUTCMonth(x.getUTCMonth() + months);
  return x;
}

function resolveCompanyScope(
  user: AuthPrincipal,
  requestedCompanyId?: string,
): { filter: string | { in: string[] } | undefined; exactCompanyId: string | undefined } {
  const req = requestedCompanyId?.trim() || undefined;
  if (user.tenantScope === 'restricted') {
    const allowed = user.authorizedCompanyIds ?? [];
    if (req && allowed.includes(req)) {
      return { filter: req, exactCompanyId: req };
    }
    return { filter: { in: allowed }, exactCompanyId: undefined };
  }
  return { filter: req, exactCompanyId: req };
}

type StockRollupRow = {
  products_in_stock: number;
  total_on_hand: string;
  total_available: string;
  used_cbm: string;
};

type DailyOrderRow = {
  day: string;
  inbound: number;
  outbound: number;
};

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: BillingUsageService,
  ) {}

  async openOrdersCharts(
    user: AuthPrincipal,
    query?: DashboardQueryDto,
  ): Promise<OpenOrdersChartsDto> {
    const { filter: companyFilter } = resolveCompanyScope(user, query?.companyId);
    const companyWhere = companyFilter ? { companyId: companyFilter } : {};

    return withTenantRls(this.prisma, user, async (tx) => {
      const [openInbound, openOutbound] = await Promise.all([
        tx.inboundOrder.findMany({
          where: { ...companyWhere, status: { in: INBOUND_OPEN } },
          select: { id: true },
        }),
        tx.outboundOrder.findMany({
          where: { ...companyWhere, status: { in: OUTBOUND_OPEN } },
          select: { id: true, status: true },
        }),
      ]);

      const orderIds = [
        ...openInbound.map((o) => o.id),
        ...openOutbound.map((o) => o.id),
      ];

      const workflows =
        orderIds.length === 0
          ? []
          : await tx.workflowInstance.findMany({
              where: {
                referenceType: { in: ['inbound_order', 'outbound_order'] },
                referenceId: { in: orderIds },
              },
              select: { id: true, referenceType: true, referenceId: true },
            });

      const instanceIds = workflows.map((w) => w.id);
      const tasks =
        instanceIds.length === 0
          ? []
          : await tx.warehouseTask.findMany({
              where: { workflowInstanceId: { in: instanceIds } },
              select: { id: true, workflowInstanceId: true, taskType: true, status: true },
            });

      const inboundWorkflowByOrder = new Map<string, string>();
      const outboundWorkflowByOrder = new Map<string, string>();
      for (const wf of workflows) {
        if (wf.referenceType === 'inbound_order') {
          inboundWorkflowByOrder.set(wf.referenceId, wf.id);
        } else if (wf.referenceType === 'outbound_order') {
          outboundWorkflowByOrder.set(wf.referenceId, wf.id);
        }
      }

      const tasksByInstanceId = new Map<string, TaskRunnableShape[]>();
      for (const task of tasks) {
        const cur = tasksByInstanceId.get(task.workflowInstanceId) ?? [];
        cur.push({
          id: task.id,
          taskType: task.taskType,
          status: task.status,
        });
        tasksByInstanceId.set(task.workflowInstanceId, cur);
      }

      const inbound = buildInboundOpenOrdersChart(
        openInbound,
        inboundWorkflowByOrder,
        tasksByInstanceId,
      );
      const outbound = buildOutboundOpenOrdersChart(
        openOutbound,
        outboundWorkflowByOrder,
        tasksByInstanceId,
      );

      return { inbound, outbound };
    });
  }

  async overview(
    user: AuthPrincipal,
    query?: DashboardQueryDto,
  ): Promise<DashboardOverviewDto> {
    const { filter: companyFilter, exactCompanyId } = resolveCompanyScope(user, query?.companyId);
    const warehouseId = query?.warehouseId?.trim() || undefined;
    const periodDays = Number(query?.period ?? '30') || 30;

    const today = startOfUtcDay(new Date());
    const sixMonthsEnd = addUtcMonths(today, 6);
    const seriesStart = new Date(today.getTime() - (periodDays - 1) * 24 * 60 * 60 * 1000);

    const companyWhere = companyFilter ? { companyId: companyFilter } : {};
    const locationWhereBase: Prisma.LocationWhereInput = {
      type: { in: ['internal', 'fridge', 'quarantine'] },
      status: 'active',
      ...(warehouseId ? { warehouseId } : {}),
    };
    const stockWhereScope: Prisma.CurrentStockWhereInput = {
      ...(companyWhere),
      ...(warehouseId ? { warehouseId } : {}),
    };
    const taskCompanyWhere = companyFilter
      ? { workflowInstance: { companyId: companyFilter } }
      : {};
    const companyRowWhere = companyFilter ? { id: companyFilter } : {};

    return withTenantRls(this.prisma, user, async (tx) => {
      const stockSqlConditions: Prisma.Sql[] = [
        Prisma.sql`cs.quantity_on_hand > 0`,
        Prisma.sql`p.status <> 'archived'::product_status`,
      ];
      if (exactCompanyId) {
        stockSqlConditions.push(Prisma.sql`cs.company_id = ${exactCompanyId}::uuid`);
      } else if (companyFilter && typeof companyFilter === 'object' && 'in' in companyFilter) {
        const ids = companyFilter.in;
        if (ids.length === 0) {
          stockSqlConditions.push(Prisma.sql`1 = 0`);
        } else {
          stockSqlConditions.push(
            Prisma.sql`cs.company_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`,
          );
        }
      }
      if (warehouseId) {
        stockSqlConditions.push(Prisma.sql`cs.warehouse_id = ${warehouseId}::uuid`);
      }

      const seriesCompanyFilterIn = exactCompanyId
        ? Prisma.sql`AND company_id = ${exactCompanyId}::uuid`
        : companyFilter && typeof companyFilter === 'object' && 'in' in companyFilter
          ? companyFilter.in.length === 0
            ? Prisma.sql`AND 1 = 0`
            : Prisma.sql`AND company_id IN (${Prisma.join(companyFilter.in.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.sql``;

      const [
        stockRollupRows,
        dailySeriesRows,
        productsCount,
        activeCompaniesCount,
        suspendedCompaniesCount,
        openInboundCount,
        openOutboundCount,
        openTasksGrouped,
        underProgressTasks,
        occupiedLocationsCount,
        totalStorageLocationsCount,
        soonExpiryRows,
        missingExpiryRows,
        recentInbound,
        recentOutbound,
        reservedStorageAgg,
        omsByStatus,
        omsOrdersToday,
        omsDeliveredToday,
        codGrouped,
      ] = await Promise.all([
        tx.$queryRaw<StockRollupRow[]>`
          SELECT
            COUNT(DISTINCT cs.product_id)::int AS products_in_stock,
            COALESCE(SUM(GREATEST(cs.quantity_on_hand, 0)), 0)::text AS total_on_hand,
            COALESCE(SUM(GREATEST(cs.quantity_available, 0)) FILTER (WHERE cs.status = 'available'), 0)::text AS total_available,
            COALESCE(SUM(GREATEST(cs.quantity_on_hand, 0) * COALESCE(p.volume_cbm, 0)), 0)::text AS used_cbm
          FROM current_stock cs
          INNER JOIN products p ON p.id = cs.product_id
          WHERE ${Prisma.join(stockSqlConditions, ' AND ')}
        `,
        tx.$queryRaw<DailyOrderRow[]>`
          WITH in_days AS (
            SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS cnt
            FROM inbound_orders
            WHERE created_at >= ${seriesStart}
              ${seriesCompanyFilterIn}
            GROUP BY 1
          ),
          out_days AS (
            SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS cnt
            FROM outbound_orders
            WHERE created_at >= ${seriesStart}
              ${seriesCompanyFilterIn}
            GROUP BY 1
          )
          SELECT
            COALESCE(i.day, o.day) AS day,
            COALESCE(i.cnt, 0)::int AS inbound,
            COALESCE(o.cnt, 0)::int AS outbound
          FROM in_days i
          FULL OUTER JOIN out_days o ON o.day = i.day
          ORDER BY 1 ASC
        `,
        // Matches ProductsService.list() default (active + suspended; archived excluded).
        tx.product.count({
          where: {
            ...companyWhere,
            status: { in: ['active', 'suspended'] },
          },
        }),
        tx.company.count({
          where: { ...companyRowWhere, status: 'active' },
        }),
        tx.company.count({
          where: { ...companyRowWhere, status: { in: ['suspended', 'restricted'] } },
        }),
        tx.inboundOrder.count({
          where: { ...companyWhere, status: { in: INBOUND_OPEN } },
        }),
        tx.outboundOrder.count({
          where: { ...companyWhere, status: { in: OUTBOUND_OPEN } },
        }),
        tx.warehouseTask.groupBy({
          by: ['taskType'],
          where: {
            ...taskCompanyWhere,
            taskType: { in: TASK_TYPES_TRACKED },
            status: { in: OPEN_TASK_STATUSES },
          },
          _count: true,
        }),
        tx.warehouseTask.findMany({
          where: {
            ...taskCompanyWhere,
            taskType: { in: TASK_TYPES_TRACKED },
            status: { in: OPEN_TASK_STATUSES },
            ...taskUnderProgressWhere(),
          },
          select: { taskType: true },
        }),
        tx.location.count({
          where: {
            ...locationWhereBase,
            currentStock: {
              some: {
                ...stockWhereScope,
                quantityOnHand: { gt: 0 },
              },
            },
          },
        }),
        tx.location.count({
          where: locationWhereBase,
        }),
        tx.currentStock.findMany({
          where: {
            ...stockWhereScope,
            quantityOnHand: { gt: 0 },
            lotId: { not: null },
            product: { status: { not: 'archived' } },
            lot: {
              expiryDate: { not: null, lte: sixMonthsEnd },
            },
          },
          select: {
            lotId: true,
            quantityOnHand: true,
            lot: { select: { id: true, lotNumber: true, expiryDate: true } },
            product: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
          },
          orderBy: [{ lot: { expiryDate: 'asc' } }],
          take: 200,
        }),
        tx.currentStock.findMany({
          where: {
            ...stockWhereScope,
            quantityOnHand: { gt: 0 },
            lotId: { not: null },
            product: { expiryTracking: true, trackingType: 'lot', status: { not: 'archived' } },
            lot: { expiryDate: null },
          },
          select: {
            lotId: true,
            quantityOnHand: true,
            lot: { select: { id: true, lotNumber: true, expiryDate: true } },
            product: { select: { id: true, name: true } },
            location: { select: { id: true, name: true } },
          },
          orderBy: [{ product: { name: 'asc' } }],
          take: 100,
        }),
        tx.inboundOrder.findMany({
          where: { ...companyWhere, status: { in: INBOUND_OPEN } },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            createdAt: true,
            company: { select: { name: true } },
          },
        }),
        tx.outboundOrder.findMany({
          where: { ...companyWhere, status: { in: OUTBOUND_OPEN } },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            createdAt: true,
            company: { select: { name: true } },
          },
        }),
        tx.billingPlan.aggregate({
          where: { active: true, ...companyWhere },
          _sum: { reservedVolume: true },
        }),
        tx.omsOrder.groupBy({
          by: ['status'],
          where: companyWhere,
          _count: { _all: true },
        }),
        tx.omsOrder.count({
          where: { ...companyWhere, createdAt: { gte: today } },
        }),
        tx.omsOrder.count({
          where: {
            ...companyWhere,
            status: { in: [OmsOrderStatus.delivered, OmsOrderStatus.completed] },
            deliveredAt: { gte: today },
          },
        }),
        tx.codRecord.groupBy({
          by: ['status'],
          where: companyWhere,
          _count: { _all: true },
          _sum: { originalAmount: true },
        }),
      ]);

      // Reconcile COD adjustments for pending & available (collected).
      const [codPendingAdj, codAvailableAdj] = await Promise.all([
        tx.codAdjustment.aggregate({
          where: { codRecord: { ...companyWhere, status: CodRecordStatus.pending } },
          _sum: { amount: true },
        }),
        tx.codAdjustment.aggregate({
          where: { codRecord: { ...companyWhere, status: CodRecordStatus.available } },
          _sum: { amount: true },
        }),
      ]);

      const codOrigByStatus = new Map<CodRecordStatus, Prisma.Decimal>();
      for (const r of codGrouped) {
        codOrigByStatus.set(r.status, new Prisma.Decimal(r._sum.originalAmount ?? 0));
      }
      const codPendingAmount = (codOrigByStatus.get(CodRecordStatus.pending) ?? new Prisma.Decimal(0))
        .plus(codPendingAdj._sum.amount ?? 0);
      const codCollectedAmount = (codOrigByStatus.get(CodRecordStatus.available) ?? new Prisma.Decimal(0))
        .plus(codAvailableAdj._sum.amount ?? 0);

      // Reconciled OMS buckets
      let omsTotal = 0;
      let omsWaiting = 0;
      let omsProcessing = 0;
      let omsOut = 0;
      let omsDelivered = 0;
      let omsReturned = 0;
      let omsReturnPending = 0;
      let omsCancelled = 0;
      for (const row of omsByStatus) {
        const n = groupByRowCount(row);
        omsTotal += n;
        if (OMS_WAITING.has(row.status)) omsWaiting += n;
        else if (OMS_PROCESSING.has(row.status)) omsProcessing += n;
        else if (OMS_OUT_FOR_DELIVERY.has(row.status)) omsOut += n;
        else if (OMS_DELIVERED.has(row.status)) omsDelivered += n;
        else if (OMS_RETURNED.has(row.status)) {
          omsReturned += n;
          if (row.status === OmsOrderStatus.return_pending_receipt) omsReturnPending += n;
        } else if (OMS_CANCELLED.has(row.status)) omsCancelled += n;
      }
      const omsOpen = omsWaiting + omsProcessing + omsOut + omsReturnPending;
      // M1-01 (D-127): the "With a failed attempt" sub-count; P-012: the same rule as the list the tile opens.
      const omsOutFailedAttempt =
        (await tx.omsOrder.count({
          where: { AND: [companyWhere, failedAttemptOrFollowUpWhere()] },
        })) ?? 0;

      const openTaskCounts = new Map<string, number>();
      for (const row of openTasksGrouped) {
        incrementCardCount(openTaskCounts, row.taskType, groupByRowCount(row));
      }
      const inProgressTaskCounts = new Map<string, number>();
      for (const row of underProgressTasks) {
        incrementCardCount(inProgressTaskCounts, row.taskType, 1);
      }
      const openTasksByType = TASK_CARD_MAP.map((t) => {
        const openCount = openTaskCounts.get(t.key) ?? 0;
        const inProgressCount = Math.min(inProgressTaskCounts.get(t.key) ?? 0, openCount);
        return {
          key: t.key,
          label: t.label,
          openCount,
          inProgressCount,
        };
      }).filter((row) => row.openCount > 0);

      const allExpiryAlertRows = [...missingExpiryRows, ...soonExpiryRows];
      const productIds = Array.from(new Set(allExpiryAlertRows.map((r) => r.product.id)));
      const totalsByProduct =
        productIds.length === 0
          ? []
          : await tx.currentStock.groupBy({
              by: ['productId'],
              where: {
                ...stockWhereScope,
                productId: { in: productIds },
              },
              _sum: { quantityOnHand: true },
            });
      const productTotalMap = new Map(
        totalsByProduct.map((r) => [r.productId, Number(r._sum.quantityOnHand ?? 0)]),
      );

      const byLot = new Map<
        string,
        {
          lotId: string;
          lotNumber: string;
          expiryDate: string | null;
          productId: string;
          productName: string;
          productTotalQuantity: number;
          locationId: string;
          locationName: string;
          lotQuantity: number;
        }
      >();
      for (const row of allExpiryAlertRows) {
        if (!row.lot) continue;
        const cur = byLot.get(row.lot.id);
        if (cur) {
          cur.lotQuantity += Number(row.quantityOnHand);
        } else {
          byLot.set(row.lot.id, {
            lotId: row.lot.id,
            lotNumber: row.lot.lotNumber,
            expiryDate: row.lot.expiryDate?.toISOString() ?? null,
            productId: row.product.id,
            productName: row.product.name,
            productTotalQuantity: productTotalMap.get(row.product.id) ?? 0,
            locationId: row.location.id,
            locationName: row.location.name,
            lotQuantity: Number(row.quantityOnHand),
          });
        }
      }

      const todayMs = today.getTime();
      const soonExpiryLots = Array.from(byLot.values())
        .sort((a, b) => {
          const rank = (expiryDate: string | null) => {
            if (!expiryDate) return 0;
            const ms = new Date(expiryDate).getTime();
            if (ms < todayMs) return 1;
            return 2;
          };
          const ra = rank(a.expiryDate);
          const rb = rank(b.expiryDate);
          if (ra !== rb) return ra - rb;
          const da = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.MAX_SAFE_INTEGER;
          return da - db;
        })
        .slice(0, 10);

      const rollup = stockRollupRows[0];
      const usedCbm = new Prisma.Decimal(rollup?.used_cbm ?? '0');
      const reservedCbm = reservedStorageAgg._sum.reservedVolume ?? new Prisma.Decimal(0);
      const storage = this.usage.buildUtilizationSnapshot(usedCbm, reservedCbm);

      // Build complete contiguous daily series for the selected period (no gaps, no 200-row cap).
      const dailyMap = new Map<string, { inbound: number; outbound: number }>();
      for (const row of dailySeriesRows) {
        dailyMap.set(row.day, {
          inbound: Number(row.inbound ?? 0),
          outbound: Number(row.outbound ?? 0),
        });
      }
      const dailySeries: DashboardDailyPointDto[] = [];
      for (let i = periodDays - 1; i >= 0; i--) {
        const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        const found = dailyMap.get(key);
        dailySeries.push({
          date: key,
          inbound: found?.inbound ?? 0,
          outbound: found?.outbound ?? 0,
        });
      }

      return {
        counters: {
          totalItemsInStock: Number(rollup?.total_on_hand ?? 0),
          totalAvailableUnits: Number(rollup?.total_available ?? 0),
          productsInStock: Number(rollup?.products_in_stock ?? 0),
          itemsInCatalog: productsCount,
          totalCustomers: activeCompaniesCount,
          suspendedCustomers: suspendedCompaniesCount,
        },
        openOrders: {
          inbound: openInboundCount,
          outbound: openOutboundCount,
        },
        oms: {
          totalOrders: omsTotal,
          openOrders: omsOpen,
          ordersToday: omsOrdersToday,
          waitingApproval: omsWaiting,
          processing: omsProcessing,
          outForDelivery: omsOut,
          delivered: omsDelivered,
          deliveredToday: omsDeliveredToday,
          returned: omsReturned,
          cancelled: omsCancelled,
          outForDeliveryFailedAttempt: omsOutFailedAttempt,
          codPendingAmount: codPendingAmount.toFixed(2),
          codCollectedAmount: codCollectedAmount.toFixed(2),
        },
        dailySeries,
        openTasksByType,
        capacity: {
          usedStorageCbm: storage.usedStorageCbm.toString(),
          reservedStorageCbm: storage.reservedStorageCbm.toString(),
          remainingStorageCbm: storage.remainingStorageCbm.toString(),
          storageUsagePercent: storage.storageUsagePercent,
          occupiedLocations: Number(occupiedLocationsCount) || 0,
          totalStorageLocations: Number(totalStorageLocationsCount) || 0,
          consumedPercent: storage.storageUsagePercent,
        },
        soonExpiryLots,
        recentOrders: {
          inbound: recentInbound.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            status: o.status,
            companyName: o.company.name,
            createdAt: o.createdAt.toISOString(),
          })),
          outbound: recentOutbound.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            status: o.status,
            companyName: o.company.name,
            createdAt: o.createdAt.toISOString(),
          })),
        },
      };
    });
  }
}
