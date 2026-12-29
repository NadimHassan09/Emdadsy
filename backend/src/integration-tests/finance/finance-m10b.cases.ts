/**
 * Milestone 10 part B (FIN-0094, the draft builder) cases of the finance database suite. They use the
 * real Milestone 9 eligibility source (the one the app now injects) on a throwaway company built with
 * the Milestone 9 fixtures: fees fixed by the Milestone 8 snapshot when an order leaves the warehouse,
 * a COD set Available through the COD service, the company's first subscription cycle.
 * Settlements and their lines are never deleted (D-010): each case archives its company.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { ConflictException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

import { seedAdminId } from './finance-fixtures';
import { writePlanRules } from '../../modules/billing/plan/plan-store';
import { planInput } from './finance-m8.cases';
import { eligibilityFixtures, type EligibilityCompany } from './finance-m9.cases';

type Case = { name: string; run: () => Promise<void> };

const D = (v: string | number) => new Prisma.Decimal(v);
const DAY = 24 * 60 * 60 * 1000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function m10bCases(prisma: PrismaClient): Case[] {
  const { cod, staff, newCompany, readyOutbound, dispatch, dispatchedOms, deliver, source, settlements } = eligibilityFixtures(prisma);

  async function switchOn<T>(fn: () => Promise<T>): Promise<T> {
    const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
    process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
      else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
    }
  }

  async function archive(c: EligibilityCompany) {
    await prisma.billingPlan.updateMany({ where: { companyId: c.companyId }, data: { active: false } });
    await prisma.company.update({ where: { id: c.companyId }, data: { status: 'archived' } });
  }

  /** A delivered COD order whose COD staff confirmed (Available): eligible, fee fixed at dispatch. */
  async function availableCodOrder(c: EligibilityCompany) {
    const o = await dispatchedOms(c, 'COD');
    const codId = (await deliver(c, o.omsId))!;
    await cod.setStatus(codId, await staff('finance'), 'available');
    return { ...o, codId };
  }

  /** A plain outbound that left the warehouse without the dispatch sync: no fee snapshot (fee not fixed). */
  async function unpricedOutbound(c: EligibilityCompany) {
    const o = await readyOutbound(c);
    await prisma.outboundOrder.update({ where: { id: o.id }, data: { status: 'shipped', shippedAt: new Date() } });
    return o;
  }

  const lines = (settlementId: string) =>
    prisma.settlementLine.findMany({ where: { settlementId, removedAt: null }, orderBy: { createdAt: 'asc' } });

  return [
    {
      name: 'FIN-0094 building a draft adds every eligible item at its fixed price, leaves out an unpriced one, and never adds an item twice',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await staff();
            const order = await availableCodOrder(c);
            const plain = await readyOutbound(c);
            await dispatch(plain.id);
            const pendingCod = await dispatchedOms(c, 'COD');
            await deliver(c, pendingCod.omsId);
            const unpriced = await unpricedOutbound(c);

            const built = await settlements.createDraft(user, { companyId: c.companyId, build: true });
            const got = await lines(built.id);
            const bySource = new Map(got.map((l) => [l.sourceId, l]));
            const omsLine = bySource.get(order.omsId);
            assert.ok(omsLine, 'the Available COD order is on the draft');
            assert.equal(omsLine.codRecordId, order.codId);
            assert.deepEqual(
              [omsLine.codAmount, omsLine.fulfillmentFee, omsLine.shippingFee, omsLine.codFee].map((d) => d.toFixed(2)),
              ['20.00', '2.00', '4.00', '2.00'],
              'COD 20, fee from the snapshot, the order shipping fee, COD fee 10%',
            );
            assert.ok(bySource.get(plain.id), 'the dispatched outbound is on the draft');
            assert.equal(got.filter((l) => l.lineType === 'subscription_cycle').length, 1, 'the started subscription cycle');
            assert.equal(bySource.has(pendingCod.omsId), false, 'a Pending COD order is not eligible yet');
            assert.equal(bySource.has(pendingCod.outboundId), false, 'an OMS outbound is never a line of its own');
            assert.equal(bySource.has(unpriced.id), false, 'an item whose fee is not fixed is left out');
            assert.equal((built as { built?: { skippedWithoutPrice: number } }).built?.skippedWithoutPrice, 1);

            const sum = got.reduce((t, l) => t.plus(l.net), D(0));
            const s = await prisma.settlement.findUniqueOrThrow({ where: { id: built.id } });
            assert.equal(s.net.toFixed(2), sum.toFixed(2), 'the totals are the lines');
            assert.equal((await settlements.get(user, built.id)).statement!.reconciles, true);

            const listed = await settlements.eligible(user, built.id);
            assert.deepEqual(listed.map((i) => i.sourceId), [unpriced.id], 'only the unpriced item is still ready to settle');

            const again = await settlements.createDraft(user, { companyId: c.companyId, build: true });
            assert.equal((await lines(again.id)).length, 0, 'a second build finds nothing: no item is charged twice');
            await assert.rejects(
              settlements.addItems(user, again.id, [{ sourceType: 'oms_order', sourceId: order.omsId }]),
              ConflictException,
              'adding an item that is on another draft is a 409 (FIN-0093)',
            );
          } finally {
            await archive(c);
          }
        }),
    },
    {
      name: 'FIN-0094 an order whose plan had no rule for its type is left out and listed; saving the rates fixes its price and makes it eligible',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await staff();
            const plan = await prisma.billingPlan.findFirstOrThrow({ where: { companyId: c.companyId, active: true } });
            await prisma.billingPlanFeeRule.deleteMany({ where: { companyId: c.companyId } });
            const order = await availableCodOrder(c);
            const snap = () => prisma.orderFeeSnapshot.findFirstOrThrow({ where: { companyId: c.companyId, orderId: order.omsId } });
            assert.equal((await snap()).fulfillmentFee.toFixed(2), '0.00');

            assert.equal((await source.list(c.companyId)).some((i) => i.sourceId === order.omsId), false, 'never eligible');
            assert.equal(await source.resolve(c.companyId, { sourceType: 'oms_order', sourceId: order.omsId }), null);
            const left = await source.listLeftOut(c.companyId);
            assert.equal(left.find((i) => i.sourceId === order.omsId)?.reason.en, 'Fee missing: plan has no rule for OMS');
            const open = () => prisma.financeMissingValue.count({ where: { entityType: 'billing_plan', entityId: plan.id, status: 'open' } });
            assert.equal(await open(), 1, 'listed in Needs attention');

            const built = await settlements.createDraft(user, { companyId: c.companyId, build: true });
            assert.equal((await lines(built.id)).some((l) => l.sourceId === order.omsId), false);
            assert.ok(((built as { built?: { skippedNoRule: number } }).built?.skippedNoRule ?? 0) >= 1);
            await assert.rejects(settlements.addItems(user, built.id, [{ sourceType: 'oms_order', sourceId: order.omsId }]), /not eligible/);

            await prisma.$transaction((tx) => writePlanRules(tx, { id: plan.id, companyId: c.companyId }, planInput().rules, null));
            const fixed = await snap();
            assert.equal(fixed.fulfillmentFee.toFixed(2), '2.00', 'the price is fixed from the saved rule');
            assert.equal(await open(), 0, 'the Needs attention marker is closed');
            assert.ok((await source.list(c.companyId)).some((i) => i.sourceId === order.omsId), 'eligible now');
            await settlements.addItems(user, built.id, [{ sourceType: 'oms_order', sourceId: order.omsId }]);

            await prisma.$transaction((tx) =>
              writePlanRules(tx, { id: plan.id, companyId: c.companyId }, planInput({ rules: { ...planInput().rules, oms: { ...planInput().rules.oms, basePrice: 9 } } }).rules, null),
            );
            assert.equal((await snap()).fulfillmentFee.toFixed(2), '2.00', 'a fixed price never changes (D-004)');
          } finally {
            await archive(c);
          }
        }),
    },
    {
      name: 'FIN-0094 the period takes the items that became eligible in it, its last day included',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await staff();
            const order = await availableCodOrder(c);
            const today = new Date();
            const past = await settlements.createDraft(user, {
              companyId: c.companyId,
              periodFrom: isoDay(new Date(today.getTime() - 10 * DAY)),
              periodTo: isoDay(new Date(today.getTime() - 2 * DAY)),
              build: true,
            });
            assert.equal((await lines(past.id)).some((l) => l.sourceId === order.omsId), false, 'an earlier period leaves today out');
            const upToToday = await settlements.createDraft(user, {
              companyId: c.companyId,
              periodFrom: isoDay(new Date(today.getTime() - 2 * DAY)),
              periodTo: isoDay(today),
              build: true,
            });
            assert.ok((await lines(upToToday.id)).some((l) => l.sourceId === order.omsId), 'a period ending today includes today (D-110)');
          } finally {
            await archive(c);
          }
        }),
    },
    {
      name: 'FIN-0095 FIN-0105 FIN-0106 a removed line is ready to settle again; settling settles the COD and the cycle, never again eligible',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await staff();
            const order = await availableCodOrder(c);
            const s = await settlements.createDraft(user, { companyId: c.companyId, build: true });
            const omsLine = (await lines(s.id)).find((l) => l.sourceId === order.omsId)!;

            await assert.rejects(cod.setStatus(order.codId, await staff('finance'), 'pending'), /settlement/i, 'FIN-0106');
            await settlements.removeLine(user, s.id, omsLine.id);
            assert.ok((await settlements.eligible(user, s.id)).some((i) => i.sourceId === order.omsId), 'removed: ready to settle again');
            await settlements.addItems(user, s.id, [{ sourceType: 'oms_order', sourceId: order.omsId }]);

            await settlements.issue(user, s.id);
            await settlements.settle(user, s.id, { paymentReference: `TRX-${randomUUID().slice(0, 6)}` });
            const rec = await prisma.codRecord.findUniqueOrThrow({ where: { id: order.codId } });
            assert.equal(rec.status, 'settled');
            assert.equal(rec.settlementId, s.id);

            const after = await source.list(c.companyId);
            assert.equal(after.some((i) => i.sourceId === order.omsId), false, 'a settled order is never eligible again');
            assert.equal(after.some((i) => i.sourceType === 'billing_cycle'), false, 'a settled cycle is never eligible again (FIN-0082)');
            const next = await settlements.createDraft(user, { companyId: c.companyId, build: true });
            assert.equal((await lines(next.id)).length, 0, 'the next build has nothing left');
          } finally {
            await archive(c);
          }
        }),
    },
    {
      name: 'FIN-0104 with the real source a changed shipping fee refreshes a Draft line and flags an Issued line until applied',
      run: () =>
        switchOn(async () => {
          const c = await newCompany();
          try {
            const user = await staff();
            const a = await availableCodOrder(c);
            const draft = await settlements.createDraft(user, { companyId: c.companyId });
            await settlements.addItems(user, draft.id, [{ sourceType: 'oms_order', sourceId: a.omsId }]);
            await prisma.omsOrder.update({ where: { id: a.omsId }, data: { shippingFee: D(6) } });
            await settlements.refresh(user, draft.id);
            const refreshed = (await lines(draft.id)).find((l) => l.sourceId === a.omsId)!;
            assert.equal(refreshed.shippingFee.toFixed(2), '6.00', 'a Draft line follows its source');
            assert.equal(refreshed.sourceChangedAt, null);

            await settlements.issue(user, draft.id);
            await prisma.omsOrder.update({ where: { id: a.omsId }, data: { shippingFee: D(5) } });
            await settlements.refresh(user, draft.id);
            const flagged = (await lines(draft.id)).find((l) => l.sourceId === a.omsId)!;
            assert.ok(flagged.sourceChangedAt, 'an Issued line is flagged');
            assert.equal(flagged.shippingFee.toFixed(2), '6.00', 'and keeps its amounts');
            await assert.rejects(settlements.settle(user, draft.id, { paymentReference: 'TRX-x' }), /flag|source|changed/i);
            await settlements.applySourceChange(user, draft.id, flagged.id, 'carrier rate corrected');
            const applied = (await lines(draft.id)).find((l) => l.sourceId === a.omsId)!;
            assert.equal(applied.shippingFee.toFixed(2), '5.00');
            assert.equal(applied.sourceChangedAt, null);
          } finally {
            await archive(c);
          }
        }),
    },
  ];
}
