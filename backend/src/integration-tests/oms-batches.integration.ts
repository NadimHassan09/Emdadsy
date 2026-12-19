/**
 * Owner 2026-12-19: a batch is a label on orders in the OMS orders list (no batch pages). Against a real
 * database: optional name + automatic ID, mixed statuses, an order in several batches,
 * the batch filter and its status counts, group by batch with paging, the export, and remove.
 *
 * Run: npm run test:integration:batches
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

// Prevent BackupStorageService.onModuleInit from creating /var/lib/emdad-wms on non-root CI runners (as m1-10).
process.env.BACKUP_ENABLED = process.env.BACKUP_ENABLED ?? 'false';
process.env.BACKUP_STORAGE_PATH = process.env.BACKUP_STORAGE_PATH ?? join(os.tmpdir(), 'emdad-batches-backups');
import {
  OmsOrderStatus,
  Prisma,
  PrismaClient,
  ProductStatus,
  ProductTrackingType,
  ProductUom,
  UserRole,
  UserStatus,
} from '@prisma/client';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { OmsBatchService } from '../modules/oms/oms-batch.service';

const prisma = new PrismaClient();
const RUN_TAG = `batches-${randomUUID().slice(0, 8)}`;
const createdOrderIds: string[] = [];
const createdBatchIds: string[] = [];
const createdProductIds: string[] = [];
const createdCompanyIds: string[] = [];
const createdBillingPlanIds: string[] = [];


async function cleanup() {
  for (const id of createdBatchIds) await prisma.omsBatch.delete({ where: { id } }).catch(() => undefined);
  for (const id of createdOrderIds) {
    await prisma.notification.deleteMany({ where: { referenceId: id } }).catch(() => undefined);
    await prisma.codRecord.deleteMany({ where: { omsOrderId: id } }).catch(() => undefined);
    await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: id } }).catch(() => undefined);
    const row = await prisma.omsOrder.findUnique({ where: { id }, select: { outboundOrderId: true } }).catch(() => null);
    await prisma.omsOrderLine.deleteMany({ where: { omsOrderId: id } }).catch(() => undefined);
    await prisma.omsOrder.delete({ where: { id } }).catch(() => undefined);
    if (row?.outboundOrderId) {
      await prisma.stockReservation.deleteMany({ where: { outboundOrderId: row.outboundOrderId } }).catch(() => undefined);
      await prisma.outboundOrderLine.deleteMany({ where: { outboundOrderId: row.outboundOrderId } }).catch(() => undefined);
      await prisma.outboundOrder.delete({ where: { id: row.outboundOrderId } }).catch(() => undefined);
    }
  }
  for (const planId of createdBillingPlanIds) {
    await prisma.billingCycle.deleteMany({ where: { billingPlanId: planId } }).catch(() => undefined);
    await prisma.billingPlan.delete({ where: { id: planId } }).catch(() => undefined);
  }
  for (const id of createdProductIds) await prisma.product.delete({ where: { id } }).catch(() => undefined);
  for (const id of createdCompanyIds) {
    await prisma.$executeRaw`DELETE FROM audit_logs WHERE company_id = ${id}::uuid`.catch(() => undefined);
    await prisma.company.delete({ where: { id } }).catch(() => undefined);
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  let failures = 0;
  const run = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`  ok  ${name}`);
    } catch (err) {
      failures += 1;
      console.error(`  FAIL ${name}\n`, err);
    }
  };
  try {
    const orders = app.get(OmsOrdersService);
    const batches = app.get(OmsBatchService);

    const company = await prisma.company.create({
      data: { name: `Batches Co ${RUN_TAG}`, contactEmail: `${RUN_TAG}@test.local`, status: 'active' },
      select: { id: true },
    });
    createdCompanyIds.push(company.id);
    // An order can be created only for a client with an active billing plan (as m1-10).
    const billingPlan = await prisma.billingPlan.create({
      data: { companyId: company.id, active: true, cycleLengthDays: 30 },
      select: { id: true },
    });
    createdBillingPlanIds.push(billingPlan.id);
    const product = await prisma.product.create({
      data: {
        companyId: company.id,
        sku: `SKU-${RUN_TAG}`.toUpperCase(),
        name: `Batches product`,
        uom: ProductUom.piece,
        trackingType: ProductTrackingType.none,
        status: ProductStatus.active,
      },
      select: { id: true },
    });
    createdProductIds.push(product.id);
    const adminRow = await prisma.user.findFirstOrThrow({
      where: { role: UserRole.super_admin, status: UserStatus.active },
      select: { id: true, email: true },
    });
    const admin: AuthPrincipal = {
      id: adminRow.id,
      email: adminRow.email,
      role: UserRole.super_admin,
      companyId: null,
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };

    const order = async (status: OmsOrderStatus) => {
      const o = await prisma.omsOrder.create({
        data: {
          companyId: company.id,
          status,
          destinationAddress: 'Damascus, Mazzeh',
          city: 'Damascus',
          recipientName: 'Test Recipient',
          recipientPhone: '+963991234567',
          requiredShipDate: new Date(),
          currency: 'USD',
          createdBy: adminRow.id,
          lines: { create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), lineNumber: 1 }] },
        },
        select: { id: true },
      });
      createdOrderIds.push(o.id);
      return o.id;
    };
    const S = OmsOrderStatus;
    // a..e: oldest to newest. Deliberately different statuses.
    const a = await order(S.waiting_for_confirmation);
    const b = await order(S.delivered);
    const c = await order(S.out_for_delivery);
    const d = await order(S.waiting_for_confirmation);
    const e = await order(S.waiting_for_confirmation);
    type RowBatch = { id: string; batchNumber: string; name: string | null; matchingCount: number };
    type Row = { id: string; batches?: RowBatch[]; groupBatch?: RowBatch | null };
    const list = async (user: AuthPrincipal, q: object) => {
      const res = await orders.list(user, { companyId: company.id, limit: 50, offset: 0, ...q } as never);
      return { total: res.total, rows: res.items as unknown as Row[], ids: res.items.map((r) => r.id) };
    };
    const made = async (ids: string[], name?: string) => {
      const x = await batches.create(admin, ids, name);
      createdBatchIds.push(x.id);
      return x;
    };
    let first!: { id: string; batchNumber: string };
    let second!: { id: string; batchNumber: string };

    await run('1 the name is optional, the ID is automatic, and the orders can be at different statuses', async () => {
      first = await made([a, b, c]);
      assert.match(first.batchNumber, /^BATCH-\d+$/);
      const res = await list(admin, { batchId: first.id });
      assert.deepEqual([...res.ids].sort(), [a, b, c].sort(), 'only the orders of the batch');
      assert.equal(res.rows[0].batches?.[0].batchNumber, first.batchNumber);
      assert.equal(res.rows[0].batches?.[0].name, null);
    });

    await run('2 the status cards count only the batch', async () => {
      const nav = await orders.statusNavCounts(admin, { companyId: company.id, batchId: first.id } as never);
      assert.equal(nav.total, 3);
      assert.equal(nav.byStatus.delivered, 1);
      assert.equal(nav.byStatus.waiting_for_confirmation, 1);
      const waiting = await list(admin, { batchId: first.id, status: S.waiting_for_confirmation });
      assert.deepEqual(waiting.ids, [a]);
      assert.equal(waiting.rows[0].batches?.[0].matchingCount, 1, 'the group count follows the filters');
    });

    /** The rows as "order@batch" in the order they are listed. */
    const groupedRows = (rows: Row[]) =>
      rows.map((r) => `${names[r.id]}@${r.groupBatch ? r.groupBatch.batchNumber : '-'}`);
    const names: Record<string, string> = { [a]: 'a', [b]: 'b', [c]: 'c', [d]: 'd', [e]: 'e' };

    await run('3 an order can be in several batches: adding it to one never takes it out of another', async () => {
      second = await made([a, d], 'Second');
      assert.deepEqual([...(await list(admin, { batchId: second.id })).ids].sort(), [a, d].sort());
      assert.deepEqual([...(await list(admin, { batchId: first.id })).ids].sort(), [a, b, c].sort());
      const row = (await list(admin, {})).rows.find((r) => r.id === a);
      assert.deepEqual(row?.batches?.map((x) => [x.id, x.matchingCount]), [[second.id, 2], [first.id, 3]], 'newest first');
      assert.equal(row?.groupBatch, null, 'no group when the list is not grouped by batch');
      await assert.rejects(() => batches.addOrders(admin, first.id, [a]), /already in this batch/);
      const added = await batches.addOrders(admin, first.id, [a, d]);
      assert.deepEqual([added.added, added.alreadyActive], [1, 1]);
      await batches.removeOrders(admin, first.id, [d]);
      const again = await batches.addOrders(admin, first.id, [d]);
      assert.equal(again.reactivated, 1, 'an order removed before can come back');
      await batches.removeOrders(admin, first.id, [d]);
    });

    await run('4 the plain list and the status counts have each order once', async () => {
      const plain = await list(admin, {});
      assert.deepEqual(plain.ids, [e, d, c, b, a], 'group by None: newest order first, nobody twice');
      assert.equal(plain.total, 5);
      assert.equal((await orders.statusNavCounts(admin, { companyId: company.id } as never)).total, 5);
    });

    await run('5 group by batch: the order is under each of its batches; pages never repeat or skip a row', async () => {
      const all = await list(admin, { groupBy: ['batch'] });
      const [one, two] = [first.batchNumber, second.batchNumber];
      assert.deepEqual(groupedRows(all.rows), [`d@${two}`, `a@${two}`, `c@${one}`, `b@${one}`, `a@${one}`, 'e@-']);
      assert.equal(all.total, 6, 'the pager counts rows');
      const paged: string[] = [];
      for (let offset = 0; offset < 8; offset += 2)
        paged.push(...groupedRows((await list(admin, { groupBy: ['batch'], limit: 2, offset })).rows));
      assert.deepEqual(paged, groupedRows(all.rows));
      const only = await list(admin, { groupBy: ['batch'], batchId: first.id });
      assert.deepEqual(groupedRows(only.rows), [`c@${one}`, `b@${one}`, `a@${one}`], 'the filter shows one batch only');
      assert.equal(only.total, 3);
    });

    await run('6 batch as the second level, and search by ID or by name', async () => {
      const grouped = await list(admin, { groupBy: ['client', 'batch'] });
      const [one, two] = [first.batchNumber, second.batchNumber];
      assert.deepEqual(groupedRows(grouped.rows), [`c@${one}`, `b@${one}`, `a@${one}`, `d@${two}`, `a@${two}`, 'e@-']);
      assert.equal(grouped.total, 6);
      assert.deepEqual((await batches.list(admin, second.batchNumber)).map((x) => x.id), [second.id]);
      assert.ok((await batches.list(admin, 'second')).some((x) => x.id === second.id));
    });

    await run('7 the export has one row per order and names every batch of it', async () => {
      const file = await orders.listForExport(admin, { companyId: company.id, groupBy: ['batch'] } as never, { maxRows: 100 });
      assert.equal(file.items.length, 5, 'money is never counted twice');
      const labels = new Map(file.items.map((x) => [x.id, x.groupLabels[0]]));
      assert.equal(labels.get(a), `${second.batchNumber} · Second, ${first.batchNumber}`);
      assert.equal(labels.get(e), '—');
    });

    await run('8 remove from one batch: the order stays in the other, unchanged; an empty batch is not listed', async () => {
      assert.equal((await batches.removeOrders(admin, second.id, [a, d])).updated, 2);
      assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: a } })).status, S.waiting_for_confirmation);
      assert.deepEqual([...(await list(admin, { batchId: first.id })).ids].sort(), [a, b, c].sort());
      assert.equal((await batches.list(admin, second.batchNumber)).length, 0);
      await assert.rejects(() => batches.removeOrders(admin, second.id, [d]));
    });

    await run('9 a client never sees a batch and cannot filter by one', async () => {
      const client = { ...admin, role: UserRole.client_admin, companyId: company.id, tenantScope: 'restricted', authorizedCompanyIds: [company.id] } as AuthPrincipal;
      const res = await list(client, { batchId: first.id, groupBy: ['batch'] });
      assert.equal(res.total, 5);
      assert.ok(res.rows.every((r) => !('batches' in r) && !('groupBatch' in r)));
    });
  } finally {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  }
  if (failures > 0) {
    console.error(`OMS batches: ${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('OMS batches: all checks passed');
  // The app's schedulers keep Node alive after app.close(): exit like the other suites (m1-10).
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup().catch(() => undefined);
  await prisma.$disconnect();
  process.exit(1);
});
