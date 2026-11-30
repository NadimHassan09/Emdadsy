import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { ratesEffectiveAt, REVISION_RATE_FIELDS } from './billing-plan-rates';

type Db = PrismaService | Prisma.TransactionClient;

export type PlanRates = {
  billingPlanId: string;
  effectiveFrom: Date;
  omsOrderFee: string;
  codFeePercent: string;
  inboundOrderFee: string;
  outboundOrderFee: string;
  fixedSubscriptionFee: string;
};

type PlanRateRow = {
  id: string;
  companyId: string;
  createdAt: Date;
  omsOrderFee: Prisma.Decimal;
  codFeePercent: Prisma.Decimal;
  inboundOrderFee: Prisma.Decimal;
  outboundOrderFee: Prisma.Decimal;
  fixedSubscriptionFee: Prisma.Decimal;
};

/** Rate history per company: an order is charged with the rates in force when it was created. */
@Injectable()
export class BillingPlanRatesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Rates in force for the company at `at`. Falls back to the active plan when no history exists. */
  async ratesAt(companyId: string, at: Date, db: Db = this.prisma): Promise<PlanRates> {
    const revisions = await db.billingPlanRateRevision.findMany({ where: { companyId } });
    const found = ratesEffectiveAt(revisions, at);
    if (found) return toRates(found.billingPlanId, found.effectiveFrom, found);
    const plan = await db.billingPlan.findFirst({
      where: { companyId },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
    });
    if (!plan) throw new NotFoundException('This client has no billing plan.');
    return toRates(plan.id, plan.createdAt, plan);
  }

  /** Records the plan's current rates, effective from `effectiveFrom`. */
  async recordRevision(db: Db, plan: PlanRateRow, effectiveFrom: Date, changedByUserId: string | null) {
    await db.billingPlanRateRevision.create({
      data: {
        companyId: plan.companyId,
        billingPlanId: plan.id,
        effectiveFrom,
        omsOrderFee: plan.omsOrderFee,
        codFeePercent: plan.codFeePercent,
        inboundOrderFee: plan.inboundOrderFee,
        outboundOrderFee: plan.outboundOrderFee,
        fixedSubscriptionFee: plan.fixedSubscriptionFee,
        changedByUserId,
      },
    });
  }

  /**
   * After a plan update: when a rate changed, the new rates apply from now.
   * A plan without history first gets its previous rates as the starting revision, so older orders keep them.
   */
  async recordChange(db: Db, previous: PlanRateRow, updated: PlanRateRow, changedByUserId: string | null) {
    const changed = REVISION_RATE_FIELDS.some((field) => !new Prisma.Decimal(previous[field]).eq(updated[field]));
    if (!changed) return false;
    const existing = await db.billingPlanRateRevision.count({ where: { billingPlanId: previous.id } });
    if (existing === 0) await this.recordRevision(db, previous, previous.createdAt, null);
    await this.recordRevision(db, updated, new Date(), changedByUserId);
    return true;
  }
}

function toRates(
  billingPlanId: string,
  effectiveFrom: Date,
  row: Pick<PlanRateRow, (typeof REVISION_RATE_FIELDS)[number]>,
): PlanRates {
  return {
    billingPlanId,
    effectiveFrom,
    omsOrderFee: new Prisma.Decimal(row.omsOrderFee).toFixed(2),
    codFeePercent: new Prisma.Decimal(row.codFeePercent).toFixed(2),
    // Stored with 4 decimals; kept exact here and rounded per order when charged.
    inboundOrderFee: new Prisma.Decimal(row.inboundOrderFee).toString(),
    outboundOrderFee: new Prisma.Decimal(row.outboundOrderFee).toString(),
    fixedSubscriptionFee: new Prisma.Decimal(row.fixedSubscriptionFee).toFixed(2),
  };
}
