/**
 * M1-05 (D-129, D-134): one-click return and partial return receipt, proven through the whole
 * application (the same HTTP requests the admin buttons send), inside the M16 scenario harness.
 *   A  one-click "Arrange return" on a Delivered order, full receipt with the good quantity typed in.
 *   B  partial receipt: 1 good of 2, the remainder to quarantine.
 *   C  zero good: everything to scrap.
 *   D  refusals (good above expected, no disposition, a missing line) change nothing; then it works.
 *   E  "Undo confirmed return" after a partial receipt reverses BOTH stock postings.
 *   F  "Rollback to Ready to Ship" after a zero-good receipt reverses the scrap posting.
 * In A, B and C the money is identical: the COD becomes Returned (FIN-0046) and the settlement
 * charges the returned order once, with the same fees as FIN-0161 (FIN-0081). Only where the units
 * land in stock differs.
 */
import { strict as assert } from 'node:assert';

import { PrismaClient } from '@prisma/client';

type Case = { name: string; run: () => Promise<void> };
type Res = { status: number; data: any; text: string };

/** The M16 helpers this file drives (passed in by `m16Cases`, so both share one booted application). */
export type M105Harness<W> = {
  inWorld: (fn: (w: W) => Promise<void>) => Promise<void>;
  newOrder: (w: W, quantity: number, unitPrice: number) => Promise<{ id: string; orderNumber: string }>;
  ship: (w: W, order: { id: string; orderNumber: string }) => Promise<{ id: string; orderNumber: string; outboundId: string }>;
  staff: (w: W, method: string, url: string, body?: unknown) => Promise<any>;
  attempt: (w: W, method: string, url: string, body?: unknown) => Promise<Res>;
  clientGet: (w: W, url: string) => Promise<Res>;
  getOrder: (w: W, id: string) => Promise<any>;
  codOf: (w: W, orderId: string) => Promise<any>;
  setCod: (w: W, codId: string, status: string) => Promise<any>;
  build: (w: W) => Promise<any>;
  adminView: (w: W, id: string) => Promise<any>;
  issueAndSettle: (w: W, id: string) => Promise<any>;
  assertBothPortals: (w: W, id: string, e: PortalTotals) => Promise<unknown>;
  orderLines: (view: any, orderId: string) => any[];
  companyOf: (w: W) => string;
  productOf: (w: W) => string;
};

/** The settlement totals both portals show (same shape as the M16 cases' Expected). */
export type PortalTotals = {
  cod: string;
  fulfillment: string;
  shipping: string;
  codFee: string;
  subscription: string;
  charges: string;
  clientNet: string;
};

const RETURNED_FEES: PortalTotals = {
  cod: '0.00',
  fulfillment: '1.00',
  shipping: '3.00',
  codFee: '0.00',
  subscription: '10.00',
  charges: '14.00',
  clientNet: '-14.00',
};

export function m105Cases<W>(prisma: PrismaClient, h: M105Harness<W>): Case[] {
  /** A COD order of 2 units at 10.00, delivered, COD Available (shipping fee 3.00 as in M16). */
  async function deliveredTwo(w: W) {
    const order = await h.newOrder(w, 2, 10);
    const o = await h.ship(w, order);
    await h.staff(w, 'POST', `/oms/orders/${o.id}/adjust-shipping-fee`, { shippingFee: 3, reason: 'scenario rate' });
    await h.staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
    const cod = await h.codOf(w, o.id);
    assert.ok(cod?.id, 'delivery creates the COD');
    await h.setCod(w, cod.id, 'available');
    return { ...o, codId: cod.id as string };
  }

  /** The one-click "Arrange return" button: the existing express-return service, one order. */
  async function arrangeReturn(w: W, orderId: string) {
    const res = await h.staff(w, 'POST', '/oms/returns/express', { omsOrderIds: [orderId], reason: 'Arranged return' });
    assert.equal(res.created?.length, 1, `one return created: ${JSON.stringify(res.failed ?? [])}`);
    assert.equal((await h.getOrder(w, orderId)).status, 'return_pending_receipt');
  }

  /** What the receipt form loads: the order's return awaiting receipt, with its lines. */
  async function awaitingReturn(w: W, orderId: string) {
    const order = await h.getOrder(w, orderId);
    assert.ok(order.activeReturn?.id, 'the order has a return awaiting receipt');
    const ret = await h.staff(w, 'GET', `/oms/returns/${order.activeReturn.id}`);
    return { id: ret.id as string, lines: ret.lines as Array<{ id: string; productId: string; quantity: string }> };
  }

  const confirm = (w: W, orderId: string, lines?: unknown[]) =>
    h.staff(w, 'POST', `/oms/orders/${orderId}/confirm-return-receipt`, lines ? { lines } : {});

  /** Stock rows of the scenario product, with their location type and name. */
  async function stockByLocation(w: W) {
    const rows = await prisma.currentStock.findMany({
      where: { companyId: h.companyOf(w), productId: h.productOf(w) },
      select: { quantityOnHand: true, status: true, location: { select: { id: true, name: true, type: true } } },
    });
    return rows.map((r) => ({ qty: Number(r.quantityOnHand), status: r.status, ...r.location }));
  }

  async function ledgerOf(returnId: string) {
    const rows = await prisma.inventoryLedger.findMany({
      where: { referenceType: 'return_order', referenceId: returnId },
      select: { movementType: true, quantity: true, toLocationId: true, fromLocationId: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ ...r, quantity: Number(r.quantity) }));
  }

  async function settlesAsReturnedOnce(w: W, orderId: string) {
    assert.equal((await h.codOf(w, orderId)).status, 'returned', 'the COD is Returned (FIN-0046)');
    const s = await h.build(w);
    assert.equal(h.orderLines(await h.adminView(w, s.id), orderId).length, 1, 'the returned order is charged once (FIN-0081)');
    await h.issueAndSettle(w, s.id);
    await h.assertBothPortals(w, s.id, RETURNED_FEES);
    const next = await h.build(w);
    assert.equal((await h.adminView(w, next.id)).lines.length, 0, 'nothing is charged again');
  }

  return [
    {
      name: 'M1-05 A one-click "Arrange return" on Delivered, full receipt typed in: restocked as today, fees once, COD Returned',
      run: () =>
        h.inWorld(async (w) => {
          const o = await deliveredTwo(w);
          await arrangeReturn(w, o.id);
          const ret = await awaitingReturn(w, o.id);
          assert.equal(ret.lines.length, 1);
          await confirm(w, o.id, [{ lineId: ret.lines[0].id, goodQuantity: 2 }]);
          assert.equal((await h.getOrder(w, o.id)).status, 'returned');

          const ledger = await ledgerOf(ret.id);
          assert.deepEqual(ledger.map((l) => [l.movementType, l.quantity]), [['return_receive', 2]]);
          const line = await prisma.omsReturnLine.findFirstOrThrow({ where: { omsReturnId: ret.id } });
          assert.equal(Number(line.goodQuantity), 2);
          assert.equal(Number(line.damagedQuantity), 0);
          assert.equal(line.damagedDisposition, null);
          await settlesAsReturnedOnce(w, o.id);
        }),
    },
    {
      name: 'M1-05 B partial receipt: 1 good, 1 to quarantine; stock and ledger match; client sees good 1 / damaged 1; same fees',
      run: () =>
        h.inWorld(async (w) => {
          const o = await deliveredTwo(w);
          await arrangeReturn(w, o.id);
          const ret = await awaitingReturn(w, o.id);
          const before = await stockByLocation(w);
          await confirm(w, o.id, [{ lineId: ret.lines[0].id, goodQuantity: 1, remainderDisposition: 'quarantine' }]);
          assert.equal((await h.getOrder(w, o.id)).status, 'returned', 'the return is closed');

          const ledger = await ledgerOf(ret.id);
          assert.deepEqual(
            ledger.map((l) => [l.movementType, l.quantity]),
            [['return_receive', 1], ['qc_quarantine', 1]],
            'the remainder is posted, never dropped',
          );
          const after = await stockByLocation(w);
          const damagedLoc = after.find((s) => s.id === ledger[1].toLocationId)!;
          assert.equal(damagedLoc.type, 'quarantine');
          assert.notEqual(damagedLoc.name.toLowerCase(), 'returns', 'damaged units are kept apart from the good ones');
          assert.equal(damagedLoc.status, 'quarantined');
          assert.equal(damagedLoc.qty, 1);
          const goodLoc = after.find((s) => s.id === ledger[0].toLocationId)!;
          const goodBefore = before.find((s) => s.id === goodLoc.id)?.qty ?? 0;
          assert.equal(goodLoc.qty - goodBefore, 1, 'one good unit back');
          const total = (rows: Array<{ qty: number }>) => rows.reduce((t, r) => t + r.qty, 0);
          assert.equal(total(after) - total(before), 2, 'stock on hand matches the ledger: 2 units came back');

          const line = await prisma.omsReturnLine.findFirstOrThrow({ where: { omsReturnId: ret.id } });
          assert.deepEqual([Number(line.goodQuantity), Number(line.damagedQuantity), line.damagedDisposition], [1, 1, 'quarantine']);

          const client = await h.clientGet(w, `/client/oms/returns/${ret.id}`);
          assert.ok(client.status < 300, `client return: HTTP ${client.status}`);
          const cl = client.data.lines[0];
          assert.equal(Number(cl.goodQuantity), 1);
          assert.equal(Number(cl.damagedQuantity), 1);
          assert.equal('damagedDisposition' in cl, false, 'the client sees quantities only');
          assert.equal(client.text.includes(damagedLoc.id), false, 'no internal location in the client view');
          assert.equal(client.text.includes(goodLoc.id), false, 'no internal location in the client view');
          await settlesAsReturnedOnce(w, o.id);
        }),
    },
    {
      name: 'M1-05 C zero good: everything to scrap; no restock; the returned fee still applies once; COD Returned',
      run: () =>
        h.inWorld(async (w) => {
          const o = await deliveredTwo(w);
          await arrangeReturn(w, o.id);
          const ret = await awaitingReturn(w, o.id);
          await confirm(w, o.id, [{ lineId: ret.lines[0].id, goodQuantity: 0, remainderDisposition: 'scrap' }]);
          assert.equal((await h.getOrder(w, o.id)).status, 'returned');

          const ledger = await ledgerOf(ret.id);
          assert.deepEqual(ledger.map((l) => [l.movementType, l.quantity]), [['scrap', 2]]);
          const scrapLoc = (await stockByLocation(w)).find((s) => s.id === ledger[0].toLocationId)!;
          assert.equal(scrapLoc.type, 'scrap');
          assert.equal(scrapLoc.qty, 2);
          assert.equal(scrapLoc.status, 'quarantined');
          await settlesAsReturnedOnce(w, o.id);
        }),
    },
    {
      name: 'M1-05 D refused receipts change nothing (good above expected, no disposition, missing line); then a partial receipt works',
      run: () =>
        h.inWorld(async (w) => {
          // Out for delivery path: "Return pending receipt" (the existing one click), never delivered, no COD.
          const o = await h.ship(w, await h.newOrder(w, 2, 10));
          await h.staff(w, 'POST', `/oms/orders/${o.id}/returned`, {});
          const ret = await awaitingReturn(w, o.id);
          const lineId = ret.lines[0].id;
          for (const lines of [
            [{ lineId, goodQuantity: 3 }],
            [{ lineId, goodQuantity: 1 }],
            [{ lineId, goodQuantity: 0, remainderDisposition: 'restock' }],
            [{ lineId, goodQuantity: 1, remainderDisposition: 'quarantine' }, { lineId, goodQuantity: 1 }],
          ]) {
            const res = await h.attempt(w, 'POST', `/oms/orders/${o.id}/confirm-return-receipt`, { lines });
            assert.ok(res.status >= 400 && res.status < 500, `refused: ${JSON.stringify(lines)} -> HTTP ${res.status} ${res.text.slice(0, 200)}`);
          }
          assert.equal((await h.getOrder(w, o.id)).status, 'return_pending_receipt', 'still waiting for receipt');
          assert.equal((await ledgerOf(ret.id)).length, 0, 'no stock moved');
          assert.equal((await prisma.omsReturn.findUniqueOrThrow({ where: { id: ret.id } })).status, 'requested');

          await confirm(w, o.id, [{ lineId, goodQuantity: 1, remainderDisposition: 'quarantine' }]);
          assert.equal((await h.getOrder(w, o.id)).status, 'returned');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id } }), 0, 'COD is not touched: none existed, none made');
        }),
    },
    {
      name: 'M1-05 E "Undo confirmed return" after a partial receipt reverses the good AND the damaged posting',
      run: () =>
        h.inWorld(async (w) => {
          const o = await deliveredTwo(w);
          await arrangeReturn(w, o.id);
          const ret = await awaitingReturn(w, o.id);
          const before = await stockByLocation(w);
          await confirm(w, o.id, [{ lineId: ret.lines[0].id, goodQuantity: 1, remainderDisposition: 'quarantine' }]);
          await h.staff(w, 'POST', `/oms/orders/${o.id}/undo-confirmed-return`, {});

          const after = await stockByLocation(w);
          const qtyAt = (rows: typeof after, id: string) => rows.find((r) => r.id === id)?.qty ?? 0;
          for (const loc of new Set([...before, ...after].map((r) => r.id))) {
            assert.equal(qtyAt(after, loc), qtyAt(before, loc), `stock at ${loc} is back to what it was`);
          }
          const ledger = await ledgerOf(ret.id);
          assert.deepEqual(
            ledger.map((l) => [l.movementType, l.quantity]),
            [['return_receive', 1], ['qc_quarantine', 1], ['adjustment_negative', 1], ['adjustment_negative', 1]],
          );
        }),
    },
    {
      name: 'M1-05 F "Rollback to Ready to Ship" after a zero-good receipt reverses the scrap posting',
      run: () =>
        h.inWorld(async (w) => {
          const o = await deliveredTwo(w);
          await arrangeReturn(w, o.id);
          const ret = await awaitingReturn(w, o.id);
          await confirm(w, o.id, [{ lineId: ret.lines[0].id, goodQuantity: 0, remainderDisposition: 'scrap' }]);
          const scrapLocId = (await ledgerOf(ret.id))[0].toLocationId!;
          await h.staff(w, 'POST', `/oms/orders/${o.id}/rollback-return`, { targetStatus: 'ready_to_ship' });
          const scrap = (await stockByLocation(w)).find((s) => s.id === scrapLocId);
          assert.equal(scrap?.qty ?? 0, 0, 'the scrapped units were taken back out');
        }),
    },
  ];
}
