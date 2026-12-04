import { legacyLedgerLive } from '../../common/finance/go-live-switch';
import { Injectable } from '@nestjs/common';
import { CompanyStatus, Prisma } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import {
  BillingCycleExpiredException,
  BillingPlanRequiredException,
  CompanySuspendedException,
  VolumeAllocationExceededException,
} from '../../common/errors/billing-exceptions';

/** Warehouse capacity that may be allocated to client billing plans (10% reserved). */
export const WAREHOUSE_ALLOCATABLE_CAPACITY_RATIO = 0.9;

/** Lifecycle statuses that block operational/billing access (no new cycles or invoices). */
export const BILLING_BLOCKED_STATUSES: CompanyStatus[] = [
  CompanyStatus.restricted,
  CompanyStatus.suspended,
  CompanyStatus.archived,
  CompanyStatus.closed,
  CompanyStatus.offboarding,
  CompanyStatus.purged,
];

@Injectable()
export class BillingVolumeCapacityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Location maxCbm is layout metadata only — not used for billing capacity.
   * Kept for API compatibility; returns 0 so callers do not gate on racks/bins.
   */
  async getTotalWarehouseVolume(): Promise<Prisma.Decimal> {
    return new Prisma.Decimal(0);
  }

  async getTotalWarehouseWeight(): Promise<Prisma.Decimal> {
    const agg = await this.prisma.location.aggregate({
      where: {
        status: 'active',
        type: { in: ['internal', 'fridge', 'quarantine'] },
        maxWeightKg: { not: null },
      },
      _sum: { maxWeightKg: true },
    });
    return agg._sum.maxWeightKg ?? new Prisma.Decimal(0);
  }

  async getAllocatedWeight(excludePlanId?: string): Promise<Prisma.Decimal> {
    const agg = await this.prisma.billingPlan.aggregate({
      where: {
        active: true,
        ...(excludePlanId ? { id: { not: excludePlanId } } : {}),
      },
      _sum: { reservedWeight: true },
    });
    return agg._sum.reservedWeight ?? new Prisma.Decimal(0);
  }

  async assertWeightAllocation(
    requestedWeight: Prisma.Decimal | number,
    excludePlanId?: string,
  ): Promise<void> {
    const total = await this.getTotalWarehouseWeight();
    if (total.lte(0)) return;

    const allocatable = total.mul(WAREHOUSE_ALLOCATABLE_CAPACITY_RATIO);
    const allocated = await this.getAllocatedWeight(excludePlanId);
    const requested = new Prisma.Decimal(requestedWeight);
    const nextTotal = allocated.add(requested);

    if (nextTotal.gt(allocatable)) {
      throw new VolumeAllocationExceededException(
        `Total reserved weight (${nextTotal.toFixed(4)} kg) exceeds the 90% allocatable capacity (${allocatable.toFixed(4)} kg of ${total.toFixed(4)} kg).`,
        {
          totalWarehouseWeightKg: total.toString(),
          allocatableCapacityKg: allocatable.toString(),
          currentlyAllocatedKg: allocated.toString(),
          requestedWeightKg: requested.toString(),
        },
      );
    }
  }

  async getAllocatedVolume(excludePlanId?: string): Promise<Prisma.Decimal> {
    const agg = await this.prisma.billingPlan.aggregate({
      where: {
        active: true,
        ...(excludePlanId ? { id: { not: excludePlanId } } : {}),
      },
      _sum: { reservedVolume: true },
    });
    return agg._sum.reservedVolume ?? new Prisma.Decimal(0);
  }

  /**
   * Storage billing is inventory × product CBM — do not gate reserved volume
   * on warehouse location/rack/bin dimensions.
   */
  async assertVolumeAllocation(
    _requestedVolume: Prisma.Decimal | number,
    _excludePlanId?: string,
  ): Promise<void> {
    // no-op
  }
}

@Injectable()
export class BillingAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Operational access for the client portal banner and create gates.
   * Under Financial Management cutover (`cutover_active`), on-demand billing
   * replaces fixed cycles — do not surface "billing cycle expiring" or block
   * on missing/expired legacy cycles when the financial account is active.
   */
  async getOperationalAccess(companyId: string): Promise<{
    operationalAllowed: boolean;
    accountStatus: 'active' | 'expiring' | 'restricted' | 'no_plan' | 'suspended';
    daysRemaining: number | null;
  }> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { status: true },
    });
    if (!company) {
      return { operationalAllowed: false, accountStatus: 'no_plan', daysRemaining: null };
    }
    // FIN-0215: a suspended company keeps a read-only portal.
    if (company.status === CompanyStatus.suspended) {
      return { operationalAllowed: false, accountStatus: 'suspended', daysRemaining: null };
    }
    if (BILLING_BLOCKED_STATUSES.includes(company.status)) {
      return { operationalAllowed: false, accountStatus: 'restricted', daysRemaining: null };
    }

    // FIN-0069 (D-122): after go-live the gate is one rule, the active plan; the ledger account decides nothing.
    const cutoverPolicy = legacyLedgerLive()
      ? await this.prisma.financialPolicy.findUnique({ where: { key: 'cutover_active' }, select: { value: true } })
      : null;
    if (cutoverPolicy?.value === 'true') {
      const financialAccount = await this.prisma.clientFinancialAccount.findUnique({
        where: { companyId },
        select: { status: true },
      });
      if (financialAccount) {
        if (financialAccount.status === 'active') {
          return { operationalAllowed: true, accountStatus: 'active', daysRemaining: null };
        }
        return { operationalAllowed: false, accountStatus: 'restricted', daysRemaining: null };
      }
      // No financial account row yet — fall through to legacy cycle checks.
    }

    const plan = await this.prisma.billingPlan.findFirst({
      where: { companyId, active: true },
      select: { id: true },
    });
    if (!plan) {
      return { operationalAllowed: false, accountStatus: 'no_plan', daysRemaining: null };
    }

    // FIN-0069 (first part): every client has a plan; the gate is the active plan. Cycles are
    // subscription items (FIN-0082), not an access switch. The cutover branch goes in Milestone 13.
    const now = new Date();
    const cycle = await this.prisma.billingCycle.findFirst({
      where: {
        companyId,
        status: { in: ['active', 'renewed'] },
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      select: { endsAt: true },
    });
    if (!cycle) {
      return { operationalAllowed: true, accountStatus: 'active', daysRemaining: null };
    }

    const daysRemaining = Math.max(
      0,
      Math.ceil((cycle.endsAt.getTime() - now.getTime()) / 86_400_000),
    );
    const accountStatus = daysRemaining <= 7 ? 'expiring' : 'active';

    return { operationalAllowed: true, accountStatus, daysRemaining };
  }

  async assertOperationalBilling(companyId: string): Promise<void> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { status: true },
    });
    if (!company) {
      throw new BillingPlanRequiredException('Company not found.');
    }
    if (company.status === CompanyStatus.suspended) {
      throw new CompanySuspendedException();
    }
    if (BILLING_BLOCKED_STATUSES.includes(company.status)) {
      throw new BillingCycleExpiredException();
    }

    // Under Financial Management cutover, active client accounts are not blocked by legacy cycle expiry
    const cutoverPolicy = await this.prisma.financialPolicy.findUnique({
      where: { key: 'cutover_active' },
      select: { value: true },
    });
    if (cutoverPolicy?.value === 'true') {
      const financialAccount = await this.prisma.clientFinancialAccount.findUnique({
        where: { companyId },
        select: { status: true },
      });
      if (financialAccount && financialAccount.status === 'active') {
        return;
      }
    }

    const plan = await this.prisma.billingPlan.findFirst({
      where: { companyId, active: true },
      select: { id: true },
    });
    if (!plan) {
      throw new BillingPlanRequiredException();
    }
    // FIN-0069 (first part): an active plan is enough; an expired cycle without renewal already
    // restricts the company (status checked above), so the cycle is not checked again here.
  }
}
