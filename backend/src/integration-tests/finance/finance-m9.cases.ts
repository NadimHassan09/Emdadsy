/**
 * Milestone 9 (Eligibility) cases of the finance database suite. Each case builds a throwaway
 * company (company-create button path, with a plan), takes its orders through the hooks the real
 * buttons run (warehouse dispatch sync fixes the fee; COD Available through the COD page service),
 * then calls what the admin "Eligible items" page calls (`EligibilityService.preview`) and what the
 * settlement builder will call (`listEligibleItems`).
 */
import { strict as assert } from 'node:assert';

import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient, UserRole } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { fixFeeWhenInboundCompleted } from '../../modules/billing/plan/plan-store';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { CompaniesService } from '../../modules/companies/companies.service';
import { EligibilityService, type EligibleItem } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { OmsOutboundSyncService } from '../../modules/oms/oms-outbound-sync.service';
import { SettlementsService } from '../../modules/settlements/settlements.service';

import { seedAdminId } from './finance-fixtures';
import { planInput } from './finance-m8.cases';

type Case = { name: string; run: () => Promise<void> };

/** The Milestone 9 eligibility fixtures, shared with the Milestone 10 part B cases. */
export function eligibilityFixtures(prisma: PrismaClient) {
  const access = new CompanyAccessService(prisma as never);
  const companies = new CompaniesService(prisma as never, access, null as never, null as never);
  const eligibility = new EligibilityService(prisma as never, access);
  const sync = new OmsOutboundSyncService(prisma as never, { record: async () => undefined } as never, null as never);
  const cod = new CodRecordsService(
    prisma as never,
    access,
    { emitCodUpdated: () => undefined } as never,
    {} as never,
    { get: () => undefined } as never,
  );

  async function staff(role: UserRole = 'super_admin') {
    return {
      id: await seedAdminId(prisma),
      role,
      companyId: null,
      tenantScope: 'all' as const,
      authorizedCompanyIds: [],
      email: 'finance-suite@emdad.example',
    } as never;
  }

  /** Company + plan (OMS, outbound and inbound rule: base 2 for 5 kg / 3 units) and its cleanup. */
  async function newCompany() {
    const tag = randomUUID().slice(0, 8);
    const company = await companies.create(
      { name: `Finance M9 ${tag}`, contactEmail: `m9-${tag}@emdad.example`, country: 'Syria', city: 'Damascus', plan: planInput() } as never,
      await staff(),
    );
    const id = company.id;
    const product = await prisma.product.create({
      data: { companyId: id, name: `M9 product ${tag}`, sku: `M9-${tag}`, weightKg: new Prisma.Decimal(1) },
      select: { id: true },
    });
    const cleanup = async () => {
      // audit_logs is append-only and references the company, so the company row stays (archived).
      await prisma.orderFeeSnapshot.deleteMany({ where: { companyId: id } });
      await prisma.omsOrder.deleteMany({ where: { companyId: id } });
      await prisma.outboundOrder.deleteMany({ where: { companyId: id } });
      await prisma.inboundOrder.deleteMany({ where: { companyId: id } });
      await prisma.product.deleteMany({ where: { companyId: id } });
      await prisma.billingPlanChange.deleteMany({ where: { companyId: id } });
      await prisma.billingCycle.deleteMany({ where: { companyId: id } });
      await prisma.billingPlan.updateMany({ where: { companyId: id }, data: { active: false } });
      await prisma.company.update({ where: { id }, data: { status: 'archived' } });
    };
    return { companyId: id, productId: product.id, cleanup };
  }

  type Co = Awaited<ReturnType<typeof newCompany>>;

  /** An outbound before departure (ready to ship), 2 units of 1 kg. */
  async function readyOutbound(c: Co, over: Partial<Prisma.OutboundOrderUncheckedCreateInput> = {}) {
    const o = await prisma.outboundOrder.create({
      data: {
        companyId: c.companyId,
        status: 'ready_to_ship',
        destinationAddress: 'Damascus',
        requiredShipDate: new Date(),
        createdBy: await seedAdminId(prisma),
        shippingFee: new Prisma.Decimal(3),
        lines: { create: [{ productId: c.productId, requestedQuantity: 2, pickedQuantity: 2, lineNumber: 1 }] },
        ...over,
      },
      select: { id: true, orderNumber: true },
    });
    return o;
  }

  /** Warehouse dispatch: the outbound becomes shipped and the dispatch sync runs (fixes the fee). */
  async function dispatch(outboundId: string) {
    await prisma.$transaction(async (tx) => {
      await tx.outboundOrder.update({ where: { id: outboundId }, data: { status: 'shipped' } });
      await sync.syncFromOutbound(tx, outboundId);
    });
  }

  /** An OMS order with its outbound, dispatched (the fee is fixed as OMS). */
  async function dispatchedOms(c: Co, paymentMethod: 'COD' | 'PREPAID' = 'COD') {
    const outbound = await readyOutbound(c);
    const order = await prisma.omsOrder.create({
      data: {
        companyId: c.companyId,
        outboundOrderId: outbound.id,
        status: 'ready_to_ship',
        requiredShipDate: new Date(),
        paymentMethod,
        codAmount: paymentMethod === 'COD' ? new Prisma.Decimal(20) : null,
        shippingFee: new Prisma.Decimal(4),
        currency: 'USD',
        createdBy: await seedAdminId(prisma),
        lines: { create: [{ productId: c.productId, requestedQuantity: new Prisma.Decimal(2), lineNumber: 1 }] },
      },
      select: { id: true, orderNumber: true },
    });
    await dispatch(outbound.id);
    return { omsId: order.id, orderNumber: order.orderNumber, outboundId: outbound.id };
  }

  /** Delivered with a Pending COD record (what delivery produces, R-010). */
  async function deliver(c: Co, omsId: string, withCod = true) {
    await prisma.omsOrder.update({ where: { id: omsId }, data: { status: 'delivered', deliveredAt: new Date() } });
    if (!withCod) return null;
    const rec = await prisma.codRecord.create({
      data: {
        companyId: c.companyId,
        omsOrderId: omsId,
        originalAmount: new Prisma.Decimal(20),
        currency: 'USD',
        status: 'pending',
        accountAmount: new Prisma.Decimal(20),
        createdBy: await seedAdminId(prisma),
      },
      select: { id: true },
    });
    return rec.id;
  }

  const source = new Milestone9EligibilitySource(prisma as never, eligibility);
  const settlements = new SettlementsService(prisma as never, access, source);

  return { access, companies, eligibility, sync, cod, staff, newCompany, readyOutbound, dispatch, dispatchedOms, deliver, source, settlements };
}

export type EligibilityCompany = Awaited<ReturnType<ReturnType<typeof eligibilityFixtures>['newCompany']>>;

export function m9Cases(prisma: PrismaClient): Case[] {
  const { access, companies, eligibility, sync, cod, staff, newCompany, readyOutbound, dispatch, dispatchedOms, deliver, source, settlements } = eligibilityFixtures(prisma);
  type Co = EligibilityCompany;

  const ids = (items: EligibleItem[]) => items.map((i) => `${i.kind}:${i.sourceId}`).sort();

  return [
    {
      name: 'FIN-0076 the outbound records one left-the-warehouse moment when it is dispatched; it is never changed later',
      run: async () => {
        const c = await newCompany();
        try {
          const o = await readyOutbound(c);
          let row = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.id } });
          assert.equal(row.shippedAt, null, 'nothing recorded before departure');

          await dispatch(o.id);
          row = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.id } });
          assert.ok(row.shippedAt, 'the moment is recorded even when the writer did not set it');
          const first = row.shippedAt.getTime();

          // Later status changes (delivered) and a writer that sets a new shippedAt keep the first moment.
          await prisma.outboundOrder.update({ where: { id: o.id }, data: { status: 'delivered', shippedAt: new Date(Date.now() + 86_400_000) } });
          row = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.id } });
          assert.equal(row.shippedAt?.getTime(), first, 'never overwritten');
          await prisma.outboundOrder.update({ where: { id: o.id }, data: { shippedAt: null } });
          row = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: o.id } });
          assert.equal(row.shippedAt?.getTime(), first, 'never cleared');

          const [item] = await eligibility.listEligibleItems(c.companyId);
          assert.equal(item.leftWarehouseAt?.getTime(), first, 'eligibility reads the same moment');
          assert.equal(item.eligibleAt?.getTime(), first);
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0078 an inbound is eligible once completed, with the fee fixed at completion; before completion or cancelled never',
      run: async () => {
        const c = await newCompany();
        try {
          const createdBy = await seedAdminId(prisma);
          const mk = (status: 'in_progress' | 'cancelled') =>
            prisma.inboundOrder.create({
              data: {
                companyId: c.companyId,
                currency: 'USD',
                status,
                expectedArrivalDate: new Date(),
                createdBy,
                lines: { create: [{ productId: c.productId, expectedQuantity: 4, receivedQuantity: 4, lineNumber: 1 }] },
              },
              select: { id: true },
            });
          const done = await mk('in_progress');
          const cancelled = await mk('cancelled');
          const open = await mk('in_progress');

          assert.equal((await eligibility.listEligibleItems(c.companyId)).length, 0, 'nothing before completion');

          // Receiving completes: status, completedAt, then the completion hook fixes the fee (workflow orchestration).
          await prisma.$transaction(async (tx) => {
            await tx.inboundOrder.update({ where: { id: done.id }, data: { status: 'completed', completedAt: new Date() } });
            await fixFeeWhenInboundCompleted(tx, done.id);
          });
          const items = await eligibility.listEligibleItems(c.companyId);
          assert.deepEqual(ids(items), [`inbound:${done.id}`]);
          assert.equal(items[0].basis, 'inbound_completed');
          // 4 kg within the 5 kg base, 4 units -> 1 started unit step of 3: 2 + 1 = 3.00.
          assert.equal(items[0].price?.fulfillmentFee, '3.00');

          const preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          const reasons = Object.fromEntries(preview.excluded.map((e) => [e.sourceId, e.reason]));
          assert.equal(reasons[cancelled.id], 'cancelled');
          assert.equal(reasons[open.id], 'not_completed');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0079 a plain outbound is eligible when dispatched; an OMS outbound is never eligible as outbound, only once as OMS',
      run: async () => {
        const c = await newCompany();
        try {
          const plain = await readyOutbound(c);
          await dispatch(plain.id);
          const o = await dispatchedOms(c, 'PREPAID');
          await deliver(c, o.omsId, false);

          const items = await eligibility.listEligibleItems(c.companyId);
          assert.deepEqual(ids(items), [`oms:${o.omsId}`, `outbound:${plain.id}`].sort(), 'each order once');
          const outboundItem = items.find((i) => i.kind === 'outbound')!;
          assert.equal(outboundItem.basis, 'outbound_dispatched');
          // 2 kg / 2 units within the base: 2.00.
          assert.equal(outboundItem.price?.fulfillmentFee, '2.00');
          assert.equal(outboundItem.shippingFee, '3.00');
          const omsItem = items.find((i) => i.kind === 'oms')!;
          assert.equal(omsItem.outboundOrderId, o.outboundId);
          assert.equal(omsItem.basis, 'oms_delivered_no_cod');
          assert.ok(omsItem.price, 'the OMS fee was fixed at dispatch (as OMS, never as outbound)');
          assert.equal(
            await prisma.orderFeeSnapshot.count({ where: { orderKind: 'outbound_order', orderId: o.outboundId } }),
            0,
            'no outbound fee for the OMS outbound',
          );

          const preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          const asOutbound = preview.excluded.find((e) => e.sourceId === o.outboundId);
          assert.equal(asOutbound?.reason, 'charged_as_oms');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0080 a delivered COD order is eligible only while its COD is Available; Pending again removes it',
      run: async () => {
        const c = await newCompany();
        try {
          const o = await dispatchedOms(c, 'COD');
          assert.equal((await eligibility.listEligibleItems(c.companyId)).length, 0, 'shipped, not delivered: in progress');
          const codId = (await deliver(c, o.omsId))!;

          let preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          assert.equal(preview.items.length, 0, 'Pending COD is not eligible');
          assert.equal(preview.excluded.find((e) => e.sourceId === o.omsId)?.reason, 'cod_not_available');

          // COD page: staff mark it Available.
          await cod.setStatus(codId, await staff('finance'), 'available');
          preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          assert.equal(preview.items.length, 1);
          const item = preview.items[0];
          assert.equal(item.basis, 'oms_delivered_cod_available');
          assert.deepEqual(
            { amount: item.cod?.currentAmount, record: item.cod?.codRecordId, pct: item.price?.codFeePercent },
            { amount: '20.00', record: codId, pct: '10.00' },
          );
          assert.equal(preview.totals.cod, '20.00');
          assert.equal(preview.totals.shippingFees, '4.00');

          await cod.setStatus(codId, await staff('finance'), 'pending');
          assert.equal((await eligibility.listEligibleItems(c.companyId)).length, 0, 'Pending again: not eligible');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0081 a returned order is eligible for fees only after the return is received; never while pending receipt',
      run: async () => {
        const c = await newCompany();
        try {
          const o = await dispatchedOms(c, 'COD');
          const codId = (await deliver(c, o.omsId))!;
          await prisma.omsOrder.update({ where: { id: o.omsId }, data: { status: 'return_pending_receipt' } });
          let preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          assert.equal(preview.items.length, 0);
          assert.equal(preview.excluded.find((e) => e.sourceId === o.omsId)?.reason, 'return_not_received');

          // Return receipt confirmed: order returned, COD returned (M4).
          await prisma.$transaction([
            prisma.omsOrder.update({ where: { id: o.omsId }, data: { status: 'returned', returnedAt: new Date() } }),
            prisma.codRecord.update({ where: { id: codId }, data: { status: 'returned' } }),
          ]);
          preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          assert.equal(preview.items.length, 1);
          const item = preview.items[0];
          assert.equal(item.basis, 'oms_returned');
          assert.equal(item.cod, null, 'no COD on a returned order');
          assert.ok(item.price, 'fulfillment fee fixed when it left');
          assert.equal(item.shippingFee, '4.00', 'shipping is charged');
          assert.equal(preview.totals.cod, '0.00');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0184 a cancelled order with a fixed fee, an Available COD and a shipping fee produces no item',
      run: async () => {
        const c = await newCompany();
        try {
          const o = await dispatchedOms(c, 'COD');
          const codId = (await deliver(c, o.omsId))!;
          await cod.setStatus(codId, await staff('finance'), 'available');
          assert.equal((await eligibility.listEligibleItems(c.companyId)).length, 1, 'eligible before the cancel');

          // Staff cancel after delivery (Q-29): the fee snapshot, COD amount and shipping fee stay stored.
          await prisma.omsOrder.update({ where: { id: o.omsId }, data: { status: 'cancelled', cancelledAt: new Date() } });
          const preview = await eligibility.preview(await staff(), { companyId: c.companyId });
          assert.equal(preview.items.length, 0, 'never eligible');
          assert.equal(preview.totals.cod, '0.00');
          assert.equal(preview.totals.fulfillmentFees, '0.00');
          assert.equal(preview.excluded.find((e) => e.sourceId === o.omsId)?.reason, 'cancelled');
          assert.equal(await prisma.orderFeeSnapshot.count({ where: { orderId: o.omsId } }), 1, 'the stored fee is ignored, not deleted');

          // A cancelled plain outbound that had left is excluded too.
          const plain = await readyOutbound(c);
          await dispatch(plain.id);
          await prisma.outboundOrder.update({ where: { id: plain.id }, data: { status: 'cancelled' } });
          assert.equal((await eligibility.listEligibleItems(c.companyId)).length, 0);
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0076 the period filters on the eligibility moment (from inclusive, to exclusive); an item without a price is flagged',
      run: async () => {
        const c = await newCompany();
        try {
          const a = await readyOutbound(c);
          await dispatch(a.id);
          // A legacy outbound that left before Milestone 8: no fee snapshot.
          const legacy = await readyOutbound(c, { status: 'shipped', shippedAt: new Date('2026-06-01T00:00:00Z') });

          const all = await eligibility.listEligibleItems(c.companyId);
          assert.equal(all.length, 2);
          const legacyItem = all.find((i) => i.sourceId === legacy.id)!;
          assert.equal(legacyItem.price, null, 'the price is never guessed');
          assert.ok(legacyItem.flags.includes('fee_not_fixed'));

          const june = await eligibility.listEligibleItems(c.companyId, new Date('2026-06-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z'));
          assert.deepEqual(ids(june), [`outbound:${legacy.id}`]);
          const before = await eligibility.listEligibleItems(c.companyId, null, new Date('2026-06-01T00:00:00Z'));
          assert.equal(before.length, 0, 'to is exclusive');

          const preview = await eligibility.preview(await staff(), { companyId: c.companyId, from: '2026-06-01', to: '2026-07-01' });
          assert.equal(preview.totals.withoutPrice, 1);
          await assert.rejects(
            eligibility.preview(await staff(), { companyId: c.companyId, from: '2026-07-01', to: '2026-06-01' }),
            /period end must be after/,
          );
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0184 the eligibility preview is read only and refused to roles without finance access',
      run: async () => {
        const c = await newCompany();
        try {
          const a = await readyOutbound(c);
          await dispatch(a.id);
          const before = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: a.id } });
          for (const role of ['viewer', 'finance', 'wh_manager'] as const) {
            const p = await eligibility.preview(await staff(role), { companyId: c.companyId });
            assert.equal(p.items.length, 1, `${role} reads it`);
          }
          for (const role of ['inventory_controller', 'wh_operator'] as const) {
            await assert.rejects(eligibility.preview(await staff(role), { companyId: c.companyId }), (e: { getStatus?: () => number }) => e.getStatus?.() === 403);
          }
          const after = await prisma.outboundOrder.findUniqueOrThrow({ where: { id: a.id } });
          assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime(), 'nothing written');
          assert.equal(await prisma.orderFeeSnapshot.count({ where: { companyId: c.companyId } }), 1, 'no snapshot created by reading');
        } finally {
          await c.cleanup();
        }
      },
    },
    {
      name: 'FIN-0080 the Milestone 10 eligibility source gives the fixed amounts and the COD fee, leaves out an item on a settlement line and still resolves it',
      run: async () => {
        const c = await newCompany();
        const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
        process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';
        try {
          const o = await dispatchedOms(c, 'COD');
          const codId = (await deliver(c, o.omsId))!;
          await cod.setStatus(codId, await staff('finance'), 'available');
          const cancelled = await dispatchedOms(c, 'PREPAID');
          await prisma.omsOrder.update({ where: { id: cancelled.omsId }, data: { status: 'cancelled' } });

          const listed = await source.list(c.companyId);
          const order = listed.find((i) => i.sourceId === o.omsId)!;
          assert.ok(order, 'the Available COD order is listed');
          assert.deepEqual(
            {
              lineType: order.lineType,
              sourceType: order.sourceType,
              codRecordId: order.codRecordId,
              codAmount: order.codAmount,
              fulfillmentFee: order.fulfillmentFee,
              shippingFee: order.shippingFee,
              codFee: order.codFee,
            },
            // 20.00 x 10% = 2.00; 2 kg / 2 units within the base: 2.00.
            { lineType: 'oms_order', sourceType: 'oms_order', codRecordId: codId, codAmount: '20.00', fulfillmentFee: '2.00', shippingFee: '4.00', codFee: '2.00' },
          );
          assert.equal(listed.some((i) => i.sourceId === cancelled.omsId), false, 'a cancelled order is never listed');
          assert.equal(listed.filter((i) => i.sourceType === 'billing_cycle').length, 1, 'the first subscription cycle is listed');
          assert.ok((order.ruleSnapshot.feeSnapshot as { snapshotId?: string } | null)?.snapshotId, 'the fee snapshot travels with the line');

          // The draft builder path: create a draft and add the item (Milestone 10 part A service).
          const s = await settlements.createDraft(await staff(), { companyId: c.companyId });
          await settlements.addItems(await staff(), s.id, [{ sourceType: 'oms_order', sourceId: o.omsId }]);
          const line = await prisma.settlementLine.findFirstOrThrow({ where: { settlementId: s.id, sourceId: o.omsId } });
          assert.equal(line.codFee.toFixed(2), '2.00');
          assert.equal(line.fulfillmentFee.toFixed(2), '2.00');

          const after = await source.list(c.companyId);
          assert.equal(after.some((i) => i.sourceId === o.omsId), false, 'an item on an active line is not listed again');
          const resolved = await source.resolve(c.companyId, { sourceType: 'oms_order', sourceId: o.omsId });
          assert.equal(resolved?.codAmount, '20.00', 'resolve still returns it for refresh and review');
          assert.equal(await source.resolve(c.companyId, { sourceType: 'oms_order', sourceId: cancelled.omsId }), null);
        } finally {
          if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
          else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
          // Settlements and their lines are never deleted (D-010): the company is archived with them.
          await prisma.billingPlan.updateMany({ where: { companyId: c.companyId }, data: { active: false } });
          await prisma.company.update({ where: { id: c.companyId }, data: { status: 'archived' } });
        }
      },
    },
  ];
}
