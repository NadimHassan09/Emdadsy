import { assertLegacyFinanceWritable, legacyLedgerLive } from '../../common/finance/go-live-switch';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { readManagedUsdToSypRate, sumToUsd, toAccountAmount } from './account-currency';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class FinancialAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureAccount(
    companyId: string,
    tx?: Prisma.TransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const existing = await client.clientFinancialAccount.findUnique({
      where: { companyId },
    });
    if (existing) return existing;
    // FIN-0173 / FIN-0175: after go-live, reading history never creates a ledger account.
    if (!legacyLedgerLive()) {
      const zero = new Prisma.Decimal(0);
      return {
        id: '', companyId, currentBalance: zero, availableBalance: zero, pendingBalance: zero, payoutLocked: zero,
        totalCredits: zero, totalDebits: zero, currency: 'USD', status: 'active', lastTransactionAt: null,
        createdAt: new Date(0), updatedAt: new Date(0),
      } as unknown as Awaited<ReturnType<Prisma.TransactionClient['clientFinancialAccount']['create']>>;
    }

    return client.clientFinancialAccount.create({
      data: {
        companyId,
        currentBalance: new Prisma.Decimal(0),
        availableBalance: new Prisma.Decimal(0),
        pendingBalance: new Prisma.Decimal(0),
        payoutLocked: new Prisma.Decimal(0),
        totalCredits: new Prisma.Decimal(0),
        totalDebits: new Prisma.Decimal(0),
        currency: 'USD',
        status: 'active',
      },
    });
  }

  async getAccount(companyId: string, tx?: Prisma.TransactionClient) {
    const company = await (tx ?? this.prisma).company.findUnique({
      where: { id: companyId },
      select: { id: true, name: true, tradeName: true, status: true },
    });
    if (!company) throw new NotFoundException('Company not found.');
    const account = await this.ensureAccount(companyId, tx);
    return {
      ...account,
      company,
    };
  }

  async updateBalances(
    companyId: string,
    deltas: {
      currentDelta?: Prisma.Decimal | number;
      availableDelta?: Prisma.Decimal | number;
      pendingDelta?: Prisma.Decimal | number;
      payoutLockedDelta?: Prisma.Decimal | number;
      creditDelta?: Prisma.Decimal | number;
      debitDelta?: Prisma.Decimal | number;
      lastTransactionAt?: Date;
    },
    tx?: Prisma.TransactionClient,
  ) {
    assertLegacyFinanceWritable();
    const client = tx ?? this.prisma;
    await this.ensureAccount(companyId, client);

    const cDelta = deltas.currentDelta ? new Prisma.Decimal(deltas.currentDelta) : new Prisma.Decimal(0);
    const aDelta = deltas.availableDelta ? new Prisma.Decimal(deltas.availableDelta) : new Prisma.Decimal(0);
    const pDelta = deltas.pendingDelta ? new Prisma.Decimal(deltas.pendingDelta) : new Prisma.Decimal(0);
    const lDelta = deltas.payoutLockedDelta ? new Prisma.Decimal(deltas.payoutLockedDelta) : new Prisma.Decimal(0);
    const crDelta = deltas.creditDelta ? new Prisma.Decimal(deltas.creditDelta) : new Prisma.Decimal(0);
    const dbDelta = deltas.debitDelta ? new Prisma.Decimal(deltas.debitDelta) : new Prisma.Decimal(0);

    return client.clientFinancialAccount.update({
      where: { companyId },
      data: {
        currentBalance: { increment: cDelta },
        availableBalance: { increment: aDelta },
        pendingBalance: { increment: pDelta },
        payoutLocked: { increment: lDelta },
        totalCredits: { increment: crDelta },
        totalDebits: { increment: dbDelta },
        ...(deltas.lastTransactionAt ? { lastTransactionAt: deltas.lastTransactionAt } : {}),
      },
    });
  }

  async listAccounts(params: {
    search?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const skip = (page - 1) * limit;

    const where: Prisma.ClientFinancialAccountWhereInput = {
      ...(params.status ? { status: params.status as any } : {}),
      ...(params.search
        ? {
            company: {
              OR: [
                { name: { contains: params.search, mode: 'insensitive' } },
                { tradeName: { contains: params.search, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.clientFinancialAccount.count({ where }),
      this.prisma.clientFinancialAccount.findMany({
        where,
        skip,
        take: limit,
        include: {
          company: {
            select: { id: true, name: true, tradeName: true, status: true },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Audits every client account against its records and, when dryRun is false, corrects what is safe:
   * - fills the USD amount of each COD record (SYP is converted with the managed rate);
   * - sets pending balance to the sum of the USD amounts of records still pending.
   * Current and available balances are only reported (compared with the posted transactions), never changed here.
   */
  async reconcileAccounts(dryRun: boolean) {
    const rate = await readManagedUsdToSypRate(this.prisma);
    const accounts = await this.prisma.clientFinancialAccount.findMany({
      include: { company: { select: { id: true, name: true } } },
    });
    const report: Array<Record<string, unknown>> = [];
    for (const acc of accounts) {
      const records = await this.prisma.codRecord.findMany({
        // D-179: the retired accounts are in dollars; a lira COD never enters them.
        where: { companyId: acc.companyId, currency: { not: 'SYP_NEW' } },
        select: { id: true, originalAmount: true, currency: true, status: true, accountAmount: true },
      });
      let pendingUsd = new Prisma.Decimal(0);
      let unconvertible = 0;
      const backfill: Array<{ id: string; amount: Prisma.Decimal; fxRate: number | null; fxSource: string | null }> = [];
      for (const r of records) {
        let amount = r.accountAmount;
        if (!amount) {
          const conv = toAccountAmount(r.originalAmount, r.currency, rate);
          if (!conv) {
            unconvertible += 1;
            continue;
          }
          amount = conv.amount;
          backfill.push({ id: r.id, amount: conv.amount, fxRate: conv.fxRate, fxSource: conv.fxSource });
        }
        if (r.status === 'pending') pendingUsd = pendingUsd.add(amount);
      }

      const sums = await this.prisma.financialTransaction.groupBy({
        by: ['type'],
        where: { companyId: acc.companyId, status: 'posted' },
        _sum: { amount: true },
      });
      const credits = sums.find((x) => x.type === 'credit')?._sum.amount ?? new Prisma.Decimal(0);
      const debits = sums.find((x) => x.type === 'debit')?._sum.amount ?? new Prisma.Decimal(0);
      const expectedCurrent = credits.sub(debits);
      const pendingDiffers = !acc.pendingBalance.equals(pendingUsd);
      const currentDiffers = !acc.currentBalance.equals(expectedCurrent);

      if (pendingDiffers || backfill.length > 0 || currentDiffers || unconvertible > 0) {
        report.push({
          companyId: acc.companyId,
          company: acc.company?.name,
          pendingBefore: acc.pendingBalance.toFixed(4),
          pendingAfter: pendingUsd.toFixed(4),
          recordsToBackfill: backfill.length,
          recordsWithoutRate: unconvertible,
          currentBalance: acc.currentBalance.toFixed(4),
          currentFromTransactions: expectedCurrent.toFixed(4),
          currentNeedsReview: currentDiffers,
        });
      }
      if (!dryRun && unconvertible === 0) {
        await this.prisma.$transaction(async (tx) => {
          for (const b of backfill) {
            await tx.codRecord.update({
              where: { id: b.id },
              data: { accountAmount: b.amount, accountFxRate: b.fxRate, accountFxSource: b.fxSource },
            });
          }
          if (pendingDiffers) {
            await tx.clientFinancialAccount.update({
              where: { companyId: acc.companyId },
              data: { pendingBalance: pendingUsd, currency: 'USD' },
            });
          }
        });
      }
    }
    return { dryRun, rate: rate ? { rate: rate.rate, source: rate.source } : null, accounts: report };
  }

  async getFinancialOverview() {
    // V-040: every figure is reported in USD. Accounts/rows still in another currency are converted with
    // the managed FX rate; without a rate they are excluded (and counted) instead of being added raw.
    const rate = await readManagedUsdToSypRate(this.prisma);
    const accounts = await this.prisma.clientFinancialAccount.findMany({
      select: {
        currentBalance: true,
        availableBalance: true,
        pendingBalance: true,
        payoutLocked: true,
        totalCredits: true,
        totalDebits: true,
        currency: true,
      },
    });

    const sum = (field: 'currentBalance' | 'availableBalance' | 'pendingBalance' | 'payoutLocked' | 'totalCredits' | 'totalDebits') =>
      sumToUsd(
        accounts.map((a) => ({ amount: a[field], currency: a.currency })),
        rate,
      );
    const cur = sum('currentBalance');
    const avail = sum('availableBalance');
    const pend = sum('pendingBalance');
    const locked = sum('payoutLocked');
    const cr = sum('totalCredits');
    const db = sum('totalDebits');

    const [payoutsRequested, payoutsPaid, shippingCharges] = await Promise.all([
      this.prisma.clientPayoutRequest.groupBy({
        by: ['currency'],
        where: { status: { in: ['requested', 'approved'] } },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.clientPayoutRequest.groupBy({
        by: ['currency'],
        where: { status: 'paid' },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.financialTransaction.groupBy({
        by: ['currency'],
        where: { category: 'shipping_fee', status: 'posted' },
        _sum: { amount: true },
        _count: true,
      }),
    ]);
    const fold = (groups: { currency: string; _sum: { amount: Prisma.Decimal | null }; _count: number }[]) => {
      const s = sumToUsd(groups.map((g) => ({ amount: g._sum.amount, currency: g.currency })), rate);
      return { total: s.total, count: groups.reduce((n, g) => n + g._count, 0), skipped: s.skipped };
    };
    const pr = fold(payoutsRequested);
    const pp = fold(payoutsPaid);
    const sc = fold(shippingCharges);
    const excluded = cur.skipped + pend.skipped + pr.skipped + pp.skipped + sc.skipped;

    return {
      currency: 'USD',
      totalClientBalances: cur.total.toFixed(4),
      totalAvailableBalances: avail.total.toFixed(4),
      totalPendingCod: pend.total.toFixed(4),
      totalPayoutLocked: locked.total.toFixed(4),
      totalCredits: cr.total.toFixed(4),
      totalDebits: db.total.toFixed(4),
      payoutsPendingCount: pr.count,
      totalPayoutsPending: pr.total.toFixed(4),
      payoutsCompletedCount: pp.count,
      totalPayoutsCompleted: pp.total.toFixed(4),
      shippingChargesCount: sc.count,
      totalShippingCharges: sc.total.toFixed(4),
      fxRate: rate ? { rate: rate.rate, source: rate.source } : null,
      excludedNonUsdRows: excluded,
    };
  }
}
