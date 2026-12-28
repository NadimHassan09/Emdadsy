/**
 * Finance database suite (problem tree FIN-0007 and later Finance leaves).
 * Runs against the seeded test database (CI `backend-db` job, or the local demo database).
 * Every case creates its own rows and removes them; test names start with the tree node ID.
 */
import { strict as assert } from 'node:assert';

import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import {
  applyReturnAdjustmentInTx,
  markCodReturnedInTx,
  rollBackReturnCodInTx,
} from '../../modules/cod/cod-lifecycle';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { COD_PAGE_VISIBLE_WHERE } from '../../modules/cod/cod-list-filter.util';
import { ExpectedReturnHoldService } from '../../modules/inventory/expected-return-hold.service';
import { ShippingAutoReturnService } from '../../modules/shipping/shipping-auto-return.service';
import { ProductsService } from '../../modules/products/products.service';
import { ClientBillingService } from '../../modules/client-portal/billing/client-billing.service';
import { FINANCE_RLS_TABLES } from '../../modules/finance/finance-rls-tables';
import {
  registerMissingValueField,
  unregisterMissingValueField,
  validateMoneyValue,
} from '../../modules/finance/missing-values/missing-value-fields';
import {
  MISSING_VALUE_NOTIFICATION_TYPE,
  MissingValuesService,
  flagMissingValue,
  flagUnmeasuredProducts,
} from '../../modules/finance/missing-values/missing-values.service';

import {
  FINANCE_TEST_COMPANY_ID,
  countFinanceRows,
  createDeliveredCodOrder,
  seedAdminId,
} from './finance-fixtures';
import { m8Cases } from './finance-m8.cases';
import { m10aCases } from './finance-m10a.cases';
import { m10bCases } from './finance-m10b.cases';
import { m11Cases } from './finance-m11.cases';
import { ownerExportCases } from './finance-owner-exports.cases';
import { m9Cases } from './finance-m9.cases';
import { m13Cases } from './finance-m13.cases';
import { closeM16App, m16Cases } from './finance-m16.cases';
import { m14Cases } from './finance-m14.cases';
import { m15Cases } from './finance-m15.cases';
import { m5Cases } from './finance-m5.cases';
import { m6Cases } from './finance-m6.cases';
import { m7Cases } from './finance-m7.cases';
import { m102Cases } from './finance-m1-02.cases';
import { m101Cases } from './finance-m1-01.cases';
import { m101bCases } from './finance-m1-01b.cases';
import { m103Cases } from './finance-m1-03.cases';
import { d142Cases } from './finance-d142.cases';
import { d143Cases } from './finance-d143.cases';
import { m107Cases } from './finance-m1-07.cases';
import { catchUpCases } from './finance-catchup.cases';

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
      // D-140: the cards count only COD of orders that are Delivered now.
      where: { AND: [{ companyId: FINANCE_TEST_COMPANY_ID }, COD_PAGE_VISIBLE_WHERE] },
      _count: { _all: true },
    });
    assert.equal(counts.returned, 0, 'D-140: returned COD is not counted');
    assert.equal(counts.invalidated, 0, 'D-140: Invalid COD is not counted');
    for (const r of real) assert.equal(counts[r.status], r._count._all, `count of ${r.status}`);
    assert.equal(
      counts.all,
      counts.pending + counts.available + counts.paid_out + counts.returned + counts.invalidated + counts.settled,
    );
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

// ---- Milestone 2: audit, missing values, currency, isolation -----------------------------------

async function financeAudits(resourceId: string, action: string) {
  return prisma.$queryRaw<{ previous_state: unknown; new_state: Record<string, unknown>; actor_role: string }[]>`
    SELECT previous_state, new_state, actor_role FROM audit_logs
    WHERE resource_id = ${resourceId}::uuid AND action = ${action} ORDER BY created_at`;
}

async function codChangesAreAudited() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '20.00' });
  try {
    await cod.setStatus(f.codRecordId, await staff('finance'), 'available');
    await cod.addManualAdjustment(f.codRecordId, await staff('finance'), { amount: -2.5, reason: 'carrier short' });
    const status = await financeAudits(f.codRecordId, 'finance.cod.status_changed');
    assert.equal(status.length, 1, 'one status audit row');
    assert.deepEqual(status[0].previous_state, { status: 'pending', availableAt: null });
    assert.equal(status[0].new_state.status, 'available');
    assert.equal(status[0].actor_role, 'finance');
    const adj = await financeAudits(f.codRecordId, 'finance.cod.adjusted');
    assert.equal(adj.length, 1, 'one adjustment audit row');
    assert.deepEqual(adj[0].previous_state, { currentAmount: '20' });
    assert.equal(adj[0].new_state.currentAmount, '17.5');
    assert.equal(adj[0].new_state.reason, 'carrier short');
  } finally {
    await f.cleanup();
  }
}

/** A temporary second company, so isolation can be shown between two tenants. */
async function withOtherCompany<T>(fn: (companyId: string) => Promise<T>): Promise<T> {
  const other = await prisma.company.create({
    data: { name: `Finance suite other ${randomUUID().slice(0, 6)}`, contactEmail: 'other@finance-suite.local' },
  });
  try {
    return await fn(other.id);
  } finally {
    await prisma.financeMissingValue.deleteMany({ where: { companyId: other.id } });
    await prisma.company.delete({ where: { id: other.id } });
  }
}

async function cleanupMarkers(ids: string[]) {
  await prisma.notification.deleteMany({ where: { referenceType: 'finance_missing_value', referenceId: { in: ids } } });
  await prisma.financeMissingValue.deleteMany({ where: { id: { in: ids } } });
}

const TEST_FIELD = { entityType: 'finance_suite_entity', field: 'test_fee' };

async function missingValueFlaggedOnce() {
  const entityId = randomUUID();
  const ids: string[] = [];
  try {
    const first = await prisma.$transaction((tx) =>
      flagMissingValue(tx, { companyId: FINANCE_TEST_COMPANY_ID, entityId, defaultValue: '0.00', ...TEST_FIELD }),
    );
    ids.push(first.id);
    const again = await prisma.$transaction((tx) =>
      flagMissingValue(tx, { companyId: FINANCE_TEST_COMPANY_ID, entityId, defaultValue: '0.00', ...TEST_FIELD }),
    );
    assert.equal(first.created, true);
    assert.equal(again.created, false, 'the same missing value is flagged once');
    assert.equal(again.id, first.id);
    const staffCount = await prisma.user.count({
      where: { status: 'active', role: { in: ['super_admin', 'wh_manager', 'finance'] } },
    });
    const notes = await prisma.notification.count({
      where: { type: MISSING_VALUE_NOTIFICATION_TYPE, referenceId: first.id },
    });
    assert.equal(notes, staffCount, 'each finance staff member is notified once');
  } finally {
    await cleanupMarkers(ids);
  }
}

async function missingValuesBulkCorrected() {
  const applied: string[] = [];
  registerMissingValueField({
    key: `${TEST_FIELD.entityType}.${TEST_FIELD.field}`,
    label: { en: 'Test fee', ar: 'Test fee' },
    validate: validateMoneyValue,
    apply: async (_tx, marker, value) => {
      applied.push(`${marker.entityId}=${value}`);
    },
  });
  const ids: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const r = await prisma.$transaction((tx) =>
        flagMissingValue(tx, {
          companyId: FINANCE_TEST_COMPANY_ID,
          entityId: randomUUID(),
          defaultValue: '0.00',
          ...TEST_FIELD,
        }),
      );
      ids.push(r.id);
    }
    const svc = new MissingValuesService(prisma as never, new CompanyAccessService(prisma as never));
    const admin = await staff('finance');
    await refused(svc.bulkCorrect(admin, { ids, value: '12.345', reason: 'from carrier invoice' }), 400);
    assert.equal(applied.length, 0, 'an invalid value changes nothing');

    const listed = await svc.list(admin, { field: TEST_FIELD.field } as never);
    assert.ok(ids.every((id) => listed.items.some((m: { id: string }) => m.id === id)), 'listed by field filter');

    const res = await svc.bulkCorrect(admin, { ids, value: '12.50', reason: 'from carrier invoice' });
    assert.equal(res.updated, 2);
    assert.equal(applied.length, 2, 'the value is written to each record');
    const rows = await prisma.financeMissingValue.findMany({ where: { id: { in: ids } } });
    assert.ok(rows.every((r) => r.status === 'resolved' && r.correctedValue === '12.50' && r.resolvedBy));
    for (const r of rows) {
      const audit = await financeAudits(r.entityId, 'finance.missing_value.corrected');
      assert.equal(audit.length, 1, 'one audit row per correction');
      assert.equal(audit[0].new_state.reason, 'from carrier invoice');
    }
    await refused(svc.bulkCorrect(admin, { ids, value: '1.00', reason: 'again' }), 400);
  } finally {
    unregisterMissingValueField(`${TEST_FIELD.entityType}.${TEST_FIELD.field}`);
    await cleanupMarkers(ids);
  }
}

async function unregisteredFieldRefused() {
  const ids: string[] = [];
  try {
    const r = await prisma.$transaction((tx) =>
      flagMissingValue(tx, {
        companyId: FINANCE_TEST_COMPANY_ID,
        entityType: 'finance_suite_entity',
        entityId: randomUUID(),
        field: 'not_registered',
        defaultValue: null,
      }),
    );
    ids.push(r.id);
    const svc = new MissingValuesService(prisma as never, new CompanyAccessService(prisma as never));
    await refused(svc.bulkCorrect(await staff('finance'), { ids, value: '1.00', reason: 'test' }), 400);
    await refused(svc.bulkCorrect(await staff('viewer'), { ids, value: '1.00', reason: 'test' }), 403);
    const row = await prisma.financeMissingValue.findUniqueOrThrow({ where: { id: r.id } });
    assert.equal(row.status, 'open', 'nothing is written for a field without a registered correction');
  } finally {
    await cleanupMarkers(ids);
  }
}

/** A role without BYPASSRLS, so the policies apply as they do for the application. */
async function asRlsProbe<T>(role: string, companyId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finance_rls_probe') THEN
      CREATE ROLE finance_rls_probe NOLOGIN NOBYPASSRLS;
    END IF; END $$;`);
  for (const t of FINANCE_RLS_TABLES) {
    await prisma.$executeRawUnsafe(`GRANT SELECT ON ${t} TO finance_rls_probe`);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE finance_rls_probe');
    await tx.$executeRaw`SELECT set_config('app.user_role', ${role}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
    return fn(tx);
  });
}

async function clientSeesOnlyOwnMarkers() {
  const meta = await prisma.$queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean; policies: number }[]>`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
           (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname) AS policies
    FROM pg_class c WHERE c.relname = ANY(${[...FINANCE_RLS_TABLES]})`;
  assert.equal(meta.length, FINANCE_RLS_TABLES.length, 'every finance table exists');
  for (const m of meta) {
    assert.ok(m.relrowsecurity && m.relforcerowsecurity, `${m.relname} has ENABLE and FORCE`);
    assert.equal(m.policies, 3, `${m.relname} has the three standard policies`);
  }

  await withOtherCompany(async (otherId) => {
    const mine = await prisma.$transaction((tx) =>
      flagMissingValue(tx, { companyId: FINANCE_TEST_COMPANY_ID, entityId: randomUUID(), defaultValue: null, ...TEST_FIELD }),
    );
    const theirs = await prisma.$transaction((tx) =>
      flagMissingValue(tx, { companyId: otherId, entityId: randomUUID(), defaultValue: null, ...TEST_FIELD }),
    );
    try {
      const ids = [mine.id, theirs.id];
      const clientSees = await asRlsProbe('client_admin', FINANCE_TEST_COMPANY_ID, (tx) =>
        tx.financeMissingValue.findMany({ where: { id: { in: ids } }, select: { id: true } }),
      );
      assert.deepEqual(clientSees.map((r) => r.id), [mine.id], 'a client sees only its own company');
      const noCompany = await asRlsProbe('client_admin', '', (tx) =>
        tx.financeMissingValue.count({ where: { id: { in: ids } } }),
      );
      assert.equal(noCompany, 0, 'a client without a company sees nothing');
      const staffSees = await asRlsProbe('finance', '', (tx) =>
        tx.financeMissingValue.count({ where: { id: { in: ids } } }),
      );
      assert.equal(staffSees, 2, 'finance staff see every company');
    } finally {
      await cleanupMarkers([mine.id, theirs.id]);
    }
  });
}

async function clientNeverSeesDraftInvoices() {
  const tag = randomUUID().slice(0, 8);
  const made = await Promise.all(
    (['draft', 'unpaid'] as const).map((status) =>
      prisma.invoice.create({
        data: {
          companyId: FINANCE_TEST_COMPANY_ID,
          invoiceNumber: `FIN-SUITE-${status}-${tag}`,
          invoiceSource: 'ad_hoc',
          status,
          totalAmount: new Prisma.Decimal('9.99'),
        },
      }),
    ),
  );
  const [draft, unpaid] = made;
  try {
    const svc = new ClientBillingService(prisma as never, null as never, null as never, null as never, null as never);
    const client = {
      id: await seedAdminId(prisma),
      email: null,
      fullName: 'Finance suite',
      role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID,
      companyName: 'QA',
    };
    const page = await svc.listInvoicesPage(client as never, { limit: 200, offset: 0 });
    const ids = page.items.map((i) => i.id);
    assert.ok(ids.includes(unpaid.id), 'issued invoice listed');
    assert.ok(!ids.includes(draft.id), 'draft invoice never listed');
    assert.equal(page.statusCounts.draft, undefined, 'no draft count for the client');
    const draftFilter = await svc.listInvoicesPage(client as never, { limit: 200, offset: 0, status: 'draft' });
    assert.ok(!draftFilter.items.some((i) => i.id === draft.id), 'asking for drafts does not show them');
    const row = page.items.find((i) => i.id === unpaid.id) as Record<string, unknown>;
    assert.equal((row.billingCycle as unknown) ?? null, null);
    assert.ok(!('rateSnapshot' in row) && !('settledBalanceBefore' in row), 'allow-listed fields only');
  } finally {
    await prisma.invoice.deleteMany({ where: { id: { in: made.map((m) => m.id) } } });
  }
}

// ---- Milestone 3: order data completeness ----------------------------------------------------

function productsService() {
  const audit = { log: async () => undefined, fromPrincipal: (_u: unknown, e: unknown) => e };
  return new ProductsService(
    prisma as never,
    new CompanyAccessService(prisma as never),
    audit as never,
    { emitProductCreated: () => undefined, emitProductUpdated: () => undefined } as never,
    { assertOperationalBilling: async () => undefined } as never,
  );
}

async function measurementsOptionalButNotRemovable() {
  const svc = productsService();
  const admin = await staff('super_admin');
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const made = await svc.create(admin, {
    companyId: FINANCE_TEST_COMPANY_ID,
    name: `Not measured ${tag}`,
    sku: `FINM-${tag}`,
  } as never);
  try {
    assert.equal(made.weightKg, null, 'a new product may be created without weight and dimensions');
    await svc.update(made.id, { weightKg: 0.25, lengthCm: 10, widthCm: 8, heightCm: 4 } as never, admin);
    for (const f of ['weightKg', 'lengthCm', 'widthCm', 'heightCm']) {
      await refused(svc.update(made.id, { [f]: null } as never, admin), 400);
    }
    const row = await prisma.product.findUniqueOrThrow({ where: { id: made.id } });
    assert.equal(row.weightKg?.toFixed(2), '0.25', 'the weight cannot be removed');
    assert.equal(row.heightCm?.toFixed(0), '4', 'the dimensions cannot be removed');
  } finally {
    await prisma.product.delete({ where: { id: made.id } });
  }
}

async function measuredAfterFirstInbound() {
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const product = await prisma.product.create({
    data: { companyId: FINANCE_TEST_COMPANY_ID, name: `New product ${tag}`, sku: `FINNEW-${tag}` },
  });
  const inbound = await prisma.inboundOrder.create({
    data: {
      currency: 'USD',
      companyId: FINANCE_TEST_COMPANY_ID,
      expectedArrivalDate: new Date(),
      createdBy: await seedAdminId(prisma),
      status: 'confirmed',
      lines: { create: [{ productId: product.id, expectedQuantity: 2, lineNumber: 1 }] },
    },
  });
  const markers = () =>
    prisma.financeMissingValue.findMany({ where: { entityType: 'product', entityId: product.id, field: 'measurements' } });
  try {
    await flagUnmeasuredProducts(prisma as never, { inboundOrderId: inbound.id });
    assert.equal((await markers()).length, 0, 'not listed before its inbound order is completed');

    await prisma.inboundOrder.update({ where: { id: inbound.id }, data: { status: 'completed', completedAt: new Date() } });
    await flagUnmeasuredProducts(prisma as never, { inboundOrderId: inbound.id });
    await flagUnmeasuredProducts(prisma as never);
    const listed = await markers();
    assert.equal(listed.length, 1, 'listed once however often it runs');
    assert.equal(listed[0].status, 'open');
    assert.equal(listed[0].entityLabel, product.sku);

    const admin = await staff('super_admin');
    await productsService().update(product.id, { weightKg: 1.5 } as never, admin);
    assert.equal((await markers())[0].status, 'open', 'weight alone is not enough');
    await productsService().update(product.id, { lengthCm: 20, widthCm: 10, heightCm: 5 } as never, admin);
    const closed = (await markers())[0];
    assert.equal(closed.status, 'resolved', 'weight and dimensions entered on the product close the marker');
    assert.match(closed.correctedValue ?? '', /1\.5.*kg.*20.*10.*5.*cm/);
  } finally {
    await prisma.financeMissingValue.deleteMany({ where: { entityId: product.id } });
    await prisma.inboundOrder.delete({ where: { id: inbound.id } });
    await prisma.product.delete({ where: { id: product.id } });
  }
}

// ---- Milestone 4: COD lifecycle integrity -------------------------------------------------------

async function codEvents(orderId: string, eventType: string) {
  return prisma.omsOrderEvent.count({ where: { omsOrderId: orderId, eventType } });
}

async function pendingBalance() {
  const acc = await prisma.clientFinancialAccount.findUnique({ where: { companyId: FINANCE_TEST_COMPANY_ID } });
  return acc?.pendingBalance.toString() ?? null;
}

async function revertThenDeliverKeepsOneRecord() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '40.00' });
  try {
    const admin = await staff('super_admin');
    const res = await cod.voidForDeliveryRevert(admin, f.orderId, 'Delivered by mistake');
    assert.deepEqual(res, { invalidated: true, codRecordId: f.codRecordId });
    let row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'invalidated', 'the record is invalidated, not deleted');
    assert.equal(row.invalidationReason, 'Delivered by mistake');
    assert.ok(row.invalidatedAt && row.invalidatedBy, 'who and when are kept');
    let order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(order.codStatus, null, 'the order has no active COD');

    const counts = await cod.statusCounts(admin, { companyId: FINANCE_TEST_COMPANY_ID } as never);
    // D-140: the record is kept (checked above) but the COD page no longer lists or counts it.
    assert.equal(counts.invalidated, 0, 'D-140: an invalidated COD is not on the COD page');
    const listed = await cod.list(admin, { companyId: FINANCE_TEST_COMPANY_ID, limit: 1000, offset: 0 } as never);
    assert.ok(!listed.items.some((i: { id: string }) => i.id === f.codRecordId), 'D-140: not listed either');

    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'delivered' } });
    await cod.generateForDeliveredOrder(admin, f.orderId);
    assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 1, 'still one record');
    row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'pending', 'the same record is Pending again');
    order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(order.codStatus, 'pending', 'the order status is derived from the record');
    assert.equal(await codEvents(f.orderId, 'cod.status_changed'), 2, 'pending→invalidated→pending history');
  } finally {
    await f.cleanup();
  }
}

async function deliveredTwiceCreatesOnce() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '15.00' });
  try {
    // Start from a delivered COD order whose record was not created yet.
    await prisma.codRecord.delete({ where: { id: f.codRecordId } });
    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { codGenerationStatus: 'pending', codStatus: null } });
    const before = await pendingBalance();
    const admin = await staff('super_admin');
    const a = await cod.generateForDeliveredOrder(admin, f.orderId);
    const b = await cod.generateForDeliveredOrder(admin, f.orderId);
    assert.equal(a?.id, b?.id, 'the second delivery path returns the same record');
    assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 1);
    assert.equal(await codEvents(f.orderId, 'cod.generated'), 1, 'one generation event');
    if (before !== null) {
      const after = await pendingBalance();
      assert.equal(new Prisma.Decimal(after!).minus(before).toString(), '15', 'the ledger moved once');
    }
  } finally {
    await f.cleanup();
  }
}

async function generationFailureRecordedAndRetried() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '9.00' });
  try {
    await prisma.codRecord.delete({ where: { id: f.codRecordId } });
    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { codAmount: null, codGenerationStatus: 'pending', codStatus: null } });
    const admin = await staff('super_admin');
    await refused(cod.generateForDeliveredOrder(admin, f.orderId), 400);
    const failed = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(failed.codGenerationStatus, 'failed');
    assert.match(failed.codGenerationError ?? '', /COD amount is 0/);
    const notes = await prisma.notification.count({ where: { type: 'cod_generation_failed', referenceId: f.orderId } });
    assert.ok(notes >= 1, 'finance staff are notified');

    await refused(cod.retryGeneration(f.orderId, await staff('wh_operator')), 403);
    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { codAmount: new Prisma.Decimal('9.00') } });
    await cod.retryGeneration(f.orderId, await staff('finance'));
    const ok = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(ok.codGenerationStatus, 'ok');
    assert.equal(ok.codGenerationError, null, 'the error is cleared on success');
    assert.equal(await prisma.codRecord.count({ where: { omsOrderId: f.orderId } }), 1);
  } finally {
    await prisma.notification.deleteMany({ where: { type: 'cod_generation_failed', referenceId: f.orderId } });
    await f.cleanup();
  }
}

/** A real return row for the order, so adjustments can point at it. */
async function createReturn(orderId: string) {
  const createdBy = await seedAdminId(prisma);
  return prisma.omsReturn.create({
    data: {
      companyId: FINANCE_TEST_COMPANY_ID,
      omsOrderId: orderId,
      createdBy,
    } as never,
    select: { id: true },
  });
}

async function returnAdjustmentErrorRollsBackTheReturn() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '30.00' });
  try {
    const ret = await createReturn(f.orderId);
    await prisma.codRecord.delete({ where: { id: f.codRecordId } });
    const actor = await staff('super_admin');
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await tx.omsOrder.update({ where: { id: f.orderId }, data: { status: 'returned' } });
        await applyReturnAdjustmentInTx(tx, {
          omsReturnId: ret.id, omsOrderId: f.orderId, amount: new Prisma.Decimal(10), actor,
        });
      }),
      /no COD record/,
    );
    const order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(order.status, 'delivered', 'the return change was not saved without its COD change');
  } finally {
    await f.cleanup();
  }
}

async function partialReturnLowersCodOnce() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '30.00' });
  try {
    const ret = await createReturn(f.orderId);
    const actor = await staff('super_admin');
    for (let i = 0; i < 2; i++) {
      await prisma.$transaction((tx) =>
        applyReturnAdjustmentInTx(tx, { omsReturnId: ret.id, omsOrderId: f.orderId, amount: new Prisma.Decimal(10), actor }),
      );
    }
    const rec = await cod.findById(f.codRecordId, actor);
    assert.equal(rec.currentAmount, '20', 'one adjustment of −10, original kept');
    assert.equal(rec.originalAmount, '30');
    assert.equal(rec.status, 'pending', 'a partial return keeps the COD pending');
  } finally {
    await f.cleanup();
  }
}

async function rollbackReversesAdjustmentAndInvalidates() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '30.00' });
  try {
    const ret = await createReturn(f.orderId);
    const actor = await staff('super_admin');
    await prisma.$transaction(async (tx) => {
      await applyReturnAdjustmentInTx(tx, { omsReturnId: ret.id, omsOrderId: f.orderId, amount: new Prisma.Decimal(30), actor });
      await markCodReturnedInTx(tx, { omsOrderId: f.orderId, actor, reason: 'fully returned' });
    });
    for (let i = 0; i < 2; i++) {
      await prisma.$transaction((tx) =>
        rollBackReturnCodInTx(tx, { omsReturnId: ret.id, omsOrderId: f.orderId, actor, reason: 'Return rolled back' }),
      );
    }
    const adjs = await prisma.codAdjustment.findMany({ where: { codRecordId: f.codRecordId }, orderBy: { createdAt: 'asc' } });
    assert.equal(adjs.length, 2, 'the adjustment is kept and one counter-entry added');
    assert.equal(adjs[1].reversesAdjustmentId, adjs[0].id, 'the counter-entry is linked');
    assert.equal(adjs[0].amount.plus(adjs[1].amount).toString(), '0');
    const row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'invalidated');
    assert.equal(await codEvents(f.orderId, 'cod.adjustment_reversed'), 1);
  } finally {
    await f.cleanup();
  }
}

async function manualAdjustmentNeedsReasonAndActiveCod() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '20.00' });
  try {
    const fin = await staff('finance');
    await refused(cod.addManualAdjustment(f.codRecordId, fin, { amount: -1, reason: '  ' }), 400);
    await refused(cod.addManualAdjustment(f.codRecordId, fin, { amount: -1 } as never), 400);
    await refused(cod.addManualAdjustment(f.codRecordId, fin, { amount: -20, reason: 'down to zero' }), 400);
    await cod.addManualAdjustment(f.codRecordId, fin, { amount: -5, reason: 'carrier short' });
    const after = await cod.findById(f.codRecordId, fin);
    assert.equal(after.currentAmount, '15', 'a correction above 0 is saved');
    assert.equal(await prisma.codAdjustment.count({ where: { codRecordId: f.codRecordId } }), 1);
    await cod.voidForDeliveryRevert(await staff('super_admin'), f.orderId, 'reverted');
    await refused(cod.addManualAdjustment(f.codRecordId, fin, { amount: -1, reason: 'carrier short' }), 409);
  } finally {
    await f.cleanup();
  }
}

async function clientReportHidesInvalidatedAndReturnedTotals() {
  const kept = await createDeliveredCodOrder(prisma, { codAmount: '11.00' });
  const reverted = await createDeliveredCodOrder(prisma, { codAmount: '13.00' });
  try {
    const admin = await staff('super_admin');
    await cod.voidForDeliveryRevert(admin, reverted.orderId, 'reverted');
    const svc = new ClientOmsOrdersService(prisma as never, null as never, null as never);
    const client = {
      id: await seedAdminId(prisma), email: null, fullName: 'Finance suite', role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID, companyName: 'QA',
    };
    const report = await svc.codReport(client, { offset: 0, limit: 1000 } as never);
    const ids = report.items.map((r: { id: string }) => r.id);
    assert.ok(ids.includes(kept.orderId));
    assert.ok(!ids.includes(reverted.orderId), 'an invalidated COD is not shown to the client');
  } finally {
    await kept.cleanup();
    await reverted.cleanup();
  }
}

/** D-140 (owner 2026-12-16): the COD pages show only COD of orders that are Delivered now. */
async function codPagesShowOnlyDeliveredOrders() {
  const kept = await createDeliveredCodOrder(prisma, { codAmount: '21.00' });
  const returned = await createDeliveredCodOrder(prisma, { codAmount: '22.00' });
  const returning = await createDeliveredCodOrder(prisma, { codAmount: '23.00' });
  try {
    const actor = await staff('super_admin');
    await prisma.$transaction(async (tx) => {
      await tx.omsOrder.update({ where: { id: returned.orderId }, data: { status: 'returned' } });
      await markCodReturnedInTx(tx, { omsOrderId: returned.orderId, actor, reason: 'fully returned' });
    });
    // Delivered, then a return was started: the COD record stays Pending but the order is not Delivered now.
    await prisma.omsOrder.update({ where: { id: returning.orderId }, data: { status: 'return_pending_receipt' } });

    const page = await cod.list(actor, { companyId: FINANCE_TEST_COMPANY_ID, limit: 1000, offset: 0 } as never);
    const listed = page.items.map((i: { id: string }) => i.id);
    assert.ok(listed.includes(kept.codRecordId), 'the delivered order is listed');
    assert.ok(!listed.includes(returned.codRecordId), 'a returned order is not listed');
    assert.ok(!listed.includes(returning.codRecordId), 'an order no longer Delivered is not listed');
    const asReturned = await cod.list(actor, { companyId: FINANCE_TEST_COMPANY_ID, status: 'returned', limit: 1000, offset: 0 } as never);
    assert.equal(asReturned.total, 0, 'the Returned filter finds nothing');

    const svc = new ClientOmsOrdersService(prisma as never, null as never, null as never);
    const client = {
      id: await seedAdminId(prisma), email: null, fullName: 'Finance suite', role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID, companyName: 'QA',
    };
    const report = await svc.codReport(client, { offset: 0, limit: 1000 } as never);
    const ids = report.items.map((r: { id: string }) => r.id);
    assert.ok(ids.includes(kept.orderId), 'client: the delivered order is listed');
    assert.ok(!ids.includes(returned.orderId), 'client: a returned order is not listed');
    assert.ok(!ids.includes(returning.orderId), 'client: an order no longer Delivered is not listed');
    assert.equal(report.summary.statusCounts.returned, 0, 'client: nothing counted as returned');

    const stillThere = await prisma.codRecord.findMany({
      where: { id: { in: [returned.codRecordId, returning.codRecordId] } }, select: { id: true },
    });
    assert.equal(stillThere.length, 2, 'the records stay in the database for finance');
  } finally {
    await kept.cleanup();
    await returned.cleanup();
    await returning.cleanup();
  }
}

async function clientReportIgnoresOldCodBeforeDelivery() {
  // Client report (2026-12-07): the old system made COD records before delivery. They stay in the
  // database (D-002, D-124) but the client never sees or counts them (FIN-0052, R-010).
  const delivered = await createDeliveredCodOrder(prisma, { codAmount: '20.00' });
  const notDelivered = await createDeliveredCodOrder(prisma, { codAmount: '500.00', status: 'out_for_delivery' });
  try {
    const old = await prisma.codRecord.create({
      data: {
        companyId: FINANCE_TEST_COMPANY_ID,
        omsOrderId: notDelivered.orderId,
        originalAmount: '500.00',
        currency: 'USD',
        status: 'pending',
        accountAmount: '500.00',
        createdBy: await seedAdminId(prisma),
      },
      select: { id: true },
    });
    const svc = new ClientOmsOrdersService(prisma as never, null as never, null as never);
    const client = {
      id: await seedAdminId(prisma), email: null, fullName: 'Finance suite', role: 'client_admin' as const,
      companyId: FINANCE_TEST_COMPANY_ID, companyName: 'QA',
    };
    const all = await svc.codReport(client, { offset: 0, limit: 1000 } as never);
    const ids = all.items.map((r: { id: string }) => r.id);
    assert.ok(ids.includes(delivered.orderId), 'the delivered order is listed');
    assert.ok(!ids.includes(notDelivered.orderId), 'an old COD record on an undelivered order is not listed');
    const pending = await svc.codReport(client, { offset: 0, limit: 1000, codStatus: 'pending' } as never);
    assert.ok(
      !pending.items.some((r: { id: string }) => r.id === notDelivered.orderId),
      'nor counted under Pending collection',
    );
    const stillThere = await prisma.codRecord.findUnique({ where: { id: old.id }, select: { status: true } });
    assert.equal(stillThere?.status, 'pending', 'the old record itself is untouched (D-002, D-124)');
  } finally {
    await delivered.cleanup();
    await notDelivered.cleanup();
  }
}

async function returnPendingReceiptKeepsCod() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '18.00' });
  try {
    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'return_pending_receipt' } });
    let row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'pending', 'the COD is untouched while the return waits for receipt');
    await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'delivered' } });
    const again = await cod.generateForDeliveredOrder(await staff('super_admin'), f.orderId);
    assert.equal(again?.id, f.codRecordId, 'delivered again keeps the same record');
    row = await prisma.codRecord.findUniqueOrThrow({ where: { id: f.codRecordId } });
    assert.equal(row.status, 'pending');
    assert.equal(await codEvents(f.orderId, 'cod.generated'), 0, 'nothing generated twice');
  } finally {
    await f.cleanup();
  }
}

/**
 * The real "Confirm return receipt" service call (owner report, OMS-2026-00147): a return of part of
 * the order lowers the COD and puts the order back to Delivered; returning the rest marks it returned.
 * Stock movements are stubbed: this case checks the order and COD outcome only.
 */
async function confirmReceiptOfPartialThenRest() {
  const f = await createDeliveredCodOrder(prisma, { codAmount: '10.00' });
  try {
    const admin = await staff('super_admin');
    const adminId: string = await seedAdminId(prisma);
    await prisma.omsOrderLine.updateMany({
      where: { omsOrderId: f.orderId },
      data: { requestedQuantity: new Prisma.Decimal(2), unitPrice: new Prisma.Decimal(5), lineTotal: new Prisma.Decimal(10) },
    });
    const location = await prisma.location.findFirstOrThrow({ where: { status: 'active' }, select: { id: true } });
    const svc = new ShippingAutoReturnService(
      prisma as never,
      { emitOmsOrderEvent: () => undefined, emitOmsReturnEvent: () => undefined } as never,
      { upsertPositiveWithMeta: async () => undefined } as never,
      { appendIfAbsent: async () => undefined } as never,
      cod as never,
      new ExpectedReturnHoldService(prisma as never),
    );
    const startReturn = async () => {
      const ret = await createReturn(f.orderId);
      await prisma.omsReturnLine.create({
        data: { omsReturnId: ret.id, productId: f.productId, quantity: 1, unitPrice: 5, lineTotal: 5, lineNumber: 1 },
      });
      const before = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId }, select: { status: true } });
      await prisma.omsOrder.update({ where: { id: f.orderId }, data: { status: 'return_pending_receipt' } });
      await prisma.omsOrderEvent.create({
        data: {
          omsOrderId: f.orderId, companyId: FINANCE_TEST_COMPANY_ID, eventType: 'oms.return_pending_receipt',
          createdBy: adminId, payload: { omsReturnId: ret.id, previousStatus: before.status },
        },
      });
      return ret.id;
    };

    const first = await svc.confirmWarehouseReturnReceipt(admin, await startReturn(), undefined, location.id);
    assert.equal(first.success, true, first.message);
    let order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(order.status, 'delivered', 'a partial return puts the order back to Delivered');
    let rec = await cod.findById(f.codRecordId, admin);
    assert.equal(rec.status, 'pending', 'the COD stays active');
    assert.equal(rec.currentAmount, '5', 'the COD is lowered by the returned line');

    const second = await svc.confirmWarehouseReturnReceipt(admin, await startReturn(), undefined, location.id);
    assert.equal(second.success, true, second.message);
    order = await prisma.omsOrder.findUniqueOrThrow({ where: { id: f.orderId } });
    assert.equal(order.status, 'returned', 'returning the rest marks the order returned');
    rec = await cod.findById(f.codRecordId, admin);
    assert.equal(rec.status, 'returned');
  } finally {
    await f.cleanup();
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
  { name: 'FIN-0006 COD status change and adjustment each write one finance audit row', run: codChangesAreAudited },
  { name: 'FIN-0009 a missing value is flagged once and finance staff are notified', run: missingValueFlaggedOnce },
  { name: 'FIN-0009 bulk correction writes the value, resolves the markers and audits each', run: missingValuesBulkCorrected },
  { name: 'FIN-0009 a field without a registered correction is refused and nothing changes', run: unregisteredFieldRefused },
  { name: 'FIN-0211 a client principal sees only its own company finance rows', run: clientSeesOnlyOwnMarkers },
  { name: 'FIN-0003 client invoice list never shows drafts or internal fields', run: clientNeverSeesDraftInvoices },
  {
    name: 'FIN-0011 a product may be created without weight and dimensions; once entered they cannot be removed',
    run: measurementsOptionalButNotRemovable,
  },
  {
    name: 'FIN-0011 after its first completed inbound an unmeasured product is listed once and closed when measured',
    run: measuredAfterFirstInbound,
  },
  { name: 'FIN-0044 a delivery revert invalidates the COD; delivering again reactivates the same record', run: revertThenDeliverKeepsOneRecord },
  { name: 'FIN-0041 every delivered path creates the COD once', run: deliveredTwiceCreatesOnce },
  { name: 'FIN-0042 a failed COD generation is stored, notified and retried', run: generationFailureRecordedAndRetried },
  { name: 'FIN-0046 a return whose COD change fails is not saved', run: returnAdjustmentErrorRollsBackTheReturn },
  { name: 'FIN-0050 a partial return lowers the COD once and keeps it pending', run: partialReturnLowersCodOnce },
  { name: 'FIN-0048 a rolled back return keeps its adjustment, adds one counter-entry and invalidates the COD', run: rollbackReversesAdjustmentAndInvalidates },
  { name: 'FIN-0049 a manual COD correction needs a reason, an active COD and leaves the amount above 0', run: manualAdjustmentNeedsReasonAndActiveCod },
  { name: 'FIN-0054 the client COD report hides an invalidated COD', run: clientReportHidesInvalidatedAndReturnedTotals },
  { name: 'D-140 the COD pages show only COD of orders that are Delivered now', run: codPagesShowOnlyDeliveredOrders },
  { name: 'FIN-0052 an old COD record on an undelivered order is not shown or counted for the client', run: clientReportIgnoresOldCodBeforeDelivery },
  { name: 'FIN-0047 a return waiting for receipt keeps the COD; delivered again keeps the same record', run: returnPendingReceiptKeepsCod },
  { name: 'FIN-0050 confirming receipt of a partial return lowers the COD and keeps the order delivered; the rest marks it returned', run: confirmReceiptOfPartialThenRest },
  // Milestone 8: billing plan.
  ...m8Cases(prisma),
  // Milestone 14
  ...m14Cases(prisma),
  // Milestone 5: shipping fee and carrier cost.
  ...m5Cases(prisma),
  // Milestone 10 part A: settlement foundation (behind the go-live switch).
  ...m10aCases(prisma),
  ...m11Cases(prisma),
  ...m10bCases(prisma),
  // Milestone 6: carrier events.
  ...m6Cases(prisma),
  // Milestone 7: cancellation and revert.
  ...m7Cases(prisma),
  // Milestone 9: eligibility.
  ...m9Cases(prisma),
  // Milestone 15: resource volume (informational) and the retired automatic exchange rate.
  ...m15Cases(prisma),
  // Milestone 13: retirement and go-live.
  ...m13Cases(prisma),
  // M1-02 (D-126): delivery revert refused while the COD is Available; finance writers only.
  ...m102Cases(prisma),
  // M1-01 (D-127): dispatch and revert land on Out for delivery; a failed attempt is a movement entry.
  ...m101Cases(prisma),
  // M1-01b (D-127): movement labels, staff entries, the per-carrier webhook switch, store-only polling.
  ...m101bCases(prisma),
  ...m103Cases(prisma),
  // D-142: a delivered order's COD set to 0 for a broken product (staff only).
  ...d142Cases(prisma),
  // D-143: every money amount of a settlement line is editable on a Draft or Issued settlement.
  ...d143Cases(prisma),
  // M1-07 (D-131): order editing before picking, COD recalculation, carrier change before handover.
  ...m107Cases(prisma),
  // 2026-12-12: post-release carrier catch-up (webhooks missed while production was closed).
  ...catchUpCases(prisma),
  // Owner 2026-12-07: exports follow the ticked rows and the nested group-by levels.
  ...ownerExportCases(prisma),
  // Milestone 16: end-to-end scenarios over HTTP (boots the whole application; keep last).
  ...m16Cases(prisma),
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
  await closeM16App();
  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
  console.log(`\n${cases.length - failed}/${cases.length} finance integration checks passed.`);
  // The booted application (Milestone 16) leaves timers behind; the checks are done.
  process.exit(0);
}

main();
