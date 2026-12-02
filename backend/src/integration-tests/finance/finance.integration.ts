/**
 * Finance database suite (problem tree FIN-0007 and later Finance leaves).
 * Runs against the seeded test database (CI `backend-db` job, or the local demo database).
 * Every case creates its own rows and removes them; test names start with the tree node ID.
 */
import { strict as assert } from 'node:assert';

import { PrismaClient, UserRole } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';

import {
  FINANCE_TEST_COMPANY_ID,
  countFinanceRows,
  createDeliveredCodOrder,
  seedAdminId,
} from './finance-fixtures';

const prisma = new PrismaClient();

async function harnessConnects() {
  const company = await prisma.company.findUnique({
    where: { id: FINANCE_TEST_COMPANY_ID },
    select: { id: true },
  });
  assert.ok(company, 'the seeded test company exists');
}

async function fixtureCreatesAndRemovesDeliveredCodOrder() {
  const before = await countFinanceRows(prisma);
  const fixture = await createDeliveredCodOrder(prisma, { codAmount: '25.00' });
  try {
    const order = await prisma.omsOrder.findUnique({
      where: { id: fixture.orderId },
      include: { codRecord: true, lines: true },
    });
    assert.ok(order, 'order created');
    assert.equal(order.status, 'delivered');
    assert.equal(order.paymentMethod, 'COD');
    assert.equal(order.codAmount?.toFixed(2), '25.00');
    assert.equal(order.lines.length, 1, 'one order line');
    assert.ok(order.codRecord, 'COD record created');
    assert.equal(order.codRecord.status, 'pending');
    assert.equal(order.codRecord.originalAmount.toFixed(2), '25.00');
    assert.equal(order.codRecord.id, fixture.codRecordId);
  } finally {
    await fixture.cleanup();
  }
  const after = await countFinanceRows(prisma);
  assert.deepEqual(after, before, 'the fixture leaves no rows behind');
}

// ---- Milestone 1: COD staff rules and correct COD pages ---------------------------------------

const cod = new CodRecordsService(
  prisma as never,
  new CompanyAccessService(prisma as never),
  { emitCodUpdated: () => undefined } as never,
  {} as never,
  { get: () => undefined } as never,
);

async function staff(role: UserRole) {
  return {
    id: await seedAdminId(prisma),
    role,
    companyId: null,
    tenantScope: 'all' as const,
    authorizedCompanyIds: [],
    email: 'finance-suite@emdad.example',
  } as never;
}

async function refused(p: Promise<unknown>, status: number) {
  await assert.rejects(p, (e: { getStatus?: () => number }) => e.getStatus?.() === status);
}

async function statusEvents(orderId: string) {
  return prisma.omsOrderEvent.count({ where: { omsOrderId: orderId, eventType: 'cod.status_changed' } });
}

async function codSwitchesBothWays() {
  const f = await createDeliveredCodOrder(prisma);
  try {
    await cod.setStatus(f.codRecordId, await staff('super_admin'), 'available');
    await cod.setStatus(f.codRecordId, await staff('finance'), 'pending');
    assert.equal(await statusEvents(f.orderId), 2, 'two status events');
    const row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'pending');
  } finally {
    await f.cleanup();
  }
}

async function paidOutRefused() {
  const f = await createDeliveredCodOrder(prisma);
  try {
    await refused(cod.setStatus(f.codRecordId, await staff('super_admin'), 'paid_out'), 400);
    await refused(cod.setStatus(f.codRecordId, await staff('super_admin'), 'returned'), 400);
    const row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'pending', 'record unchanged');
    assert.equal(await statusEvents(f.orderId), 0, 'no event written');
  } finally {
    await f.cleanup();
  }
}

async function rolesOnCodStatus() {
  const f = await createDeliveredCodOrder(prisma);
  try {
    await cod.setStatus(f.codRecordId, await staff('wh_operator'), 'available');
    for (const role of ['inventory_controller', 'viewer'] as const) {
      await refused(cod.setStatus(f.codRecordId, await staff(role), 'pending'), 403);
    }
    await refused(
      cod.addManualAdjustment(f.codRecordId, await staff('wh_operator'), { amount: -1, reason: 'x' }),
      403,
    );
    const row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'available', 'refused roles left the record unchanged');
  } finally {
    await f.cleanup();
  }
}

async function statusCountsAddUp() {
  const a = await createDeliveredCodOrder(prisma);
  const b = await createDeliveredCodOrder(prisma);
  try {
    await cod.setStatus(b.codRecordId, await staff('super_admin'), 'available');
    const counts = await cod.statusCounts(await staff('super_admin'), {
      companyId: FINANCE_TEST_COMPANY_ID,
      status: 'pending',
    } as never);
    const real = await prisma.codRecord.groupBy({
      by: ['status'],
      where: { companyId: FINANCE_TEST_COMPANY_ID },
      _count: { _all: true },
    });
    for (const r of real) assert.equal(counts[r.status], r._count._all, `count of ${r.status}`);
    assert.equal(counts.all, counts.pending + counts.available + counts.paid_out + counts.returned);
    assert.ok(counts.available >= 1 && counts.pending >= 1, 'both cards counted despite the status filter');
  } finally {
    await a.cleanup();
    await b.cleanup();
  }
}

async function clientSeesOnlyRealCod() {
  const delivered = await createDeliveredCodOrder(prisma, { codAmount: '12.00' });
  const inTransit = await createDeliveredCodOrder(prisma, { codAmount: '30.00', status: 'out_for_delivery' });
  try {
    const svc = new ClientOmsOrdersService(prisma as never, null as never, null as never);
    const client = {
      id: await seedAdminId(prisma),
      email: null,
      fullName: 'Finance suite',
      role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID,
      companyName: 'QA',
    };
    const report = await svc.codReport(client, { offset: 0, limit: 1000 } as never);
    const ids = report.items.map((r: { id: string }) => r.id);
    assert.ok(ids.includes(delivered.orderId), 'delivered order with a COD record is listed');
    assert.ok(!ids.includes(inTransit.orderId), 'undelivered order without a COD record is not listed');
    const row = report.items.find((r: { id: string }) => r.id === delivered.orderId) as Record<string, unknown>;
    assert.deepEqual(
      Object.keys(row).sort(),
      [
        'codAmount', 'codCollectedAt', 'codRecordId', 'codRemittedAt', 'codStatus', 'createdAt',
        'currency', 'deliveredAt', 'id', 'orderNumber', 'recipientName', 'status',
      ],
      'FIN-0003 the client row is built from an allow-list',
    );
  } finally {
    await delivered.cleanup();
    await inTransit.cleanup();
  }
}

const cases = [
  { name: 'FIN-0007 harness connects to the seeded database', run: harnessConnects },
  {
    name: 'FIN-0007 fixture creates a delivered COD order with a COD record and removes it',
    run: fixtureCreatesAndRemovesDeliveredCodOrder,
  },
  { name: 'FIN-0043 setStatus to available then pending writes two status events', run: codSwitchesBothWays },
  { name: 'FIN-0043 paid_out and returned refused and record unchanged', run: paidOutRefused },
  { name: 'FIN-0002 a refused role cannot change a COD record (row unchanged)', run: rolesOnCodStatus },
  { name: 'FIN-0210 status counts match the database and ignore the status filter', run: statusCountsAddUp },
  { name: 'FIN-0052 client COD report lists only orders with a COD record', run: clientSeesOnlyRealCod },
];

async function main() {
  let failed = 0;
  for (const tc of cases) {
    try {
      await tc.run();
      console.log(`PASS  ${tc.name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL  ${tc.name}`);
      console.error(err);
    }
  }
  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
  console.log(`\n${cases.length - failed}/${cases.length} finance integration checks passed.`);
}

main();
