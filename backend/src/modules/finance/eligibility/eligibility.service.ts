import { BadRequestException, Injectable } from '@nestjs/common';
import { BillingChargeKind, Prisma } from '@prisma/client';

import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { assertFinanceLevel } from '../../../common/auth/finance-level.guard';
import { CompanyAccessService } from '../../../common/company-access/company-access.service';
import { totalsByCurrency, totalText } from '../../../common/money/currency-totals';
import { canSeeDollars } from '../../../common/money/money-settings';
import { storedCurrency, type OrderCurrency } from '../../../common/money/order-currency';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { withTenantRls } from '../../../common/prisma/tenant-rls';
import {
  CANCELLED_STATUSES,
  EXCLUSION_REASON_TEXT,
  OMS_CANDIDATE_STATUSES,
  OUTBOUND_LEFT_STATUSES,
  inPeriod,
  inboundEligibility,
  omsEligibility,
  outboundEligibility,
  type EligibilityBasis,
  type EligibilityDecision,
  type EligibleKind,
  type ExclusionReason,
  feeRuleMissing,
  feeRuleMissingText,
} from './eligibility-rules';
import { outboundKnownStatusWhere } from '../../outbound/outbound-status-safe';

type Db = Prisma.TransactionClient | PrismaService;

/** The price fixed for the order when it left the warehouse or was received (FIN-0064, D-004). */
export type EligiblePriceSnapshot = {
  snapshotId: string;
  billingPlanId: string | null;
  fulfillmentFee: string;
  codFeePercent: string;
  weightKg: string;
  units: string;
  weightSteps: number;
  unitSteps: number;
  rule: Prisma.JsonValue;
  fixedAt: Date;
};

export type EligibleItemFlag =
  /** No fee snapshot for the order (it left before Milestone 8): the price is never guessed. */
  | 'fee_not_fixed'
  /** The eligibility moment is unknown (legacy row without the timestamp): kept in every period. */
  | 'date_missing'
  /** The order has no recorded "left the warehouse" moment (FIN-0076). */
  | 'left_warehouse_missing'
  /** The snapshot counted a product without weight as 0 kg (D-030 (7)). */
  | 'unmeasured_lines';

export type EligibleItem = {
  kind: EligibleKind;
  /** The source row: inbound_orders.id, outbound_orders.id or oms_orders.id. */
  sourceId: string;
  orderNumber: string;
  companyId: string;
  /** D-171: the currency of the order: its COD and COD fee. Every other fee is in dollars. */
  currency: OrderCurrency;
  basis: EligibilityBasis;
  /** The moment the item became eligible (the period filter uses it). */
  eligibleAt: Date | null;
  /** FIN-0076: the outbound `shipped_at` (outbound and OMS); null for inbound. */
  leftWarehouseAt: Date | null;
  /** OMS: its outbound order (never eligible on its own, Q-21). */
  outboundOrderId: string | null;
  status: string;
  paymentMethod: string | null;
  /** Client shipping fee stored on the order (OMS and outbound), charged for delivered and returned. */
  shippingFee: string | null;
  /** FIN-0080: only a delivered COD order, only with Available COD; null otherwise (FIN-0081). */
  cod: { codRecordId: string; currentAmount: string; currency: string; availableAt: Date | null } | null;
  price: EligiblePriceSnapshot | null;
  flags: EligibleItemFlag[];
};

/** An item whose order has the old code SYP, or whose order and COD disagree: null, never guessed. */
type CollectedItem = Omit<EligibleItem, 'currency'> & { currency: OrderCurrency | null };
const hasCurrency = (i: CollectedItem): i is EligibleItem => i.currency !== null;

export type ExcludedItem = {
  kind: EligibleKind;
  sourceId: string;
  orderNumber: string;
  status: string;
  reason: ExclusionReason;
  reasonText: { en: string; ar: string };
  updatedAt: Date;
};

export type EligibilityPeriod = { from?: Date | null; to?: Date | null };

const KIND_TO_CHARGE: Record<EligibleKind, BillingChargeKind> = {
  inbound: BillingChargeKind.inbound_order,
  outbound: BillingChargeKind.outbound_order,
  oms: BillingChargeKind.oms_order,
};

const EXCLUDED_PREVIEW_LIMIT = 100;

function dec(v: Prisma.Decimal | null | undefined): string | null {
  return v === null || v === undefined ? null : v.toFixed(2);
}

/**
 * Milestone 9: read-only list of what can go on a client's settlement. The settlement draft builder
 * (Milestone 10, FIN-0094) calls `listEligibleItems` inside its own transaction and removes the
 * items already on a settlement line; the admin preview calls `preview`.
 */
@Injectable()
export class EligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  /**
   * Every eligible item of a company whose eligibility moment is in [periodStart, periodEnd).
   * Without a period: every eligible item. Never writes.
   */
  async listEligibleItems(
    companyId: string,
    periodStart?: Date | null,
    periodEnd?: Date | null,
    db: Db = this.prisma,
  ): Promise<EligibleItem[]> {
    return (await this.splitByPrice(companyId, periodStart, periodEnd, db)).items;
  }

  private async collectItems(
    companyId: string,
    periodStart?: Date | null,
    periodEnd?: Date | null,
    db: Db = this.prisma,
  ): Promise<CollectedItem[]> {
    const period = { from: periodStart ?? null, to: periodEnd ?? null };
    const [inbound, outbound, oms] = await Promise.all([
      this.inboundCandidates(db, companyId, period),
      this.outboundCandidates(db, companyId, period),
      this.omsCandidates(db, companyId),
    ]);

    const items: CollectedItem[] = [];
    for (const o of inbound) {
      const d = inboundEligibility(o);
      if (!d.eligible || !inPeriod(d.eligibleAt, period.from, period.to)) continue;
      items.push(this.item('inbound', o, d, { leftWarehouseAt: null, outboundOrderId: null, paymentMethod: null, shippingFee: null, cod: null }));
    }
    for (const o of outbound) {
      const d = outboundEligibility({ status: o.status, shippedAt: o.shippedAt, hasOmsOrder: o.omsOrder !== null });
      if (!d.eligible || !inPeriod(d.eligibleAt, period.from, period.to)) continue;
      items.push(
        this.item('outbound', o, d, {
          leftWarehouseAt: o.shippedAt,
          outboundOrderId: null,
          paymentMethod: o.paymentMethod,
          shippingFee: dec(o.shippingFee),
          cod: null,
        }),
      );
    }
    for (const o of oms) {
      const d = omsEligibility(this.omsFacts(o));
      if (!d.eligible || !inPeriod(d.eligibleAt, period.from, period.to)) continue;
      const cod =
        d.basis === 'oms_delivered_cod_available' && o.codRecord
          ? {
              codRecordId: o.codRecord.id,
              currentAmount: totalText(
                o.codRecord.adjustments.reduce((s, a) => s.add(a.amount), o.codRecord.originalAmount),
                o.codRecord.currency,
              ),
              currency: o.codRecord.currency,
              availableAt: o.codRecord.availableAt,
            }
          : null;
      items.push(
        this.item('oms', o, d, {
          leftWarehouseAt: o.outboundOrder?.shippedAt ?? null,
          outboundOrderId: o.outboundOrderId,
          paymentMethod: o.paymentMethod,
          shippingFee: dec(o.shippingFee),
          cod,
        }),
      );
    }

    await this.attachPrices(db, items);
    return items.sort((a, b) => (a.eligibleAt?.getTime() ?? 0) - (b.eligibleAt?.getTime() ?? 0));
  }

  /**
   * The items that satisfy the order rules, and the ones that are still never eligible: D-111, the fee was fixed
   * without a plan rule; D-171, the currency is not known. Every consumer gets this from here and can show them
   * with the reason.
   */
  async splitByPrice(
    companyId: string,
    periodStart?: Date | null,
    periodEnd?: Date | null,
    db: Db = this.prisma,
  ): Promise<{ items: EligibleItem[]; feeRuleMissing: EligibleItem[]; oldCurrency: CollectedItem[] }> {
    const collected = await this.collectItems(companyId, periodStart, periodEnd, db);
    const all = collected.filter(hasCurrency);
    const missing = new Set(all.filter((i) => i.price && feeRuleMissing(i.price.rule)));
    return {
      items: all.filter((i) => !missing.has(i)),
      feeRuleMissing: [...missing],
      oldCurrency: collected.filter((i) => !hasCurrency(i)),
    };
  }

  /** Admin preview (Finance > Eligible items): eligible items, totals and recent excluded orders. */
  async preview(user: AuthPrincipal, query: { companyId: string; from?: string; to?: string }) {
    assertFinanceLevel(user, 'read');
    if (!query.companyId) throw new BadRequestException('Choose a client. / اختر عميلاً.');
    this.companyAccess.assertCompanyAccess(user, query.companyId);
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
      throw new BadRequestException('Invalid period. / فترة غير صالحة.');
    }
    if (from && to && from.getTime() >= to.getTime()) {
      throw new BadRequestException('The period end must be after its start. / يجب أن تكون نهاية الفترة بعد بدايتها.');
    }

    return withTenantRls(this.prisma, user, async (tx) => {
      const { items, feeRuleMissing: unpriced, oldCurrency } = await this.splitByPrice(query.companyId, from, to, tx);
      const excluded = [
        ...oldCurrency.map((i) => ({
          kind: i.kind,
          sourceId: i.sourceId,
          orderNumber: i.orderNumber,
          status: i.status,
          reason: 'old_currency' as const,
          reasonText: EXCLUSION_REASON_TEXT.old_currency,
          updatedAt: i.eligibleAt ?? new Date(0),
        })),
        ...unpriced.map((i) => ({
          kind: i.kind,
          sourceId: i.sourceId,
          orderNumber: i.orderNumber,
          status: i.status,
          reason: 'fee_rule_missing' as const,
          reasonText: feeRuleMissingText(i.kind),
          updatedAt: i.price!.fixedAt,
        })),
        ...(await this.excludedItems(tx, query.companyId)),
      ];
      const sum = (pick: (i: EligibleItem) => string | null | undefined) =>
        items.reduce((s, i) => s.add(pick(i) ?? '0'), new Prisma.Decimal(0)).toFixed(2);
      // D-182: the dollar fees of a lira order are not in a total either, for anyone but a super admin.
      const dollarFee = (pick: (i: EligibleItem) => string | null | undefined) =>
        sum((i) => (i.currency === 'USD' || canSeeDollars(user) ? pick(i) : null));
      const codByCurrency = totalsByCurrency(items.flatMap((i) => (i.cod ? [{ currency: i.currency, amount: new Prisma.Decimal(i.cod.currentAmount) }] : [])));
      return {
        companyId: query.companyId,
        period: { from, to },
        items,
        totals: {
          count: items.length,
          byKind: {
            inbound: items.filter((i) => i.kind === 'inbound').length,
            outbound: items.filter((i) => i.kind === 'outbound').length,
            oms: items.filter((i) => i.kind === 'oms').length,
          },
          fulfillmentFees: dollarFee((i) => i.price?.fulfillmentFee),
          shippingFees: dollarFee((i) => i.shippingFee),
          /** D-171: for dollars alone; null when there is lira. `codByCurrency` always has every currency. */
          cod: codByCurrency.some((c) => c.currency !== 'USD') ? null : sum((i) => i.cod?.currentAmount),
          codByCurrency,
          withoutPrice: items.filter((i) => i.flags.includes('fee_not_fixed')).length,
        },
        excluded,
      };
    });
  }

  /**
   * Recent orders of the company that are not eligible, with the reason, so staff can check the
   * rules (cancelled, COD not Available, return not received, charged as OMS ...).
   */
  private async excludedItems(db: Db, companyId: string): Promise<ExcludedItem[]> {
    const take = EXCLUDED_PREVIEW_LIMIT;
    const [inbound, outbound, oms] = await Promise.all([
      db.inboundOrder.findMany({
        where: { companyId, status: { not: 'completed' } },
        orderBy: { updatedAt: 'desc' },
        take,
        select: { id: true, orderNumber: true, status: true, completedAt: true, updatedAt: true },
      }),
      db.outboundOrder.findMany({
        where: { companyId, ...(await outboundKnownStatusWhere(db)) },
        orderBy: { updatedAt: 'desc' },
        take,
        select: { id: true, orderNumber: true, status: true, shippedAt: true, updatedAt: true, omsOrder: { select: { id: true } } },
      }),
      db.omsOrder.findMany({
        where: { companyId, status: { notIn: ['draft'] } },
        orderBy: { updatedAt: 'desc' },
        take,
        select: OMS_SELECT,
      }),
    ]);
    const out: ExcludedItem[] = [];
    const push = (kind: EligibleKind, o: { id: string; orderNumber: string; status: string; updatedAt: Date }, d: EligibilityDecision) => {
      if (d.eligible) return;
      out.push({
        kind,
        sourceId: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        reason: d.reason,
        reasonText: EXCLUSION_REASON_TEXT[d.reason],
        updatedAt: o.updatedAt,
      });
    };
    for (const o of inbound) push('inbound', o, inboundEligibility(o));
    for (const o of outbound) {
      push('outbound', o, outboundEligibility({ status: o.status, shippedAt: o.shippedAt, hasOmsOrder: o.omsOrder !== null }));
    }
    for (const o of oms) push('oms', o, omsEligibility(this.omsFacts(o)));
    return out.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, take);
  }

  private inboundCandidates(db: Db, companyId: string, period: EligibilityPeriod) {
    return db.inboundOrder.findMany({
      where: { companyId, status: 'completed', ...periodWhere('completedAt', period) },
      select: { id: true, orderNumber: true, companyId: true, status: true, currency: true, completedAt: true },
    });
  }

  private outboundCandidates(db: Db, companyId: string, period: EligibilityPeriod) {
    return db.outboundOrder.findMany({
      where: {
        companyId,
        status: { in: [...OUTBOUND_LEFT_STATUSES], notIn: [...CANCELLED_STATUSES.outbound] },
        omsOrder: { is: null },
        ...periodWhere('shippedAt', period),
      },
      select: {
        id: true,
        orderNumber: true,
        companyId: true,
        status: true,
        currency: true,
        shippedAt: true,
        paymentMethod: true,
        shippingFee: true,
        omsOrder: { select: { id: true } },
      },
    });
  }

  /** OMS candidates: the period depends on the COD Available moment, so it is applied after the rule. */
  private omsCandidates(db: Db, companyId: string) {
    return db.omsOrder.findMany({
      where: { companyId, status: { in: [...OMS_CANDIDATE_STATUSES] } },
      select: OMS_SELECT,
    });
  }

  private omsFacts(o: OmsRow) {
    return {
      status: o.status,
      paymentMethod: o.paymentMethod,
      deliveredAt: o.deliveredAt,
      returnedAt: o.returnedAt,
      outboundStatus: o.outboundOrder?.status ?? null,
      openCancellation: o.cancellations.length > 0,
      cod: o.codRecord ? { status: o.codRecord.status, availableAt: o.codRecord.availableAt } : null,
    };
  }

  private item(
    kind: EligibleKind,
    o: { id: string; orderNumber: string; companyId: string; status: string; currency: string | null },
    d: Extract<EligibilityDecision, { eligible: true }>,
    rest: Pick<EligibleItem, 'leftWarehouseAt' | 'outboundOrderId' | 'paymentMethod' | 'shippingFee' | 'cod'>,
  ): CollectedItem {
    const flags: EligibleItemFlag[] = [];
    const ofOrder = storedCurrency(o.currency);
    const currency = rest.cod && storedCurrency(rest.cod.currency) !== ofOrder ? null : ofOrder;
    if (!d.eligibleAt) flags.push('date_missing');
    if (kind !== 'inbound' && !rest.leftWarehouseAt) flags.push('left_warehouse_missing');
    return {
      kind,
      sourceId: o.id,
      orderNumber: o.orderNumber,
      companyId: o.companyId,
      currency,
      basis: d.basis,
      eligibleAt: d.eligibleAt,
      status: o.status,
      price: null,
      flags,
      ...rest,
    };
  }

  /** Joins the fee snapshot fixed for each order (one query per kind). */
  private async attachPrices(db: Db, items: CollectedItem[]) {
    for (const kind of ['inbound', 'outbound', 'oms'] as const) {
      const ofKind = items.filter((i) => i.kind === kind);
      if (!ofKind.length) continue;
      const snaps = await db.orderFeeSnapshot.findMany({
        where: { orderKind: KIND_TO_CHARGE[kind], orderId: { in: ofKind.map((i) => i.sourceId) } },
      });
      const byId = new Map(snaps.map((s) => [s.orderId, s]));
      for (const i of ofKind) {
        const s = byId.get(i.sourceId);
        if (!s) {
          i.flags.push('fee_not_fixed');
          continue;
        }
        const unmeasured = Number((s.rule as { unmeasuredLines?: unknown } | null)?.unmeasuredLines ?? 0);
        if (unmeasured > 0) i.flags.push('unmeasured_lines');
        i.price = {
          snapshotId: s.id,
          billingPlanId: s.billingPlanId,
          fulfillmentFee: s.fulfillmentFee.toFixed(2),
          codFeePercent: s.codFeePercent.toFixed(2),
          weightKg: s.weightKg.toFixed(3),
          units: s.units.toString(),
          weightSteps: s.weightSteps,
          unitSteps: s.unitSteps,
          rule: s.rule,
          fixedAt: s.fixedAt,
        };
      }
    }
  }
}

const OMS_SELECT = {
  id: true,
  orderNumber: true,
  companyId: true,
  status: true,
  currency: true,
  paymentMethod: true,
  deliveredAt: true,
  returnedAt: true,
  shippingFee: true,
  outboundOrderId: true,
  updatedAt: true,
  outboundOrder: { select: { status: true, shippedAt: true } },
  cancellations: { where: { revertedAt: null }, select: { id: true }, take: 1 },
  codRecord: {
    select: {
      id: true,
      status: true,
      availableAt: true,
      originalAmount: true,
      currency: true,
      adjustments: { select: { amount: true } },
    },
  },
} satisfies Prisma.OmsOrderSelect;

type OmsRow = Prisma.OmsOrderGetPayload<{ select: typeof OMS_SELECT }>;

/** Rows whose moment is in the period, plus rows without the moment (kept and flagged). */
function periodWhere(field: 'completedAt' | 'shippedAt', period: EligibilityPeriod) {
  if (!period.from && !period.to) return {};
  const range: Prisma.DateTimeNullableFilter = {
    ...(period.from ? { gte: period.from } : {}),
    ...(period.to ? { lt: period.to } : {}),
  };
  return { OR: [{ [field]: range }, { [field]: null }] };
}

