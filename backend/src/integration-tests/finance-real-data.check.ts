/**
 * Read-only checks against a LOCAL copy of real data (M1, M2, M3). Never run against production.
 * Prints counts and totals only: no names, phones, addresses or emails.
 * Writes nothing: the migration runs in dry-run mode and the settlement is a preview.
 */
import 'reflect-metadata';
import { strict as assert } from 'node:assert';

import { NestFactory } from '@nestjs/core';
import { Prisma, PrismaClient } from '@prisma/client';

import { AppModule } from '../app.module';
import { prepareTestAppEnvironment } from '../test-support/test-app-env';
import { feature, MissingFeatureError } from '../test-support/feature';

const prisma = new PrismaClient();
const CUTOVER = new Date(process.env.FINANCE_CUTOVER_AT ?? new Date().toISOString());

async function M1() {
  const mig = feature<any>('modules/settlements/historical-migration', 'runHistoricalFinanceMigration');
  const before = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM invoices`);
  const res = await mig.runHistoricalFinanceMigration(prisma, { cutoverAt: CUTOVER, dryRun: true });
  const after = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM invoices`);
  assert.equal(Number(after[0].n), Number(before[0].n), 'dry run wrote nothing');
  const sql = await prisma.$queryRawUnsafe<{ s: Prisma.Decimal }[]>(
    `SELECT coalesce(sum(c.original_amount + coalesce((SELECT sum(a.amount) FROM cod_adjustments a WHERE a.cod_record_id = c.id), 0)), 0) s
       FROM cod_records c WHERE c.status = 'available'`,
  );
  // Every available COD is either in a draft or listed for review: none is lost or counted twice.
  const accounted = new Prisma.Decimal(res.report.codAvailableTotal).plus(res.report.codAvailableNeedingReview);
  assert.equal(accounted.toFixed(2), new Prisma.Decimal(sql[0].s).toFixed(2), 'available COD in drafts + under review equals the database total');
  console.log('  report:', JSON.stringify({
    companies: res.report.companies,
    draftsWouldCreate: res.report.draftsWouldCreate,
    legacyInvoicesIncluded: res.report.legacyInvoicesIncluded,
    codAvailableTotal: res.report.codAvailableTotal,
    codAvailableNeedingReview: res.report.codAvailableNeedingReview,
    legacyInvoicesTotal: res.report.legacyInvoicesTotal,
    netTotal: res.report.netTotal,
    carrierQuotesBackfilled: res.report.carrierQuotesBackfilled,
    needsReview: res.report.needsReview.length,
  }));
}

async function M2() {
  const tpl = feature<any>('modules/shipping/shipping-fee-default-template', 'buildDefaultTemplateFromDatabase');
  const prices = await tpl.buildDefaultTemplateFromDatabase(prisma);
  assert.equal(Object.keys(prices.prices).length, 14, 'every governorate priced');
  console.log('  default prices:', JSON.stringify(prices.prices), 'quotes used:', JSON.stringify(prices.evidenceCounts));
}

async function M3() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const mod = feature<any>('modules/settlements/settlements.service', 'SettlementsService');
    const svc = app.get(mod.SettlementsService);
    const busiest = await prisma.$queryRawUnsafe<{ company_id: string }[]>(
      `SELECT company_id FROM cod_records WHERE status = 'available' GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
    );
    const admin = await prisma.user.findFirst({ where: { role: 'super_admin' }, select: { id: true } });
    const user = { id: admin!.id, companyId: null, role: 'super_admin', tenantScope: 'all', authorizedCompanyIds: [] };
    const preview = await svc.preview(user, { companyId: busiest[0].company_id });
    const sql = await prisma.$queryRawUnsafe<{ s: Prisma.Decimal }[]>(
      `SELECT coalesce(sum(c.original_amount + coalesce((SELECT sum(a.amount) FROM cod_adjustments a WHERE a.cod_record_id = c.id), 0)), 0) s
         FROM cod_records c WHERE c.status = 'available' AND c.company_id = $1::uuid`,
      busiest[0].company_id,
    );
    assert.equal(preview.summary.totalCod, new Prisma.Decimal(sql[0].s).toFixed(2), 'preview COD equals the database total');
    console.log('  busiest client preview:', JSON.stringify({ lines: preview.lines.length, ...preview.summary }));
  } finally {
    await app.close();
  }
}

async function main() {
  prepareTestAppEnvironment();
  let failed = 0;
  for (const [name, run] of [
    ['M1 migration dry run reconciles with the database', M1],
    ['M2 default shipping prices from real data', M2],
    ['M3 busiest client preview equals an independent sum', M3],
  ] as const) {
    try {
      await run();
      console.log(`PASS  ${name}`);
    } catch (err) {
      failed += 1;
      const e = err as Error;
      console.log(`FAIL  ${name}\n      ${e instanceof MissingFeatureError ? e.message : `${e.name}: ${e.message.split('\n')[0]}`}`);
    }
  }
  await prisma.$disconnect();
  if (failed) process.exit(1);
}

main();
