import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { currentOrderCurrency } from '../../common/money/money-settings';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InvalidStateException } from '../../common/errors/domain-exceptions';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BillingAuditService, BILLING_AUDIT_ACTIONS } from './billing-audit.service';
import {
  buildRateSnapshotFromPlan,
} from './billing-rate-snapshot.util';

const PLAN_RATE_SELECT = {
  id: true,
  active: true,
  cycleLengthDays: true,
  fixedSubscriptionFee: true,
  inboundOrderFee: true,
  outboundOrderFee: true,
  outboundBaseFee: true,
  outboundIncludedItems: true,
  outboundAdditionalItemFee: true,
  packagingFee: true,
  qualityCheckFee: true,
  excessVolumeFeePerDay: true,
  excessWeightFeePerDay: true,
  reservedVolume: true,
  reservedWeight: true,
} satisfies Prisma.BillingPlanSelect;

const CYCLE_SELECT = {
  id: true,
  companyId: true,
  billingPlanId: true,
  startsAt: true,
  endsAt: true,
  status: true,
  rateSnapshot: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BillingCycleSelect;

@Injectable()
export class BillingCyclesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccess: CompanyAccessService,
    private readonly billingAudit: BillingAuditService,
  ) {}

  list(user: AuthPrincipal, companyId?: string) {
    const where: Prisma.BillingCycleWhereInput = {};
    if (companyId) {
      this.companyAccess.assertCompanyAccess(user, companyId);
      where.companyId = companyId;
    } else if (user.tenantScope === 'restricted') {
      where.companyId = { in: user.authorizedCompanyIds };
    }
    return this.prisma.billingCycle.findMany({
      where,
      orderBy: { startsAt: 'desc' },
      select: CYCLE_SELECT,
    });
  }

  async findById(user: AuthPrincipal, id: string) {
    const cycle = await this.prisma.billingCycle.findUnique({
      where: { id },
      select: CYCLE_SELECT,
    });
    if (!cycle) throw new NotFoundException('Billing cycle not found.');
    this.companyAccess.assertCompanyAccess(user, cycle.companyId);
    return cycle;
  }

  /**
   * Mark the current cycle for renewal. Does not create the next cycle immediately;
   * {@link BillingCycleProcessorService} creates it when the current cycle expires.
   */
  async renew(user: AuthPrincipal, cycleId: string) {
    const cycle = await this.findById(user, cycleId);
    if (cycle.status !== 'active') {
      throw new InvalidStateException(
        'Only an active billing cycle can be marked for renewal.',
      );
    }
    const now = new Date();
    if (cycle.endsAt <= now) {
      throw new BadRequestException('This billing cycle has already ended.');
    }

    const updated = await this.prisma.billingCycle.update({
      where: { id: cycleId },
      data: { status: 'renewed' },
      select: CYCLE_SELECT,
    });

    void this.billingAudit.fromUser(user, {
      action: BILLING_AUDIT_ACTIONS.PLAN_RENEWED,
      resourceType: 'billing_cycle',
      resourceId: cycleId,
      companyId: cycle.companyId,
      previousState: { status: cycle.status },
      newState: { status: 'renewed' },
    });

    return updated;
  }

  /** Active/renewed cycles ending soonest — for dashboard widget. */
  async listExpiringSoon(user: AuthPrincipal, limit = 5) {
    const now = new Date();
    const where: Prisma.BillingCycleWhereInput = {
      status: { in: ['active', 'renewed'] },
      endsAt: { gt: now },
    };
    if (user.tenantScope === 'restricted') {
      where.companyId = { in: user.authorizedCompanyIds };
    }

    const cycles = await this.prisma.billingCycle.findMany({
      where,
      orderBy: { endsAt: 'asc' },
      take: Math.min(Math.max(limit, 1), 20),
      select: {
        ...CYCLE_SELECT,
        company: { select: { id: true, name: true } },
      },
    });

    return cycles.map((cycle) => ({
      ...cycle,
      daysRemaining: Math.max(
        0,
        Math.ceil((cycle.endsAt.getTime() - now.getTime()) / 86_400_000),
      ),
    }));
  }

  /** Called by the expiry processor — not exposed via HTTP. */
  async createNextCycleFromPlan(
    tx: Prisma.TransactionClient,
    expiredCycle: {
      companyId: string;
      billingPlanId: string;
      endsAt: Date;
    },
  ) {
    const plan = await tx.billingPlan.findUnique({
      where: { id: expiredCycle.billingPlanId },
      select: PLAN_RATE_SELECT,
    });
    if (!plan?.active) return null;

    const startsAt = expiredCycle.endsAt;
    // FIN-0082: a period gets one cycle, never two (a repeated or concurrent run returns it).
    const already = await tx.billingCycle.findFirst({
      where: { companyId: expiredCycle.companyId, billingPlanId: plan.id, startsAt },
      select: CYCLE_SELECT,
    });
    if (already) return already;
    const endsAt = new Date(startsAt);
    endsAt.setUTCDate(endsAt.getUTCDate() + plan.cycleLengthDays);

    return tx.billingCycle.create({
      data: {
        companyId: expiredCycle.companyId,
        billingPlanId: plan.id,
        // D-178: the currency of the moment it starts, not that of the cycle before it.
        currency: await currentOrderCurrency(tx),
        startsAt,
        endsAt,
        status: 'active',
        rateSnapshot: buildRateSnapshotFromPlan(plan),
      },
      select: CYCLE_SELECT,
    });
  }
}
