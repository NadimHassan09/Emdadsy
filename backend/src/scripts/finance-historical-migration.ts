/**
 * Release command: move today's money into Draft settlements (one per client).
 *
 *   Dry run (default, writes nothing):  node dist/src/scripts/finance-historical-migration.js
 *   Apply:                              node dist/src/scripts/finance-historical-migration.js --apply
 *
 * Uses FINANCE_CUTOVER_AT. Prints counts and totals only (no names or personal data); the
 * full list of orders that need review is written to the file given with --review-file.
 * Safe to run again: clients that already have their migration draft are skipped.
 */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';

import { runHistoricalFinanceMigration } from '../modules/settlements/historical-migration';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const reviewFileArg = args.find((a) => a.startsWith('--review-file='));
  const raw = process.env.FINANCE_CUTOVER_AT?.trim();
  const cutoverAt = raw ? new Date(raw) : null;
  if (!cutoverAt || Number.isNaN(cutoverAt.getTime())) {
    console.error('FINANCE_CUTOVER_AT is not set to a valid date. Set it before running the migration.');
    process.exit(2);
  }

  const prisma = new PrismaClient();
  try {
    console.log(`${apply ? 'APPLY' : 'DRY RUN'}: historical finance migration, cutover ${cutoverAt.toISOString()}`);
    const { report } = await runHistoricalFinanceMigration(prisma, {
      cutoverAt,
      dryRun: !apply,
      log: (line) => console.log(line),
    });
    const { needsReview, ...totals } = report;
    const reasons: Record<string, number> = {};
    for (const r of needsReview) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
    console.log(JSON.stringify({ ...totals, needsReview: needsReview.length, needsReviewByReason: reasons }, null, 2));
    if (reviewFileArg) {
      const file = reviewFileArg.slice('--review-file='.length);
      writeFileSync(file, JSON.stringify(needsReview, null, 2));
      console.log(`Orders needing review written to ${file} (ids and order numbers only).`);
    }
    if (!apply) console.log('Nothing was written. Run again with --apply to create the drafts.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
