/**
 * D-144 — Quick return by QR scan, against a real database.
 *
 * The scan used to chain the screen actions (create → plan → approve → receive → put away). It now
 * runs one operation with one transaction. These checks prove the result is the same and safe:
 *   1. A COD order with no COD record (parcel came back undelivered) is fully returned: return
 *      completed, order + outbound returned, stock in "Returns", ledger row, events.
 *   2. Re-scanning changes nothing (no second return, no double stock).
 *   3. A waybill URL / tracking number finds the order.
 *   4. An existing open return found by its number is received.
 *   5. Partial then rest: the first return restores the order status, the second completes it.
 *   6. Two scans of the same parcel at the same time make ONE return and add the stock once.
 *   7. The old staged path no longer leaves a COD order without a COD record stuck at "approved".
 *   8. Client users are refused; unknown codes and ineligible orders are refused without writes.
 *
 * Run: npm run test:integration:d144
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';

import { ForbiddenException, NotFoundException, BadRequestException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  MovementType,
  OmsOrderStatus,
  OmsReturnStatus,
  OutboundOrderStatus,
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
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';

// Same as m1-10: keep BackupStorageService off /var/lib/emdad-wms on non-root CI runners.
process.env.BACKUP_STORAGE_PATH =
  process.env.BACKUP_STORAGE_PATH ?? path.join(os.tmpdir(), 'emdad-d144-backups');

const prisma = new PrismaClient();
const RUN_TAG = `d144-${randomUUID().slice(0, 8)}`;

const createdOrderIds: string[] = [];
const createdOutboundIds: string[] = [];
const createdProductIds: string[] = [];
const createdWarehouseIds: string[] = [];
const createdCompanyIds: string[] = [];

async function cleanup() {
  for (const orderId of createdOrderIds) {
    await prisma.notification.deleteMany({ where: { referenceId: orderId } }).catch(() => undefined);
    await prisma.codRecord.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    const rets = await prisma.omsReturn.findMany({ where: { omsOrderId: orderId }, select: { id: true, warehouseReturnId: true } });
    for (const r of rets) {
      await prisma.$executeRaw`DELETE FROM expected_return_holds WHERE oms_return_id = ${r.id}::uuid`.catch(() => undefined);
      await prisma.inventoryLedger.deleteMany({ where: { referenceId: r.id } }).catch(() => undefined);
      await prisma.omsReturnLine.deleteMany({ where: { omsReturnId: r.id } }).catch(() => undefined);
      await prisma.omsReturn.delete({ where: { id: r.id } }).catch(() => undefined);
      if (r.warehouseReturnId) {
        await prisma.inventoryLedger.deleteMany({ where: { referenceId: r.warehouseReturnId } }).catch(() => undefined);
        await prisma.returnOrderLine.deleteMany({ where: { returnOrderId: r.warehouseReturnId } }).catch(() => undefined);
        await prisma.returnOrder.delete({ where: { id: r.warehouseReturnId } }).catch(() => undefined);
      }
    }
    await prisma.omsOrderLine.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrder.delete({ where: { id: orderId } }).catch(() => undefined);
  }
  for (const id of createdOutboundIds) {
    await prisma.stockReservation.deleteMany({ where: { outboundOrderId: id } }).catch(() => undefined);
    await prisma.outboundOrderLine.deleteMany({ where: { outboundOrderId: id } }).catch(() => undefined);
    await prisma.outboundOrder.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdProductIds) {
    await prisma.inventoryLedger.deleteMany({ where: { productId: id } }).catch(() => undefined);
    await prisma.currentStock.deleteMany({ where: { productId: id } }).catch(() => undefined);
    await prisma.product.delete({ where: { id } }).catch(() => undefined);
  }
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
    const omsReturns = app.get(OmsReturnsService);

    const company = await prisma.company.create({
      data: { name: `D144 Co ${RUN_TAG}`, contactEmail: `${RUN_TAG}@test.local`, status: 'active' },
      select: { id: true, name: true },
    });
    createdCompanyIds.push(company.id);
    const warehouse = await prisma.warehouse.create({
      data: { name: `D144 WH ${RUN_TAG}`, code: `WH-${RUN_TAG.slice(-6).toUpperCase()}`, status: 'active' },
      select: { id: true, code: true },
    });
    createdWarehouseIds.push(warehouse.id);
    const returnsLoc = await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        name: 'Returns',
        fullPath: `${warehouse.code}/Returns`,
        barcode: `BC-RET-${RUN_TAG.slice(-6).toUpperCase()}`,
        type: 'internal',
        status: 'active',
      },
      select: { id: true },
    });
    await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        name: 'Receiving Dock',
        fullPath: `${warehouse.code}/Receiving Dock`,
        barcode: `BC-DOCK-${RUN_TAG.slice(-6).toUpperCase()}`,
        type: 'input',
        status: 'active',
      },
    });
    const admin = await prisma.user.findFirstOrThrow({
      where: { role: UserRole.super_admin, status: UserStatus.active },
      select: { id: true, email: true },
    });
    const adminPrincipal: AuthPrincipal = {
      id: admin.id,
      email: admin.email,
      role: UserRole.super_admin,
      companyId: null,
      tenantScope: 'all',
      authorizedCompanyIds: [],
    };
    const clientPrincipal: AuthPrincipal = {
      id: admin.id,
      email: admin.email,
      role: UserRole.client_admin,
      companyId: company.id,
      tenantScope: 'restricted',
      authorizedCompanyIds: [company.id],
    };

    async function newProduct(tag: string) {
      const p = await prisma.product.create({
        data: {
          companyId: company.id,
          sku: `SKU-${RUN_TAG}-${tag}`.toUpperCase(),
          name: `D144 ${tag}`,
          uom: ProductUom.piece,
          trackingType: ProductTrackingType.none,
          status: ProductStatus.active,
          weightKg: 1,
          lengthCm: 10,
          widthCm: 10,
          heightCm: 10,
        },
        select: { id: true },
      });
      createdProductIds.push(p.id);
      return p.id;
    }
    const p1 = await newProduct('p1');
    const p2 = await newProduct('p2');

    let seq = 0;
    async function seedOrder(opts: {
      status: OmsOrderStatus;
      payment: 'COD' | 'PREPAID';
      lines: Array<{ productId: string; qty: number }>;
      outbound?: OutboundOrderStatus;
      tracking?: string;
    }) {
      seq += 1;
      let outboundOrderId: string | null = null;
      if (opts.outbound) {
        const ob = await prisma.outboundOrder.create({
          data: {
            companyId: company.id,
            status: opts.outbound,
            destinationAddress: 'Damascus, Mazzeh',
            requiredShipDate: new Date(),
            executionPlan: { warehouseId: warehouse.id },
            createdBy: admin.id,
            lines: {
              create: opts.lines.map((l, i) => ({
                productId: l.productId,
                requestedQuantity: new Prisma.Decimal(l.qty),
                pickedQuantity: new Prisma.Decimal(l.qty),
                lineNumber: i + 1,
              })),
            },
          },
          select: { id: true },
        });
        outboundOrderId = ob.id;
        createdOutboundIds.push(ob.id);
      }
      const order = await prisma.omsOrder.create({
        data: {
          companyId: company.id,
          outboundOrderId,
          status: opts.status,
          destinationAddress: 'Damascus, Mazzeh',
          city: 'Damascus',
          district: 'Mazzeh',
          addressLine1: 'Main St 1',
          recipientName: 'Test Recipient',
          recipientPhone: '+963991234567',
          requiredShipDate: new Date(),
          paymentMethod: opts.payment,
          subtotal: new Prisma.Decimal(20),
          shippingFee: new Prisma.Decimal(5),
          codAmount: opts.payment === 'COD' ? new Prisma.Decimal(20) : null,
          currency: 'USD',
          trackingNumber: opts.tracking ?? `TRK-${RUN_TAG}-${seq}`,
          createdBy: admin.id,
          lines: {
            create: opts.lines.map((l, i) => ({
              productId: l.productId,
              requestedQuantity: new Prisma.Decimal(l.qty),
              unitPrice: new Prisma.Decimal(10),
              lineTotal: new Prisma.Decimal(10 * l.qty),
              lineNumber: i + 1,
            })),
          },
        },
        select: { id: true, orderNumber: true, outboundOrderId: true, trackingNumber: true },
      });
      createdOrderIds.push(order.id);
      return order;
    }

    async function stockAtReturns(productId: string): Promise<number> {
      const rows = await prisma.currentStock.findMany({
        where: { productId, locationId: returnsLoc.id },
        select: { quantityOnHand: true },
      });
      return rows.reduce((t, r) => t + Number(r.quantityOnHand), 0);
    }

    // -------------------------------------------------------------------------------------------
    console.log('1) COD order without a COD record, returned undelivered...');
    const o1 = await seedOrder({
      status: OmsOrderStatus.out_for_delivery,
      payment: 'COD',
      lines: [{ productId: p1, qty: 2 }],
      outbound: OutboundOrderStatus.shipped,
    });
    const before1 = await stockAtReturns(p1);
    const r1 = await omsReturns.confirmReturnByScan(adminPrincipal, o1.orderNumber);
    assert.equal(r1.action, 'created_and_confirmed');
    assert.equal(r1.orderNumber, o1.orderNumber);
    const ret1 = await prisma.omsReturn.findFirstOrThrow({
      where: { omsOrderId: o1.id },
      include: { lines: true },
    });
    assert.equal(ret1.status, OmsReturnStatus.completed, 'return completed');
    assert.equal(ret1.warehouseReturnId, null, 'no warehouse return document needed');
    assert.ok(ret1.completedAt && ret1.warehouseConfirmedAt && ret1.approvedAt, 'timestamps set');
    assert.equal(ret1.lines.length, 1);
    assert.equal(Number(ret1.lines[0].quantity), 2);
    assert.equal(Number(ret1.lines[0].goodQuantity), 2);
    assert.equal(Number(ret1.lines[0].lineTotal), 20);
    const ord1 = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o1.id }, select: { status: true, returnedAt: true } });
    assert.equal(ord1.status, OmsOrderStatus.returned, 'order returned');
    assert.ok(ord1.returnedAt);
    const ob1 = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o1.outboundOrderId! }, select: { status: true } });
    assert.equal(ob1.status, OutboundOrderStatus.returned, 'outbound returned');
    assert.equal(await stockAtReturns(p1), before1 + 2, 'two units in Returns');
    const ledger1 = await prisma.inventoryLedger.findMany({
      where: { referenceId: ret1.id, movementType: MovementType.return_receive },
      select: { quantity: true, toLocationId: true },
    });
    assert.equal(ledger1.length, 1);
    assert.equal(Number(ledger1[0].quantity), 2);
    assert.equal(ledger1[0].toLocationId, returnsLoc.id);
    const ev1 = (await prisma.omsOrderEvent.findMany({ where: { omsOrderId: o1.id }, select: { eventType: true } })).map(
      (e) => e.eventType,
    );
    for (const t of ['oms_return.created', 'oms.return_pending_receipt', 'return.warehouse_confirmed']) {
      assert.ok(ev1.includes(t), `event ${t} recorded`);
    }

    // -------------------------------------------------------------------------------------------
    console.log('2) Re-scan changes nothing...');
    const r2 = await omsReturns.confirmReturnByScan(adminPrincipal, o1.orderNumber);
    assert.equal(r2.action, 'already_completed');
    const r2b = await omsReturns.confirmReturnByScan(adminPrincipal, ret1.returnNumber);
    assert.equal(r2b.action, 'already_completed');
    assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: o1.id } }), 1, 'still one return');
    assert.equal(await stockAtReturns(p1), before1 + 2, 'stock not doubled');

    // -------------------------------------------------------------------------------------------
    console.log('3) Waybill URL with the tracking number...');
    const o3 = await seedOrder({
      status: OmsOrderStatus.delivered,
      payment: 'PREPAID',
      lines: [{ productId: p2, qty: 1 }],
      outbound: OutboundOrderStatus.shipped,
    });
    const r3 = await omsReturns.confirmReturnByScan(adminPrincipal, `https://track.example/w/${o3.trackingNumber}`);
    assert.equal(r3.action, 'created_and_confirmed');
    assert.equal(
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o3.id }, select: { status: true } })).status,
      OmsOrderStatus.returned,
    );

    // -------------------------------------------------------------------------------------------
    console.log('4) Existing open return, scanned by its number...');
    const o4 = await seedOrder({
      status: OmsOrderStatus.out_for_delivery,
      payment: 'COD',
      lines: [{ productId: p1, qty: 1 }],
      outbound: OutboundOrderStatus.shipped,
    });
    const open4 = await omsReturns.create(adminPrincipal, { omsOrderId: o4.id, lines: [{ productId: p1, quantity: 1 }] });
    const before4 = await stockAtReturns(p1);
    const r4 = await omsReturns.confirmReturnByScan(adminPrincipal, open4.returnNumber);
    assert.equal(r4.action, 'confirmed');
    const ret4 = await prisma.omsReturn.findUniqueOrThrow({ where: { id: open4.id }, include: { lines: true } });
    assert.equal(ret4.status, OmsReturnStatus.completed);
    assert.equal(Number(ret4.lines[0].goodQuantity), 1);
    assert.equal(await stockAtReturns(p1), before4 + 1);
    assert.equal(
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o4.id }, select: { status: true } })).status,
      OmsOrderStatus.returned,
    );

    // -------------------------------------------------------------------------------------------
    console.log('5) Partial return first, then the rest by order number...');
    const o5 = await seedOrder({
      status: OmsOrderStatus.out_for_delivery,
      payment: 'PREPAID',
      lines: [
        { productId: p1, qty: 1 },
        { productId: p2, qty: 1 },
      ],
      outbound: OutboundOrderStatus.shipped,
    });
    const part5 = await omsReturns.create(adminPrincipal, { omsOrderId: o5.id, lines: [{ productId: p1, quantity: 1 }] });
    const r5a = await omsReturns.confirmReturnByScan(adminPrincipal, part5.returnNumber);
    assert.equal(r5a.action, 'confirmed');
    assert.equal(
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o5.id }, select: { status: true } })).status,
      OmsOrderStatus.out_for_delivery,
      'a partial return puts the order back to its status before the return',
    );
    const before5 = await stockAtReturns(p2);
    const r5b = await omsReturns.confirmReturnByScan(adminPrincipal, o5.orderNumber);
    assert.equal(r5b.action, 'created_and_confirmed');
    const rest5 = await prisma.omsReturn.findFirstOrThrow({
      where: { omsOrderId: o5.id, id: { not: part5.id } },
      include: { lines: true },
    });
    assert.deepEqual(
      rest5.lines.map((l) => [l.productId, Number(l.quantity)]),
      [[p2, 1]],
      'only the unit not returned yet',
    );
    assert.equal(await stockAtReturns(p2), before5 + 1);
    assert.equal(
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o5.id }, select: { status: true } })).status,
      OmsOrderStatus.returned,
    );

    // -------------------------------------------------------------------------------------------
    console.log('6) Two scans of the same parcel at the same time...');
    const o6 = await seedOrder({
      status: OmsOrderStatus.out_for_delivery,
      payment: 'COD',
      lines: [{ productId: p2, qty: 3 }],
      outbound: OutboundOrderStatus.shipped,
    });
    const before6 = await stockAtReturns(p2);
    const both = await Promise.allSettled([
      omsReturns.confirmReturnByScan(adminPrincipal, o6.orderNumber),
      omsReturns.confirmReturnByScan(adminPrincipal, o6.orderNumber),
    ]);
    const actions = both.map((b) => (b.status === 'fulfilled' ? b.value.action : `error:${(b.reason as Error).message}`));
    assert.ok(actions.includes('created_and_confirmed'), `one scan receives the parcel (${actions.join(', ')})`);
    assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: o6.id } }), 1, 'exactly one return');
    assert.equal(await stockAtReturns(p2), before6 + 3, 'stock added once');

    // -------------------------------------------------------------------------------------------
    console.log('7) Old staged path: COD order without a COD record now completes...');
    const o7 = await seedOrder({
      status: OmsOrderStatus.shipped,
      payment: 'COD',
      lines: [{ productId: p1, qty: 1 }],
      outbound: OutboundOrderStatus.shipped,
    });
    const staged = await omsReturns.create(adminPrincipal, { omsOrderId: o7.id, lines: [{ productId: p1, quantity: 1 }] });
    await omsReturns.approve(staged.id, adminPrincipal);
    await omsReturns.completeReceivingAdmin(staged.id, adminPrincipal);
    await omsReturns.completePutawayAdmin(staged.id, adminPrincipal);
    assert.equal(
      (await prisma.omsReturn.findUniqueOrThrow({ where: { id: staged.id }, select: { status: true } })).status,
      OmsReturnStatus.completed,
      'no longer stuck at approved',
    );
    assert.equal(
      (await prisma.omsOrder.findUniqueOrThrow({ where: { id: o7.id }, select: { status: true } })).status,
      OmsOrderStatus.returned,
    );

    // -------------------------------------------------------------------------------------------
    console.log('8) Refusals change nothing...');
    const o8 = await seedOrder({
      status: OmsOrderStatus.out_for_delivery,
      payment: 'COD',
      lines: [{ productId: p1, qty: 1 }],
      outbound: OutboundOrderStatus.shipped,
    });
    await assert.rejects(() => omsReturns.confirmReturnByScan(clientPrincipal, o8.orderNumber), ForbiddenException);
    await assert.rejects(() => omsReturns.confirmReturnByScan(adminPrincipal, `NOPE-${RUN_TAG}`), NotFoundException);
    await assert.rejects(() => omsReturns.confirmReturnByScan(adminPrincipal, '   '), BadRequestException);
    const o8b = await seedOrder({
      status: OmsOrderStatus.waiting_for_confirmation,
      payment: 'COD',
      lines: [{ productId: p1, qty: 1 }],
    });
    await assert.rejects(() => omsReturns.confirmReturnByScan(adminPrincipal, o8b.orderNumber), BadRequestException);
    assert.equal(await prisma.omsReturn.count({ where: { omsOrderId: { in: [o8.id, o8b.id] } } }), 0, 'no return written');

    console.log('D-144 quick return scan: all checks passed.');
  } finally {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
