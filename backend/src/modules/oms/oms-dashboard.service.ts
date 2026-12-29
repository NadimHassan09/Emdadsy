import { Injectable } from '@nestjs/common';
import { CodRecordStatus, OmsOrderStatus, Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { shownOrderAmount } from '../../common/finance/order-payment';
import { compareCurrency, totalText } from '../../common/money/currency-totals';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { openCodTotals } from '../cod/cod-open-totals';
import {
  buildOmsOrderDateWhere,
  type OmsOrderDateMode,
} from './oms-order-status-filter.util';

/** Commercial in-fulfillment — warehouse prep / ready (not yet shipped commercially). */
const PENDING_FULFILLMENT: OmsOrderStatus[] = [
  OmsOrderStatus.pending,
  OmsOrderStatus.approved,
  OmsOrderStatus.confirmed,
  OmsOrderStatus.processing,
  OmsOrderStatus.allocated,
  OmsOrderStatus.picking,
  OmsOrderStatus.packing,
  OmsOrderStatus.ready_to_ship,
];

/** Awaiting client confirm or admin approval (matches OMS Orders Waiting bucket). */
const AWAITING_APPROVAL: OmsOrderStatus[] = [
  OmsOrderStatus.draft,
  OmsOrderStatus.waiting_for_confirmation,
  OmsOrderStatus.confirmed_waiting_for_admin_approval,
  OmsOrderStatus.pending_approval,
];

/** Return statuses (matches Order summary Returns bucket). */
const RETURN_STATUSES: OmsOrderStatus[] = [
  OmsOrderStatus.returned,
  OmsOrderStatus.return_pending_receipt,
];

/** UTC start of calendar day — aligns with YYYY-MM-DD query filters on /oms/orders. */
function startOfUtcDay(d = new Date()): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class OmsDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  async summary(user: AuthPrincipal, companyId?: string) {
    const companyFilter = readCompanyIdCatalogFilter(
      this.companyAccess,
      user,
      companyId,
    );

    return withTenantRls(this.prisma, user, async (tx) => {
      const todayStart = startOfUtcDay();
      const yesterdayStart = startOfUtcDay(new Date(todayStart.getTime() - 24 * 60 * 60 * 1000));
      const weekStart = startOfUtcDay(new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000));

      const whereBase: Prisma.OmsOrderWhereInput = {
        ...(companyFilter ? { companyId: companyFilter } : {}),
      };
      const codWhereBase: Prisma.CodRecordWhereInput = {
        ...(companyFilter ? { companyId: companyFilter } : {}),
      };

      const [
        totalOrders,
        ordersToday,
        ordersYesterday,
        pendingApproval,
        pendingApprovalYesterday,
        pendingFulfillment,
        pendingFulfillmentYesterday,
        deliveredToday,
        deliveredYesterday,
        returns,
        returnsYesterday,
        cod,
        revenueToday,
        revenueYesterday,
        byStatus,
        byChannel,
        recentOrders,
        weekOrders,
        liveEvents,
      ] = await Promise.all([
        tx.omsOrder.count({ where: whereBase }),
        tx.omsOrder.count({
          where: { ...whereBase, createdAt: { gte: todayStart } },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            createdAt: { gte: yesterdayStart, lt: todayStart },
          },
        }),
        tx.omsOrder.count({
          where: { ...whereBase, status: { in: AWAITING_APPROVAL } },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            status: { in: AWAITING_APPROVAL },
            createdAt: { lt: todayStart },
          },
        }),
        tx.omsOrder.count({
          where: { ...whereBase, status: { in: PENDING_FULFILLMENT } },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            status: { in: PENDING_FULFILLMENT },
            updatedAt: { lt: todayStart },
          },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            status: {
              in: [OmsOrderStatus.delivered, OmsOrderStatus.completed],
            },
            deliveredAt: { gte: todayStart },
          },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            status: {
              in: [OmsOrderStatus.delivered, OmsOrderStatus.completed],
            },
            deliveredAt: { gte: yesterdayStart, lt: todayStart },
          },
        }),
        tx.omsOrder.count({
          where: { ...whereBase, status: { in: RETURN_STATUSES } },
        }),
        tx.omsOrder.count({
          where: {
            ...whereBase,
            status: { in: RETURN_STATUSES },
            updatedAt: { gte: yesterdayStart, lt: todayStart },
          },
        }),
        // FIN-0051 / D-001 + M1-08: CodRecord (+ adjustments) is the single source of truth for COD totals.
        openCodTotals(tx, codWhereBase),
        tx.omsOrder.groupBy({
          by: ['currency'],
          where: { ...whereBase, createdAt: { gte: todayStart } },
          _sum: { subtotal: true },
        }),
        tx.omsOrder.groupBy({
          by: ['currency'],
          where: {
            ...whereBase,
            createdAt: { gte: yesterdayStart, lt: todayStart },
          },
          _sum: { subtotal: true },
        }),
        tx.omsOrder.groupBy({
          by: ['status'],
          where: whereBase,
          _count: { id: true },
        }),
        tx.omsOrder.groupBy({
          by: ['storeChannel'],
          where: whereBase,
          _count: { id: true },
        }),
        tx.omsOrder.findMany({
          where: whereBase,
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderNumber: true,
            status: true,
            recipientName: true,
            storeChannel: true,
            paymentMethod: true,
            codAmount: true,
            subtotal: true,
            currency: true,
            createdAt: true,
            company: { select: { id: true, name: true } },
          },
        }),
        tx.omsOrder.findMany({
          where: { ...whereBase, createdAt: { gte: weekStart } },
          select: {
            createdAt: true,
            currency: true,
            subtotal: true,
            codAmount: true,
            codStatus: true,
          },
        }),
        tx.omsOrderEvent.findMany({
          where: companyFilter ? { companyId: companyFilter } : {},
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            eventType: true,
            createdAt: true,
            payload: true,
            createdBy: true,
            creator: { select: { id: true, fullName: true } },
            omsOrder: { select: { id: true, orderNumber: true, currency: true } },
          },
        }),
      ]);

      const pendingSet = new Set<OmsOrderStatus>(PENDING_FULFILLMENT);
      const pending = byStatus
        .filter((r) => pendingSet.has(r.status))
        .reduce((s, r) => s + r._count.id, 0);

      const outForDelivery = byStatus
        .filter((r) =>
          (
            [
              OmsOrderStatus.out_for_delivery,
              OmsOrderStatus.shipped,
              // M1-01 (D-127): legacy failed_delivery rows count as Out for delivery.
              OmsOrderStatus.failed_delivery,
            ] as OmsOrderStatus[]
          ).includes(r.status),
        )
        .reduce((s, r) => s + r._count.id, 0);

      const cancelled =
        (byStatus.find((r) => r.status === OmsOrderStatus.cancelled)?._count.id ??
          0) +
        (byStatus.find((r) => r.status === OmsOrderStatus.rejected)?._count.id ??
          0);

      // D-184: every amount stays in its currency; an order without one is in dollars.
      type DayMoney = { revenue: number; codPending: number; codCollected: number };
      const zero = (): DayMoney => ({ revenue: 0, codPending: 0, codCollected: 0 });
      const perDay = new Map<string, { orders: number; money: Map<string, DayMoney> }>();
      for (let i = 6; i >= 0; i--) {
        const d = startOfUtcDay(new Date(todayStart.getTime() - i * 24 * 60 * 60 * 1000));
        perDay.set(dayKey(d), { orders: 0, money: new Map() });
      }
      for (const row of weekOrders) {
        const bucket = perDay.get(dayKey(startOfUtcDay(row.createdAt)));
        if (!bucket) continue;
        bucket.orders += 1;
        const currency = row.currency ?? 'USD';
        const sums = bucket.money.get(currency) ?? zero();
        sums.revenue += Number(row.subtotal ?? 0);
        if (row.codStatus === 'pending') sums.codPending += Number(row.codAmount ?? 0);
        if (row.codStatus === 'collected') sums.codCollected += Number(row.codAmount ?? 0);
        bucket.money.set(currency, sums);
      }
      const weekCurrencies = [...new Set([...perDay.values()].flatMap((d) => [...d.money.keys()]))].sort(compareCurrency);
      const dayMoney = (v: DayMoney) => ({
        revenue: String(v.revenue),
        codPending: String(v.codPending),
        codCollected: String(v.codCollected),
      });

      const pctChange = (today: number, yesterday: number): number | null => {
        if (yesterday === 0) return today === 0 ? 0 : null;
        return Math.round(((today - yesterday) / yesterday) * 100);
      };

      const salesOf = (rows: typeof revenueToday, currency: string) =>
        rows
          .filter((r) => (r.currency ?? 'USD') === currency)
          .reduce((sum, r) => sum.plus(r._sum?.subtotal ?? 0), new Prisma.Decimal(0));
      const salesTrend = (currency: string) =>
        pctChange(Number(salesOf(revenueToday, currency)), Number(salesOf(revenueYesterday, currency)));
      const currencies = [
        ...new Set([...cod.currencies, ...revenueToday.map((r) => r.currency ?? 'USD')]),
      ].sort(compareCurrency);

      return {
        totalOrders,
        ordersToday,
        pendingOrders: pendingApproval,
        pendingApproval,
        pendingFulfillment: pending,
        pending,
        approved: pending,
        allocatedOrders: pending,
        picking: 0,
        packing: 0,
        outForDelivery,
        deliveredToday,
        cancelled,
        returns,
        codPending: cod.count(CodRecordStatus.pending),
        codCollected: cod.count(CodRecordStatus.available),
        codSettled: cod.count(CodRecordStatus.settled),
        // Dollars only; every currency on its own is in `byCurrency`.
        codPendingAmount: cod.of('USD').pending.toFixed(2),
        codCollectedAmount: cod.of('USD').available.toFixed(2),
        todaysRevenue: salesOf(revenueToday, 'USD').toString(),
        byCurrency: currencies.map((currency) => ({
          currency,
          codPendingAmount: totalText(cod.of(currency).pending, currency),
          codCollectedAmount: totalText(cod.of(currency).available, currency),
          todaysRevenue: totalText(salesOf(revenueToday, currency), currency),
          revenueTrend: salesTrend(currency),
        })),
        trends: {
          ordersToday: pctChange(ordersToday, ordersYesterday),
          pendingApproval: pctChange(pendingApproval, pendingApprovalYesterday),
          pendingFulfillment: pctChange(
            pendingFulfillment,
            pendingFulfillmentYesterday,
          ),
          deliveredToday: pctChange(deliveredToday, deliveredYesterday),
          returns: pctChange(returns, returnsYesterday),
          todaysRevenue: salesTrend('USD'),
        },
        ordersByStatus: byStatus.map((r) => ({
          status: r.status,
          count: r._count.id,
        })),
        ordersByChannel: byChannel.map((r) => ({
          channel: r.storeChannel ?? '—',
          count: r._count.id,
        })),
        ordersPerDay: Array.from(perDay.entries()).map(([day, v]) => ({
          day,
          count: v.orders,
          ...dayMoney(v.money.get('USD') ?? zero()),
          byCurrency: weekCurrencies.map((currency) => ({ currency, ...dayMoney(v.money.get(currency) ?? zero()) })),
        })),
        liveActivity: liveEvents.map((ev) => ({
          id: ev.id,
          eventType: ev.eventType,
          createdAt: ev.createdAt,
          orderId: ev.omsOrder?.id ?? null,
          orderNumber: ev.omsOrder?.orderNumber ?? null,
          orderCurrency: ev.omsOrder?.currency ?? null,
          actorName: ev.createdBy == null ? 'Carrier webhook' : (ev.creator?.fullName ?? null),
          payload: ev.payload,
        })),
        recentOrders: recentOrders.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          status: o.status,
          recipientName: o.recipientName,
          storeChannel: o.storeChannel,
          paymentMethod: o.paymentMethod,
          codAmount: o.codAmount?.toString() ?? null,
          subtotal: shownOrderAmount(o.paymentMethod, o.subtotal)?.toString() ?? null,
          currency: o.currency,
          createdAt: o.createdAt,
          companyName: o.company?.name ?? null,
        })),
        alerts: [
          ...(pendingApproval > 0
            ? [
                {
                  kind: 'pending_approval' as const,
                  message: `${pendingApproval} order${pendingApproval === 1 ? '' : 's'} pending approval`,
                  count: pendingApproval,
                },
              ]
            : []),
          ...(returns > 0
            ? [
                {
                  kind: 'returns' as const,
                  message: `${returns} return${returns === 1 ? '' : 's'} on file`,
                  count: returns,
                },
              ]
            : []),
        ],
      };
    });
  }

  /**
   * Filtered status counts for the Order summary card (date range + dateMode + optional company).
   * Uses the exact same date filter as GET /oms/orders and GET /oms/orders/nav-counts (M1-08).
   */
  async orderSummary(
    user: AuthPrincipal,
    query: {
      createdFrom?: string;
      createdTo?: string;
      dateFrom?: string;
      dateTo?: string;
      dateMode?: OmsOrderDateMode;
      companyId?: string;
    },
  ) {
    const companyFilter = readCompanyIdCatalogFilter(
      this.companyAccess,
      user,
      query.companyId,
    );

    const dateMode: OmsOrderDateMode = query.dateMode ?? 'created';
    const fromStr = query.dateFrom ?? query.createdFrom;
    const toStr = query.dateTo ?? query.createdTo;

    const fromDate = fromStr ? new Date(`${fromStr}T00:00:00.000Z`) : undefined;
    const toDate = toStr ? new Date(`${toStr}T23:59:59.999Z`) : undefined;

    const dateWhere = buildOmsOrderDateWhere(dateMode, fromDate, toDate);

    const where: Prisma.OmsOrderWhereInput = {
      ...(companyFilter ? { companyId: companyFilter } : {}),
      ...(dateWhere ?? {}),
    };

    return withTenantRls(this.prisma, user, async (tx) => {
      const grouped = await tx.omsOrder.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      });

      const byStatus: Record<string, number> = {};
      let total = 0;
      for (const row of grouped) {
        const n = row._count._all;
        byStatus[row.status] = n;
        total += n;
      }

      return {
        dateMode,
        total,
        byStatus,
        ordersByStatus: grouped.map((r) => ({
          status: r.status,
          count: r._count._all,
        })),
      };
    });
  }
}
