import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CompanyStatus } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { CronLeaderService } from '../../common/cron/cron-leader.service';
import { BillingCyclesService } from './billing-cycles.service';
import { BillingInvoiceCalculationService } from './billing-invoice-calculation.service';
import { BillingAuditService, BILLING_AUDIT_ACTIONS } from './billing-audit.service';
import { BillingNotificationsService } from './billing-notifications.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * Processes billing cycle expiry, account restriction, and deferred renewals.
 */
@Injectable()
export class BillingCycleProcessorService {
  private readonly log = new Logger(BillingCycleProcessorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingCycles: BillingCyclesService,
    private readonly invoiceCalc: BillingInvoiceCalculationService,
    private readonly billingNotifications: BillingNotificationsService,
    private readonly billingAudit: BillingAuditService,
    private readonly cronLeader: CronLeaderService,
    private readonly realtime: RealtimeService,
  ) {}

  @Cron('*/15 * * * *')
  async tick() {
    await this.cronLeader.runExclusive('billing-cycle-processor', 960, () => this.runTick());
  }

  private async runTick() {
    try {
      const n = await this.processExpiredCycles();
      if (n > 0) {
        this.log.log(`Processed ${n} expired billing cycle(s).`);
      }
    } catch (err) {
      this.log.error('Billing cycle processor tick failed', err);
    }
  }

  /** `companyId` limits a run to one company (the finance database suite uses it). */
  async processExpiredCycles(opts: { companyId?: string } = {}): Promise<number> {
    const cutoverPolicy = await this.prisma.financialPolicy.findUnique({
      where: { key: 'cutover_active' },
      select: { value: true },
    });
    if (cutoverPolicy?.value === 'true') {
      this.log.log('Financial Management cutover active: skipping legacy billing cycle auto-restriction and invoice generation.');
      return 0;
    }

    const now = new Date();
    const due = await this.prisma.billingCycle.findMany({
      where: {
        status: { in: ['active', 'renewed'] },
        endsAt: { lte: now },
        ...(opts.companyId ? { companyId: opts.companyId } : {}),
      },
      select: {
        id: true,
        companyId: true,
        billingPlanId: true,
        endsAt: true,
        status: true,
      },
    });

    for (const cycle of due) {
      let renewedCompanyId: string | null = null;
      let nextCycleId: string | null = null;
      const company = await this.prisma.company.findUnique({
        where: { id: cycle.companyId },
        select: { name: true, status: true },
      });
      const companyName = company?.name ?? cycle.companyId;
      // Archived / closed / purged customers must not generate new invoices or renew.
      const billingLockedStatuses: CompanyStatus[] = [
        CompanyStatus.archived,
        CompanyStatus.purged,
        CompanyStatus.closed,
        CompanyStatus.offboarding,
      ];
      const billingLocked = !!company && billingLockedStatuses.includes(company.status);

      if (billingLocked) {
        await this.prisma.billingCycle.update({
          where: { id: cycle.id },
          data: { status: 'expired' },
        });
        this.log.log(
          `Skipped billing renewal/invoicing for ${company!.status} company ${cycle.companyId}.`,
        );
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        await this.invoiceCalc.finalizeCycleInvoice(tx, cycle.id);

        await tx.billingCycle.update({
          where: { id: cycle.id },
          data: { status: 'expired' },
        });

        const plan = await tx.billingPlan.findUnique({
          where: { id: cycle.billingPlanId },
          select: { active: true, autoRenew: true },
        });
        const shouldAutoRenew =
          !!plan?.active && (cycle.status === 'renewed' || plan.autoRenew === true);

        if (shouldAutoRenew) {
          const next = await this.billingCycles.createNextCycleFromPlan(tx, cycle);
          if (next) {
            // FIN-0083 (Q-39): the subscription keeps accruing while the company is suspended,
            // but a renewal only lifts the billing restriction, never a suspension.
            await tx.company.updateMany({
              where: { id: cycle.companyId, status: { in: [CompanyStatus.active, CompanyStatus.restricted] } },
              data: { status: CompanyStatus.active },
            });
            renewedCompanyId = cycle.companyId;
            nextCycleId = next.id;
            this.log.log(
              `Renewed billing cycle for company ${cycle.companyId}: ${next.id}`,
            );
            return;
          }
        }

        // FIN-0083: a suspended (or paused) company keeps its status; only an active one is restricted.
        await tx.company.updateMany({
          where: { id: cycle.companyId, status: CompanyStatus.active },
          data: { status: CompanyStatus.restricted },
        });
        this.log.warn(
          `Restricted company ${cycle.companyId} — billing cycle ${cycle.id} expired without renewal.`,
        );
      });

      const issuedInvoice = await this.prisma.invoice.findFirst({
        where: { billingCycleId: cycle.id, status: 'unpaid' },
        orderBy: { issuedAt: 'desc' },
        select: { id: true, invoiceNumber: true },
      });
      if (issuedInvoice) {
        void this.billingAudit.system({
          action: BILLING_AUDIT_ACTIONS.INVOICE_GENERATED,
          resourceType: 'invoice',
          resourceId: issuedInvoice.id,
          companyId: cycle.companyId,
          newState: { invoiceNumber: issuedInvoice.invoiceNumber, billingCycleId: cycle.id },
        });
        void this.billingNotifications.notifyInvoiceGenerated({
          companyId: cycle.companyId,
          companyName,
          invoiceId: issuedInvoice.id,
          invoiceNumber: issuedInvoice.invoiceNumber,
          billingCycleId: cycle.id,
        });
        this.realtime.emitInvoiceUpdated(cycle.companyId, {
          invoiceId: issuedInvoice.id,
          companyId: cycle.companyId,
          status: 'unpaid',
          invoiceNumber: issuedInvoice.invoiceNumber,
          action: 'invoice_issued',
        });
      }

      if (renewedCompanyId && nextCycleId) {
        void this.billingNotifications.notifyAccountRenewed({
          companyId: cycle.companyId,
          companyName,
          previousCycleId: cycle.id,
          nextCycleId,
        });
        void this.invoiceCalc.recalculateForCompany(renewedCompanyId, 'cycle_started');
        this.realtime.emitBillingRestrictionChanged(cycle.companyId, {
          companyId: cycle.companyId,
          restricted: false,
          status: 'active',
        });
        this.realtime.emitCompanyLifecycleChanged(cycle.companyId, {
          companyId: cycle.companyId,
          status: 'active',
          action: 'billing_renewed',
        });
      } else {
        void this.billingAudit.system({
          action: BILLING_AUDIT_ACTIONS.PLAN_SUSPENDED,
          resourceType: 'billing_cycle',
          resourceId: cycle.id,
          companyId: cycle.companyId,
          newState: { companyStatus: 'restricted' },
        });
        void this.billingNotifications.notifyAccountSuspended({
          companyId: cycle.companyId,
          companyName,
          cycleId: cycle.id,
        });
        this.realtime.emitBillingRestrictionChanged(cycle.companyId, {
          companyId: cycle.companyId,
          restricted: true,
          status: 'restricted',
        });
        this.realtime.emitCompanyLifecycleChanged(cycle.companyId, {
          companyId: cycle.companyId,
          status: 'restricted',
          action: 'billing_restricted',
        });
      }
    }

    return due.length;
  }
}
