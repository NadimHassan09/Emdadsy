/**
 * D-151 (owner 2026-12-20), against a real database: staff edit any order in any status.
 *
 * Stock follows a product change by the difference only:
 *   1. allocated: the reservation is made again; 2. a running pick: the reservation, the task lines and its
 *   version follow; 3. left the warehouse: extra units leave stock, removed units go back to their bin,
 *   with history rows on the order, and a later cancel puts back exactly what is still out; a shortage
 *   changes nothing; 4. cancelled: no stock moves; 5. never below what was already returned.
 * Money:
 *   6. not on a settlement: the COD record gets the difference; 7. Draft and Issued: the line follows and
 *   the settlement still settles without a review; 8. Settled: nothing paid changes, the difference goes to
 *   the next settlement, once (29 paid, 20, then 25 = -4), also after cancel, removal and further edits.
 * Rules:
 *   9. a stale window is refused, a carrier update in between is not; 10. a client gains nothing;
 *   11. COD <-> prepaid after delivery; 12. old ship date stays, a new one must be today or later.
 *   13. the webhook and the polling of every carrier update status and movement and never change an edited detail.
 *   14. the "Adjust shipping fee" button (single, bulk) and Needs attention follow the money rules above.
 *   15. a returned order that is shipped again: the fee of the extra attempt follows the same money rules.
 *
 * Run: npm run test:integration:d151
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import { OmsOrderStatus, OutboundOrderStatus, Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { CompanyAccessService } from '../common/company-access/company-access.service';
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { MissingValuesService } from '../modules/finance/missing-values/missing-values.service';
import { OmsBulkService } from '../modules/oms/oms-bulk.service';
import { OmsCancellationService } from '../modules/oms/oms-cancellation.service';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';
import { EligibilitySource, EligibleItem, EligibleItemRef } from '../modules/settlements/eligibility-source';
import hierarchy from '../modules/client-portal/external-api/syria-address-hierarchy.json';
import { ShippingTrackingService } from '../modules/shipping/shipping-tracking.service';
import { SettlementsService } from '../modules/settlements/settlements.service';

process.env.BACKUP_ENABLED = 'false';
process.env.ALLOCATE_ON_ORDER_CREATE = 'true';
process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';

const prisma = new PrismaClient();
const TAG = `d151-${randomUUID().slice(0, 8)}`;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** OMS orders with an Available COD, amounts read from the order and its COD record; COD fee 10 %. */
class Source implements EligibilitySource {
  async list(companyId: string): Promise<EligibleItem[]> {
    const rows = await prisma.omsOrder.findMany({ where: { companyId }, select: { id: true } });
    const items: EligibleItem[] = [];
    for (const o of rows) {
      const onLine = await prisma.settlementLine.count({ where: { sourceId: o.id, removedAt: null } });
      const item = onLine ? null : await this.resolve(companyId, { sourceType: 'oms_order', sourceId: o.id });
      if (item) items.push(item);
    }
    return items;
  }
  async resolve(companyId: string, ref: EligibleItemRef): Promise<EligibleItem | null> {
    const o = await prisma.omsOrder.findFirst({ where: { id: ref.sourceId, companyId }, include: { codRecord: { include: { adjustments: true } } } });
    if (!o?.codRecord || o.codRecord.status !== 'available') return null;
    const cod = o.codRecord.adjustments.reduce((t, a) => t.plus(a.amount), o.codRecord.originalAmount);
    return {
      ...ref,
      lineType: 'oms_order',
      companyId,
      currency: 'USD',
      description: `Order ${o.orderNumber}`,
      occurredAt: new Date(),
      codRecordId: o.codRecord.id,
      codAmount: cod.toFixed(2),
      fulfillmentFee: '1',
      shippingFee: o.shippingFee?.toFixed(2) ?? '0',
      codFee: cod.mul(10).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2),
      ruleSnapshot: { feeSnapshot: { codFeePercent: '10' } },
    };
  }
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const orders = app.get(OmsOrdersService);
  const cod = app.get(CodRecordsService);
  const returns = app.get(OmsReturnsService);
  const tracking = app.get(ShippingTrackingService);
  const cancellation = app.get(OmsCancellationService);
  const settlements = new SettlementsService(prisma as never, new CompanyAccessService(prisma as never), new Source());

  const admin = await prisma.user.findFirstOrThrow({ where: { role: UserRole.super_admin, status: UserStatus.active }, select: { id: true, email: true } });
  const newCompany = (n: string) =>
    prisma.company.create({ data: { name: `D151 ${n} ${TAG}`, contactEmail: `${n}-${TAG}@test.local`, status: 'active' }, select: { id: true } });
  const company = await newCompany('stock');
  const as = (role: UserRole, companyId: string | null = null): AuthPrincipal => ({
    id: admin.id,
    email: admin.email,
    role,
    companyId,
    tenantScope: companyId ? 'restricted' : 'all',
    authorizedCompanyIds: companyId ? [companyId] : [],
  });
  const owner = as(UserRole.super_admin);
  const operator = as(UserRole.wh_operator);

  const warehouse = await prisma.warehouse.create({ data: { name: `D151 ${TAG}`, code: `W-${TAG.slice(-6).toUpperCase()}`, status: 'active' }, select: { id: true } });
  const newLoc = (name: string) =>
    prisma.location.create({ data: { warehouseId: warehouse.id, name, fullPath: `${TAG}/${name}`, barcode: `${TAG}-${name}`, type: 'internal', status: 'active' }, select: { id: true } });
  const [binA, binB] = [await newLoc('A'), await newLoc('B')];
  await newLoc('Returns');

  const newProduct = async (stockA: number, stockB = 0, companyId = company.id) => {
    const sku = `S-${randomUUID().slice(0, 8)}`.toUpperCase();
    const p = await prisma.product.create({
      data: { companyId, sku, name: sku, uom: 'piece', trackingType: 'none', status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
      select: { id: true },
    });
    for (const [loc, q] of [[binA, stockA], [binB, stockB]] as const) {
      if (q) {
        await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
          VALUES (${companyId}::uuid, ${p.id}::uuid, ${loc.id}::uuid, ${warehouse.id}::uuid, ${q}, 'available')`;
      }
    }
    return p.id;
  };
  const stock = async (productId: string) => {
    const rows = await prisma.currentStock.findMany({ where: { productId } });
    return { onHand: rows.reduce((t, r) => t + Number(r.quantityOnHand), 0), reserved: rows.reduce((t, r) => t + Number(r.quantityReserved), 0), rows };
  };

  async function newOrder(o: {
    status: OmsOrderStatus;
    companyId?: string;
    outbound?: OutboundOrderStatus;
    shipped?: boolean;
    lines?: Array<[string, number, number]>;
    cod?: number | null;
    fee?: number;
    shipDate?: Date;
  }) {
    const lines = (o.lines ?? []).map(([productId, qty, price], i) => ({
      productId, requestedQuantity: D(qty), unitPrice: D(price), lineTotal: D(price).mul(qty), lineNumber: i + 1,
    }));
    const companyId = o.companyId ?? company.id;
    const ob = o.outbound
      ? await prisma.outboundOrder.create({
          data: {
            companyId, status: o.outbound, destinationAddress: 'Damascus', requiredShipDate: new Date(), createdBy: admin.id,
            pickingStartedAt: o.outbound === 'allocated' ? null : new Date(),
            shippedAt: o.shipped ? new Date() : null,
            lines: { create: lines.map((l) => ({ ...l, pickedQuantity: o.shipped ? l.requestedQuantity : D(0) })) },
          },
          include: { lines: true },
        })
      : null;
    const total = lines.reduce((t, l) => t.plus(l.lineTotal), D(0));
    const isCod = o.cod !== null;
    const order = await prisma.omsOrder.create({
      data: {
        companyId, outboundOrderId: ob?.id ?? null, status: o.status, destinationAddress: 'Damascus', city: 'Damascus', district: 'Damascus', addressLine1: 'Rawda',
        recipientName: 'Test Recipient', recipientPhone: '+963991234567', requiredShipDate: o.shipDate ?? new Date(),
        paymentMethod: isCod ? 'COD' : 'PREPAID', subtotal: total, shippingFee: D(o.fee ?? 5), clientShippingRateAppliedAt: new Date(),
        codAmount: isCod ? D(o.cod ?? total) : null, currency: 'USD', deliveredAt: o.status === 'delivered' ? new Date() : null, createdBy: admin.id,
        lines: { create: lines },
      },
      select: { id: true, orderNumber: true },
    });
    return { ...order, outbound: ob };
  }
  const takeFromStock = async (outboundId: string, productId: string, locationId: string, qty: number, companyId = company.id) => {
    await prisma.currentStock.updateMany({ where: { productId, locationId }, data: { quantityOnHand: { decrement: qty } } });
    await prisma.inventoryLedger.create({
      data: { companyId, productId, fromLocationId: locationId, movementType: 'outbound_pick', quantity: D(qty), referenceType: 'outbound_order', referenceId: outboundId, operatorId: admin.id },
    });
  };
  const L = (productId: string, requestedQuantity: number, unitPrice?: number) => ({ productId, requestedQuantity, ...(unitPrice == null ? {} : { unitPrice }) });
  const edit = (id: string, dto: object, user = owner) => orders.update(id, user, dto as never) as Promise<Record<string, any>>;
  const read = (id: string) => prisma.omsOrder.findUniqueOrThrow({ where: { id }, include: { lines: true, codRecord: { include: { adjustments: true } }, outboundOrder: { include: { lines: true } } } });
  const codOf = async (id: string) => {
    const r = (await read(id)).codRecord!;
    return r.adjustments.reduce((t, a) => t.plus(a.amount), r.originalAmount).toFixed(2);
  };

  // ---------------------------------------------------------------- stock
  console.log('1) allocated: the reservation is made again');
  {
    const p = await newProduct(10);
    const o = await newOrder({ status: 'processing', outbound: 'allocated', lines: [[p, 2, 10]] });
    await prisma.stockReservation.create({ data: { companyId: company.id, productId: p, locationId: binA.id, outboundOrderId: o.outbound!.id, outboundOrderLineId: o.outbound!.lines[0].id, quantity: D(2), status: 'active' } });
    await edit(o.id, { lines: [L(p, 5)] }, operator);
    assert.deepEqual([(await stock(p)).onHand, (await stock(p)).reserved], [10, 5]);
    assert.equal(Number((await read(o.id)).codAmount), 50, 'the COD follows the products');
  }

  console.log('2) while the pick is running');
  {
    const [p, q] = [await newProduct(10), await newProduct(4)];
    const o = await newOrder({ status: 'picking', outbound: 'picking', lines: [[p, 3, 10]] });
    const line = o.outbound!.lines[0];
    await prisma.stockReservation.create({ data: { companyId: company.id, productId: p, locationId: binA.id, outboundOrderId: o.outbound!.id, outboundOrderLineId: line.id, quantity: D(3), status: 'active' } });
    const wf = await prisma.workflowInstance.create({ data: { companyId: company.id, warehouseId: warehouse.id, referenceType: 'outbound_order', referenceId: o.outbound!.id, definitionCode: 'test', status: 'in_progress' } });
    const task = await prisma.warehouseTask.create({
      data: {
        workflowInstanceId: wf.id, taskType: 'pick', status: 'in_progress',
        payload: { outbound_order_id: o.outbound!.id, lines: [{ outbound_order_line_id: line.id, requested_qty: '3' }] },
        executionState: { reservations: [{ outboundOrderLineId: line.id, companyId: company.id, productId: p, locationId: binA.id, warehouseId: warehouse.id, lotId: null, quantity: '3' }] },
      },
    });
    const res = await edit(o.id, { lines: [L(p, 1), L(q, 2, 7)] });
    assert.deepEqual(res.stockInstructions.map((i: any) => [i.action, i.quantity]), [['take', '2'], ['put_back', '2']]);
    assert.deepEqual([(await stock(p)).reserved, (await stock(q)).reserved, (await stock(p)).onHand], [1, 2, 10]);
    const after = await prisma.warehouseTask.findUniqueOrThrow({ where: { id: task.id } });
    const ob = (await read(o.id)).outboundOrder!;
    assert.deepEqual((after.payload as any).lines.map((l: any) => l.requested_qty), ['1', '2']);
    assert.ok((after.payload as any).lines.every((l: any) => ob.lines.some((x) => x.id === l.outbound_order_line_id)), 'task lines point to the order lines');
    assert.deepEqual((after.executionState as any).reservations.map((r: any) => r.quantity), ['1', '2']);
    assert.equal(after.lockVersion, task.lockVersion + 1, 'an open pick screen reloads');
    assert.ok(ob.lines.every((l) => Number(l.pickedQuantity) === 0), 'nothing counts as picked before the pick is completed');
  }

  console.log('3) after it left the warehouse');
  {
    const p = await newProduct(10, 5);
    const o = await newOrder({ status: 'out_for_delivery', outbound: 'shipped', shipped: true, lines: [[p, 3, 10]] });
    await takeFromStock(o.outbound!.id, p, binA.id, 3);
    const ctx = await orders.editContext(o.id, owner);
    assert.equal(ctx.stockStage, 'sent');
    const preview = await orders.previewPickedLineStock(o.id, owner, [L(p, 5)] as never);
    assert.deepEqual(preview.instructions.map((i) => [i.action, i.quantity]), [['take', '2']]);
    await edit(o.id, { lines: [L(p, 5)] });
    assert.equal((await stock(p)).onHand, 10, '12 - 2');
    await edit(o.id, { lines: [L(p, 5)], notes: 'same products' });
    assert.equal((await stock(p)).onHand, 10, 'saving again moves nothing');
    const before = await read(o.id);
    await assert.rejects(() => edit(o.id, { lines: [L(p, 500)], notes: 'x' }), /Not enough stock/);
    assert.equal((await read(o.id)).notes, before.notes, 'a refused edit changes nothing at all');
    await edit(o.id, { lines: [L(p, 1)] });
    const s = await stock(p);
    assert.equal(s.onHand, 14, '4 units back');
    assert.equal(Number(s.rows.find((r) => r.locationId === binA.id)!.quantityOnHand), 9, 'back to the bin they came from');
    const ledger = await prisma.inventoryLedger.findMany({ where: { referenceId: o.outbound!.id }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(ledger.map((l) => [l.movementType, Number(l.quantity)]), [['outbound_pick', 3], ['outbound_pick', 2], ['return_receive', 4]]);
    const now = await read(o.id);
    assert.equal(now.status, 'out_for_delivery');
    assert.deepEqual([Number(now.lines[0].requestedQuantity), Number(now.outboundOrder!.lines[0].pickedQuantity), Number(now.codAmount)], [1, 1, 10]);
    await prisma.$transaction((tx) =>
      cancellation.cancelInTx(tx, { order: now as never, actor: { kind: 'staff', principal: owner } as never, source: 'admin' as never, reason: 'test cancel' }),
    );
    assert.equal((await stock(p)).onHand, 15, 'the cancel puts back only the 1 unit still out');
  }

  console.log('4) cancelled: the lines change, the stock does not');
  {
    const p = await newProduct(10);
    const o = await newOrder({ status: 'cancelled', outbound: 'cancelled', lines: [[p, 3, 10]] });
    await edit(o.id, { lines: [L(p, 6)], recipientName: 'New Name' });
    assert.deepEqual([(await stock(p)).onHand, (await stock(p)).reserved], [10, 0]);
    const now = await read(o.id);
    assert.deepEqual([now.recipientName, Number(now.outboundOrder!.lines[0].requestedQuantity), now.status], ['New Name', 6, 'cancelled']);
  }

  console.log('5) never below what was already returned');
  {
    const p = await newProduct(10);
    const o = await newOrder({ status: 'delivered', outbound: 'delivered', shipped: true, lines: [[p, 3, 10]] });
    await takeFromStock(o.outbound!.id, p, binA.id, 3);
    await returns.create(owner, { omsOrderId: o.id, reason: 'two back', lines: [{ productId: p, quantity: 2 }] } as never);
    await assert.rejects(() => edit(o.id, { lines: [L(p, 1)] }), /already returned/);
    await edit(o.id, { lines: [L(p, 2)] });
    assert.equal((await stock(p)).onHand, 8);
  }

  // ---------------------------------------------------------------- money
  const available = async (companyId: string, amount: number, fee = 5) => {
    const o = await newOrder({ status: 'delivered', companyId, cod: amount, fee });
    const rec = await cod.generateForDeliveredOrder(owner, o.id);
    await prisma.codRecord.update({ where: { id: rec!.id }, data: { status: 'available', availableAt: new Date() } });
    return o;
  };
  const active = (d: Awaited<ReturnType<SettlementsService['get']>>) =>
    d.lines.filter((l) => !l.removedAt).map((l) => [l.correctionKind ?? l.lineType, l.net]).sort();

  console.log('6) not on a settlement: the COD record takes the difference');
  {
    const c = await newCompany('direct');
    const o = await available(c.id, 29);
    const r = await edit(o.id, { codAmount: 20, recipientPhone: '+963998765432', editNote: 'typed wrong' }, operator);
    assert.equal(r.editMoney.state, 'none');
    assert.equal(await codOf(o.id), '20.00');
    await edit(o.id, { codAmount: 0 });
    assert.equal(await codOf(o.id), '0.00');
    await edit(o.id, { shippingFee: 6 });
    const now = await read(o.id);
    assert.deepEqual([Number(now.codAmount), now.codRecord!.status, now.status], [0, 'available', 'delivered']);
    const audit = await prisma.$queryRaw<Array<{ p: any; n: any }>>`SELECT previous_state AS p, new_state AS n FROM audit_logs WHERE resource_id = ${o.id}::uuid AND action = 'OMS_ORDER_EDITED' ORDER BY created_at LIMIT 1`;
    assert.deepEqual([audit[0].p.recipientPhone, audit[0].n.recipientPhone, audit[0].n.reason], ['+963991234567', '+963998765432', 'typed wrong']);
    const ev = await prisma.omsOrderEvent.findFirstOrThrow({ where: { omsOrderId: o.id, eventType: 'order.updated' }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual((ev.payload as any).changes, { codAmount: { from: '29', to: '20' } });
    assert.ok(!JSON.stringify(ev.payload).includes('998765432'), 'no phone in the order history');
  }

  console.log('7) Draft and Issued settlements follow, and settle without a review');
  {
    const c = await newCompany('open');
    const o = await available(c.id, 30);
    const s = await settlements.createDraft(owner, { companyId: c.id, build: true });
    assert.equal(s.net, '21.00', '30 - 1 - 5 - 3');
    await edit(o.id, { codAmount: 20 });
    assert.equal((await settlements.get(owner, s.id)).net, '12.00', '20 - 1 - 5 - 2');
    await settlements.issue(owner, s.id);
    const r = await edit(o.id, { codAmount: 25, shippingFee: 4 });
    assert.deepEqual([r.editMoney.state, r.editMoney.nextSettlementAmount], ['issued', null]);
    assert.equal((await settlements.get(owner, s.id)).net, '17.50', '25 - 1 - 4 - 2.5');
    const done = await settlements.settle(owner, s.id, { paymentReference: 'T-1' });
    assert.deepEqual([done.status, done.net], ['settled', '17.50']);
    assert.equal(await prisma.orderEditCorrection.count({ where: { companyId: c.id } }), 0);
  }

  console.log('8) Settled: the difference goes to the next settlement, once');
  {
    const c = await newCompany('settled');
    const o = await available(c.id, 29);
    const s = await settlements.createDraft(owner, { companyId: c.id, build: true });
    await settlements.issue(owner, s.id);
    const paid = await settlements.settle(owner, s.id, { paymentReference: 'T-2' });
    const paidJson = JSON.stringify([paid.net, paid.lines]);

    const r = await edit(o.id, { codAmount: 20, recipientName: 'Right Name' });
    assert.deepEqual([r.editMoney.state, r.editMoney.nextSettlementAmount, r.editMoney.draftNumber], ['settled', '-8.10', null], '-9 COD, +0.90 COD fee');
    assert.equal(await codOf(o.id), '29.00', 'the paid COD never changes');
    const unchanged = await settlements.get(owner, s.id);
    assert.equal(JSON.stringify([unchanged.net, unchanged.lines]), paidJson, 'the paid settlement never changes');

    let next = await settlements.createDraft(owner, { companyId: c.id });
    assert.deepEqual(active(next), [['cod', '-9.00'], ['cod_fee', '0.90']]);
    assert.match(next.lines[0].description, /29\.00 -> 20\.00/);
    assert.ok(next.lines.every((l) => l.correctsLineId === paid.lines[0].id));

    const r2 = await edit(o.id, { codAmount: 25 });
    assert.equal(r2.editMoney.draftNumber, next.number, 'the open Draft follows at once');
    next = await settlements.get(owner, next.id);
    assert.deepEqual(active(next), [['cod', '-4.00'], ['cod_fee', '0.40']], '29 -> 20 -> 25 = -4');
    assert.equal(next.net, '-3.60');

    const second = await settlements.createDraft(owner, { companyId: c.id });
    assert.deepEqual(active(second), [], 'never on two settlements');
    await settlements.cancel(owner, next.id, 'wrong period');
    assert.deepEqual(active(await settlements.refresh(owner, second.id)), [['cod', '-4.00'], ['cod_fee', '0.40']], 'a cancelled settlement frees it');

    const codLine = (await settlements.get(owner, second.id)).lines.find((l) => l.correctionKind === 'cod')!;
    await settlements.removeLine(owner, second.id, codLine.id);
    assert.deepEqual(active(await settlements.refresh(owner, second.id)), [['cod_fee', '0.40']], 'a removed line is not put back by itself');
    const third = await settlements.createDraft(owner, { companyId: c.id });
    assert.deepEqual(active(third), [['cod', '-4.00']], 'it waits for the next settlement');

    await settlements.issue(owner, third.id);
    await settlements.settle(owner, third.id, { paymentReference: 'T-3' });
    await edit(o.id, { codAmount: 22, shippingFee: 7 });
    const fourth = await settlements.createDraft(owner, { companyId: c.id });
    const all = [...active(await settlements.get(owner, second.id)), ...active(fourth)].sort();
    assert.deepEqual(all, [['cod', '-3.00'], ['cod_fee', '0.70'], ['shipping_fee', '-2.00']], 'only the new difference: 25 -> 22, fee 5 -> 7');

    await edit(o.id, { shippingFee: 5 });
    const left = [...active(await settlements.get(owner, second.id)), ...active(await settlements.get(owner, fourth.id))].flat();
    assert.ok(!left.includes('shipping_fee'), 'edited back: nothing is left to settle');
  }

  // ---------------------------------------------------------------- rules
  console.log('9) a stale window is refused, a carrier update is not a change');
  {
    const c = await newCompany('stale');
    const o = await available(c.id, 10);
    const { editVersion } = await orders.editContext(o.id, owner);
    await prisma.omsOrder.update({ where: { id: o.id }, data: { trackingNumber: 'TRK-1', status: 'out_for_delivery' } });
    await edit(o.id, { editVersion, notes: 'first' });
    await assert.rejects(() => edit(o.id, { editVersion, notes: 'second' }), /Someone else edited/);
    const fresh = (await orders.editContext(o.id, owner)).editVersion;
    const both = await Promise.allSettled([edit(o.id, { editVersion: fresh, codAmount: 8 }), edit(o.id, { editVersion: fresh, codAmount: 6 })]);
    assert.equal(both.filter((b) => b.status === 'fulfilled').length, 1, 'of two saves at the same moment one wins');
    assert.equal(await codOf(o.id), Number((await read(o.id)).codAmount).toFixed(2));
  }

  console.log('10) a client gains nothing');
  {
    const c = await newCompany('client');
    const o = await available(c.id, 10);
    const client = as(UserRole.client_admin, c.id);
    await assert.rejects(() => edit(o.id, { notes: 'x' }, client), /can no longer be edited/);
    await assert.rejects(() => edit(o.id, { codAmount: 1 }, client), /Only warehouse staff/);
    await assert.rejects(() => orders.editContext(o.id, client), /Only warehouse staff/);
  }

  console.log('11) COD <-> prepaid after delivery');
  {
    const c = await newCompany('payment');
    const p = await newProduct(5);
    const o = await newOrder({ status: 'delivered', lines: [[p, 2, 10]] });
    await cod.generateForDeliveredOrder(owner, o.id);
    await edit(o.id, { paymentMethod: 'PREPAID' });
    let now = await read(o.id);
    assert.deepEqual([now.codAmount, await codOf(o.id)], [null, '0.00']);
    await edit(o.id, { paymentMethod: 'COD', codAmount: 12 });
    now = await read(o.id);
    assert.deepEqual([Number(now.codAmount), await codOf(o.id)], [12, '12.00']);
    const fresh = await newOrder({ status: 'delivered', lines: [[p, 1, 10]], cod: null });
    await edit(fresh.id, { paymentMethod: 'COD' });
    assert.equal(await codOf(fresh.id), '10.00', 'a delivered order switched to COD gets its COD record');
    assert.ok(c.id);
  }

  console.log('12) ship date and address');
  {
    const p = await newProduct(5);
    const past = new Date(Date.now() - 20 * 86_400_000);
    const o = await newOrder({ status: 'delivered', lines: [[p, 1, 10]], shipDate: past });
    await edit(o.id, { requiredShipDate: past.toISOString().slice(0, 10), notes: 'kept' });
    await assert.rejects(() => edit(o.id, { requiredShipDate: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10) }), /ship date/i);
    const [governorate, cities] = Object.entries(hierarchy as Record<string, Record<string, string[]>>)[0];
    const [city, areas] = Object.entries(cities).find(([, a]) => a.length)!;
    await edit(o.id, { city: governorate, district: city, addressLine1: areas[0], addressLine2: 'Street 4' });
    const now = await read(o.id);
    assert.deepEqual([now.addressLine1, now.addressLine2, Number(now.shippingFee), now.status], [areas[0], 'Street 4', 5, 'delivered'], 'the fixed fee stays');
  }

  console.log('13) every carrier keeps moving the order and never undoes an edit');
  // D-169: SENA_EXPRESS is retired; its webhook answers 410 (test:integration:lira-a, A14).
  for (const providerCode of ['SILA_SY', 'BABEL_EXPRESS', 'FATIH_CARGO', 'DELIVERY_JOUD']) {
    // Polling only fills the movement log, by the owner's own rule (D-127.1/.2): it moves nothing.
    for (const [sourceType, applies] of [['webhook', true], ['poll', false]] as const) {
      const p = await newProduct(10);
      const o = await newOrder({ status: 'shipped', outbound: 'shipped', shipped: true, lines: [[p, 3, 10]] });
      await takeFromStock(o.outbound!.id, p, binA.id, 3);
      const provider = await prisma.shippingProvider.findFirstOrThrow({ where: { code: providerCode }, select: { id: true } });
      const awb = `${providerCode}-${randomUUID().slice(0, 8)}`;
      await prisma.carrierShipment.create({ data: { outboundOrderId: o.outbound!.id, providerId: provider.id, providerCode, externalAwb: awb, trackingNumber: awb, status: 'created' } });
      const context = await orders.editContext(o.id, owner);
      assert.equal(context.carrier?.name, providerCode, 'the window can tell staff to call the carrier');
      await edit(o.id, { recipientName: 'Edited', recipientPhone: '+963990001122', addressLine2: 'Edited street', notes: 'edited', codAmount: 17, lines: [L(p, 2)] });
      const details = (x: Awaited<ReturnType<typeof read>>) =>
        JSON.stringify([x.recipientName, x.recipientPhone, x.city, x.district, x.addressLine1, x.addressLine2, x.destinationAddress, x.notes, x.paymentMethod, x.codAmount, x.codAmountManual, x.shippingFee, x.lines.map((l) => [l.productId, l.requestedQuantity, l.unitPrice]),
          x.outboundOrder!.recipientName, x.outboundOrder!.recipientPhone, x.outboundOrder!.codAmount, x.outboundOrder!.lines.map((l) => l.requestedQuantity)]);
      const edited = details(await read(o.id));
      // The carrier still reports the order as it was sent.
      const old = { recipientName: 'Test Recipient', recipientPhone: '+963991234567', address: 'Old address', codAmount: 30, cod: 30 };
      const send = (originalCarrierStatus: string, normalizedStatus: string) =>
        tracking.processTrackingEvent({ providerCode, awb, eventType: 'status', sourceType, originalCarrierStatus, normalizedStatus, timestamp: new Date(), rawPayload: { ...old, n: randomUUID() } } as never);
      await send('out_for_delivery', 'out_for_delivery');
      let now = await read(o.id);
      assert.equal(now.status, applies ? 'out_for_delivery' : 'shipped', `${providerCode} ${sourceType} moves the status`);
      assert.equal(details(now), edited, `${providerCode} ${sourceType} out for delivery`);
      await send('delivered', 'delivered');
      now = await read(o.id);
      assert.equal(now.status, applies ? 'delivered' : 'shipped', `${providerCode} ${sourceType} delivers`);
      assert.equal(details(now), edited, `${providerCode} ${sourceType} delivered`);
      if (applies) assert.equal(await codOf(o.id), '17.00', 'the COD record takes the corrected COD');
      const stored = await prisma.carrierShipmentEvent.count({ where: { awb } });
      assert.ok(stored >= 2, 'both updates are on the shipment movement');
    }
  }

  console.log('14) the "Adjust shipping fee" button and Needs attention reach the settlement');
  {
    const bulk = app.get(OmsBulkService);
    const missing = app.get(MissingValuesService);
    const press = (id: string, shippingFee: number) =>
      orders.adjustShippingFee(owner, id, { shippingFee, reason: 'Agreed with the client' }) as Promise<Record<string, any>>;
    const payAll = async (companyId: string, reference: string) => {
      const s = await settlements.createDraft(owner, { companyId, build: true });
      await settlements.issue(owner, s.id);
      return settlements.settle(owner, s.id, { paymentReference: reference });
    };
    const waiting = async (sourceId: string) =>
      (await prisma.orderEditCorrection.findMany({ where: { sourceId } })).reduce((t, c) => t.plus(c.difference), D(0)).toFixed(2);

    // Paid: the difference waits for the next settlement, once; the paid one never changes.
    const paidClient = await newCompany('fee-paid');
    const paid = await available(paidClient.id, 30);
    const s1 = await payAll(paidClient.id, 'F-1');
    const paidJson = JSON.stringify([s1.net, s1.lines]);
    const r = await press(paid.id, 6.5);
    assert.deepEqual([r.editMoney?.state, r.editMoney?.nextSettlementAmount], ['settled', '-1.50'], 'fee 5 -> 6.50 after payment');
    const unchanged = await settlements.get(owner, s1.id);
    assert.equal(JSON.stringify([unchanged.net, unchanged.lines]), paidJson, 'the paid settlement never changes');
    const next = await settlements.createDraft(owner, { companyId: paidClient.id });
    assert.deepEqual(active(next), [['shipping_fee', '-1.50']]);
    const back = await press(paid.id, 5);
    assert.equal(back.editMoney?.nextSettlementAmount, '1.50');
    assert.deepEqual(active(await settlements.get(owner, next.id)), [], 'changed back: nothing is left to settle');
    assert.equal((await press(paid.id, 5)).editMoney ?? null, null, 'the same fee again moves nothing');

    // Two people at once: what waits always matches the fee the order ended with.
    await Promise.all([press(paid.id, 7), press(paid.id, 9)]);
    const ended = Number((await read(paid.id)).shippingFee);
    assert.equal(await waiting(paid.id), D(5).minus(ended).toFixed(2), 'two changes at the same moment');

    // Draft and Issued: the line follows at once, with a history entry, and the payment needs no review.
    const openClient = await newCompany('fee-open');
    const open = await available(openClient.id, 30);
    const s2 = await settlements.createDraft(owner, { companyId: openClient.id, build: true });
    assert.equal(s2.net, '21.00', '30 - 1 - 5 - 3');
    assert.equal((await press(open.id, 4)).editMoney?.state, 'draft');
    assert.equal((await settlements.get(owner, s2.id)).net, '22.00', 'the draft follows without Refresh');
    await settlements.issue(owner, s2.id);
    const issued = await press(open.id, 6);
    assert.deepEqual([issued.editMoney?.state, issued.editMoney?.nextSettlementAmount], ['issued', null]);
    assert.equal((await settlements.get(owner, s2.id)).net, '20.00');
    assert.equal(await prisma.settlementEvent.count({ where: { settlementId: s2.id, action: 'amounts_edited' } }), 2);
    assert.deepEqual((await settlements.settle(owner, s2.id, { paymentReference: 'F-2' })).net, '20.00', 'paid without a review');

    // Bulk: two paid orders of one settlement, one on a draft of the same client, one on no settlement.
    const bulkClient = await newCompany('fee-bulk');
    const [a, b] = [await available(bulkClient.id, 30), await available(bulkClient.id, 40)];
    await payAll(bulkClient.id, 'F-3');
    const c = await available(bulkClient.id, 50);
    const s3 = await settlements.createDraft(owner, { companyId: bulkClient.id, build: true });
    const free = await newOrder({ status: 'processing', companyId: bulkClient.id, cod: 10 });
    const res = await bulk.adjustShippingFeeBulk(owner, { ids: [a.id, b.id, c.id, free.id], shippingFee: 6, reason: 'New price' });
    assert.deepEqual([res.updated, res.failed], [4, 0], JSON.stringify(res.failures));
    const byId = new Map(res.updatedOrders.map((u) => [u.id, u.editMoney?.nextSettlementAmount ?? null]));
    assert.deepEqual([a, b, c, free].map((o) => byId.get(o.id)), ['-1.00', '-1.00', null, null]);
    const lines = (await settlements.get(owner, s3.id)).lines.filter((l) => !l.removedAt);
    assert.deepEqual(lines.filter((l) => l.correctionKind === 'shipping_fee').map((l) => l.net), ['-1.00', '-1.00']);
    assert.equal(lines.find((l) => l.sourceId === c.id)!.shippingFee, '6.00');

    // Needs attention: an order paid with a missing fee (0) is corrected afterwards.
    const lateClient = await newCompany('fee-late');
    const late = await available(lateClient.id, 30, 0);
    await payAll(lateClient.id, 'F-4');
    const marker = await prisma.financeMissingValue.create({
      data: { companyId: lateClient.id, entityType: 'oms_order', entityId: late.id, field: 'shipping_fee', defaultValue: '0', status: 'open' },
      select: { id: true },
    });
    await missing.bulkCorrect(owner, { ids: [marker.id], value: '2.50', reason: 'Price found' } as never);
    assert.equal(Number((await read(late.id)).shippingFee), 2.5);
    assert.deepEqual(active(await settlements.createDraft(owner, { companyId: lateClient.id })), [['shipping_fee', '-2.50']]);
  }

  console.log('15) a returned order shipped again: the fee of the extra attempt reaches the settlement');
  {
    // The application's own eligibility here: a returned order is on a settlement with its fees only.
    const real = app.get(SettlementsService, { strict: false });
    const comeBack = async (id: string) => {
      await orders.markReturned(id, owner);
      await orders.confirmReturnReceipt(id, owner);
    };
    const returned = async (companyId: string, fee = 5) => {
      const p = await newProduct(5, 0, companyId);
      const o = await newOrder({ status: 'out_for_delivery', companyId, outbound: 'shipped', shipped: true, lines: [[p, 1, 30]], fee });
      await takeFromStock(o.outbound!.id, p, binA.id, 1, companyId);
      await comeBack(o.id);
      return o;
    };
    const shipAgain = (id: string) => orders.rollbackReturn(id, owner, { targetStatus: 'ready_to_ship' });
    /** The parcel leaves with the new waybill (the warehouse steps are covered by the finance suite). */
    const leaves = async (o: { id: string; outbound: { id: string } | null }) => {
      await prisma.outboundOrder.update({ where: { id: o.outbound!.id }, data: { status: 'shipped' } });
      await prisma.omsOrder.update({ where: { id: o.id }, data: { status: 'out_for_delivery' } });
    };
    const draftWith = async (companyId: string, orderId: string) => {
      const s = await real.createDraft(owner, { companyId });
      return real.addItems(owner, s.id, [{ sourceType: 'oms_order', sourceId: orderId }]);
    };
    const feeOnLine = async (settlementId: string) => {
      const s = await real.get(owner, settlementId);
      return [s.lines[0].shippingFee, s.net];
    };

    // Paid: the extra attempt waits for the next settlement, once; the paid one never changes.
    const paidClient = await newCompany('reship-paid');
    const paid = await returned(paidClient.id);
    const s1 = await draftWith(paidClient.id, paid.id);
    assert.equal(s1.net, '-5.00', 'a returned order is charged its fees only');
    await real.issue(owner, s1.id);
    const settled = await real.settle(owner, s1.id, { paymentReference: 'R-1' });
    const paidJson = JSON.stringify([settled.net, settled.lines]);
    await shipAgain(paid.id);
    assert.equal(Number((await read(paid.id)).shippingFee), 10, 'one more attempt: 5 -> 10');
    const next = await real.createDraft(owner, { companyId: paidClient.id });
    assert.deepEqual(active(next), [['shipping_fee', '-5.00']], 'the second attempt goes to the next settlement');
    await shipAgain(paid.id).catch(() => undefined);
    assert.deepEqual(active(await real.get(owner, next.id)), [['shipping_fee', '-5.00']], 'pressed twice: charged once');
    await leaves(paid);
    await comeBack(paid.id);
    await shipAgain(paid.id);
    assert.equal(Number((await read(paid.id)).shippingFee), 15);
    assert.deepEqual(active(await real.get(owner, next.id)), [['shipping_fee', '-10.00']], 'the open Draft follows the third attempt');
    const unchanged = await real.get(owner, s1.id);
    assert.equal(JSON.stringify([unchanged.net, unchanged.lines]), paidJson, 'the paid settlement never changes');

    // Draft, then Issued: the line follows at once, and once the parcel is back the payment needs no review.
    const openClient = await newCompany('reship-open');
    const open = await returned(openClient.id);
    const s2 = await draftWith(openClient.id, open.id);
    await shipAgain(open.id);
    assert.deepEqual(await feeOnLine(s2.id), ['10.00', '-10.00'], 'the draft follows without Refresh');
    await leaves(open);
    await comeBack(open.id);
    await real.issue(owner, s2.id);
    await shipAgain(open.id);
    assert.deepEqual(await feeOnLine(s2.id), ['15.00', '-15.00'], 'the issued settlement follows');
    await leaves(open);
    await comeBack(open.id);
    assert.equal((await real.settle(owner, s2.id, { paymentReference: 'R-2' })).net, '-15.00', 'paid without a review');
    assert.equal(await prisma.orderEditCorrection.count({ where: { companyId: openClient.id } }), 0, 'nothing is charged again later');

    // On no settlement: only the order changes, and its first settlement has the whole fee.
    const freeClient = await newCompany('reship-free');
    const free = await returned(freeClient.id);
    await shipAgain(free.id);
    assert.equal(await prisma.orderEditCorrection.count({ where: { sourceId: free.id } }), 0);
    await leaves(free);
    await comeBack(free.id);
    assert.equal((await draftWith(freeClient.id, free.id)).net, '-10.00');
  }

  console.log('D-151 edit any order: all checks passed.');
  await app.close();
  await prisma.$disconnect();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
