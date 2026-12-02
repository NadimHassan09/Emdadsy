/**
 * Demo data for checking Finance > Needs attention by hand (demo database only, never CI or
 * production): flags the shipping fee of up to 3 recent demo-company OMS orders as missing.
 * Run once: ts-node --transpile-only src/integration-tests/finance/seed-demo-missing-values.ts
 */
import { PrismaClient } from '@prisma/client';

import { flagMissingValue } from '../../modules/finance/missing-values/missing-values.service';
import { FINANCE_TEST_COMPANY_ID } from './finance-fixtures';

async function main() {
  const prisma = new PrismaClient();
  const orders = await prisma.omsOrder.findMany({
    where: { companyId: FINANCE_TEST_COMPANY_ID },
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { id: true, orderNumber: true, companyId: true },
  });
  let created = 0;
  for (const o of orders) {
    const r = await prisma.$transaction((tx) =>
      flagMissingValue(tx, {
        companyId: o.companyId,
        entityType: 'oms_order',
        entityId: o.id,
        entityLabel: o.orderNumber,
        field: 'shipping_fee',
        defaultValue: '0.00',
      }),
    );
    if (r.created) created += 1;
  }
  console.log(`Demo missing values flagged: ${created} (of ${orders.length} orders).`);
  await prisma.$disconnect();
}

main();
