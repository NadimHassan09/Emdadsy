import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { currentOrderCurrency } from '../../../common/money/money-settings';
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

import {
  CLIENT_VISIBLE_INVOICE_STATUSES,
  isClientVisibleInvoice,
  toClientCycle,
  toClientInvoice,
  toClientPlan,
  toClientUsage,
  withoutPrices,
} from './client-finance-allowlist';
import { PLAN_ORDER_TYPES, ORDER_TYPE_KIND } from '../../billing/plan/plan-rules';

const MS_PER_DAY = 86_400_000;

/** FIN-0003: clients never see draft invoices. */
const CLIENT_INVOICE_WHERE = { status: { in: [...CLIENT_VISIBLE_INVOICE_STATUSES] } };
const CLIENT_STATUS_FILTERS = ['unpaid', 'paid', 'cancelled'] as const;

export type ClientAccountStatus = 'active' | 'expiring' | 'restricted' | 'suspended';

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
  if (companyStatus === 'suspended') return 'suspended';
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
      ? invoiceRows.find(
          (inv) => inv.billingCycleId === currentCycle.id && isClientVisibleInvoice(inv.status),
        ) ?? null
      : null;

    // FIN-0144: usage in the current cycle = orders whose fee was fixed when they left the
    // warehouse (never carrier cost). Without a current cycle, the last 30 days.
    const usageFrom = currentCycle?.startsAt ?? new Date(Date.now() - 30 * MS_PER_DAY);
    const usageRows = await this.prisma.orderFeeSnapshot.groupBy({
      by: ['orderKind'],
      where: { companyId, fixedAt: { gte: usageFrom } },
      _count: { _all: true },
      _sum: { units: true, weightKg: true, fulfillmentFee: true },
    });
    const usage = PLAN_ORDER_TYPES.map((type) => {
      const row = usageRows.find((r) => r.orderKind === ORDER_TYPE_KIND[type]);
      return {
        type,
        orders: row?._count._all ?? 0,
        units: (row?._sum.units ?? 0).toString(),
        weightKg: (row?._sum.weightKg ?? 0).toString(),
        fulfillmentFees: Number(row?._sum.fulfillmentFee ?? 0).toFixed(2),
      };
    });

    // FIN-0003: every finance object passes through its allow-list.
    const summary = {
      accountStatus,
      nextBillingDate: currentCycle?.endsAt ?? null,
      usageFrom,
      usage: toClientUsage(usage),
      company: company ?? { id: companyId, name: '', status: 'active' },
      plan: toClientPlan(plan as never),
      currentCycle: toClientCycle(currentCycle as never),
      daysRemaining,
      reservedVolume: plan?.reservedVolume ?? null,
      reservedWeight: plan?.reservedWeight ?? null,
      currentInvoice: currentInvoice ? toClientInvoice(currentInvoice as never) : null,
    };
    if ((await currentOrderCurrency(this.prisma)) === 'USD') return summary;
    return { ...summary, ...withoutPrices(summary.plan, summary.usage) } as unknown as typeof summary;
  }

  async listInvoicesPage(
    client: ClientPrincipal,
    params: { limit: number; offset: number; status?: string },
  ) {
    this.assertBillingAccess(client);
    const companyId = client.companyId;
    const limit = Math.min(Math.max(params.limit, 1), 200);
    const offset = Math.max(params.offset, 0);

    const statusFilter =
      params.status && CLIENT_STATUS_FILTERS.includes(params.status as (typeof CLIENT_STATUS_FILTERS)[number])
        ? (params.status as (typeof CLIENT_STATUS_FILTERS)[number])
        : undefined;

    const where = { companyId, ...(statusFilter ? { status: statusFilter } : CLIENT_INVOICE_WHERE) };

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
        where: { companyId, ...CLIENT_INVOICE_WHERE },
        _count: { id: true },
      }),
    ]);

    const statusCounts: Record<string, number> = {
      all: 0,
      unpaid: 0,
      paid: 0,
      cancelled: 0,
    };
    for (const g of statusGroup) {
      statusCounts[g.status] = g._count.id;
      statusCounts.all += g._count.id;
    }

    return { items: items.map((i) => toClientInvoice(i as never)), total, limit, offset, statusCounts };
  }

  async exportInvoices(
    client: ClientPrincipal,
    status: string | undefined,
    format: TabularExportFormat = 'xlsx',
  ) {
    this.assertBillingAccess(client);
    const companyId = client.companyId;
    const statusFilter =
      status && CLIENT_STATUS_FILTERS.includes(status as (typeof CLIENT_STATUS_FILTERS)[number])
        ? (status as (typeof CLIENT_STATUS_FILTERS)[number])
        : undefined;

    const where = { companyId, ...(statusFilter ? { status: statusFilter } : CLIENT_INVOICE_WHERE) };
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
    const rows = await this.invoices.list(user, client.companyId);
    return rows.filter((r) => isClientVisibleInvoice(r.status)).map((r) => toClientInvoice(r as never));
  }

  async getInvoice(client: ClientPrincipal, id: string) {
    this.assertBillingAccess(client);
    const user = clientAuthPrincipal(client);
    const invoice = await this.invoices.findById(user, id);
    if (!isClientVisibleInvoice(invoice.status)) throw new NotFoundException('Invoice not found.');
    return toClientInvoice(invoice as never);
  }
}
