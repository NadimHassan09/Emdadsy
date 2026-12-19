/**
 * P-009 (client 2026-12-19), against a real database. Built from OMS-2026-11496: out for delivery with
 * Babel in Idlib, "called, no answer", staff marked Return pending receipt; the customer then accepted.
 * Staff could only confirm the return in our warehouse (stock that never came) and roll it back, which
 * booked a second waybill. Now:
 *
 *   1. Return pending receipt -> Out for delivery: the open return is cancelled, the same tracking
 *      number stays, no stock moves, the order history records the resume.
 *   2. Out for delivery again, the order can be delivered as usual.
 *   3. Any other status (Returned) refuses it.
 *
 * Run: npm run test:integration:p009
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import {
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
import { OmsOrdersService } from '../modules/oms/oms-orders.service';

process.env.BACKUP_ENABLED = 'false';

const prisma = new PrismaClient();
const RUN_TAG = `p009-${randomUUID().slice(0, 8)}`;
const createdOrderIds: string[] = [];
const createdOutboundIds: string[] = [];
const createdProductIds: string[] = [];
const createdCompanyIds: string[] = [];

async function cleanup() {
  for (const orderId of createdOrderIds) {
    await prisma.notification.deleteMany({ where: { referenceId: orderId } }).catch(() => undefined);
    const recs = await prisma.codRecord.findMany({ where: { omsOrderId: orderId }, select: { id: true } });
    for (const r of recs) await prisma.codAdjustment.deleteMany({ where: { codRecordId: r.id } }).catch(() => undefined);
    await prisma.codRecord.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrderEvent.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    const rets = await prisma.omsReturn.findMany({ where: { omsOrderId: orderId }, select: { id: true } });
    for (const r of rets) {
      await prisma.$executeRaw`DELETE FROM expected_return_holds WHERE oms_return_id = ${r.id}::uuid`.catch(() => undefined);
      await prisma.omsReturnLine.deleteMany({ where: { omsReturnId: r.id } }).catch(() => undefined);
      await prisma.omsReturn.delete({ where: { id: r.id } }).catch(() => undefined);
    }
    await prisma.omsOrderLine.deleteMany({ where: { omsOrderId: orderId } }).catch(() => undefined);
    await prisma.omsOrder.delete({ where: { id: orderId } }).catch(() => undefined);
  }
  for (const id of createdOutboundIds) {
    await prisma.outboundOrderLine.deleteMany({ where: { outboundOrderId: id } }).catch(() => undefined);
    await prisma.outboundOrder.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdProductIds) await prisma.product.delete({ where: { id } }).catch(() => undefined);
  for (const id of createdCompanyIds) {
    await prisma.$executeRaw`DELETE FROM audit_logs WHERE company_id = ${id}::uuid`.catch(() => undefined);
    await prisma.company.delete({ where: { id } }).catch(() => undefined);
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const orders = app.get(OmsOrdersService);
    const company = await prisma.company.create({
      data: { name: `P009 Co ${RUN_TAG}`, contactEmail: `${RUN_TAG}@test.local`, status: 'active' },
      select: { id: true },
    });
    createdCompanyIds.push(company.id);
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
    const product = await prisma.product.create({
      data: {
        companyId: company.id,
        sku: `SKU-${RUN_TAG}`.toUpperCase(),
        name: 'P009 item',
        uom: ProductUom.piece,
        trackingType: ProductTrackingType.none,
        status: ProductStatus.active,
      },
      select: { id: true },
    });
    createdProductIds.push(product.id);

    async function outForDeliveryOrder() {
      const ob = await prisma.outboundOrder.create({
        data: {
          companyId: company.id,
          status: OutboundOrderStatus.shipped,
          destinationAddress: 'Idlib',
          requiredShipDate: new Date(),
          createdBy: admin.id,
          lines: {
            create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), pickedQuantity: new Prisma.Decimal(1), lineNumber: 1 }],
          },
        },
        select: { id: true },
      });
      createdOutboundIds.push(ob.id);
      const order = await prisma.omsOrder.create({
        data: {
          companyId: company.id,
          outboundOrderId: ob.id,
          status: OmsOrderStatus.out_for_delivery,
          destinationAddress: 'Idlib',
          city: 'إدلب',
          district: 'مدينة إدلب',
          addressLine1: 'الغربي',
          recipientName: 'Test Recipient',
          recipientPhone: '+963954000000',
          requiredShipDate: new Date(),
          paymentMethod: 'COD',
          subtotal: new Prisma.Decimal(25),
          codAmount: new Prisma.Decimal(25),
          currency: 'USD',
          carrier: 'Babel Express',
          trackingNumber: '260308896247',
          outForDeliveryAt: new Date(),
          createdBy: admin.id,
          lines: {
            create: [{ productId: product.id, requestedQuantity: new Prisma.Decimal(1), unitPrice: new Prisma.Decimal(25), lineTotal: new Prisma.Decimal(25), lineNumber: 1 }],
          },
        },
        select: { id: true },
      });
      createdOrderIds.push(order.id);
      return order.id;
    }
    const ledgerRows = () => prisma.inventoryLedger.count({ where: { productId: product.id } });

    // 1. Staff mark the return (as on 12-19 12:55), then the customer accepts.
    const id = await outForDeliveryOrder();
    await orders.markReturned(id, owner);
    let o = await prisma.omsOrder.findUniqueOrThrow({ where: { id } });
    assert.equal(o.status, OmsOrderStatus.return_pending_receipt, '1: the return is pending receipt');
    const ret = await prisma.omsReturn.findFirstOrThrow({ where: { omsOrderId: id } });
    const ledgerBefore = await ledgerRows();

    await orders.markOutForDelivery(id, owner);
    o = await prisma.omsOrder.findUniqueOrThrow({ where: { id } });
    assert.equal(o.status, OmsOrderStatus.out_for_delivery, '1: back to Out for delivery');
    assert.equal(o.trackingNumber, '260308896247', '1: the same waybill stays');
    assert.equal(o.carrier, 'Babel Express', '1: the same carrier stays');
    assert.equal(
      (await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret.id } })).status,
      OmsReturnStatus.cancelled,
      '1: the open return is cancelled',
    );
    assert.equal(await ledgerRows(), ledgerBefore, '1: no stock movement');
    assert.ok(
      await prisma.omsOrderEvent.findFirst({ where: { omsOrderId: id, eventType: 'oms.out_for_delivery_resumed' } }),
      '1: the order history records the resume',
    );
    console.log('ok 1 return pending receipt -> out for delivery, same waybill, no stock');

    // 2. Delivered as usual afterwards.
    await orders.markDelivered(id, owner);
    o = await prisma.omsOrder.findUniqueOrThrow({ where: { id } });
    assert.equal(o.status, OmsOrderStatus.delivered, '2: delivered');
    console.log('ok 2 the resumed order is delivered as usual');

    // 3. Returned (received) refuses it: that path is the rollback, not this.
    const id3 = await outForDeliveryOrder();
    await prisma.omsOrder.update({ where: { id: id3 }, data: { status: OmsOrderStatus.returned } });
    await assert.rejects(orders.markOutForDelivery(id3, owner));
    console.log('ok 3 a received return refuses it');

    console.log('P-009 resume delivery: all passed');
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
