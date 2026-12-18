/**
 * D-146 (owner 2026-12-18), against a real database.
 *
 * COD:
 *   1. Delivered order, 2 of 5 units broken: the COD drops by their price (50 → 30), then to 0. The order
 *      stays Delivered, no stock moves, a correction + order event + finance audit are written, and a
 *      later staff edit of the shipping fee still saves with the COD at 0.
 *   2. Warehouse staff may change the COD; client and viewer may not; a COD paid out cannot change.
 *   3. Before the COD record exists the order's COD changes; a COD set to 0 by staff still gets its
 *      COD record at 0 on delivery (a 0 from missing prices is still refused).
 * Returns:
 *   4. Return of 5 with 1 broken (typed at creation): confirming puts 4 back, the broken unit nowhere
 *      (no stock, no ledger), the line keeps good 4 / broken 1, the order is returned.
 *   5. One unit, broken: nothing goes back to stock, the return completes.
 *   6. The receipt form with "broken" puts nothing in any bin.
 *   7. The staged flow refuses a return with broken units; a client cannot record broken units.
 *   8. The QR scan of a return with a broken unit puts back only the good units (D-144 + D-146).
 *
 * Run: npm run test:integration:d146
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { ForbiddenException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  CodRecordStatus,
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
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { ShippingAutoReturnService } from '../modules/shipping/shipping-auto-return.service';

// The app context starts the backup module; CI cannot write its default folder and backups are not tested here.
process.env.BACKUP_ENABLED = 'false';

const prisma = new PrismaClient();
const RUN_TAG = `d146-${randomUUID().slice(0, 8)}`;

const createdOrderIds: string[] = [];
const createdOutboundIds: string[] = [];
const createdProductIds: string[] = [];
const createdWarehouseIds: string[] = [];
const createdCompanyIds: string[] = [];

async function cleanup() {
  for (const orderId of createdOrderIds) {
    await prisma.notification.deleteMany({ where: { referenceId: orderId } }).catch(() => undefined);
    const recs = await prisma.codRecord.findMany({ where: { omsOrderId: orderId }, select: { id: true } });
    for (const r of recs) await prisma.codAdjustment.deleteMany({ where: { codRecordId: r.id } }).catch(() => undefined);
    await prisma.codRecord.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    const rets = await prisma.omsReturn.findMany({ where: { omsOrderId: orderId }, select: { id: true, warehouseReturnId: true } });
    for (const r of rets) {
      await prisma.$executeRaw`DELETE FROM expected_return_holds WHERE oms_return_id = ${r.id}::uuid`.catch(() => undefined);
      await prisma.inventoryLedger.deleteMany({ where: { referenceId: r.id } }).catch(() => undefined);
      await prisma.omsReturnLine.deleteMany({ where: { omsReturnId: r.id } }).catch(() => undefined);
      await prisma.omsReturn.delete({ where: { id: r.id } }).catch(() => undefined);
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
    const cod = app.get(CodRecordsService);
    const orders = app.get(OmsOrdersService);
    const omsReturns = app.get(OmsReturnsService);
    const autoReturn = app.get(ShippingAutoReturnService);

    const company = await prisma.company.create({
      data: { name: `D146 Co ${RUN_TAG}`, contactEmail: `${RUN_TAG}@test.local`, status: 'active' },
      select: { id: true },
    });
    createdCompanyIds.push(company.id);
    const warehouse = await prisma.warehouse.create({
      data: { name: `D146 WH ${RUN_TAG}`, code: `WH-${RUN_TAG.slice(-6).toUpperCase()}`, status: 'active' },
      select: { id: true, code: true },
    });
    createdWarehouseIds.push(warehouse.id);
    await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        name: 'Returns',
        fullPath: `${warehouse.code}/Returns`,
        barcode: `BC-RET-${RUN_TAG.slice(-6).toUpperCase()}`,
        type: 'internal',
        status: 'active',
      },
    });
    const admin = await prisma.user.findFirstOrThrow({
      where: { role: UserRole.super_admin, status: UserStatus.active },
      select: { id: true, email: true },
    });
    const as = (role: UserRole): AuthPrincipal => {
      const client = role === UserRole.client_admin || role === UserRole.client_staff;
      return {
        id: admin.id,
        email: admin.email,
        role,
        companyId: client ? company.id : null,
        tenantScope: client ? 'restricted' : 'all',
        authorizedCompanyIds: client ? [company.id] : [],
      };
    };
    const owner = as(UserRole.super_admin);

    async function newProduct(tag: string) {
      const p = await prisma.product.create({
        data: {
          companyId: company.id,
          sku: `SKU-${RUN_TAG}-${tag}`.toUpperCase(),
          name: `D146 ${tag}`,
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

    async function seedOrder(opts: { status: OmsOrderStatus; qty: number; outbound?: boolean }) {
      let outboundOrderId: string | null = null;
      if (opts.outbound) {
        const ob = await prisma.outboundOrder.create({
          data: {
            companyId: company.id,
            status: OutboundOrderStatus.shipped,
            destinationAddress: 'Damascus, Mazzeh',
            requiredShipDate: new Date(),
            executionPlan: { warehouseId: warehouse.id },
            createdBy: admin.id,
            lines: {
              create: [{ productId: p1, requestedQuantity: new Prisma.Decimal(opts.qty), pickedQuantity: new Prisma.Decimal(opts.qty), lineNumber: 1 }],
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
          paymentMethod: 'COD',
          subtotal: new Prisma.Decimal(10 * opts.qty + 5),
          shippingFee: new Prisma.Decimal(5),
          codAmount: new Prisma.Decimal(10 * opts.qty),
          currency: 'USD',
          deliveredAt: opts.status === OmsOrderStatus.delivered ? new Date() : null,
          createdBy: admin.id,
          lines: {
            create: [
              {
                productId: p1,
                requestedQuantity: new Prisma.Decimal(opts.qty),
                unitPrice: new Prisma.Decimal(10),
                lineTotal: new Prisma.Decimal(10 * opts.qty),
                lineNumber: 1,
              },
            ],
          },
        },
        select: { id: true, orderNumber: true },
      });
      createdOrderIds.push(order.id);
      return order;
    }

    const stockOf = async (productId: string) =>
      (await prisma.currentStock.findMany({ where: { productId }, select: { quantityOnHand: true } })).reduce(
        (t, r) => t + Number(r.quantityOnHand),
        0,
      );
    const ledgerRows = (productId: string) => prisma.inventoryLedger.count({ where: { productId } });
    const codNow = async (orderId: string) => {
      const rec = await prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId: orderId } });
      const sum = await prisma.codAdjustment.aggregate({ where: { codRecordId: rec.id }, _sum: { amount: true } });
      return { rec, current: Number(rec.originalAmount.plus(sum._sum.amount ?? 0)) };
    };

    // ------------------------------------------------------------------------------------------
    console.log('1) delivered order, 2 of 5 broken, then COD to 0...');
    const o1 = await seedOrder({ status: OmsOrderStatus.delivered, qty: 5 });
    const rec1 = await cod.generateForDeliveredOrder(owner, o1.id);
    assert.ok(rec1, 'COD record created');
    const stockBefore1 = await stockOf(p1);
    const ledgerBefore1 = await ledgerRows(p1);
    const r1 = await cod.setOrderCodAmount(o1.id, owner, {
      brokenUnits: [{ productId: p1, quantity: 2 }],
      reason: '2 units arrived broken',
    });
    assert.equal(r1.previousAmount, '50');
    assert.equal(Number(r1.codAmount), 30);
    assert.equal((await codNow(o1.id)).current, 30, 'COD record current 30');
    let ord1 = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o1.id } });
    assert.equal(ord1.status, OmsOrderStatus.delivered, 'order stays Delivered');
    assert.equal(Number(ord1.codAmount), 30);
    assert.equal(ord1.codAmountManual, true);
    assert.equal(Number(ord1.shippingFee), 5, 'shipping fee unchanged');
    const ev1 = await prisma.omsOrderEvent.findFirst({ where: { omsOrderId: o1.id, eventType: 'cod.amount_set' } });
    assert.ok(ev1, 'order event written');
    assert.equal((ev1!.payload as { kind?: string }).kind, 'broken_units');
    const audit1 = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*)::bigint AS n FROM audit_logs WHERE resource_id = ${rec1!.id}::uuid AND action = 'finance.cod.adjusted'`;
    assert.equal(Number(audit1[0].n), 1, 'finance audit row');

    const r1b = await cod.setAmount(rec1!.id, owner, { amount: 0, reason: 'everything broken, buyer refunded' });
    assert.equal(Number(r1b.codAmount), 0);
    assert.equal((await codNow(o1.id)).current, 0, 'COD record current 0');
    ord1 = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o1.id } });
    assert.equal(Number(ord1.codAmount), 0);
    assert.equal(ord1.status, OmsOrderStatus.delivered);
    assert.equal(await stockOf(p1), stockBefore1, 'no stock moved');
    assert.equal(await ledgerRows(p1), ledgerBefore1, 'no ledger row');
    await assert.rejects(() => cod.setAmount(rec1!.id, owner, { amount: 0, reason: 'again' }), /same/);
    // A later staff edit (shipping fee) still saves with the COD at 0.
    await orders.update(o1.id, owner, { shippingFee: 6 } as never);
    ord1 = await prisma.omsOrder.findUniqueOrThrow({ where: { id: o1.id } });
    assert.equal(Number(ord1.shippingFee), 6);
    assert.equal(Number(ord1.codAmount), 0, 'COD still 0 after the fee edit');

    // ------------------------------------------------------------------------------------------
    console.log('2) who may change it, and the settlement lock...');
    const o2 = await seedOrder({ status: OmsOrderStatus.delivered, qty: 2 });
    const rec2 = await cod.generateForDeliveredOrder(owner, o2.id);
    await assert.rejects(() => cod.setAmount(rec2!.id, as(UserRole.client_admin), { amount: 5, reason: 'try' }), ForbiddenException);
    await assert.rejects(() => cod.setAmount(rec2!.id, as(UserRole.viewer), { amount: 5, reason: 'try' }), ForbiddenException);
    const r2 = await cod.setAmount(rec2!.id, as(UserRole.wh_operator), { amount: 15, reason: 'buyer paid less' });
    assert.equal(Number(r2.codAmount), 15, 'warehouse staff changed the COD');
    await assert.rejects(() => cod.setAmount(rec2!.id, owner, { amount: -1, reason: 'negative' }), /below 0/);
    await assert.rejects(() => cod.setAmount(rec2!.id, owner, { amount: 3, reason: ' ' }), /reason/i);
    await prisma.codRecord.update({ where: { id: rec2!.id }, data: { status: CodRecordStatus.paid_out } });
    await assert.rejects(() => cod.setAmount(rec2!.id, owner, { amount: 0, reason: 'too late' }), /settlement/);

    // ------------------------------------------------------------------------------------------
    console.log('3) before the COD record exists, then delivered at 0...');
    const o3 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 1 });
    const r3 = await cod.setOrderCodAmount(o3.id, owner, { amount: 0, reason: 'product broken before handover' });
    assert.equal(r3.codRecord, null, 'no COD record yet');
    assert.equal(Number((await prisma.omsOrder.findUniqueOrThrow({ where: { id: o3.id } })).codAmount), 0);
    await prisma.omsOrder.update({ where: { id: o3.id }, data: { status: OmsOrderStatus.delivered, deliveredAt: new Date() } });
    const rec3 = await cod.generateForDeliveredOrder(owner, o3.id);
    assert.ok(rec3, 'a staff-set 0 still gets its COD record');
    assert.equal(Number(rec3!.originalAmount), 0);
    // A 0 that was not typed by staff is still refused (D-027).
    const o3b = await seedOrder({ status: OmsOrderStatus.delivered, qty: 1 });
    await prisma.omsOrder.update({ where: { id: o3b.id }, data: { codAmount: new Prisma.Decimal(0), codAmountManual: false } });
    await assert.rejects(() => cod.generateForDeliveredOrder(owner, o3b.id), /COD amount is 0/);

    // ------------------------------------------------------------------------------------------
    console.log('4) return of 5 with 1 broken...');
    const o4 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 5, outbound: true });
    const stockBefore4 = await stockOf(p1);
    const ret4 = await omsReturns.create(owner, {
      omsOrderId: o4.id,
      reason: 'refused, 1 broken',
      lines: [{ productId: p1, quantity: 5, brokenQuantity: 1 }],
    });
    const line4 = await prisma.omsReturnLine.findFirstOrThrow({ where: { omsReturnId: ret4.id } });
    assert.equal(Number(line4.damagedQuantity), 1, 'broken units kept on the line');
    assert.equal(line4.damagedDisposition, 'broken');
    await omsReturns.confirmReturn(ret4.id, owner);
    const done4 = await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret4.id }, include: { lines: true } });
    assert.equal(done4.status, OmsReturnStatus.completed, 'return completed');
    assert.equal(Number(done4.lines[0].quantity), 5, 'returned quantity stays 5');
    assert.equal(Number(done4.lines[0].goodQuantity), 4);
    assert.equal(Number(done4.lines[0].damagedQuantity), 1);
    assert.equal(done4.lines[0].damagedDisposition, 'broken');
    assert.equal(await stockOf(p1), stockBefore4 + 4, 'only the 4 good units went back to stock');
    const ledger4 = await prisma.inventoryLedger.findMany({ where: { referenceId: ret4.id }, select: { quantity: true } });
    assert.equal(ledger4.reduce((t, r) => t + Number(r.quantity), 0), 4, 'the ledger has the 4 good units only');
    assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: o4.id } })).status, OmsOrderStatus.returned, 'order returned');

    // ------------------------------------------------------------------------------------------
    console.log('5) one unit, broken...');
    const o5 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 1, outbound: true });
    const stockBefore5 = await stockOf(p1);
    const ret5 = await omsReturns.create(owner, {
      omsOrderId: o5.id,
      lines: [{ productId: p1, quantity: 1, brokenQuantity: 1 }],
    });
    await omsReturns.confirmReturn(ret5.id, owner);
    const done5 = await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret5.id }, include: { lines: true } });
    assert.equal(done5.status, OmsReturnStatus.completed);
    assert.equal(Number(done5.lines[0].goodQuantity), 0);
    assert.equal(await stockOf(p1), stockBefore5, 'nothing went back to stock');
    assert.equal(await prisma.inventoryLedger.count({ where: { referenceId: ret5.id } }), 0, 'no ledger row');
    assert.equal((await prisma.omsOrder.findUniqueOrThrow({ where: { id: o5.id } })).status, OmsOrderStatus.returned);

    // ------------------------------------------------------------------------------------------
    console.log('6) receipt form with broken...');
    const o6 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 2, outbound: true });
    const stockBefore6 = await stockOf(p1);
    const ret6 = await omsReturns.create(owner, { omsOrderId: o6.id, lines: [{ productId: p1, quantity: 2 }] });
    const line6 = await prisma.omsReturnLine.findFirstOrThrow({ where: { omsReturnId: ret6.id } });
    const res6 = await autoReturn.confirmWarehouseReturnReceipt(owner, ret6.id, undefined, undefined, [
      { lineId: line6.id, goodQuantity: 1, remainderDisposition: 'broken' },
    ]);
    assert.equal(res6.success, true, res6.message);
    assert.equal(await stockOf(p1), stockBefore6 + 1, 'one good unit back, the broken one nowhere');
    const l6 = await prisma.omsReturnLine.findUniqueOrThrow({ where: { id: line6.id } });
    assert.equal(Number(l6.damagedQuantity), 1);
    assert.equal(l6.damagedDisposition, 'broken');

    // ------------------------------------------------------------------------------------------
    console.log('7) staged flow refused, client refused...');
    const o7 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 2, outbound: true });
    const ret7 = await omsReturns.create(owner, { omsOrderId: o7.id, lines: [{ productId: p1, quantity: 2, brokenQuantity: 1 }] });
    await assert.rejects(() => omsReturns.approve(ret7.id, owner), /broken units/);
    assert.equal((await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret7.id } })).status, OmsReturnStatus.requested);
    await assert.rejects(
      () => omsReturns.create(owner, { omsOrderId: o7.id, lines: [{ productId: p1, quantity: 1, brokenQuantity: 2 }] }),
      /already awaiting|more than the returned/,
    );
    const o7b = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 2, outbound: true });
    await assert.rejects(
      () => omsReturns.create(as(UserRole.client_admin), { omsOrderId: o7b.id, lines: [{ productId: p1, quantity: 1, brokenQuantity: 1 }] }),
      ForbiddenException,
    );
    await assert.rejects(
      () => omsReturns.create(owner, { omsOrderId: o7b.id, lines: [{ productId: p1, quantity: 1, brokenQuantity: 2 }] }),
      /more than the returned/,
    );

    // ------------------------------------------------------------------------------------------
    console.log('8) QR scan of a return with a broken unit...');
    const o8 = await seedOrder({ status: OmsOrderStatus.out_for_delivery, qty: 3, outbound: true });
    const stockBefore8 = await stockOf(p1);
    const ret8 = await omsReturns.create(owner, { omsOrderId: o8.id, lines: [{ productId: p1, quantity: 3, brokenQuantity: 1 }] });
    const scan8 = await omsReturns.confirmReturnByScan(owner, ret8.returnNumber);
    assert.ok(scan8.ok, scan8.message);
    const done8 = await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret8.id }, include: { lines: true } });
    assert.equal(done8.status, OmsReturnStatus.completed, 'scan completed the return');
    assert.equal(Number(done8.lines[0].goodQuantity), 2);
    assert.equal(done8.lines[0].damagedDisposition, 'broken');
    assert.equal(await stockOf(p1), stockBefore8 + 2, 'the scan put back only the 2 good units');
    const again8 = await omsReturns.confirmReturnByScan(owner, ret8.returnNumber);
    assert.equal(again8.action, 'already_completed');
    assert.equal(await stockOf(p1), stockBefore8 + 2, 'a second scan adds nothing');

    console.log('D-146 COD change and broken units: all checks passed.');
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
