import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { readCompanyIdCatalogFilter } from '../../common/auth/company-read-scope';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { hasFinanceLevel } from '../../common/auth/finance-level.guard';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import type { CarrierCostRow } from '../../common/finance/carrier-cost';
import { settlementsEnabled } from '../../common/finance/go-live-switch';
import { activeNewSypPerUsd, canSeeDollars } from '../../common/money/money-settings';
import { PrismaService } from '../../common/prisma/prisma.service';
import { withTenantRls } from '../../common/prisma/tenant-rls';
import { QUICK_DIRECTED_OUTBOUND_REF_PREFIX } from '../outbound/quick-directed-outbound.constants';
import { SettlementsService } from '../settlements/settlements.service';
import { SILA_SY_CODE } from '../shipping/shipping.constants';
import { listKnownCouriers } from '../shipping/shipping-carrier-resolver';
import {
  ClientStatusRow,
  countByStatus,
  FeeSums,
  LiraFeeLine,
  omsSummary,
  profitSummary,
  StatusRow,
  unpaidByCurrency,
  withLiraFees,
} from './business-dashboard';
import { CarrierOrderRow, carrierPerformance } from './carrier-performance';
import { BusinessDashboardQueryDto } from './dto/business-dashboard-query.dto';

type CarrierOrder = Omit<CarrierOrderRow, 'shipments'> & { currency: string | null; outboundOrderId: string | null };
type UnpaidShipment = CarrierCostRow & { outboundOrder: { currency: string | null } | null };

@Injectable()
export class BusinessDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly settlements: SettlementsService,
  ) {}

  async business(user: AuthPrincipal, query: BusinessDashboardQueryDto) {
    const companyId = readCompanyIdCatalogFilter(this.companyAccess, user, query.companyId);
    // Same UTC day bounds as the list pages the cards open.
    const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : null;
    const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : null;
    const range = (column: string) =>
      Prisma.sql`${from ? Prisma.sql`AND ${Prisma.raw(column)} >= ${from}` : Prisma.empty} ${
        to ? Prisma.sql`AND ${Prisma.raw(column)} <= ${to}` : Prisma.empty
      }`;
    const company = (column: string) =>
      companyId ? Prisma.sql`AND ${Prisma.raw(column)} = ${companyId}::uuid` : Prisma.empty;
    const scope = (alias: string) => Prisma.sql`${company(`${alias}.company_id`)} ${range(`${alias}.created_at`)}`;
    // Money fields exist only for finance readers; everyone else gets no money block at all.
    const money = hasFinanceLevel(user.role, 'read');
    const settlementsOn = settlementsEnabled();
    /** D-184: what stands in dollars behind a SYP order is for super admins; other finance readers get the dollar orders. */
    const allOrders = canSeeDollars(user);

    // Statuses are read as text: the outbound enum in the database has a value Prisma does not know.
    const data = await withTenantRls(this.prisma, user, async (tx) => {
      const oms = await tx.$queryRaw<ClientStatusRow[]>`
        SELECT o.company_id::text AS company_id, c.name, o.status::text AS status, COUNT(*)::bigint AS n
        FROM oms_orders o JOIN companies c ON c.id = o.company_id
        WHERE TRUE ${scope('o')}
        GROUP BY 1, 2, 3`;
      const inbound = await tx.$queryRaw<StatusRow[]>`
        SELECT o.status::text AS status, COUNT(*)::bigint AS n FROM inbound_orders o
        WHERE TRUE ${scope('o')} GROUP BY 1`;
      const outbound = await tx.$queryRaw<StatusRow[]>`
        SELECT o.status::text AS status, COUNT(*)::bigint AS n FROM outbound_orders o
        WHERE (o.client_reference IS NULL OR o.client_reference NOT LIKE ${`${QUICK_DIRECTED_OUTBOUND_REF_PREFIX}%`})
          ${scope('o')}
        GROUP BY 1`;
      const omsReturns = await tx.$queryRaw<StatusRow[]>`
        SELECT o.status::text AS status, COUNT(*)::bigint AS n FROM oms_returns o
        WHERE TRUE ${scope('o')} GROUP BY 1`;
      // Same rows as the warehouse returns list (source=outbound): OMS returns are left out.
      const warehouseReturns = await tx.$queryRaw<StatusRow[]>`
        SELECT r.status::text AS status, COUNT(*)::bigint AS n FROM return_orders r
        WHERE (r.client_reference IS NULL OR r.client_reference NOT LIKE 'oms:%')
          AND NOT EXISTS (SELECT 1 FROM oms_orders m WHERE m.outbound_order_id = r.original_outbound_order_id)
          ${scope('r')}
        GROUP BY 1`;

      const carrierOrders = await tx.$queryRaw<CarrierOrder[]>`
        SELECT o.status::text AS status, o.currency, o.shipping_fee AS "shippingFee", o.outbound_order_id::text AS "outboundOrderId",
               o.shipping_provider_code AS "providerCode", o.shipping_service_id AS "serviceId",
               w.shipping_provider_code AS "outboundProviderCode", w.shipping_service_id AS "outboundServiceId"
        FROM oms_orders o LEFT JOIN outbound_orders w ON w.id = o.outbound_order_id
        WHERE TRUE ${scope('o')}`;
      // Raw so that cost columns are not even read for users without finance access.
      const costColumns = money
        ? Prisma.sql`, s.shipping_cost AS "shippingCost", s.currency, s.manual_cost_amount AS "manualCostAmount",
            s.manual_cost_currency AS "manualCostCurrency", s.cost_fx_rate AS "costFxRate",
            s.cost_fx_rate_date AS "costFxRateDate", s.raw_result_meta AS "rawResultMeta"`
        : Prisma.empty;
      const shipments = await tx.$queryRaw<Array<CarrierOrderRow['shipments'][number] & { outboundOrderId: string }>>`
        SELECT s.outbound_order_id::text AS "outboundOrderId", s.provider_code AS "providerCode",
               s.status::text AS status, s.superseded_at AS "supersededAt" ${costColumns}
        FROM carrier_shipments s JOIN oms_orders o ON o.outbound_order_id = s.outbound_order_id
        WHERE TRUE ${scope('o')}`;
      const providers = await tx.$queryRaw<Array<{ code: string; name: string }>>`
        SELECT code, name FROM shipping_providers`;
      const carriers = { orders: carrierOrders, shipments, providers };

      const statuses = { oms, inbound, outbound, omsReturns, warehouseReturns, carriers };
      if (!money) return { ...statuses, money: null };

      const fees = (where: Prisma.Sql) => tx.$queryRaw<FeeSums[]>`
        SELECT SUM(l.subscription_fee) AS subscription, SUM(l.fulfillment_fee) AS fulfillment,
               SUM(l.shipping_fee) AS shipping, SUM(l.cod_fee) AS cod_fee, SUM(l.carrier_cost) AS carrier_cost,
               COUNT(*) FILTER (WHERE l.line_type::text IN ('oms_order', 'outbound_order')
                 AND l.shipping_fee > 0 AND l.carrier_cost IS NULL)::bigint AS missing_cost
        FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
        WHERE l.removed_at IS NULL AND l.currency <> 'SYP_NEW' ${where} ${company('s.company_id')}`;
      const billed = settlementsOn
        ? await fees(Prisma.sql`AND s.status::text IN ('issued', 'settled') ${range('s.issued_at')}`)
        : [];
      // Drafts have no issue date yet, so every open draft counts whatever the period.
      const drafts = settlementsOn ? await fees(Prisma.sql`AND s.status::text = 'draft'`) : [];
      const lira = settlementsOn
        ? await tx.$queryRaw<LiraFeeLine[]>`
            SELECT s.status::text = 'draft' AS draft, s.new_syp_per_usd AS "newSypPerUsd",
                   l.line_type::text IN ('oms_order', 'outbound_order') AS shipped, l.carrier_cost AS "carrierCost",
                   l.cod_fee AS "codFee", l.shipping_fee AS "shippingFee", l.shipping_fee_usd AS "shippingFeeUsd",
                   l.fulfillment_fee AS "fulfillmentFee", l.fulfillment_fee_usd AS "fulfillmentFeeUsd",
                   l.subscription_fee AS "subscriptionFee", l.subscription_fee_usd AS "subscriptionFeeUsd"
            FROM settlement_lines l JOIN settlements s ON s.id = l.settlement_id
            WHERE l.removed_at IS NULL AND l.currency = 'SYP_NEW' AND s.new_syp_per_usd IS NOT NULL
              AND (s.status::text = 'draft' OR (s.status::text IN ('issued', 'settled') ${range('s.issued_at')}))
              ${company('s.company_id')}`
        : [];
      const unpaid = await tx.carrierShipment.findMany({
        where: {
          costPaidAt: null,
          supersededAt: null,
          status: { not: 'failed' },
          ...(companyId ? { outboundOrder: { companyId } } : {}),
        },
        select: {
          shippingCost: true,
          currency: true,
          manualCostAmount: true,
          manualCostCurrency: true,
          costFxRate: true,
          costFxRateDate: true,
          rawResultMeta: true,
          outboundOrder: { select: { currency: true } },
        },
      });
      return { ...statuses, money: { billed, drafts, lira, unpaid } };
    });

    return {
      period: { from: query.from ?? null, to: query.to ?? null },
      companyId: companyId ?? null,
      ...omsSummary(data.oms),
      inbound: countByStatus(data.inbound),
      outbound: countByStatus(data.outbound),
      omsReturns: countByStatus(data.omsReturns),
      warehouseReturns: countByStatus(data.warehouseReturns),
      carriers: this.carriers(data.carriers, money, allOrders),
      ...(data.money ? { money: await this.money(user, companyId, data.money, allOrders) } : {}),
    };
  }

  private carriers(
    data: {
      orders: CarrierOrder[];
      shipments: Array<CarrierOrderRow['shipments'][number] & { outboundOrderId: string }>;
      providers: Array<{ code: string; name: string }>;
    },
    money: boolean,
    allOrders: boolean,
  ) {
    const byOutbound = new Map<string, CarrierOrderRow['shipments']>();
    for (const s of data.shipments) {
      byOutbound.set(s.outboundOrderId, [...(byOutbound.get(s.outboundOrderId) ?? []), s]);
    }
    const providers = new Map(data.providers.map((p) => [p.code.toUpperCase(), p.name]));
    const couriers = new Map(listKnownCouriers().map((c) => [c.id.toLowerCase(), c.name]));
    const nameOf = (key: string) => {
      const [kind, id] = key.split(':');
      if (kind === 'provider') return providers.get(id) ?? id;
      return `${providers.get(SILA_SY_CODE) ?? 'Sila'} › ${couriers.get(id) ?? id.slice(0, 8)}`;
    };
    const orders = data.orders.map((o) => ({ ...o, shipments: byOutbound.get(o.outboundOrderId ?? '') ?? [] }));
    const dollarOrdersOnly = money && !allOrders && orders.some((o) => o.currency === 'SYP_NEW');
    return { ...carrierPerformance(orders, nameOf, money, (o) => allOrders || o.currency !== 'SYP_NEW'), ...(money ? { dollarOrdersOnly } : {}) };
  }

  private async money(
    user: AuthPrincipal,
    companyId: string | undefined,
    data: { billed: FeeSums[]; drafts: FeeSums[]; lira: LiraFeeLine[]; unpaid: UnpaidShipment[] },
    allOrders: boolean,
  ) {
    const rate = await activeNewSypPerUsd(this.prisma);
    const rateRow = rate ? await this.prisma.shippingFxSettings.findFirst({ select: { updatedAt: true } }) : null;
    const unpaid = allOrders ? data.unpaid : data.unpaid.filter((s) => s.outboundOrder?.currency !== 'SYP_NEW');
    const base = {
      carrierUnpaid: { ...unpaidByCurrency(unpaid), dollarOrdersOnly: unpaid.length < data.unpaid.length },
      exchangeRate: rate ? { newSypPerUsd: rate.toString(), updatedAt: rateRow?.updatedAt.toISOString() ?? null } : null,
    };
    if (!settlementsEnabled()) return { settlementsEnabled: false as const, ...base };
    // Owed figures and COD buckets are the finance dashboard's own: always all outstanding.
    const owed = await this.settlements.dashboard(user, { companyId });
    const summary = (row: FeeSums | undefined, lines: LiraFeeLine[]) => ({
      ...profitSummary(allOrders ? withLiraFees(row, lines) : row),
      dollarOrdersOnly: !allOrders && lines.length > 0,
    });
    const notBilled = summary(data.drafts[0], data.lira.filter((l) => l.draft));
    return {
      settlementsEnabled: true as const,
      ...base,
      owedToClients: owed.emdadOwesClients,
      owedByClients: owed.clientsOweEmdad,
      pendingCod: owed.pendingCod,
      availableCod: owed.availableUnsettledCod,
      codOnOpenSettlements: owed.codOnOpenSettlements,
      profit: summary(data.billed[0], data.lira.filter((l) => !l.draft)),
      notBilled: { fees: notBilled.fees, dollarOrdersOnly: notBilled.dollarOrdersOnly, drafts: owed.drafts },
    };
  }
}
