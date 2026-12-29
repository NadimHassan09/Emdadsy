/**
 * D-138 (Fix A): undo a confirmed return, and ship again, proven through the whole application
 * (the same HTTP requests the admin buttons send), inside the M16 scenario harness.
 *   A1   "Undo confirmed return" puts the order back where it was (Out for delivery) and the outbound
 *        to Shipped, carrier unchanged, stock back to what it was before the receipt.
 *   A1b  the same on a Delivered COD order: the COD is invalidated through the FIN-0048 rollback.
 *   A2.2 + A2.3  "Ship again": the client shipping fee grows by one attempt's fee each time (3 -> 6 -> 9),
 *        a second dispatch task exists and completes, and stock stays at net -1.
 *   A2.1 the order's carrier cost is the sum of ALL its carrier shipments (a USD one and an SYP one
 *        with its rate), in the cost history, on the order and in the settlement.
 */
import { strict as assert } from 'node:assert';

import { PrismaClient } from '@prisma/client';

type Case = { name: string; run: () => Promise<void> };

export type D138Harness<W> = {
  inWorld: (fn: (w: W) => Promise<void>) => Promise<void>;
  /** A COD order (shipping fee 3.00) taken to dispatch through the warehouse buttons (out for delivery). */
  dispatched: (w: W) => Promise<{ id: string; orderNumber: string; outboundId: string }>;
  staff: (w: W, method: string, url: string, body?: unknown) => Promise<any>;
  getOrder: (w: W, id: string) => Promise<any>;
  codOf: (w: W, orderId: string) => Promise<any>;
  setCod: (w: W, codId: string, status: string) => Promise<any>;
  build: (w: W) => Promise<{ id: string }>;
  adminView: (w: W, id: string) => Promise<any>;
  issueAndSettle: (w: W, id: string) => Promise<any>;
  orderLines: (view: any, orderId: string) => any[];
  companyOf: (w: W) => string;
  productOf: (w: W) => string;
};

export function d138Cases<W>(prisma: PrismaClient, h: D138Harness<W>): Case[] {
  const onHand = async (w: W) => {
    const rows = await prisma.currentStock.findMany({
      where: { companyId: h.companyOf(w), productId: h.productOf(w) },
      select: { quantityOnHand: true },
    });
    return rows.reduce((t, r) => t + Number(r.quantityOnHand), 0);
  };

  async function provider(code: string) {
    return prisma.shippingProvider.upsert({ where: { code }, update: {}, create: { code, name: code } });
  }

  /** The carrier shipment a live carrier would have created (its answer), with the cost it reported. */
  async function shipment(
    outboundId: string,
    code: string,
    awb: string,
    cost: { amount: number; currency: string; fxRate?: number },
  ) {
    const p = await provider(code);
    return prisma.carrierShipment.create({
      data: {
        outboundOrderId: outboundId,
        providerId: p.id,
        providerCode: code,
        externalAwb: awb,
        trackingNumber: awb,
        status: 'created',
        shippingCost: cost.amount,
        currency: cost.currency,
        ...(cost.fxRate ? { costFxRate: cost.fxRate, costFxRateDate: new Date() } : {}),
      },
      select: { id: true },
    });
  }

  /** "Record failed attempt", "Return pending receipt", "Confirm return receipt". */
  async function failedAndReceived(w: W, orderId: string) {
    await h.staff(w, 'POST', `/oms/orders/${orderId}/failed-delivery`, {});
    await h.staff(w, 'POST', `/oms/orders/${orderId}/returned`, {});
    await h.staff(w, 'POST', `/oms/orders/${orderId}/confirm-return-receipt`, {});
    assert.equal((await h.getOrder(w, orderId)).status, 'returned');
  }

  /** "Rollback to Ready to Ship" (ship again), then the warehouse steps up to and including dispatch. */
  async function shipAgain(w: W, orderId: string, outboundId: string, beforeDispatch?: () => Promise<void>) {
    await h.staff(w, 'POST', `/oms/orders/${orderId}/rollback-return`, { targetStatus: 'ready_to_ship' });
    const ob = `/outbound-orders/${outboundId}`;
    await h.staff(w, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
    await h.staff(w, 'POST', `${ob}/complete-shipping-details`, {});
    if (beforeDispatch) await beforeDispatch();
    await h.staff(w, 'POST', `${ob}/complete-dispatch`, {});
  }

  const feeOf = async (orderId: string) =>
    Number((await prisma.omsOrder.findUniqueOrThrow({ where: { id: orderId }, select: { shippingFee: true } })).shippingFee);

  return [
    {
      name: 'D-138 A1 "Undo confirmed return" restores Out for delivery and Shipped, keeps the carrier, restores the stock',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          const sh = await shipment(o.outboundId, 'FATIH_CARGO', `D138-${o.orderNumber}`, { amount: 4, currency: 'USD' });
          assert.equal((await h.getOrder(w, o.id)).status, 'out_for_delivery');
          const carrierBefore = await prisma.outboundOrder.findUniqueOrThrow({
            where: { id: o.outboundId },
            select: { carrier: true, shippingProviderCode: true, trackingNumber: true },
          });
          await h.staff(w, 'POST', `/oms/orders/${o.id}/failed-delivery`, {});
          await h.staff(w, 'POST', `/oms/orders/${o.id}/returned`, {});
          const stockBefore = await onHand(w);
          await h.staff(w, 'POST', `/oms/orders/${o.id}/confirm-return-receipt`, {});
          assert.equal((await h.getOrder(w, o.id)).status, 'returned');
          assert.equal(await onHand(w), stockBefore + 1, 'the receipt put the unit back');

          await h.staff(w, 'POST', `/oms/orders/${o.id}/undo-confirmed-return`, {});

          assert.equal((await h.getOrder(w, o.id)).status, 'out_for_delivery', 'back to the status before the return');
          const ob = await prisma.outboundOrder.findUniqueOrThrow({
            where: { id: o.outboundId },
            select: { status: true, returnedAt: true, carrier: true, shippingProviderCode: true, trackingNumber: true },
          });
          assert.equal(ob.status, 'shipped', 'the outbound is Shipped again, not Ready to Ship');
          assert.equal(ob.returnedAt, null);
          assert.deepEqual(
            { carrier: ob.carrier, code: ob.shippingProviderCode, tracking: ob.trackingNumber },
            { carrier: carrierBefore.carrier, code: carrierBefore.shippingProviderCode, tracking: carrierBefore.trackingNumber },
            'the carrier is unchanged',
          );
          const row = await prisma.carrierShipment.findUniqueOrThrow({ where: { id: sh.id }, select: { supersededAt: true } });
          assert.equal(row.supersededAt, null, 'the carrier shipment stays active');
          assert.equal(await onHand(w), stockBefore, 'the stock is back to what it was before the receipt');
          const ev = await prisma.omsOrderEvent.findFirstOrThrow({ where: { omsOrderId: o.id, eventType: 'return.undo_confirmed' } });
          assert.equal((ev.payload as { restoredStatus?: string }).restoredStatus, 'out_for_delivery');
          const openDispatch = await prisma.warehouseTask.count({
            where: {
              taskType: 'dispatch',
              status: { in: ['pending', 'assigned', 'in_progress'] },
              workflowInstance: { referenceType: 'outbound_order', referenceId: o.outboundId },
            },
          });
          assert.equal(openDispatch, 0, 'no dispatch task is needed: the parcel never came back');
        }),
    },
    {
      name: 'D-138 A1 undoing a confirmed return of a Delivered COD order restores Delivered and reactivates the COD as Pending (owner decision)',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          await h.staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
          const cod = await h.codOf(w, o.id);
          await h.setCod(w, cod.id, 'available');
          await h.staff(w, 'POST', '/oms/returns', {
            omsOrderId: o.id,
            reason: 'customer sent it back',
            lines: [{ productId: h.productOf(w), quantity: 1 }],
          });
          await h.staff(w, 'POST', `/oms/orders/${o.id}/confirm-return-receipt`, {});
          assert.equal((await h.codOf(w, o.id)).status, 'returned');

          await h.staff(w, 'POST', `/oms/orders/${o.id}/undo-confirmed-return`, {});

          assert.equal((await h.getOrder(w, o.id)).status, 'delivered', 'back to the status before the return');
          assert.equal((await h.codOf(w, o.id)).status, 'pending', 'the COD is collectible again, same record');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id } }), 1);
          // A whole-order return marks the COD Returned (no amount adjustment); a partial one adjusts it.
          // Either way, after the undo no return adjustment is left un-reversed.
          const openAdjustments = await prisma.codAdjustment.count({
            where: { codRecordId: cod.id, omsReturnId: { not: null }, reversedBy: { is: null } },
          });
          assert.equal(openAdjustments, 0, 'no return adjustment is left un-reversed');
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.outboundId }, select: { status: true } });
          assert.equal(ob.status, 'delivered', 'the outbound follows the order back to delivered');
          const moves = await prisma.omsOrderEvent.findMany({
            where: { omsOrderId: o.id, eventType: 'cod.status_changed' },
            select: { payload: true },
          });
          const undoMoves = moves
            .map((m) => m.payload as { to?: string; reason?: string } | null)
            .filter((p) => p?.reason?.startsWith('Confirmed return undone'))
            .map((p) => p?.to)
            .sort();
          assert.deepEqual(undoMoves, ['invalidated', 'pending'], 'the undo rolled the COD back, then reactivated it');
        }),
    },
    {
      name: 'D-138 A2.2 + A2.3 shipping again adds one attempt fee each time, creates a second dispatch task and keeps net stock -1',
      run: () =>
        h.inWorld(async (w) => {
          const startStock = await onHand(w);
          const o = await h.dispatched(w);
          assert.equal(await onHand(w), startStock - 1, 'dispatch 1 took one unit');
          assert.equal(await feeOf(o.id), 3, 'one attempt: the fee is 3.00');
          await shipment(o.outboundId, 'FATIH_CARGO', `D138A-${o.orderNumber}`, { amount: 2, currency: 'USD' });

          await failedAndReceived(w, o.id);
          assert.equal(await onHand(w), startStock, 'the receipt put it back');
          await shipAgain(w, o.id, o.outboundId);

          assert.equal((await h.getOrder(w, o.id)).status, 'out_for_delivery', 'dispatch 2 completed');
          const ob = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.outboundId }, select: { status: true, shippingFee: true } });
          assert.equal(ob.status, 'shipped');
          assert.equal(await feeOf(o.id), 6, 'the second attempt adds its fee: 3.00 becomes 6.00');
          assert.equal(Number(ob.shippingFee), 6, 'the outbound copy of the fee follows');
          const added = await prisma.omsOrderEvent.findMany({ where: { omsOrderId: o.id, eventType: 'return.reship_fee_added' } });
          assert.equal(added.length, 1, 'one "re-ship fee added" event');
          assert.equal((added[0].payload as { newFee?: string }).newFee, '6.00');
          const auditRows = await prisma.$queryRaw<Array<{ n: bigint }>>`
            SELECT count(*)::bigint AS n FROM audit_logs
             WHERE resource_id = ${o.id}::uuid AND action = 'finance.shipping_fee.adjusted'`;
          assert.ok(Number(auditRows[0].n) >= 1, 'the fee change is audited');

          const dispatchTasks = await prisma.warehouseTask.findMany({
            where: { taskType: 'dispatch', workflowInstance: { referenceType: 'outbound_order', referenceId: o.outboundId } },
            orderBy: { createdAt: 'asc' },
            select: { status: true, payload: true },
          });
          assert.equal(dispatchTasks.length, 2, 'a second dispatch task was created');
          assert.deepEqual(dispatchTasks.map((t) => t.status), ['completed', 'completed']);
          assert.equal((dispatchTasks[1].payload as { reship?: boolean }).reship, true);

          assert.equal(await onHand(w), startStock - 1, 'net stock is -1: dispatch 2 did not take stock again');
          const picks = await prisma.inventoryLedger.count({
            where: { referenceType: 'outbound_order', referenceId: o.outboundId, movementType: 'outbound_pick' },
          });
          assert.equal(picks, 1, 'only dispatch 1 wrote an outbound_pick row');

          // A third attempt adds the same attempt fee again.
          await failedAndReceived(w, o.id);
          await shipAgain(w, o.id, o.outboundId);
          assert.equal(await feeOf(o.id), 9, 'three attempts: 9.00');
          assert.equal(await onHand(w), startStock - 1, 'still net -1 after the third dispatch');
          assert.equal(
            await prisma.warehouseTask.count({
              where: { taskType: 'dispatch', workflowInstance: { referenceType: 'outbound_order', referenceId: o.outboundId } },
            }),
            3,
          );
        }),
    },
    {
      name: 'D-138 A2.1 the carrier cost of a re-shipped order is the sum of both carriers (USD and SYP kept apart) in history, order and settlement',
      run: () =>
        h.inWorld(async (w) => {
          const o = await h.dispatched(w);
          await shipment(o.outboundId, 'FATIH_CARGO', `D138B1-${o.orderNumber}`, { amount: 5, currency: 'USD' });
          await failedAndReceived(w, o.id);
          // The first carrier is superseded by the rollback; the second one charges in SYP at 10000 per USD.
          await shipAgain(w, o.id, o.outboundId, async () => {
            await shipment(o.outboundId, 'BABEL_EXPRESS', `D138B2-${o.orderNumber}`, { amount: 20000, currency: 'SYP', fxRate: 10000 });
          });
          const rows = await prisma.carrierShipment.findMany({ where: { outboundOrderId: o.outboundId }, select: { supersededAt: true, providerCode: true } });
          assert.equal(rows.length, 2);
          assert.equal(rows.filter((r) => r.supersededAt).length, 1, 'the first carrier shipment is superseded');

          const history = await h.staff(w, 'GET', `/shipping/orders/${o.id}/carrier-costs`);
          assert.equal(history.total.usd, '7.00', '5.00 USD + 20000 SYP at 10000 = 7.00 USD');
          assert.deepEqual(history.total.byCurrency, { USD: '5.00', SYP_NEW: '20000.00' }, 'each currency summed on its own');
          assert.equal(history.total.shipments, 2);

          const detail = await h.getOrder(w, o.id);
          assert.equal(Number(detail.carrierCostUsd), 7, 'the order page shows the total of both shipments');

          await h.staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
          const cod = await h.codOf(w, o.id);
          await h.setCod(w, cod.id, 'available');
          const s = await h.build(w);
          await h.issueAndSettle(w, s.id);
          const line = h.orderLines(await h.adminView(w, s.id), o.id);
          assert.equal(line.length, 1);
          assert.equal(Number(line[0].carrierCost), 7, 'the settlement line carries both carrier costs');
          assert.equal(Number(line[0].shippingFee), 6, 'and the fee of both attempts');
        }),
    },
  ];
}
