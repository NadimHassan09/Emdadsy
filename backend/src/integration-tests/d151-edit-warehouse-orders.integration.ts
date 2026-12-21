/**
 * D-151 (owner 2026-12-20), against a real database: staff edit any inbound or outbound order in any
 * status. The orders go through the real steps (create, approve, receive, put away / pick, dispatch), so
 * an edit in the middle must leave work the next step can still complete.
 *
 * Run: npm run test:integration:d151-warehouse
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import { LocationType, Prisma, PrismaClient, UserRole } from '@prisma/client';

process.env.BACKUP_ENABLED = 'false';
process.env.ALLOCATE_ON_ORDER_CREATE = 'true';
process.env.TASK_ONLY_FLOWS = 'true';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { InboundOrderEditService } from '../modules/inbound/inbound-order-edit.service';
import { InboundService } from '../modules/inbound/inbound.service';
import { OutboundOrderEditService } from '../modules/outbound/outbound-order-edit.service';
import { OutboundService } from '../modules/outbound/outbound.service';
import { settlementFixtures } from './finance/finance-m10a.cases';

const prisma = new PrismaClient();
const TAG = `d151w-${randomUUID().slice(0, 8)}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const inbound = app.get(InboundService);
  const inboundEdit = app.get(InboundOrderEditService);
  const outbound = app.get(OutboundService);
  const outboundEdit = app.get(OutboundOrderEditService);

  const fx = settlementFixtures(prisma);
  const { companyId } = await fx.newCompany();
  const owner = (await fx.admin()) as AuthPrincipal;
  const client: AuthPrincipal = { ...owner, role: UserRole.client_admin, companyId, tenantScope: 'restricted', authorizedCompanyIds: [companyId] };

  const warehouse = await prisma.warehouse.create({ data: { name: TAG, code: `W-${TAG.slice(-6).toUpperCase()}`, status: 'active' }, select: { id: true } });
  const loc = async (name: string, type: LocationType) =>
    (
      await prisma.location.create({
        data: { warehouseId: warehouse.id, name, fullPath: `${TAG}/${name}`, barcode: `${TAG}-${name}`, type, status: 'active' },
        select: { id: true },
      })
    ).id;
  const dockIn = await loc('Dock-in', LocationType.input);
  const dockOut = await loc('Dock-out', LocationType.output);
  const bin1 = await loc('Bin-1', LocationType.internal);
  const bin2 = await loc('Bin-2', LocationType.internal);

  const product = async (trackingType: 'none' | 'lot' = 'none') => {
    const sku = `W-${randomUUID().slice(0, 8)}`.toUpperCase();
    return (
      await prisma.product.create({
        data: { companyId, sku, name: sku, uom: 'piece', trackingType, status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
        select: { id: true },
      })
    ).id;
  };
  const stock = async (productId: string, locationId?: string) => {
    const rows = await prisma.currentStock.findMany({ where: { productId, ...(locationId ? { locationId } : {}) } });
    return rows.reduce((t, r) => ({ onHand: t.onHand + Number(r.quantityOnHand), reserved: t.reserved + Number(r.quantityReserved) }), { onHand: 0, reserved: 0 });
  };
  const L = (productId: string, quantity: number) => ({ productId, quantity });

  const newInbound = (lines: Array<[string, Array<[string, number]>]>) =>
    inbound.create(owner, {
      companyId,
      expectedArrivalDate: today(),
      executionMode: 'admin',
      executionPlan: {
        warehouseId: warehouse.id,
        receivingDockId: dockIn,
        lines: lines.map(([productId, splits]) => ({
          productId,
          expectedQty: splits.reduce((t, [, q]) => t + q, 0),
          putaway: splits.map(([locationId, qty]) => ({ locationId, qty })),
        })),
      },
      lines: lines.map(([productId, splits]) => ({ productId, expectedQuantity: splits.reduce((t, [, q]) => t + q, 0) })),
    } as never);
  const inboundLines = async (id: string) =>
    (await prisma.inboundOrderLine.findMany({ where: { inboundOrderId: id }, orderBy: { lineNumber: 'asc' } })).map((l) => [
      l.productId,
      Number(l.expectedQuantity),
      Number(l.receivedQuantity),
    ]);

  console.log('1) inbound: edited as a draft, after approval, on the dock and after putaway');
  {
    const [a, b, c] = [await product(), await product(), await product('lot')];
    const o = await newInbound([[a, [[bin1, 6], [bin2, 4]]], [b, [[bin1, 5]]]]);
    const ctx = await inboundEdit.editContext(owner, o.id);
    assert.deepEqual([ctx.planEditable, ctx.received], [true, false]);
    await inboundEdit.edit(owner, o.id, { editVersion: ctx.editVersion, notes: 'first', lines: [L(a, 12), L(b, 5)] });
    await assert.rejects(() => inboundEdit.edit(owner, o.id, { editVersion: ctx.editVersion, notes: 'second' }), /Someone else edited/);
    await inbound.approveAdmin(owner, o.id);
    // The receiving task is open: one quantity changes and a lot product is added.
    await inboundEdit.edit(owner, o.id, { lines: [L(a, 8), L(b, 5), L(c, 3)] });
    await inbound.completeReceivingAdmin(owner, o.id);
    assert.deepEqual(await inboundLines(o.id), [[a, 8, 8], [b, 5, 5], [c, 3, 3]]);
    assert.equal((await stock(a, dockIn)).onHand, 8);
    // On the dock, the putaway is open: fewer, removed, and a product that was forgotten.
    const d = await product();
    const dock = await inboundEdit.editContext(owner, o.id);
    assert.deepEqual([dock.planEditable, dock.putawayEditable, dock.received], [false, true, true]);
    await inboundEdit.edit(owner, o.id, {
      lines: [L(a, 7), L(c, 4), L(d, 2)],
      executionPlan: {
        warehouseId: warehouse.id,
        receivingDockId: dockIn,
        lines: [
          { productId: a, expectedQty: 7, putaway: [{ locationId: bin1, qty: 6 }, { locationId: bin2, qty: 1 }] },
          { productId: c, expectedQty: 4, putaway: [{ locationId: bin1, qty: 4 }] },
          { productId: d, expectedQty: 2, putaway: [{ locationId: bin2, qty: 2 }] },
        ],
      },
    });
    assert.deepEqual([(await stock(a)).onHand, (await stock(b)).onHand, (await stock(c)).onHand, (await stock(d)).onHand], [7, 0, 4, 2]);
    const waiting = await prisma.currentStock.findFirstOrThrow({ where: { productId: d, locationId: dockIn } });
    assert.equal(waiting.status, 'awaiting_putaway', 'not free for orders before it is put away');
    await inbound.completePutawayAdmin(owner, o.id);
    const done = await prisma.inboundOrder.findUniqueOrThrow({ where: { id: o.id } });
    assert.equal(done.status, 'completed', 'the edited order still completes');
    assert.deepEqual([(await stock(a, bin1)).onHand, (await stock(a, bin2)).onHand, (await stock(a, dockIn)).onHand], [6, 1, 0]);
    assert.deepEqual([(await stock(d, dockIn)).onHand, (await stock(d, bin2)).onHand], [0, 2], 'in the bin chosen in the window');

    const putaways = await prisma.inventoryLedger.count({ where: { referenceId: o.id, productId: a, movementType: 'putaway' } });
    assert.equal(putaways, 2, 'one history row per bin');

    // Completed: the difference only, in the bins the units are in.
    await inboundEdit.edit(owner, o.id, { lines: [L(a, 10), L(c, 4), L(d, 2)] });
    assert.equal((await stock(a)).onHand, 10);
    await inboundEdit.edit(owner, o.id, { lines: [L(a, 4), L(c, 4), L(d, 2)], editNote: 'counted again' });
    assert.equal((await stock(a)).onHand, 4);
    await inboundEdit.edit(owner, o.id, { lines: [L(a, 4), L(c, 4), L(d, 2)] });
    assert.equal((await stock(a)).onHand, 4, 'saving again moves nothing');
    const ledger = await prisma.inventoryLedger.findMany({ where: { referenceId: o.id, productId: a } });
    const net = ledger.reduce((t, r) => t + (r.toLocationId ? Number(r.quantity) : 0) - (r.fromLocationId ? Number(r.quantity) : 0), 0);
    assert.equal(net, 4, 'the stock history explains the stock');

    // Used units cannot be taken back.
    await prisma.currentStock.updateMany({ where: { productId: a, quantityOnHand: { gt: 0 } }, data: { quantityOnHand: 1 } });
    await assert.rejects(() => inboundEdit.edit(owner, o.id, { lines: [L(a, 1), L(c, 4), L(d, 2)], notes: 'x' }), /only 1 of the received units/);
    assert.notEqual((await prisma.inboundOrder.findUniqueOrThrow({ where: { id: o.id } })).notes, 'x', 'nothing was changed');
    const audit = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*)::bigint AS n FROM audit_logs WHERE resource_id = ${o.id}::uuid AND action = 'INBOUND_ORDER_EDITED'`;
    assert.equal(Number(audit[0].n), 6, 'every saved edit is recorded');
  }

  console.log('2) inbound: cancelled, dates and rights');
  {
    const a = await product();
    const o = await newInbound([[a, [[bin1, 5]]]]);
    await inbound.cancel(o.id, owner);
    await inboundEdit.edit(owner, o.id, { lines: [L(a, 9)], expectedArrivalDate: today() });
    assert.deepEqual(await inboundLines(o.id), [[a, 9, 0]]);
    assert.equal((await stock(a)).onHand, 0);
    await assert.rejects(() => inboundEdit.edit(owner, o.id, { expectedArrivalDate: '2020-01-01' }), /arrival date/i);
    await assert.rejects(() => inboundEdit.edit(client, o.id, { notes: 'x' }), /Only warehouse staff/);
  }

  const fill = async (productId: string, qty: number) => {
    await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
      VALUES (${companyId}::uuid, ${productId}::uuid, ${bin1}::uuid, ${warehouse.id}::uuid, ${qty}, 'available')`;
  };
  const newOutbound = (lines: Array<[string, number]>) =>
    outbound.create(owner, {
      companyId,
      destinationAddress: 'Damascus, Mezzeh',
      requiredShipDate: today(),
      requiresPacking: false,
      executionMode: 'admin',
      executionPlan: {
        warehouseId: warehouse.id,
        requiresPacking: false,
        dispatchDockId: dockOut,
        lines: lines.map(([productId, expectedQty]) => ({ productId, expectedQty })),
      },
      lines: lines.map(([productId, requestedQuantity]) => ({ productId, requestedQuantity })),
    } as never);

  console.log('3) outbound: edited as a draft, while picking and after picking');
  {
    const [a, b] = [await product(), await product()];
    await fill(a, 20);
    await fill(b, 20);
    const o = await newOutbound([[a, 4]]);
    const ctx = await outboundEdit.editContext(owner, o.id);
    assert.deepEqual([ctx.planEditable, ctx.omsOrderId], [true, null]);
    await outboundEdit.edit(owner, o.id, { editVersion: ctx.editVersion, lines: [L(a, 6)], destinationAddress: 'Homs' });
    assert.deepEqual(await stock(a), { onHand: 20, reserved: 6 });
    await assert.rejects(() => outboundEdit.edit(owner, o.id, { lines: [L(a, 60)] }), /Not enough stock/);
    assert.deepEqual(await stock(a), { onHand: 20, reserved: 6 });

    await outbound.approveAdmin(owner, o.id);
    await outboundEdit.edit(owner, o.id, { lines: [L(a, 5), L(b, 2)] });
    assert.deepEqual([(await stock(a)).reserved, (await stock(b)).reserved], [5, 2]);
    await outbound.completePickingAdmin(owner, o.id);
    const picked = await prisma.outboundOrderLine.findMany({ where: { outboundOrderId: o.id }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(picked.map((l) => Number(l.pickedQuantity)), [5, 2], 'the pick takes the edited quantities');

    const res = (await outboundEdit.edit(owner, o.id, { lines: [L(a, 3), L(b, 2)] })) as { stockInstructions?: Array<{ action: string; quantity: string }> };
    assert.deepEqual(res.stockInstructions?.map((i) => [i.action, i.quantity]), [['put_back', '2']]);
    assert.deepEqual(await stock(a), { onHand: 20, reserved: 3 });

    // Sent: what the dispatch took, then an edit in both directions.
    await prisma.$transaction(async (tx) => {
      await tx.stockReservation.updateMany({ where: { outboundOrderId: o.id, status: 'active' }, data: { status: 'fulfilled' } });
      for (const [productId, qty] of [[a, 3], [b, 2]] as const) {
        await tx.currentStock.updateMany({ where: { productId }, data: { quantityOnHand: { decrement: qty }, quantityReserved: 0 } });
        await tx.inventoryLedger.create({
          data: { companyId, productId, fromLocationId: bin1, movementType: 'outbound_pick', quantity: new Prisma.Decimal(qty), referenceType: 'outbound_order', referenceId: o.id, operatorId: owner.id },
        });
      }
      await tx.outboundOrder.update({ where: { id: o.id }, data: { status: 'shipped', shippedAt: new Date() } });
    });
    await outboundEdit.edit(owner, o.id, { lines: [L(a, 7), L(b, 1)], notes: 'sent wrong', destinationAddress: 'Aleppo' });
    assert.deepEqual([(await stock(a)).onHand, (await stock(b)).onHand], [13, 19]);
    const now = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.id } });
    assert.deepEqual([now.status, now.destinationAddress, now.notes], ['shipped', 'Aleppo', 'sent wrong']);
    await assert.rejects(() => outboundEdit.edit(client, o.id, { notes: 'x' }), /Only warehouse staff/);
  }

  console.log('4) outbound: cancelled, and one that belongs to an OMS order');
  {
    const a = await product();
    await fill(a, 5);
    const o = await newOutbound([[a, 2]]);
    await outbound.cancel(o.id, owner);
    await outboundEdit.edit(owner, o.id, { lines: [L(a, 4)] });
    assert.deepEqual(await stock(a), { onHand: 5, reserved: 0 });
    const linked = await newOutbound([[a, 1]]);
    await prisma.omsOrder.create({
      data: { companyId, outboundOrderId: linked.id, status: 'processing', requiredShipDate: new Date(), createdBy: owner.id },
    });
    await assert.rejects(() => outboundEdit.edit(owner, linked.id, { notes: 'x' }), /Edit the OMS order/);
    assert.ok((await outboundEdit.editContext(owner, linked.id)).omsOrderId, 'the window can open the OMS order instead');
  }

  console.log('D-151 edit inbound and outbound orders: all checks passed.');
  await app.close();
  await prisma.$disconnect();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
