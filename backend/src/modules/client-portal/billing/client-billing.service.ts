import { ForbiddenException, Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { BillingAccessService } from '../../billing/billing-access.service';
import { BillingCyclesService } from '../../billing/billing-cycles.service';
import { BillingInvoicesService } from '../../billing/billing-invoices.service';
import { BillingPlansService } from '../../billing/billing-plans.service';
import { ExcelExportColumn } from '../../../common/utils/excel-export.util';
import {
  buildTabularExport,
  type TabularExportFormat,
} from '../../../common/utils/tabular-export.util';

const MS_PER_DAY = 86_400_000;

export type ClientAccountStatus = 'active' | 'expiring' | 'restricted';

type BillingCycleRow = Awaited<ReturnType<BillingCyclesService['list']>>[number];

function pickCurrentCycle(cycles: BillingCycleRow[], asOf = new Date()): BillingCycleRow | null {
  const current = cycles.filter(
    (c) =>
      (c.status === 'active' || c.status === 'renewed') &&
      c.startsAt <= asOf &&
      c.endsAt > asOf,
  );
  if (!current.length) return null;
  return current.sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0]!;
}

function daysRemainingFromEnd(endsAt: Date, asOf = new Date()): number {
  return Math.ceil((endsAt.getTime() - asOf.getTime()) / MS_PER_DAY);
}

function deriveAccountStatus(
  companyStatus: string,
  currentCycle: BillingCycleRow | null,
): ClientAccountStatus {
  if (companyStatus === 'restricted') return 'restricted';
  if (currentCycle) {
    const days = daysRemainingFromEnd(currentCycle.endsAt);
    if (days <= 7) return 'expiring';
  }
  return 'active';
}

@Injectable()
export class ClientBillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: BillingPlansService,
    private readonly cycles: BillingCyclesService,
    private readonly invoices: BillingInvoicesService,
    private readonly access: BillingAccessService,
  ) {}

  /**
   * The signed-in client's own plan: the rates it is charged. Always its own company only.
   * Null when the client has no plan (operations are blocked until one is assigned).
   */
  async getMyPlan(client: ClientPrincipal) {
    const plan = await this.prisma.billingPlan.findFirst({
      where: { companyId: client.companyId },
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      select: {
        active: true,
        cycleLengthDays: true,
        fixedSubscriptionFee: true,
        omsOrderFee: true,
        codFeePercent: true,
        inboundOrderFee: true,
        outboundOrderFee: true,
        updatedAt: true,
      },
    });
    if (!plan) return null;
    return {
      active: plan.active,
      currency: 'USD',
      cycleLengthDays: plan.cycleLengthDays,
      fixedSubscriptionFee: plan.fixedSubscriptionFee.toFixed(2),
      omsOrderFee: plan.omsOrderFee.toFixed(2),
      codFeePercent: plan.codFeePercent.toFixed(2),
      inboundOrderFee: plan.inboundOrderFee.toFixed(2),
      outboundOrderFee: plan.outboundOrderFee.toFixed(2),
      updatedAt: plan.updatedAt,
    };
  }

  getAccess(client: ClientPrincipal) {
    return this.access.getOperationalAccess(client.companyId);
  }

  private assertBillingAccess(client: ClientPrincipal): void {
    if (client.role !== UserRole.client_admin) {
      throw new ForbiddenException('Only client administrators can access billing.');
    }
  }

  async getSummary(client: ClientPrincipal) {
    this.assertBillingAccess(client);
    const user = clientAuthPrincipal(client);
    const companyId = client.companyId;

    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true, status: true },
    });

    const [planRows, cycleRows, invoiceRows] = await Promise.all([
      this.plans.list(user, companyId),
      this.cycles.list(user, companyId),
      this.invoices.list(user, companyId),
    ]);

    const plan = planRows.find((p) => p.active) ?? planRows[0] ?? null;
    const currentCycle = pickCurrentCycle(cycleRows);
    const daysRemaining = currentCycle ? daysRemainingFromEnd(currentCycle.endsAt) : null;
    const accountStatus = deriveAccountStatus(company?.status ?? 'active', currentCycle);

    const currentInvoice = currentCycle
      ? invoiceRows.find((inv) => inv.billingCycleId === currentCycle.id) ?? null
      : null;

    return {
      accountStatus,
      company: company ?? { id: companyId, name: '', status: 'active' },
      plan,
      currentCycle,
      daysRemaining,
      reservedVolume: plan?.reservedVolume ?? null,
      reservedWeight: plan?.reservedWeight ?? null,
      currentInvoice,
    };
  }

  async listInvoicesPage(
    client: ClientPrincipal,
    params: { limit: number; offset: number; status?: string },
  ) {
    this.assertBillingAccess(client);
    const companyId = client.companyId;
    const limit = Math.min(Math.max(params.limit, 1), 200);
    const offset = Math.max(params.offset, 0);

    const allowedStatuses = ['draft', 'unpaid', 'paid', 'cancelled'] as const;
    const statusFilter =
      params.status && allowedStatuses.includes(params.status as (typeof allowedStatuses)[number])
        ? (params.status as (typeof allowedStatuses)[number])
        : undefined;

    const where = { companyId, ...(statusFilter ? { status: statusFilter } : {}) };

    const [items, total, statusGroup] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
        select: {
          id: true,
          companyId: true,
          billingCycleId: true,
          invoiceSource: true,
          invoiceNumber: true,
          status: true,
          subtotalAmount: true,
          discountAmount: true,
          vatAmount: true,
          vatPercentage: true,
          grandTotal: true,
          totalAmount: true,
          dueDate: true,
          issuedAt: true,
          createdAt: true,
          updatedAt: true,
          billingCycle: {
            select: {
              id: true,
              startsAt: true,
              endsAt: true,
              status: true,
              rateSnapshot: true,
              billingPlanId: true,
            },
          },
        },
      }),
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.groupBy({
        by: ['status'],
        where: { companyId },
        _count: { id: true },
      }),
    ]);

    const statusCounts: Record<string, number> = {
      all: 0,
      unpaid: 0,
      paid: 0,
      draft: 0,
      cancelled: 0,
    };
    for (const g of statusGroup) {
      statusCounts[g.status] = g._count.id;
      statusCounts.all += g._count.id;
    }

    return { items, total, limit, offset, statusCounts };
  }

  async exportInvoices(
    client: ClientPrincipal,
    status: string | undefined,
    format: TabularExportFormat = 'xlsx',
  ) {
    this.assertBillingAccess(client);
    const companyId = client.companyId;
    const allowedStatuses = ['draft', 'unpaid', 'paid', 'cancelled'] as const;
    const statusFilter =
      status && allowedStatuses.includes(status as (typeof allowedStatuses)[number])
        ? (status as (typeof allowedStatuses)[number])
        : undefined;

    const where = { companyId, ...(statusFilter ? { status: statusFilter } : {}) };
    const items = await this.prisma.invoice.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
      include: {
        billingCycle: {
          select: { startsAt: true, endsAt: true },
        },
      },
    });

    const columns: ExcelExportColumn[] = [
      { header: 'Invoice Number', key: 'invoiceNumber', width: 22 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Created Date', key: 'createdAt', width: 16 },
      { header: 'Due Date', key: 'dueDate', width: 16 },
      { header: 'Billing Period', key: 'billingCycle', width: 26 },
      { header: 'Subtotal Amount (USD)', key: 'subtotalAmount', width: 22 },
      { header: 'VAT Amount (USD)', key: 'vatAmount', width: 18 },
      { header: 'Total Amount (USD)', key: 'totalAmount', width: 20 },
      { header: 'Issued Date', key: 'issuedAt', width: 16 },
    ];

    const rows = items.map((row) => ({
      invoiceNumber: row.invoiceNumber,
      status: row.status.toUpperCase(),
      createdAt: row.createdAt.toISOString().slice(0, 10),
      dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : '—',
      billingCycle: row.billingCycle
        ? `${row.billingCycle.startsAt.toISOString().slice(0, 10)} to ${row.billingCycle.endsAt.toISOString().slice(0, 10)}`
        : 'Ad-hoc',
      subtotalAmount: row.subtotalAmount.toString(),
      vatAmount: row.vatAmount.toString(),
      totalAmount: row.totalAmount.toString(),
      issuedAt: row.issuedAt ? row.issuedAt.toISOString().slice(0, 10) : '—',
    }));

    const totalAmount = items.reduce((sum, i) => sum + Number(i.totalAmount), 0);
    const totalVat = items.reduce((sum, i) => sum + Number(i.vatAmount), 0);
    const paidCount = items.filter((i) => i.status === 'paid').length;
    const unpaidCount = items.filter((i) => i.status === 'unpaid').length;

    return buildTabularExport({
      format,
      baseName: 'invoices-report',
      sheetName: 'Invoices',
      title: 'Invoices Export',
      columns,
      rows,
      summary: [
        { label: 'Total Invoices', value: items.length },
        { label: 'Paid', value: paidCount },
        { label: 'Unpaid', value: unpaidCount },
        { label: 'Total Amount (USD)', value: totalAmount.toFixed(2) },
        { label: 'Total VAT (USD)', value: totalVat.toFixed(2) },
        { label: 'Export Date', value: new Date().toISOString().slice(0, 10) },
      ],
    });
  }

  /** @deprecated prefer exportInvoices(format) */
  async exportInvoicesXlsx(client: ClientPrincipal, status?: string): Promise<Buffer> {
    const result = await this.exportInvoices(client, status, 'xlsx');
    return Buffer.isBuffer(result.body) ? result.body : Buffer.from(String(result.body));
  }

  async listInvoices(client: ClientPrincipal) {
    this.assertBillingAccess(client);
    const user = clientAuthPrincipal(client);
    return this.invoices.list(user, client.companyId);
  }

  async getInvoice(client: ClientPrincipal, id: string) {
    this.assertBillingAccess(client);
    const user = clientAuthPrincipal(client);
    return this.invoices.findById(user, id);
  }
}
