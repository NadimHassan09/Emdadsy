/**
 * P-008 (client 2026-12-19), against a real database. Built from INB-2026-00152: the client sent five
 * products (one of them 50 units that never arrived); staff removed it and pressed "Save plan" again
 * and again, but only the plan changed and the order kept all five lines.
 *
 *   1. Awaiting approval: Save plan with the lines removes the 50-unit line, lowers a quantity, and the
 *      plan lines point at the order lines that remain.
 *   2. A new product is added with the next line number.
 *   3. A product twice, or a product of another client, is refused and nothing changes.
 *   4. After approval the lines are locked (clear message); a plan-only save still works.
 *   5. Approve refuses an order whose plan does not match its lines (INB-2026-00152 as it is today).
 *
 * Run: npm run test:integration:p008
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import {
  InboundOrderStatus,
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
import { INBOUND_LINES_LOCKED_MESSAGE } from '../modules/inbound/inbound-line-edit';
import { InboundService } from '../modules/inbound/inbound.service';

process.env.BACKUP_ENABLED = 'false';

const prisma = new PrismaClient();
const RUN_TAG = `p008-${randomUUID().slice(0, 8)}`;
const createdCompanyIds: string[] = [];
const createdWarehouseIds: string[] = [];
const createdProductIds: string[] = [];
const createdOrderIds: string[] = [];

async function cleanup() {
  for (const id of createdOrderIds) {
    await prisma.inboundOrderLine.deleteMany({ where: { inboundOrderId: id } }).catch(() => undefined);
    await prisma.inboundOrder.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdProductIds) await prisma.product.delete({ where: { id } }).catch(() => undefined);
  for (const id of createdWarehouseIds) {
    await prisma.location.deleteMany({ where: { warehouseId: id } }).catch(() => undefined);
    await prisma.warehouse.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdCompanyIds) {
    await prisma.$executeRaw`DELETE FROM audit_logs WHERE company_id = ${id}::uuid`.catch(() => undefined);
    await prisma.company.delete({ where: { id } }).catch(() => undefined);
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const inbound = app.get(InboundService);

    const newCompany = async (tag: string) => {
      const c = await prisma.company.create({
        data: { name: `P008 ${tag} ${RUN_TAG}`, contactEmail: `${tag}-${RUN_TAG}@test.local`, status: 'active' },
        select: { id: true },
      });
      createdCompanyIds.push(c.id);
      return c.id;
    };
    const companyId = await newCompany('client');
    const otherCompanyId = await newCompany('other');

    const warehouse = await prisma.warehouse.create({
      data: { name: `P008 WH ${RUN_TAG}`, code: `WH-${RUN_TAG.slice(-6).toUpperCase()}`, status: 'active' },
      select: { id: true, code: true },
    });
    createdWarehouseIds.push(warehouse.id);
    const loc = (name: string, type: 'input' | 'internal') =>
      prisma.location.create({
        data: {
          warehouseId: warehouse.id,
          name,
          fullPath: `${warehouse.code}/${name}`,
          barcode: `BC-${name}-${RUN_TAG.slice(-6)}`.toUpperCase(),
          type,
          status: 'active',
        },
        select: { id: true },
      });
    const dock = await loc('DOCK', 'input');
    const shelf = await loc('SHELF', 'internal');

    const admin = await prisma.user.findFirstOrThrow({
      where: { role: UserRole.super_admin, status: UserStatus.active },
      select: { id: true, email: true },
    });
    const owner: AuthPrincipal = {
      id: admin.id,
      email: admin.email,
      role: UserRole.super_admin,
      companyId: null,
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };

    const newProduct = async (tag: string, company = companyId) => {
      const p = await prisma.product.create({
        data: {
          companyId: company,
          sku: `SKU-${RUN_TAG}-${tag}`.toUpperCase(),
          name: `P008 ${tag}`,
          uom: ProductUom.piece,
          trackingType: ProductTrackingType.none,
          status: ProductStatus.active,
        },
        select: { id: true },
      });
      createdProductIds.push(p.id);
      return p.id;
    };
    const [a, b, c, d, e] = [await newProduct('a'), await newProduct('b'), await newProduct('c'), await newProduct('d'), await newProduct('e')];
    const extra = await newProduct('extra');
    const foreign = await newProduct('foreign', otherCompanyId);

    // The client's order as it arrives: five lines, b = 50 units.
    const sent: Array<[string, number]> = [[a, 20], [b, 50], [c, 20], [d, 20], [e, 20]];
    async function clientOrder(status: InboundOrderStatus, plan?: Prisma.InputJsonValue) {
      const o = await prisma.inboundOrder.create({
        data: {
          currency: 'USD',
          companyId,
          status,
          expectedArrivalDate: new Date(Date.now() + 2 * 86_400_000),
          executionMode: 'admin',
          executionPlan: plan,
          createdBy: admin.id,
          lines: {
            create: sent.map(([productId, qty], i) => ({
              productId,
              expectedQuantity: new Prisma.Decimal(qty),
              lineNumber: i + 1,
            })),
          },
        },
        select: { id: true },
      });
      createdOrderIds.push(o.id);
      return o.id;
    }
    const planOf = (lines: Array<[string, number]>) => ({
      warehouseId: warehouse.id,
      receivingDockId: dock.id,
      lines: lines.map(([productId, qty]) => ({
        productId,
        expectedQty: qty,
        putaway: [{ locationId: shelf.id, qty }],
      })),
    });
    const linesOf = async (id: string) =>
      (
        await prisma.inboundOrderLine.findMany({
          where: { inboundOrderId: id },
          orderBy: { lineNumber: 'asc' },
          select: { id: true, productId: true, expectedQuantity: true, lineNumber: true },
        })
      ).map((l) => ({ ...l, expectedQuantity: Number(l.expectedQuantity) }));
    const arrival = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

    // 1. Awaiting approval: remove b (never arrived), lower a to 15.
    const o1 = await clientOrder(InboundOrderStatus.pending_approval);
    const kept: Array<[string, number]> = [[a, 15], [c, 20], [d, 20], [e, 20]];
    const saved = await inbound.updatePlan(owner, o1, {
      executionMode: 'admin',
      executionPlan: planOf(kept),
      expectedArrivalDate: arrival,
      lines: kept.map(([productId, expectedQuantity]) => ({ productId, expectedQuantity })),
    });
    const after1 = await linesOf(o1);
    assert.deepEqual(
      after1.map((l) => [l.productId, l.expectedQuantity]),
      kept,
      '1: the order lines are what staff saved (b removed, a lowered)',
    );
    assert.deepEqual(after1.map((l) => l.lineNumber), [1, 2, 3, 4], '1: no gap in the line numbers');
    assert.equal(saved.lines.length, 4, '1: the saved order returns four lines');
    const savedPlan = (await prisma.inboundOrder.findUniqueOrThrow({ where: { id: o1 } })).executionPlan as {
      lines: Array<{ productId: string; orderLineId?: string }>;
    };
    for (const pl of savedPlan.lines) {
      const line = after1.find((l) => l.productId === pl.productId);
      assert.equal(pl.orderLineId, line?.id, '1: each plan line points at its order line');
    }
    console.log('ok 1 awaiting approval: lines follow Save plan, plan points at them');

    // 2. Add a product: next line number after the highest.
    const withExtra: Array<[string, number]> = [...kept, [extra, 7]];
    await inbound.updatePlan(owner, o1, {
      executionMode: 'admin',
      executionPlan: planOf(withExtra),
      lines: withExtra.map(([productId, expectedQuantity]) => ({ productId, expectedQuantity })),
    });
    const after2 = await linesOf(o1);
    const added = after2.find((l) => l.productId === extra);
    assert.equal(added?.expectedQuantity, 7, '2: the new product is on the order');
    assert.deepEqual(after2.map((l) => l.lineNumber), [1, 2, 3, 4, 5], '2: line numbers stay 1..n after the removal');
    assert.equal(added?.lineNumber, 5, '2: the new product is the last line');
    console.log('ok 2 a new product is added');

    // 3. Refused: a product twice, or another client's product; nothing changes.
    await assert.rejects(
      inbound.updatePlan(owner, o1, {
        executionMode: 'admin',
        executionPlan: planOf(withExtra),
        lines: [...withExtra.map(([productId, expectedQuantity]) => ({ productId, expectedQuantity })), { productId: a, expectedQuantity: 1 }],
      }),
      /only appear once/,
    );
    await assert.rejects(
      inbound.updatePlan(owner, o1, {
        executionMode: 'admin',
        executionPlan: planOf([...withExtra, [foreign, 3]]),
        lines: [...withExtra, [foreign, 3] as [string, number]].map(([productId, expectedQuantity]) => ({ productId, expectedQuantity })),
      }),
      /same company/,
    );
    assert.deepEqual(await linesOf(o1), after2, '3: a refused save changes nothing');
    console.log('ok 3 duplicates and foreign products are refused');

    // 4. Approved: lines locked; a plan-only save still works.
    const o4 = await clientOrder(InboundOrderStatus.confirmed, planOf(sent));
    await assert.rejects(
      inbound.updatePlan(owner, o4, {
        executionMode: 'admin',
        executionPlan: planOf(kept),
        lines: kept.map(([productId, expectedQuantity]) => ({ productId, expectedQuantity })),
      }),
      (err: Error) => err.message === INBOUND_LINES_LOCKED_MESSAGE,
    );
    assert.equal((await linesOf(o4)).length, 5, '4: the approved order keeps its lines');
    await inbound.updatePlan(owner, o4, { executionMode: 'admin', executionPlan: planOf(sent), notes: 'dock changed' });
    assert.equal((await prisma.inboundOrder.findUniqueOrThrow({ where: { id: o4 } })).notes, 'dock changed');
    console.log('ok 4 approved: lines locked, plan-only save works');

    // 5. INB-2026-00152 today: plan without b, order still with b → approve refuses.
    const o5 = await clientOrder(InboundOrderStatus.pending_approval, planOf(sent.filter(([p]) => p !== b)));
    await assert.rejects(inbound.approveAdmin(owner, o5), /Edit plan/);
    assert.equal(
      (await prisma.inboundOrder.findUniqueOrThrow({ where: { id: o5 } })).status,
      InboundOrderStatus.pending_approval,
      '5: the order is not approved',
    );
    console.log('ok 5 approve refuses a plan that does not match the lines');

    console.log('P-008 inbound edit lines: all passed');
  } finally {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error(err);
    await cleanup().catch(() => undefined);
    await prisma.$disconnect();
    process.exit(1);
  });
