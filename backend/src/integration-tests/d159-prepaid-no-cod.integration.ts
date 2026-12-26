/**
 * D-159 (client 2026-12-26), against a real database: a prepaid order has no COD, from creation to settlement.
 *
 *   1. created without any price: no COD on the order, and no amount shown (empty, never 0);
 *   2. confirmed, approved and delivered: its warehouse order has no COD and no COD record is written;
 *   3. it enters the settlement with its shipping and handling fees only, no COD and no COD fee;
 *   4. COD and credit orders without a price are still refused, and nothing is written;
 *   5. an order without prices cannot become COD; with a price it can, and back to prepaid its COD is empty again;
 *      a price cleared on a prepaid order is gone, and cannot be cleared on a COD order;
 *   6. the payment method changed after approval reaches the warehouse order, so the shipping company is told the right
 *      amount; shipping details never write a COD or a collection currency on a prepaid order;
 *   7. a delivered COD order that becomes prepaid leaves the COD page and is still settled for its fees.
 *
 * Run: npm run test:integration:d159
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import { Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';

process.env.BACKUP_ENABLED = 'false';
process.env.ALLOCATE_ON_ORDER_CREATE = 'true';
process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { EligibilityService } from '../modules/finance/eligibility/eligibility.service';
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { ShippingService } from '../modules/shipping/shipping.service';

const prisma = new PrismaClient();
const TAG = `d159-${randomUUID().slice(0, 8)}`;

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const orders = app.get(OmsOrdersService);
  const eligibility = app.get(EligibilityService);
  const cod = app.get(CodRecordsService);
  const shipping = app.get(ShippingService);

  const adminRow = await prisma.user.findFirstOrThrow({
    where: { role: UserRole.super_admin, status: UserStatus.active },
    select: { id: true, email: true },
  });
  const admin: AuthPrincipal = {
    id: adminRow.id, email: adminRow.email, role: UserRole.super_admin, companyId: null, tenantScope: 'all', authorizedCompanyIds: [],
  };
  const company = await prisma.company.create({
    data: { name: `D159 ${TAG}`, contactEmail: `${TAG}@test.local`, status: 'active' },
    select: { id: true },
  });
  await prisma.billingPlan.create({ data: { companyId: company.id, active: true, cycleLengthDays: 30 } });
  const warehouse = await prisma.warehouse.create({
    data: { name: TAG, code: `W-${TAG.slice(-6).toUpperCase()}`, status: 'active' },
    select: { id: true },
  });
  const bin = await prisma.location.create({
    data: { warehouseId: warehouse.id, name: 'A', fullPath: `${TAG}/A`, barcode: `${TAG}-A`, type: 'internal', status: 'active' },
    select: { id: true },
  });
  const sku = TAG.toUpperCase();
  const product = await prisma.product.create({
    data: { companyId: company.id, sku, name: sku, uom: 'piece', trackingType: 'none', status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
    select: { id: true },
  });
  await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
    VALUES (${company.id}::uuid, ${product.id}::uuid, ${bin.id}::uuid, ${warehouse.id}::uuid, 50, 'available')`;

  const create = (paymentMethod: string, unitPrice?: number) =>
    orders.create(admin, {
      companyId: company.id,
      requiredShipDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      recipientName: 'Test Recipient',
      recipientPhone: '+963991234567',
      city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة', destinationAddress: 'دمشق، أبو رمانة',
      paymentMethod,
      currency: 'USD',
      lines: [{ productId: product.id, requestedQuantity: 2, ...(unitPrice == null ? {} : { unitPrice }) }],
    } as never) as unknown as Promise<Record<string, any>>;
  const read = (id: string) =>
    prisma.omsOrder.findUniqueOrThrow({ where: { id }, include: { lines: true, codRecord: true, outboundOrder: true } });

  console.log('1) created without a price');
  const order = await create('PREPAID');
  assert.deepEqual([order.codAmount, order.codStatus, order.subtotal, order.total], [null, null, null, null], 'empty, never 0');
  assert.equal((await read(order.id)).lines[0].unitPrice, null);

  console.log('2) approved and delivered');
  await orders.confirm(order.id, admin);
  await orders.approve(order.id, admin, { shippingFee: 4 });
  let row = await read(order.id);
  assert.ok(row.outboundOrder, 'approval made the warehouse order');
  assert.deepEqual([row.codAmount, row.outboundOrder!.codAmount, row.outboundOrder!.paymentMethod], [null, null, 'PREPAID']);
  await prisma.outboundOrder.update({ where: { id: row.outboundOrderId! }, data: { status: 'shipped', shippedAt: new Date() } });
  await prisma.outboundOrderLine.updateMany({ where: { outboundOrderId: row.outboundOrderId! }, data: { pickedQuantity: 2 } });
  await prisma.omsOrder.update({ where: { id: order.id }, data: { status: 'shipped' } });
  await orders.markDelivered(order.id, admin);
  row = await read(order.id);
  assert.equal(row.status, 'delivered');
  assert.equal(row.codRecord, null, 'no COD record');

  console.log('3) settled for its fees only');
  const items = await eligibility.listEligibleItems(company.id);
  const item = items.find((i) => i.sourceId === order.id);
  assert.ok(item, `the delivered prepaid order can be settled: ${JSON.stringify(items)}`);
  assert.equal(item!.basis, 'oms_delivered_no_cod');
  assert.equal(item!.shippingFee, '4.00');
  assert.ok(!item!.cod, 'no COD on the settlement');

  console.log('4) COD and credit still need an amount');
  const before = await prisma.omsOrder.count({ where: { companyId: company.id } });
  await assert.rejects(() => create('COD'), /COD amount above 0/);
  await assert.rejects(() => create('CREDIT'), /order amount must be above 0/);
  assert.equal(await prisma.omsOrder.count({ where: { companyId: company.id } }), before);

  console.log('5) prepaid <-> COD');
  const other = await create('PREPAID');
  const edit = (dto: object) => orders.update(other.id, admin, dto as never) as unknown as Promise<Record<string, any>>;
  await assert.rejects(() => edit({ paymentMethod: 'COD' }), /COD amount above 0/);
  assert.equal((await read(other.id)).paymentMethod, 'PREPAID', 'a refused switch changes nothing');
  await edit({ paymentMethod: 'COD', lines: [{ productId: product.id, requestedQuantity: 2, unitPrice: 10 }] });
  assert.equal(Number((await read(other.id)).codAmount), 20);
  await assert.rejects(
    () => edit({ lines: [{ productId: product.id, requestedQuantity: 2, unitPrice: null }] }),
    /only on a prepaid order/,
  );
  await edit({ paymentMethod: 'PREPAID', lines: [{ productId: product.id, requestedQuantity: 3 }] });
  row = await read(other.id);
  assert.deepEqual([row.codAmount, row.codStatus, row.paymentMethod], [null, null, 'PREPAID']);
  assert.equal(Number(row.lines[0].unitPrice), 10, 'a price that is not sent is kept');
  const cleared = await edit({ lines: [{ productId: product.id, requestedQuantity: 3, unitPrice: null }] });
  row = await read(other.id);
  assert.deepEqual([row.lines[0].unitPrice, row.lines[0].lineTotal, cleared.subtotal], [null, null, null], 'a cleared price is gone');
  await assert.rejects(() => edit({ paymentMethod: 'COD', codAmount: 0 }), /COD amount above 0/, 'no way to a COD of 0');
  await edit({ lines: [{ productId: product.id, requestedQuantity: 3, unitPrice: 0 }] });
  assert.equal((await read(other.id)).lines[0].unitPrice, null, 'a price of 0 on a prepaid order is no price');
  await orders.confirm(other.id, admin);

  console.log('6) payment method changed after approval');
  await orders.approve(other.id, admin, { shippingFee: 4 });
  const priced = [{ productId: product.id, requestedQuantity: 3, unitPrice: 10 }];
  await edit({ paymentMethod: 'COD', lines: priced });
  row = await read(other.id);
  assert.deepEqual([row.outboundOrder!.paymentMethod, Number(row.outboundOrder!.codAmount)], ['COD', 30], 'the courier collects 30');
  await edit({ paymentMethod: 'PREPAID' });
  row = await read(other.id);
  assert.deepEqual([row.outboundOrder!.paymentMethod, row.outboundOrder!.codAmount], ['PREPAID', null], 'the courier collects nothing');
  // No exchange rate exists here: a COD order would be refused, a prepaid one has nothing to convert.
  await shipping.saveCodCollection(row.outboundOrderId!, 'SYP_NEW');
  row = await read(other.id);
  assert.deepEqual([row.codCollectionCurrency, row.codCollectionAmount], [null, null]);

  console.log('7) delivered, then prepaid');
  await edit({ paymentMethod: 'COD', lines: priced });
  await prisma.outboundOrder.update({ where: { id: row.outboundOrderId! }, data: { status: 'shipped', shippedAt: new Date() } });
  await prisma.outboundOrderLine.updateMany({ where: { outboundOrderId: row.outboundOrderId! }, data: { pickedQuantity: 3 } });
  await prisma.omsOrder.update({ where: { id: other.id }, data: { status: 'shipped' } });
  await orders.markDelivered(other.id, admin);
  const page = { companyId: company.id, limit: 50, offset: 0 } as never;
  const onCodPage = async () => [(await cod.list(admin, page)).items.length, (await cod.statusCounts(admin, page)).all];
  assert.deepEqual(await onCodPage(), [1, 1], 'a delivered COD order is on the COD page');
  await prisma.omsOrder.update({ where: { id: other.id }, data: { paymentMethod: null } });
  assert.deepEqual(await onCodPage(), [1, 1], 'an old order without a payment method keeps its COD on the page');
  await prisma.omsOrder.update({ where: { id: other.id }, data: { paymentMethod: 'COD' } });
  await edit({ paymentMethod: 'PREPAID' });
  assert.deepEqual(await onCodPage(), [0, 0], 'a prepaid order is not');
  const settled = (await eligibility.listEligibleItems(company.id)).find((i) => i.sourceId === other.id);
  assert.deepEqual([settled?.basis, settled?.cod], ['oms_delivered_no_cod', null], 'its fees are still settled');

  console.log('D-159 prepaid orders without a COD: all checks passed.');
  await app.close();
  await prisma.$disconnect();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
