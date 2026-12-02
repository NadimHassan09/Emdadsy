/**
 * Demo data for checking the COD pages by hand (demo database only, never CI or production):
 * delivered COD orders with COD records (pending and available) and one out-for-delivery COD order
 * without a record. Rows stay until removed; run once.
 * Run: ts-node --transpile-only src/integration-tests/finance/seed-demo-cod.ts
 */
import { PrismaClient } from '@prisma/client';

import { createDeliveredCodOrder } from './finance-fixtures';

async function main() {
  const prisma = new PrismaClient();
  const made: string[] = [];
  for (const amount of ['15.00', '22.50', '40.00']) {
    made.push((await createDeliveredCodOrder(prisma, { codAmount: amount })).codRecordId);
  }
  await prisma.codRecord.update({ where: { id: made[2] }, data: { status: 'available', availableAt: new Date() } });
  await createDeliveredCodOrder(prisma, { codAmount: '99.00', status: 'out_for_delivery' });
  console.log('Demo COD rows created: 3 delivered (2 pending, 1 available) + 1 out for delivery.');
  await prisma.$disconnect();
}

main();
