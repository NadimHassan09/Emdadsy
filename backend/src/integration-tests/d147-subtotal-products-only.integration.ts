/**
 * D-147 — COD and the shipping fee are never added together (owner 2026-12-18).
 *
 * The order subtotal / total used to be "products + shipping fee", so a $15 COD with a $3 fee showed
 * an $18 total on the order pages, the client dashboard, the Google Sheets export and the reports.
 * Against a real database these checks prove:
 *   1. A new order stores subtotal = products only.
 *   2. Changing the shipping fee (Edit shipping fee action and the order edit form) keeps the subtotal
 *      at the products total and never touches the COD.
 *   3. The order details (admin + client serializer) show subtotal = total = products, fee apart.
 *   4. The waybill data total is the products total.
 *   5. The data migration fixes only orders stored as "products + fee" and leaves every other order.
 *
 * Run: npm run test:integration:d147
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

// Prevent BackupStorageService.onModuleInit from creating /var/lib/emdad-wms on non-root CI runners (as m1-10).
process.env.BACKUP_ENABLED = process.env.BACKUP_ENABLED ?? 'false';
process.env.BACKUP_STORAGE_PATH = process.env.BACKUP_STORAGE_PATH ?? join(os.tmpdir(), 'emdad-d147-backups');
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
import { OmsWaybillService } from '../modules/oms/oms-waybill.service';

const prisma = new PrismaClient();
const RUN_TAG = `d147-${randomUUID().slice(0, 8)}`;
const createdOrderIds: string[] = [];
const createdProductIds: string[] = [];
const createdCompanyIds: string[] = [];
const createdBillingPlanIds: string[] = [];

const MIGRATION_SQL = readFileSync(
  join(__dirname, '..', '..', 'prisma', 'migrations', '20270220120000_oms_subtotal_products_only', 'migration.sql'),
  'utf8',
);

async function cleanup() {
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
    const waybills = app.get(OmsWaybillService);

    const company = await prisma.company.create({
      data: { name: `D147 Co ${RUN_TAG}`, contactEmail: `${RUN_TAG}@test.local`, status: 'active' },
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
        name: `D147 product`,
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

    /** A COD order: 1 product at $15, our shipping fee $3, stored the old way (subtotal 18). */
    const rawOrder = async (opts: { subtotal: number; fee: number; lineTotal?: number | null; unitPrice?: number | null }) => {
      const o = await prisma.omsOrder.create({
        data: {
          companyId: company.id,
          status: OmsOrderStatus.confirmed,
          destinationAddress: 'Damascus, Mazzeh',
          city: 'Damascus',
          district: 'Mazzeh',
          addressLine1: 'Main St 1',
          recipientName: 'Test Recipient',
          recipientPhone: '+963991234567',
          requiredShipDate: new Date(),
          paymentMethod: 'COD',
          subtotal: new Prisma.Decimal(opts.subtotal),
          shippingFee: new Prisma.Decimal(opts.fee),
          codAmount: new Prisma.Decimal(15),
          currency: 'USD',
          createdBy: adminRow.id,
          lines: {
            create: [
              {
                productId: product.id,
                requestedQuantity: new Prisma.Decimal(1),
                unitPrice: opts.unitPrice === null ? null : new Prisma.Decimal(opts.unitPrice ?? 15),
                lineTotal: opts.lineTotal === null ? null : new Prisma.Decimal(opts.lineTotal ?? 15),
                lineNumber: 1,
              },
            ],
          },
        },
        select: { id: true },
      });
      createdOrderIds.push(o.id);
      return o.id;
    };
    const stored = (id: string) =>
      prisma.omsOrder.findUniqueOrThrow({ where: { id }, select: { subtotal: true, shippingFee: true, codAmount: true } });

    await run('1 a new order stores subtotal = products only', async () => {
      const created = (await orders.create(
        admin,
        {
          companyId: company.id,
          requiredShipDate: new Date().toISOString().slice(0, 10),
          recipientName: 'Test Recipient',
          recipientPhone: '+963991234567',
          // A real Syria address (governorate / city / neighbourhood), as the create form requires.
          city: 'دمشق',
          district: 'دمشق',
          addressLine1: 'أبو رمانة',
          destinationAddress: 'دمشق، أبو رمانة',
          paymentMethod: 'COD',
          shippingFee: 3,
          currency: 'USD',
          lines: [{ productId: product.id, requestedQuantity: 1, unitPrice: 15 }],
        } as never,
        { provisionOutbound: false },
      )) as { id: string };
      createdOrderIds.push(created.id);
      const row = await stored(created.id);
      assert.equal(row.subtotal?.toString(), '15', 'subtotal = products, never products + fee');
      assert.equal(row.codAmount?.toString(), '15', 'COD = products');
    });

    await run('2a the Edit shipping fee action keeps subtotal = products and the COD as it is', async () => {
      const id = await rawOrder({ subtotal: 15, fee: 3 });
      await orders.adjustShippingFee(admin, id, { shippingFee: 4, reason: 'D-147 test' });
      const row = await stored(id);
      assert.equal(row.shippingFee?.toString(), '4');
      assert.equal(row.subtotal?.toString(), '15');
      assert.equal(row.codAmount?.toString(), '15');
    });

    await run('2b the shipping fee typed in the order edit form keeps subtotal = products', async () => {
      const id = await rawOrder({ subtotal: 15, fee: 3 });
      await orders.update(id, admin, { shippingFee: 5 } as never);
      const row = await stored(id);
      assert.equal(row.shippingFee?.toString(), '5');
      assert.equal(row.subtotal?.toString(), '15');
      assert.equal(row.codAmount?.toString(), '15');
    });

    await run('3 order details show subtotal = total = products, the fee apart', async () => {
      const id = await rawOrder({ subtotal: 18, fee: 3 });
      const view = (await orders.findById(id, admin)) as { subtotal: string | null; total: string | null; shippingFee: unknown; codAmount: unknown };
      assert.equal(view.subtotal, '15');
      assert.equal(view.total, '15');
      assert.equal(Number(view.shippingFee), 3);
      assert.equal(Number(view.codAmount), 15);
    });

    await run('4 the waybill data total is the products total', async () => {
      const id = await rawOrder({ subtotal: 15, fee: 3 });
      const data = (await waybills.getWaybillData(id, admin)) as unknown as { financials: { total: number; codAmount: number; shippingFee: number } };
      const pricing = data.financials;
      assert.ok(pricing, 'the waybill data has its money block');
      assert.equal(pricing!.total, 15);
      assert.equal(pricing!.codAmount, 15);
    });

    await run('5 the migration fixes only orders stored as products + fee', async () => {
      const wrong = await rawOrder({ subtotal: 18, fee: 3 });
      const right = await rawOrder({ subtotal: 15, fee: 3 });
      const typed = await rawOrder({ subtotal: 40, fee: 3 });
      const noFee = await rawOrder({ subtotal: 15, fee: 0 });
      const noPrice = await rawOrder({ subtotal: 18, fee: 3, lineTotal: null, unitPrice: null });
      await prisma.$executeRawUnsafe(MIGRATION_SQL);
      assert.equal((await stored(wrong)).subtotal?.toString(), '15', '18 = 15 + 3 is fixed to 15');
      assert.equal((await stored(right)).subtotal?.toString(), '15');
      assert.equal((await stored(typed)).subtotal?.toString(), '40', 'a subtotal that is not products + fee is left');
      assert.equal((await stored(noFee)).subtotal?.toString(), '15');
      assert.equal((await stored(noPrice)).subtotal?.toString(), '18', 'lines without a price are left');
      for (const id of [wrong, right, typed, noFee, noPrice]) {
        assert.equal((await stored(id)).codAmount?.toString(), '15', 'the COD is never touched');
      }
      await prisma.$executeRawUnsafe(MIGRATION_SQL);
      assert.equal((await stored(wrong)).subtotal?.toString(), '15', 're-running changes nothing');
    });
  } finally {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  }
  if (failures > 0) {
    console.error(`D-147: ${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('D-147: all checks passed');
  // The app's schedulers keep Node alive after app.close(): exit like the other suites (m1-10).
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup().catch(() => undefined);
  await prisma.$disconnect();
  process.exit(1);
});
