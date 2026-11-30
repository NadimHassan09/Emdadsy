import { Prisma, PrismaClient } from '@prisma/client';

import { normalizeCurrency } from '../../common/money/currency';
import { buildSettlementLines, writeDraft } from './settlement-builder';

/**
 * One-time move to settlements at release. For every client it builds one Draft settlement with
 * what is owed today: available COD (orders before the cutover are COD only), unpaid and draft
 * legacy cycle invoices, and any post-cutover fees. Nothing is issued or paid; finance reviews
 * every draft. Legacy invoices are not changed.
 *
 * Safe to run again: a client that already has its migration draft is skipped (one per client,
 * enforced by the unique idempotency key), and each client is saved in its own transaction, so a
 * run that stops half-way can simply be run again.
 *
 * Also stores the carrier quote as the shipment cost where a shipment has a quote and no cost yet.
 */
export const HISTORICAL_MIGRATION_KEY = 'historical-migration';

export type HistoricalMigrationOptions = {
  cutoverAt: Date;
  dryRun: boolean;
  /** Limit to these clients (default: every client). */
  companyIds?: string[];
  /** Tests only: stop with an error after this many clients were written. */
  failAfterCompanies?: number;
  /** Progress lines (counts only, no names). */
  log?: (line: string) => void;
};

export type HistoricalMigrationReport = {
  dryRun: boolean;
  cutoverAt: string;
  companies: number;
  draftsWouldCreate: number;
  draftsCreated: number;
  alreadyMigrated: number;
  nothingToSettle: number;
  orderLines: number;
  legacyInvoicesIncluded: number;
  legacyInvoicesTotal: string;
  codAvailableTotal: string;
  /** Available COD of orders that need review (not in any draft). */
  codAvailableNeedingReview: string;
  netTotal: string;
  carrierQuotesBackfilled: number;
  needsReview: Array<{ companyId: string; orderId: string; orderNumber: string | null; reason: string }>;
};

type Db = PrismaClient | Prisma.TransactionClient;

async function availableCodOf(db: Db, orderIds: string[]): Promise<Prisma.Decimal> {
  if (orderIds.length === 0) return new Prisma.Decimal(0);
  const rows = await db.codRecord.findMany({
    where: { omsOrderId: { in: orderIds }, status: 'available' },
    select: { originalAmount: true, currency: true, accountAmount: true, adjustments: { select: { amount: true } } },
  });
  return rows.reduce((sum, r) => {
    const current = r.adjustments.reduce((s, a) => s.plus(a.amount), new Prisma.Decimal(r.originalAmount));
    const usd =
      (r.currency ?? 'USD').toUpperCase() === 'USD' || r.accountAmount == null || new Prisma.Decimal(r.originalAmount).isZero()
        ? current
        : current.times(r.accountAmount).div(r.originalAmount);
    return sum.plus(usd);
  }, new Prisma.Decimal(0));
}

/** Carrier shipments with a quote on their order and no cost yet: the quote becomes the cost. */
async function backfillQuotedCosts(prisma: PrismaClient, dryRun: boolean): Promise<number> {
  const shipments = await prisma.carrierShipment.findMany({
    where: { shippingCost: null, status: 'created', outboundOrder: { shippingQuotedPrice: { not: null } } },
    select: {
      id: true,
      providerCode: true,
      outboundOrder: { select: { shippingQuotedPrice: true, shippingQuotedCurrency: true } },
    },
  });
  if (dryRun) return shipments.length;
  let done = 0;
  for (const sh of shipments) {
    const quote = sh.outboundOrder.shippingQuotedPrice!;
    const currency = sh.outboundOrder.shippingQuotedCurrency ? normalizeCurrency(sh.outboundOrder.shippingQuotedCurrency) : null;
    await prisma.$transaction(async (tx) => {
      // Re-check under the update so a cost that arrived meanwhile is never overwritten.
      const updated = await tx.carrierShipment.updateMany({
        where: { id: sh.id, shippingCost: null },
        data: { shippingCost: quote, currency, shippingCostSource: 'quote', shippingCostEventAt: null },
      });
      if (updated.count === 1) {
        await tx.carrierCostChange.create({
          data: { carrierShipmentId: sh.id, amount: quote, currency, providerCode: sh.providerCode, source: 'quote', applied: true, reason: 'Historical migration: quote as cost' },
        });
        done += 1;
      }
    });
  }
  return done;
}

export async function runHistoricalFinanceMigration(
  prisma: PrismaClient,
  opts: HistoricalMigrationOptions,
): Promise<{ report: HistoricalMigrationReport }> {
  const log = opts.log ?? (() => undefined);
  const companies = await prisma.company.findMany({
    where: opts.companyIds ? { id: { in: opts.companyIds } } : {},
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });

  const report: HistoricalMigrationReport = {
    dryRun: opts.dryRun,
    cutoverAt: opts.cutoverAt.toISOString(),
    companies: companies.length,
    draftsWouldCreate: 0,
    draftsCreated: 0,
    alreadyMigrated: 0,
    nothingToSettle: 0,
    orderLines: 0,
    legacyInvoicesIncluded: 0,
    legacyInvoicesTotal: '0.00',
    codAvailableTotal: '0.00',
    codAvailableNeedingReview: '0.00',
    netTotal: '0.00',
    carrierQuotesBackfilled: 0,
    needsReview: [],
  };
  let codTotal = new Prisma.Decimal(0);
  let codReview = new Prisma.Decimal(0);
  let invoicesTotal = new Prisma.Decimal(0);
  let netTotal = new Prisma.Decimal(0);
  let written = 0;

  for (const [index, company] of companies.entries()) {
    const existing = await prisma.settlement.findUnique({
      where: { companyId_idempotencyKey: { companyId: company.id, idempotencyKey: HISTORICAL_MIGRATION_KEY } },
      select: { id: true },
    });
    if (existing) {
      report.alreadyMigrated += 1;
      continue;
    }

    const plan = async (db: Db) => {
      const built = await buildSettlementLines(db as Prisma.TransactionClient, company.id, { cutoverAt: opts.cutoverAt });
      return built;
    };

    const tally = (built: Awaited<ReturnType<typeof plan>>) => {
      for (const l of built.lines) {
        if (l.kind === 'oms') {
          report.orderLines += 1;
          if (l.basis === 'cod') codTotal = codTotal.plus(l.cod ?? 0);
        }
        if (l.kind === 'subscription') {
          report.legacyInvoicesIncluded += 1;
          invoicesTotal = invoicesTotal.minus(l.amount ?? 0);
        }
        netTotal = netTotal.plus(l.net);
      }
      for (const a of built.attention) {
        report.needsReview.push({ companyId: company.id, orderId: a.orderId, orderNumber: a.orderNumber, reason: a.reason });
      }
    };

    if (opts.dryRun) {
      const built = await plan(prisma);
      tally(built);
      codReview = codReview.plus(await availableCodOf(prisma, built.attention.map((a) => a.orderId)));
      if (built.lines.length === 0) report.nothingToSettle += 1;
      else report.draftsWouldCreate += 1;
      continue;
    }

    if (opts.failAfterCompanies != null && written >= opts.failAfterCompanies) {
      throw new Error(`Simulated failure after ${written} client(s); run the migration again to continue.`);
    }

    const result = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${`settlement:${company.id}`}))) AS l`;
        const again = await tx.settlement.findUnique({
          where: { companyId_idempotencyKey: { companyId: company.id, idempotencyKey: HISTORICAL_MIGRATION_KEY } },
          select: { id: true },
        });
        if (again) return { status: 'already' as const };
        const built = await plan(tx);
        if (built.lines.length === 0) return { status: 'empty' as const, built };
        await writeDraft(tx, company.id, built, {
          idempotencyKey: HISTORICAL_MIGRATION_KEY,
          createdById: null,
          source: 'historical_migration',
        });
        return { status: 'created' as const, built };
      },
      { timeout: 300_000 },
    );
    if (result.status === 'already') report.alreadyMigrated += 1;
    else {
      tally(result.built);
      codReview = codReview.plus(await availableCodOf(prisma, result.built.attention.map((a) => a.orderId)));
      if (result.status === 'empty') report.nothingToSettle += 1;
      else {
        report.draftsCreated += 1;
        report.draftsWouldCreate += 1;
        written += 1;
      }
    }
    if ((index + 1) % 10 === 0) log(`  ${index + 1}/${companies.length} clients done`);
  }

  if (!opts.companyIds) report.carrierQuotesBackfilled = await backfillQuotedCosts(prisma, opts.dryRun);

  report.codAvailableTotal = codTotal.toFixed(2);
  report.codAvailableNeedingReview = codReview.toFixed(2);
  report.legacyInvoicesTotal = invoicesTotal.toFixed(2);
  report.netTotal = netTotal.toFixed(2);
  return { report };
}
