/**
 * D-170 (2026-12-28), against a real database with the application's own eligibility: an order came back,
 * went on a settlement as a returned order (fees only), was shipped again and delivered. Its COD is paid to
 * the shop exactly once, becomes Settled and is locked, wherever that first settlement was:
 *   1. paid: the shop's next settlement carries the COD and its fee; 2. moved back to Pending: nothing is
 *   paid; 3. came back again: nothing is paid; 4. Draft and 5. Issued: the same line pays it; 6. all of it
 *   for every way an order leaves again; 7. a COD edited at any moment; 11. two actions at the same moment.
 * Never twice: 8. paid before D-170 without the link; 9. corrected by hand; 10. prepaid turned into COD;
 * 12. the database lets a line take only the Available COD of its own order.
 *
 * Run: npm run test:integration:d170   (only some cases: D170_ONLY=1,4)
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';
import { OmsOrderStatus, OutboundOrderStatus, Prisma, PrismaClient, UserRole, UserStatus } from '@prisma/client';

import { AppModule } from '../app.module';
import { AuthPrincipal } from '../common/auth/current-user.types';
import { CodRecordsService } from '../modules/cod/cod-records.service';
import { EligibilityService } from '../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../modules/finance/eligibility/settlement-eligibility.source';
import { OmsOrdersService } from '../modules/oms/oms-orders.service';
import { OmsReturnsService } from '../modules/oms-returns/oms-returns.service';
import { buildClientCopy } from '../modules/settlements/settlement-client-copy';
import { SettlementsService } from '../modules/settlements/settlements.service';

process.env.BACKUP_ENABLED = 'false';
process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';

const prisma = new PrismaClient();
const TAG = `d170-${randomUUID().slice(0, 8)}`;
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const only = (process.env.D170_ONLY ?? '').split(',').filter(Boolean);

const WAYS = ['ready_to_ship', 'out_for_delivery', 'undo'] as const;
type Way = (typeof WAYS)[number];
type First = 'none' | 'draft' | 'issued' | 'settled';
type Detail = Awaited<ReturnType<SettlementsService['get']>>;

const failures: string[] = [];
let passed = 0;

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const orders = app.get(OmsOrdersService);
  const cod = app.get(CodRecordsService);
  const returns = app.get(OmsReturnsService);
  const settlements = app.get(SettlementsService, { strict: false });
  // "Rollback to Out for delivery" asks a carrier for a new shipment. No carrier is reached from a test.
  (returns as unknown as { shipping: Record<string, unknown> }).shipping.reshipOutboundWithCarrier = async () => ({
    ok: true, awb: `T-${randomUUID().slice(0, 8)}`, providerCode: 'babel_express', externalReference: null, message: '',
  });

  const admin = await prisma.user.findFirstOrThrow({ where: { role: UserRole.super_admin, status: UserStatus.active }, select: { id: true, email: true } });
  const owner: AuthPrincipal = { id: admin.id, email: admin.email, role: UserRole.super_admin, companyId: null, tenantScope: 'all', authorizedCompanyIds: [] };
  const warehouse = await prisma.warehouse.create({ data: { name: `D170 ${TAG}`, code: `W-${TAG.slice(-6).toUpperCase()}`, status: 'active' }, select: { id: true } });
  const newLoc = (name: string) =>
    prisma.location.create({ data: { warehouseId: warehouse.id, name, fullPath: `${TAG}/${name}`, barcode: `${TAG}-${name}`, type: 'internal', status: 'active' }, select: { id: true } });
  const bin = await newLoc('A');
  await newLoc('Returns');

  type Order = { id: string; orderNumber: string; outboundId: string; companyId: string };

  /** An order of 30 on its way: fulfillment 1, shipping 5, COD fee 10 %. */
  async function onItsWay(companyId: string, isCod = true): Promise<Order> {
    const sku = `S-${randomUUID().slice(0, 8)}`.toUpperCase();
    const product = await prisma.product.create({
      data: { companyId, sku, name: `Soap ${sku}`, uom: 'piece', trackingType: 'none', status: 'active', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 },
      select: { id: true },
    });
    await prisma.$executeRaw`INSERT INTO current_stock (company_id, product_id, location_id, warehouse_id, quantity_on_hand, status)
      VALUES (${companyId}::uuid, ${product.id}::uuid, ${bin.id}::uuid, ${warehouse.id}::uuid, 4, 'available')`;
    const line = { productId: product.id, requestedQuantity: D(1), unitPrice: D(30), lineTotal: D(30), lineNumber: 1 };
    const ob = await prisma.outboundOrder.create({
      data: {
        companyId, status: OutboundOrderStatus.shipped, destinationAddress: 'Damascus', requiredShipDate: new Date(), createdBy: admin.id,
        pickingStartedAt: new Date(), shippedAt: new Date(), lines: { create: [{ ...line, pickedQuantity: D(1) }] },
      },
      select: { id: true },
    });
    await prisma.inventoryLedger.create({
      data: { companyId, productId: product.id, fromLocationId: bin.id, movementType: 'outbound_pick', quantity: D(1), referenceType: 'outbound_order', referenceId: ob.id, operatorId: admin.id },
    });
    const o = await prisma.omsOrder.create({
      data: {
        companyId, outboundOrderId: ob.id, status: OmsOrderStatus.out_for_delivery, destinationAddress: 'Damascus', city: 'Damascus', district: 'Damascus',
        addressLine1: 'Rawda', recipientName: 'Test Recipient', recipientPhone: '+963991234567', requiredShipDate: new Date(),
        paymentMethod: isCod ? 'COD' : 'PREPAID', subtotal: D(30), shippingFee: D(5), clientShippingRateAppliedAt: new Date(),
        codAmount: isCod ? D(30) : null, currency: 'USD', createdBy: admin.id, lines: { create: [line] },
      },
      select: { id: true, orderNumber: true },
    });
    await prisma.orderFeeSnapshot.create({
      data: { companyId, orderKind: 'oms_order', orderId: o.id, rule: { test: true }, weightKg: D(1), units: D(1), weightSteps: 0, unitSteps: 0, fulfillmentFee: D(1), codFeePercent: D(10) },
    });
    return { ...o, outboundId: ob.id, companyId };
  }

  const newCompany = async (name: string) =>
    (await prisma.company.create({ data: { name: `D170 ${name} ${TAG}`, contactEmail: `${randomUUID().slice(0, 8)}-${TAG}@test.local`, status: 'active' }, select: { id: true } })).id;
  const comeBack = async (o: Order) => {
    await orders.markReturned(o.id, owner);
    await orders.confirmReturnReceipt(o.id, owner);
  };
  const leaveAgain = async (o: Order, way: Way) => {
    if (way === 'undo') await orders.undoConfirmedReturn(o.id, owner);
    else await orders.rollbackReturn(o.id, owner, { targetStatus: way });
    // The parcel leaves with the new waybill (the warehouse steps are covered by the finance suite).
    await prisma.outboundOrder.update({ where: { id: o.outboundId }, data: { status: 'shipped' } });
    await prisma.omsOrder.update({ where: { id: o.id }, data: { status: 'out_for_delivery' } });
  };
  const codOf = (o: Order) => prisma.codRecord.findUniqueOrThrow({ where: { omsOrderId: o.id }, include: { adjustments: true } });
  const codAmount = async (o: Order) => {
    const c = await codOf(o);
    return c.adjustments.reduce((t, a) => t.plus(a.amount), c.originalAmount).toFixed(2);
  };
  const setCod = async (o: Order, status: 'available' | 'pending') => cod.setStatus((await codOf(o)).id, owner, status);
  const collected = async (o: Order) => {
    await orders.markDelivered(o.id, owner);
    await setCod(o, 'available');
  };
  const edit = (o: Order, dto: object) => orders.update(o.id, owner, dto as never) as Promise<Record<string, any>>;
  const build = (companyId: string) => settlements.createDraft(owner, { companyId, build: true }) as Promise<Detail & { built?: Record<string, number> }>;
  const pay = async (s: { id: string; status?: string }, ref: string) => {
    if (s.status !== 'issued') await settlements.issue(owner, s.id);
    return settlements.settle(owner, s.id, { paymentReference: ref });
  };
  const live = (s: Detail) => s.lines.filter((l) => !l.removedAt);
  const codLines = (s: Detail) => live(s).filter((l) => l.codRecordId || Number(l.codAmount) !== 0);
  const money = (l: Detail['lines'][number]) => [l.codAmount, l.codFee, l.fulfillmentFee, l.shippingFee, l.adjustment];
  const lineOf = (s: Detail) => {
    assert.equal(codLines(s).length, 1, `one COD line, not ${codLines(s).length}`);
    return codLines(s)[0];
  };

  /** Came back and is on its first settlement as a returned order (or on none). */
  async function returnedOn(first: First, opts: { deliveredFirst?: boolean; isCod?: boolean } = {}) {
    const companyId = await newCompany(first);
    const o = await onItsWay(companyId, opts.isCod ?? true);
    if (opts.deliveredFirst) await orders.markDelivered(o.id, owner);
    await comeBack(o);
    if (first === 'none') return { o, companyId, s1: null as Detail | null };
    let s1: Detail = await build(companyId);
    assert.deepEqual(s1.lines.map((l) => [l.lineType, l.codAmount, l.net]), [['oms_order', '0.00', '-6.00']], 'a returned order: its fees only');
    if (first !== 'draft') s1 = await settlements.issue(owner, s1.id);
    if (first === 'settled') s1 = await settlements.settle(owner, s1.id, { paymentReference: 'FIRST' });
    return { o, companyId, s1: s1 as Detail | null };
  }

  /** The whole story: back, on its first settlement, out again, delivered, COD Available. */
  async function deliveredAfter(first: First, way: Way = 'ready_to_ship', opts: { deliveredFirst?: boolean } = {}) {
    const r = await returnedOn(first, opts);
    await leaveAgain(r.o, way);
    await collected(r.o);
    return { ...r, s1: r.s1! };
  }

  /** After payment nobody moves the COD or undoes the delivery any more (D-010, D-126). */
  async function paidAndLocked(o: Order, settlementId: string) {
    const c = await codOf(o);
    assert.deepEqual([c.status, c.settlementId], ['settled', settlementId], 'the COD is Settled, through this settlement');
    await assert.rejects(() => setCod(o, 'pending'), 'a paid COD never goes back to Pending');
    await assert.rejects(() => orders.revertDelivery(o.id, owner, { reason: 'test' } as never), 'nor is its delivery reverted');
    const next = await build(o.companyId);
    assert.equal(live(next).length, 0, 'nothing of this order is left for a later settlement');
  }

  /** COD 30 - COD fee 3 - fulfillment 1 - the shipping fee the order has now. */
  const owedInAll = async (o: Order) => D(30).minus(3).minus(1).minus((await prisma.omsOrder.findUniqueOrThrow({ where: { id: o.id } })).shippingFee!).toFixed(2);
  const sum = (...s: Array<{ net: string | null }>) => s.reduce((t, x) => t.plus(x.net!), D(0)).toFixed(2);

  const jobs: Array<{ no: string; name: string; run: () => Promise<void> }> = [];
  const it = (no: string, name: string, run: () => Promise<void>) => jobs.push({ no, name, run });

  for (const way of WAYS) {
    for (const deliveredFirst of way === 'ready_to_ship' ? [false, true] : [false]) {
      const label = `${way}${deliveredFirst ? ', delivered once before it came back' : ''}`;
      it('1', `paid first (${label}): the next settlement pays the COD once`, async () => {
        const { o, companyId, s1 } = await deliveredAfter('settled', way, { deliveredFirst });
        const before = JSON.stringify([s1.net, s1.lines]);
        const next = await build(companyId);
        const line = lineOf(next);
        assert.deepEqual(money(line), ['30.00', '3.00', '0.00', '0.00', '0.00'], 'the COD and its fee; the other fees were paid already');
        assert.deepEqual([line.lineType, line.correctsLineId, line.codRecordId], ['correction', s1.lines[0].id, (await codOf(o)).id]);
        assert.equal(codLines(await build(companyId)).length, 0, 'a second draft does not take it too');
        const paid = await pay(next, 'NEXT');
        assert.equal(sum(s1, paid), await owedInAll(o), 'both settlements together are the whole order, once');
        const old = await settlements.get(owner, s1.id);
        assert.equal(JSON.stringify([old.net, old.lines]), before, 'the paid settlement never changes');
        await paidAndLocked(o, next.id);
      });
    }
    it('4', `Draft first (${way}): the same line pays the COD once`, async () => {
      const { o, s1 } = await deliveredAfter('draft', way);
      const s = await settlements.refresh(owner, s1.id);
      assert.equal(lineOf(s).codRecordId, (await codOf(o)).id, 'the line is linked to the COD');
      await assert.rejects(() => setCod(o, 'pending'), /on settlement/, 'locked while it is on a settlement (D-011)');
      const paid = await pay(s, 'DRAFT');
      assert.equal(paid.net, await owedInAll(o));
      await paidAndLocked(o, s1.id);
    });
    it('5', `Issued first (${way}): staff take the new amounts, then the same line pays the COD once`, async () => {
      const { o, s1 } = await deliveredAfter('issued', way);
      await assert.rejects(() => settlements.settle(owner, s1.id, { paymentReference: 'EARLY' }), /need review .*"Check sources".* \/ .*"فحص المصادر"/, 'the shop saw other amounts');
      const s = await settlements.applySourceChange(owner, s1.id, s1.lines[0].id, 'Delivered in the end');
      assert.equal(lineOf(s).codRecordId, (await codOf(o)).id, 'the line is linked to the COD');
      const paid = await pay(s, 'ISSUED');
      assert.equal(paid.net, await owedInAll(o));
      await paidAndLocked(o, s1.id);
    });
  }

  it('1', 'the shop reads the COD on the order itself, and no carrier data', async () => {
    const { o, companyId, s1 } = await deliveredAfter('settled');
    const next = await build(companyId);
    const row = next.statement!.tables.find((t) => t.key === 'oms')!.rows[0];
    assert.ok(row, 'the line is in the orders table');
    assert.deepEqual([row.description, row.recipient, row.orderStatus, row.codAmount], [`Order ${o.orderNumber}`, 'Test Recipient', 'delivered', '30.00']);
    assert.match(row.reason ?? '', new RegExp(s1.number), 'the reason names the settlement that charged its fees');
    assert.deepEqual((row as { flags?: string[] }).flags, [], 'fees of 0 are right here: no warning');
    assert.equal(next.statement!.reconciles, true);
    const copy = buildClientCopy({ ...(await prisma.settlement.findUniqueOrThrow({ where: { id: next.id }, include: { company: true, lines: true } })) } as never);
    assert.ok(!/carrier|snapshot|margin/i.test(JSON.stringify(copy)));
  });

  it('1', 'it is listed under "Items ready to settle" and can be added by hand', async () => {
    const { o, companyId } = await deliveredAfter('settled');
    const s = await settlements.createDraft(owner, { companyId });
    const listed = await settlements.eligible(owner, s.id);
    assert.deepEqual(listed.map((i) => [i.sourceId, i.codAmount, Number(i.codFee), Number(i.fulfillmentFee), Number(i.shippingFee)]), [[o.id, '30.00', 3, 0, 0]]);
    const added = await settlements.addItems(owner, s.id, [{ sourceType: 'oms_order', sourceId: o.id }]);
    assert.deepEqual(money(lineOf(added)), ['30.00', '3.00', '0.00', '0.00', '0.00']);
    assert.equal((await settlements.eligible(owner, s.id)).length, 0);
    await settlements.cancel(owner, s.id, 'Not this week');
    assert.equal(codLines(await build(companyId)).length, 1, 'a cancelled settlement gives it back');
  });

  it('2', 'the COD goes back to Pending: nothing is paid for it', async () => {
    const { o, companyId } = await deliveredAfter('settled');
    await setCod(o, 'pending');
    assert.equal(codLines(await build(companyId)).length, 0, 'a Pending COD is not on a settlement');
    await setCod(o, 'available');
    const s = await build(companyId);
    await assert.rejects(() => setCod(o, 'pending'), new RegExp(s.number), 'refused while it is on a settlement (D-011)');
    await settlements.removeLine(owner, s.id, lineOf(s).id);
    await setCod(o, 'pending');
    const paid = await pay({ id: (await build(companyId)).id }, 'x').catch(() => null);
    assert.ok(!paid || codLines(paid).length === 0);
    assert.equal((await codOf(o)).status, 'pending');
  });

  for (const status of ['draft', 'issued'] as const) {
    it('3', `the order comes back again while the COD is on ${status === 'draft' ? 'a Draft' : 'an Issued settlement'}: nothing is paid for it`, async () => {
      const { o, companyId } = await deliveredAfter('settled');
      const s = await build(companyId);
      const line = lineOf(s);
      if (status === 'issued') await settlements.issue(owner, s.id);
      await comeBack(o);
      await assert.rejects(() => (status === 'draft' ? settlements.issue(owner, s.id) : settlements.settle(owner, s.id, { paymentReference: 'NO' })), /need review .*"Check sources".* \/ .*"فحص المصادر"/);
      await settlements.removeLine(owner, s.id, line.id, 'Came back');
      assert.equal(codLines(await settlements.get(owner, s.id)).length, 0);
      assert.equal(codLines(await build(companyId)).length, 0, 'and no later settlement pays it');
      // Third time lucky: delivered for good, paid once.
      await leaveAgain(o, 'ready_to_ship');
      await collected(o);
      const last = await build(companyId);
      assert.deepEqual(money(lineOf(last)), ['30.00', '3.00', '0.00', '0.00', '0.00']);
    });
  }

  for (const status of ['draft', 'issued'] as const) {
    it('5', `a line that took the COD before D-170 without its link (${status}) is linked by the payment itself`, async () => {
      const { o, s1 } = await deliveredAfter('draft');
      await settlements.refresh(owner, s1.id);
      if (status === 'issued') await settlements.issue(owner, s1.id);
      await prisma.$transaction([
        prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
        prisma.$executeRaw`UPDATE settlement_lines SET cod_record_id = NULL WHERE settlement_id = ${s1.id}::uuid`,
      ]);
      const paid = await pay({ id: s1.id, status }, 'OLD LINE');
      assert.equal(paid.net, await owedInAll(o));
      await paidAndLocked(o, s1.id);
    });
  }

  it('7', 'the COD is edited while the order is on its way again: no difference is paid before it is delivered', async () => {
    const { o, companyId } = await returnedOn('settled');
    await leaveAgain(o, 'undo');
    const saved = await edit(o, { codAmount: 40 });
    assert.equal(saved.editMoney?.nextSettlementAmount ?? null, null, 'nothing was collected yet');
    assert.equal(live(await settlements.createDraft(owner, { companyId })).length, 0);
    await collected(o);
    assert.deepEqual(money(lineOf(await build(companyId))), ['40.00', '4.00', '0.00', '0.00', '0.00']);
  });

  it('7', 'the same when it had been delivered once before it came back (its COD record waits)', async () => {
    const { o, companyId } = await returnedOn('settled', { deliveredFirst: true });
    await leaveAgain(o, 'undo');
    await edit(o, { codAmount: 25 });
    await collected(o);
    assert.equal(await codAmount(o), '25.00');
    assert.deepEqual(money(lineOf(await build(companyId))), ['25.00', '2.50', '0.00', '0.00', '0.00']);
  });

  it('7', 'the COD is edited after the second delivery, before it is on a settlement', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    const context = await orders.editContext(o.id, owner);
    assert.deepEqual([context.money.state, context.money.codState], ['settled', 'none'], 'its fees are paid, its COD is not');
    const saved = await edit(o, { codAmount: 25 });
    assert.equal(saved.editMoney?.nextSettlementAmount ?? null, null, 'the COD itself is corrected, no difference is stored');
    assert.equal(await prisma.orderEditCorrection.count({ where: { sourceId: o.id } }), 0);
    assert.equal(await codAmount(o), '25.00');
    assert.deepEqual(money(lineOf(await build(companyId))), ['25.00', '2.50', '0.00', '0.00', '0.00']);
  });

  it('7', 'the COD is edited on a Draft, then on the Issued settlement: the line follows and is paid without a review', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    const s = await build(companyId);
    await edit(o, { codAmount: 25 });
    assert.deepEqual(money(lineOf(await settlements.get(owner, s.id))), ['25.00', '2.50', '0.00', '0.00', '0.00']);
    await settlements.issue(owner, s.id);
    await edit(o, { codAmount: 20 });
    assert.deepEqual(money(lineOf(await settlements.get(owner, s.id))), ['20.00', '2.00', '0.00', '0.00', '0.00']);
    const paid = await settlements.settle(owner, s.id, { paymentReference: 'EDITED' });
    assert.equal(paid.net, '18.00');
    assert.equal((await codOf(o)).status, 'settled');
  });

  it('7', 'the COD is edited after it was paid: the difference goes to the next settlement, once', async () => {
    const { o, companyId, s1 } = await deliveredAfter('settled', 'undo');
    const paid = await pay(await build(companyId), 'NEXT');
    const { money: where } = await orders.editContext(o.id, owner);
    assert.deepEqual([where.state, where.codState, where.settlementNumber], ['settled', 'settled', `${s1.number}, ${paid.number}`], 'the window names both settlements');
    const saved = await edit(o, { codAmount: 20 });
    assert.equal(saved.editMoney.nextSettlementAmount, '-9.00', 'COD -10, its fee +1');
    const later = await settlements.createDraft(owner, { companyId });
    assert.deepEqual(live(later).map((l) => [l.correctionKind, l.net, l.correctsLineId]).sort(), [
      ['cod', '-10.00', lineOf(paid).id],
      ['cod_fee', '1.00', lineOf(paid).id],
    ]);
  });

  it('7', 'the shipping fee edited in the same save still goes to the next settlement on its own', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    const saved = await edit(o, { codAmount: 25, shippingFee: 7 });
    assert.equal(saved.editMoney.nextSettlementAmount, '-2.00', 'only the fee: it was charged on the paid settlement');
    const s = await build(companyId);
    assert.deepEqual(money(lineOf(s)), ['25.00', '2.50', '0.00', '0.00', '0.00']);
    assert.equal(s.net, '20.50');
  });

  it('7', 'staff edit the amounts of the line itself (D-143): its COD and COD fee only', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    const s = await build(companyId);
    const id = lineOf(s).id;
    await assert.rejects(() => settlements.editAmounts(owner, s.id, id, { shippingFee: '3', reason: 'Not allowed' }), /cannot be edited/);
    await assert.rejects(() => settlements.editAmounts(owner, s.id, id, { adjustment: '3', reason: 'Not allowed' }), /cannot be edited/);
    const next = await settlements.editAmounts(owner, s.id, id, { codAmount: '28', reason: 'Counted again' });
    assert.deepEqual(money(lineOf(next)), ['28.00', '2.80', '0.00', '0.00', '0.00']);
    assert.equal(await codAmount(o), '28.00', 'the COD record follows');
    const again = await settlements.editAmounts(owner, s.id, id, { codFee: '1', reason: 'Agreed fee' });
    assert.deepEqual(money(lineOf(again)), ['28.00', '1.00', '0.00', '0.00', '0.00']);
    assert.deepEqual(money(lineOf(await settlements.refresh(owner, s.id))), ['28.00', '1.00', '0.00', '0.00', '0.00'], 'a refresh keeps it');
  });

  it('8', 'a COD paid before D-170 without its link is never paid again', async () => {
    const { o, companyId, s1 } = await deliveredAfter('draft');
    await pay(await settlements.refresh(owner, s1.id), 'BEFORE D-170');
    // What the old code left behind: the line has the amount, the COD is still Available without a link.
    await prisma.$transaction([
      prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
      prisma.$executeRaw`UPDATE settlement_lines SET cod_record_id = NULL WHERE settlement_id = ${s1.id}::uuid`,
      prisma.$executeRaw`UPDATE cod_records SET status = 'available', settlement_id = NULL, settled_at = NULL, settled_by = NULL WHERE oms_order_id = ${o.id}::uuid`,
    ]);
    const s = await build(companyId);
    assert.equal(live(s).length, 0);
    assert.equal((await settlements.eligible(owner, s.id)).length, 0);
    await assert.rejects(() => settlements.addItems(owner, s.id, [{ sourceType: 'oms_order', sourceId: o.id }]), /already on another settlement/);
  });

  it('9', 'an order corrected by hand in the shop\'s favour is not added by the builder: staff decide', async () => {
    const { o, companyId, s1 } = await deliveredAfter('settled', 'undo');
    const byHand = await settlements.createDraft(owner, { companyId });
    await settlements.addCorrectionLine(owner, byHand.id, { correctsLineId: s1.lines[0].id, amount: 27, reason: 'COD of the second delivery' });
    await pay(byHand, 'BY HAND');
    const s = await build(companyId);
    assert.equal(codLines(s).length, 0, 'it may have been paid already');
    assert.equal(s.built?.skippedCorrected, 1, 'and the builder says so');
    const [item] = await settlements.eligible(owner, s.id);
    assert.equal(item?.sourceId, o.id, 'it stays listed');
    assert.ok((item.ruleSnapshot.flags as string[]).includes('cod_corrected_before'));
    assert.equal(codLines(await settlements.addItems(owner, s.id, [{ sourceType: 'oms_order', sourceId: o.id }])).length, 1, 'staff may still add it');
  });

  it('9', 'a correction against the shop, or one that was removed, does not stop the COD', async () => {
    const { companyId, s1 } = await deliveredAfter('settled', 'undo');
    const byHand = await settlements.createDraft(owner, { companyId });
    const wrong = await settlements.addCorrectionLine(owner, byHand.id, { correctsLineId: s1.lines[0].id, amount: 27, reason: 'Typed by mistake' });
    await settlements.removeLine(owner, byHand.id, wrong.lines[0].id);
    await settlements.addCorrectionLine(owner, byHand.id, { correctsLineId: s1.lines[0].id, amount: -2, reason: 'Extra box' });
    assert.equal(codLines(await build(companyId)).length, 1);
  });

  it('10', 'prepaid, paid as delivered, then switched to COD: the difference is paid once (D-151), never as a COD too', async () => {
    const companyId = await newCompany('prepaid');
    const o = await onItsWay(companyId, false);
    await orders.markDelivered(o.id, owner);
    await pay(await build(companyId), 'PREPAID');
    const saved = await edit(o, { paymentMethod: 'COD', codAmount: 30 });
    assert.equal(saved.editMoney.nextSettlementAmount, '27.00');
    const rec = await prisma.codRecord.findUnique({ where: { omsOrderId: o.id } });
    if (rec) await setCod(o, 'available');
    const s = await build(companyId);
    assert.equal(s.net, '27.00');
    assert.equal(live(s).filter((l) => l.codRecordId).length, 0);
  });

  it('10', 'prepaid, paid as returned, delivered later and switched to COD: its COD is paid once', async () => {
    const { o, companyId } = await returnedOn('settled', { isCod: false });
    await leaveAgain(o, 'undo');
    await orders.markDelivered(o.id, owner);
    const saved = await edit(o, { paymentMethod: 'COD', codAmount: 30 });
    assert.equal(saved.editMoney?.nextSettlementAmount ?? null, null);
    await setCod(o, 'available');
    const s = await build(companyId);
    assert.deepEqual(money(lineOf(s)), ['30.00', '3.00', '0.00', '0.00', '0.00']);
    assert.equal(s.net, '27.00');
  });

  it('11', 'two drafts built at the same moment: one of them takes the COD', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    await Promise.allSettled([build(companyId), build(companyId), build(companyId)]);
    const c = await codOf(o);
    assert.equal(await prisma.settlementLine.count({ where: { codRecordId: c.id, removedAt: null } }), 1);
  });

  it('11', 'the COD is edited while its settlement is being paid: the shop gets the new COD in all', async () => {
    const { o, companyId } = await deliveredAfter('settled', 'undo');
    const s = await build(companyId);
    await settlements.issue(owner, s.id);
    const [paid, edited] = await Promise.allSettled([
      settlements.settle(owner, s.id, { paymentReference: 'RACE' }),
      edit(o, { codAmount: 20 }),
    ]);
    assert.deepEqual([paid.status, edited.status], ['fulfilled', 'fulfilled'], JSON.stringify([paid, edited]));
    const got = await settlements.get(owner, s.id);
    const later = await settlements.createDraft(owner, { companyId });
    assert.equal(sum(got, later), '18.00', 'COD 20 - its fee 2, on one settlement or on two');
  });

  it('12', 'the database refuses any other COD on a line, and never lets a link go', async () => {
    const a = await returnedOn('draft', { deliveredFirst: true });
    const other = await deliveredAfter('none');
    const lineId = a.s1!.lines[0].id;
    const link = (codId: string | null) => prisma.$executeRaw`UPDATE settlement_lines SET cod_record_id = ${codId}::uuid WHERE id = ${lineId}::uuid`;
    const refused = /keeps its settlement and source/;
    await assert.rejects(() => link(a.o.id), 'not a COD');
    await assert.rejects(async () => link((await codOf(other.o)).id), refused, 'the COD of another order');
    await assert.rejects(async () => link((await codOf(a.o)).id), refused, 'its own COD, not Available');
    await leaveAgain(a.o, 'undo');
    await collected(a.o);
    assert.equal(await link((await codOf(a.o)).id), 1, 'its own Available COD');
    await assert.rejects(() => link(null), refused, 'the link never goes away');
  });

  it('0', 'on no settlement before: unchanged, one line with everything', async () => {
    const { o, companyId } = await deliveredAfter('none');
    const s = await build(companyId);
    assert.deepEqual([lineOf(s).lineType, live(s).length], ['oms_order', 1]);
    const paid = await pay(s, 'ONCE');
    assert.equal(paid.net, await owedInAll(o));
    await paidAndLocked(o, s.id);
  });

  it('13', 'every settlement step needs one database connection, so steps at the same moment never wait for each other', async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('connection_limit', '1');
    url.searchParams.set('pool_timeout', '2');
    const one = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    // The same services on a client with a single connection: a second one inside a transaction times out.
    const on = <T extends object>(service: T, own: object): T => Object.assign(Object.create(Object.getPrototypeOf(service)), service, own);
    const eligibility = on(app.get(EligibilityService, { strict: false }), { prisma: one });
    const single = on(settlements, { prisma: one, source: new Milestone9EligibilitySource(one as never, eligibility) });
    try {
      const { o, companyId } = await deliveredAfter('settled', 'undo');
      const s = await single.createDraft(owner, { companyId, build: true });
      const line = lineOf(s);
      await single.removeLine(owner, s.id, line.id);
      await single.addItems(owner, s.id, [{ sourceType: 'oms_order', sourceId: o.id }]);
      await single.refresh(owner, s.id);
      const issued = await single.issue(owner, s.id);
      await edit(o, { codAmount: 20 });
      await single.applySourceChange(owner, s.id, lineOf(issued).id, 'The COD was edited');
      const paid = await single.settle(owner, s.id, { paymentReference: 'ONE' });
      assert.deepEqual([paid.status, paid.net], ['settled', '18.00']);
      await paidAndLocked(o, s.id);
    } finally {
      await one.$disconnect();
    }
  });

  const chosen = jobs.filter((j) => !only.length || only.includes(j.no));
  // Every case has its own shop, so a few run side by side.
  const queue = [...chosen];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          await job.run();
          passed += 1;
          console.log(`  ok    ${job.no}. ${job.name}`);
        } catch (err) {
          const why = (err instanceof Error ? err.message : String(err)).split('\n').filter(Boolean).slice(0, 6).join(' | ');
          failures.push(`${job.no}. ${job.name}`);
          console.log(`  FAIL  ${job.no}. ${job.name}\n          ${why}`);
          if (process.env.D170_STACK) console.error(err);
        }
      }
    }),
  );
  await app.close();
  await prisma.$disconnect();
  console.log(`D-170 COD after a paid return: ${passed} passed, ${failures.length} failed.`);
  if (failures.length) process.exit(1);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
