/** D-177 (task B7): an order edited while it is on a settlement, or after it was paid, in the order's own currency. */
import assert from 'node:assert/strict';

import { applyOrderEditMoney } from '../../modules/settlements/order-edit-money';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { createDemoOrder, createDemoSet, createDemoShop, type DemoOrder } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { amounts, build, example, ORDER, saved, service, type Detail } from './lira-b2.cases';
import { countQueries, setRate, type LiraCase } from './lira-harness';

type Order = Awaited<ReturnType<typeof createDemoOrder>>;
type Money = { shippingFee?: [string, string]; cod?: [string, string] };
const DOLLARS: DemoOrder = { ...ORDER, currency: 'USD', cod: '45', estimateRate: undefined };

/** What a staff edit does: the money first, then the order row. */
async function edit(w: LiraWorld, companyId: string, o: Order, { shippingFee, cod }: Money) {
  return w.prisma.$transaction(async (tx) => {
    const result = await applyOrderEditMoney(tx, w.admin, {
      sourceType: 'oms_order', sourceId: o.omsOrderId, companyId, orderNumber: o.orderNumber, reason: 'Edited',
      ...(shippingFee ? { shippingFee: { before: shippingFee[0], after: shippingFee[1] } } : {}),
      ...(cod ? { cod: { before: cod[0], after: cod[1] } } : {}),
    });
    await tx.omsOrder.update({ where: { id: o.omsOrderId }, data: { ...(shippingFee ? { shippingFee: shippingFee[1] } : {}), ...(cod ? { codAmount: cod[1] } : {}) } });
    return result;
  });
}
const part = (s: Detail, currency: 'SYP_NEW' | 'USD') => s.parts.find((p) => p.currency === currency);
const lira = (s: Detail) => part(s, 'SYP_NEW')?.net;
const issue = (w: LiraWorld, s: Detail) =>
  service(w).issue(w.admin, s.id, lira(s) === undefined ? {} : { expectedNetSyp: lira(s)!, expectedRate: s.rate!.newSypPerUsd });
const pay = (w: LiraWorld, s: Detail, currency?: 'SYP' | 'USD') => service(w).settle(w.admin, s.id, { paymentReference: 'R-1', currency });
/** The active corrections of a settlement: currency and amount. */
const corrections = (s: Detail) =>
  s.lines.filter((l) => !l.removedAt && l.lineType === 'correction' && !l.codRecordId).map((l) => [l.currency, Number(l.net)]);
const emptyDraft = (w: LiraWorld, companyId: string) => service(w).createDraft(w.admin, { companyId });
const get = (w: LiraWorld, s: { id: string }) => service(w).get(w.admin, s.id);

/** One SYP order (shipping $2.50) paid at 140; the rate is 150 now. */
async function paidAt140(w: LiraWorld, typed?: string) {
  const { shop, order, draft } = await example(w);
  const s = typed ? await service(w).editAmounts(w.admin, draft.id, draft.lines[0].id, { shippingFee: typed, reason: 'agreed' }) : draft;
  const paid = await pay(w, await issue(w, s));
  await setRate(w.prisma, 150);
  return { shop, order, paid };
}

/** An order that was paid with its fees only, as a returned order, and delivered later. */
export async function paidAsReturned(w: LiraWorld) {
  const shop = await createDemoShop(w.prisma);
  const order = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
  const now = new Date();
  const { id } = await w.prisma.settlement.create({
    data: {
      companyId: shop.id, number: `STL-T-${shop.id.slice(0, 8)}`, newSypPerUsd: 140, createdBy: w.admin.id,
      lines: {
        create: {
          companyId: shop.id, createdBy: w.admin.id, lineType: 'oms_order', sourceType: 'oms_order', sourceId: order.omsOrderId, currency: 'SYP_NEW',
          description: 'Returned order', shippingFee: 350, fulfillmentFee: 140, net: -490, ruleSnapshot: { eligibility: 'oms_returned' },
        },
      },
    },
  });
  await w.prisma.settlement.update({ where: { id }, data: { status: 'issued', issuedAt: now, rateFixedAt: now } });
  await w.prisma.settlement.update({
    where: { id },
    data: { status: 'settled', settledAt: now, paymentReference: 'R-0', sypPaidAt: now, sypPaidBy: w.admin.id, sypPaymentReference: 'R-0' },
  });
  return { shop, order };
}

export const liraOrderEditCases: LiraCase[] = [
  {
    name: 'B7 1: on a draft at 140, shipping $2.50 to $4.00 is 560 SYP with $4.00 behind it, never 4; a special rate counts',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      assert.equal((await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] })).nextSettlementAmount, null);
      const s = await get(w, draft);
      assert.deepEqual([amounts(s), s.lines[0].feesUsd?.shipping], [[3000, 30, 560, 140, 2270], '4.00']);
      await service(w).setRate(w.admin, draft.id, { newSypPerUsd: '160' });
      await edit(w, shop.id, order, { shippingFee: ['4.00', '3.00'] });
      assert.equal(amounts(await get(w, draft))[2], 480);
    }),
  },
  {
    name: 'B7 2: issued at 140 and the rate is 150: the line is 560 at the fixed rate, and the history says it changed',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      const s = await issue(w, draft);
      await setRate(w.prisma, 150);
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      const now = await get(w, s);
      assert.deepEqual([amounts(now), now.events.at(-1)?.action], [[3000, 30, 560, 140, 2270], 'amounts_edited']);
    }),
  },
  {
    name: 'B7 3, 6: paid at 140, the rate is 150: $4.00 is -210 on the next settlement; back to $2.50 and nothing waits',
    run: at('USD', 140, async (w) => {
      const { shop, order, paid } = await paidAt140(w);
      const before = await saved(w, paid.id);
      const result = await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      assert.deepEqual([result.state, result.nextSettlementAmount, result.draftNumber], ['settled', '-210.00', null]);
      const next = await build(w, shop.id);
      assert.deepEqual([corrections(next), lira(next), part(next, 'USD')], [[['SYP_NEW', -210]], '-210', undefined]);
      assert.match(next.lines[0].description, /Shipping fee 350 -> 560 SYP$/);

      const back = await edit(w, shop.id, order, { shippingFee: ['4.00', '2.50'] });
      assert.deepEqual([back.nextSettlementAmount, corrections(await get(w, next))], ['210.00', []]);
      assert.equal(await saved(w, paid.id), before);
      assert.deepEqual(corrections(await emptyDraft(w, shop.id)), []);
    }),
  },
  {
    name: 'B7 4, 5: paid, then the fee is removed: +350 exactly; with a typed 300 it is +300, what was really charged',
    run: at('USD', 140, async (w) => {
      for (const [typed, want] of [[undefined, 350], ['300', 300]] as const) {
        await setRate(w.prisma, 140);
        const { shop, order } = await paidAt140(w, typed);
        await edit(w, shop.id, order, { shippingFee: ['2.50', '0'] });
        assert.deepEqual(corrections(await build(w, shop.id)), [['SYP_NEW', want]]);
      }
    }),
  },
  {
    name: 'B7 7: paid, COD 3,000 to 2,500 with a 1% fee: COD -500 and fee +5; the paid COD does not move',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      const result = await edit(w, shop.id, order, { cod: ['3000', '2500'], shippingFee: ['2.50', '4.00'] });
      // One currency, so the message adds them: -500 + 5 - 210.
      assert.equal(result.nextSettlementAmount, '-705.00');
      assert.deepEqual(corrections(await build(w, shop.id)).map(([, n]) => n).sort(), [-210, -500, 5].sort());
      assert.equal(await w.prisma.codAdjustment.count({ where: { codRecordId: order.codRecordId! } }), 0);
    }),
  },
  {
    name: 'B7 8: a paid dollar order corrected by $1.50 while the draft has only SYP: -1.50 in its own dollar block',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const dollar = await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      await pay(w, await issue(w, await build(w, shop.id)));
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const draft = await build(w, shop.id);
      const result = await edit(w, shop.id, dollar, { shippingFee: ['2.50', '4.00'] });
      const s = await get(w, draft);
      assert.deepEqual([result.nextSettlementAmount, result.draftNumber], ['-1.50', draft.number]);
      assert.deepEqual([corrections(s), lira(s), part(s, 'USD')?.net], [[['USD', -1.5]], lira(draft), '-1.50']);
    }),
  },
  {
    name: 'B7 9: a paid SYP order corrected while the draft has only dollars: its own SYP block at the rate of today',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const draft = await build(w, shop.id);
      const result = await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      const s = await get(w, draft);
      assert.deepEqual([result.draftNumber, corrections(s), lira(s), part(s, 'USD')?.net], [draft.number, [['SYP_NEW', -210]], '-210', part(draft, 'USD')?.net]);
      assert.equal(s.rate?.newSypPerUsd, '150');
      assert.equal((await pay(w, await issue(w, s), 'SYP')).status, 'issued');
    }),
  },
  {
    name: 'B7 9: without a rate the SYP correction waits and the dollars are issued; with a rate again it comes',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      await setRate(w.prisma, null);
      // Nothing else to settle: said in words, no empty draft.
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      await assert.rejects(build(w, shop.id), /There is no exchange rate/);
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const draft = await build(w, shop.id);
      assert.deepEqual([corrections(draft), (draft as { built?: { skippedNoRate: number } }).built?.skippedNoRate], [[], 1]);
      assert.equal((await edit(w, shop.id, order, { cod: ['3000', '2500'] })).draftNumber, null);
      assert.equal((await issue(w, await service(w).refresh(w.admin, draft.id))).status, 'issued');

      await setRate(w.prisma, 150);
      assert.deepEqual(corrections(await emptyDraft(w, shop.id)).map(([, n]) => n).sort(), [-210, -500, 5].sort());
    }),
  },
  {
    name: 'B7 9: a draft that had SYP once and has no rate now does not take the correction either',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      const kept = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const draft = await build(w, shop.id);
      await service(w).removeLine(w.admin, draft.id, draft.lines.find((l) => l.sourceId === kept.omsOrderId)!.id, 'later');
      await setRate(w.prisma, null);
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      assert.equal((await issue(w, await get(w, draft))).status, 'issued');
    }),
  },
  {
    name: 'B7 10: the rate moves, or the draft gets a special one: the correction stays -210 while an order follows',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const draft = await build(w, shop.id);
      assert.equal(lira(draft), '2230');
      await setRate(w.prisma, 160);
      const moved = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([corrections(moved), lira(moved)], [[['SYP_NEW', -210]], '2200']);
      assert.deepEqual(corrections(await service(w).setRate(w.admin, draft.id, { newSypPerUsd: '140' })), [['SYP_NEW', -210]]);
    }),
  },
  {
    name: 'B7: a correction that reaches a draft counted at an older rate does not change the rate of its other lines',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const draft = await build(w, shop.id);
      await setRate(w.prisma, 160);
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      const s = await get(w, draft);
      assert.deepEqual([corrections(s), s.rate?.newSypPerUsd, s.rate?.moved, lira(s)], [[['SYP_NEW', -210]], '150', true, '2230']);
    }),
  },
  {
    name: 'B7 11: 300 typed on a draft, then the order costs $4.00: 560, no longer typed, and it follows the rate again',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      await service(w).editAmounts(w.admin, draft.id, draft.lines[0].id, { shippingFee: '300', reason: 'agreed' });
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      const s = await get(w, draft);
      assert.deepEqual([amounts(s)[2], s.lines[0].shippingFeeEdited], [560, false]);
      await setRate(w.prisma, 150);
      assert.equal(amounts(await service(w).refresh(w.admin, draft.id))[2], 600);
    }),
  },
  {
    name: 'B7 11: only the COD changes: the typed 300 stays typed',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      await service(w).editAmounts(w.admin, draft.id, draft.lines[0].id, { shippingFee: '300', reason: 'agreed' });
      await edit(w, shop.id, order, { cod: ['3000', '2550'] });
      const s = await get(w, draft);
      assert.deepEqual([amounts(s), s.lines[0].shippingFeeEdited], [[2550, 26, 300, 140, 2084], true]);
    }),
  },
  {
    name: 'B7 12: the settlement that held the correction is cancelled: it waits again, once',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAt140(w);
      await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] });
      const held = await issue(w, await build(w, shop.id));
      assert.deepEqual(corrections(await emptyDraft(w, shop.id)), []);
      await service(w).cancel(w.admin, held.id, 'wrong period');
      assert.deepEqual(corrections(await emptyDraft(w, shop.id)), [['SYP_NEW', -210]]);
      assert.deepEqual(corrections(await emptyDraft(w, shop.id)), []);
    }),
  },
  {
    name: 'B7 13: paid as a returned order, COD not paid yet: the COD itself is corrected in SYP; its fee change is a correction',
    run: at('USD', 150, async (w) => {
      const { shop, order } = await paidAsReturned(w);
      const cod = await edit(w, shop.id, order, { cod: ['3000', '3500'] });
      assert.deepEqual([cod.nextSettlementAmount, cod.codState], [null, 'none']);
      // The fees were charged at 140, on the first settlement.
      assert.equal((await edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] })).nextSettlementAmount, '-210.00');
      const next = await build(w, shop.id);
      const late = next.lines.find((l) => l.codRecordId)!;
      assert.deepEqual([Number(late.codAmount), Number(late.codFee), late.currency, corrections(next)], [3500, 35, 'SYP_NEW', [['SYP_NEW', -210]]]);
    }),
  },
  {
    name: 'B7 13: paid as a returned order, its COD paid by a later settlement: each part follows its own settlement',
    run: at('USD', 150, async (w) => {
      const { shop, order } = await paidAsReturned(w);
      await pay(w, await issue(w, await build(w, shop.id)));
      const result = await edit(w, shop.id, order, { cod: ['3000', '3500'], shippingFee: ['2.50', '4.00'] });
      // COD +500, its fee -5, shipping 350 to 560 at the first settlement's 140, not at 150.
      assert.equal(result.nextSettlementAmount, '285.00');
      assert.deepEqual(corrections(await build(w, shop.id)).map(([, n]) => n).sort(), [500, -5, -210].sort());
    }),
  },
  {
    name: 'B7: a correction typed by staff has the currency of the line it corrects: whole SYP, in its own block',
    run: at('USD', 140, async (w) => {
      const { shop, paid } = await paidAt140(w);
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const draft = await build(w, shop.id);
      const correct = (amount: string) => service(w).addCorrectionLine(w.admin, draft.id, { correctsLineId: paid.lines[0].id, amount, reason: 'agreed' });
      await assert.rejects(correct('12.50'), /whole numbers/);
      await setRate(w.prisma, null);
      await assert.rejects(correct('-300'), /There is no exchange rate/);
      await setRate(w.prisma, 150);
      const s = await correct('-300');
      assert.deepEqual([corrections(s), lira(s), part(s, 'USD')?.net], [[['SYP_NEW', -300]], '-300', part(draft, 'USD')?.net]);
    }),
  },
  {
    name: 'B7: the fee button of the order page works on a paid SYP order, and its answer is in SYP',
    run: at('USD', 140, async (w) => {
      const { order } = await paidAt140(w);
      const answer = await w.app.get(OmsOrdersService, { strict: false }).adjustShippingFee(w.admin, order.omsOrderId, { shippingFee: 4, reason: 'Remote area' });
      assert.equal((answer as { editMoney?: { nextSettlementAmount: string } }).editMoney?.nextSettlementAmount, '-210.00');
    }),
  },
  {
    name: 'B7 speed: editing a paid SYP order takes at most 2 queries more than a paid dollar order',
    run: at('USD', 140, async (w, ctx) => {
      const queries = async (o: DemoOrder) => {
        const shop = await createDemoShop(w.prisma);
        const order = await createDemoOrder(w.prisma, { ...o, companyId: shop.id });
        await pay(w, await issue(w, await build(w, shop.id)));
        await emptyDraft(w, shop.id);
        return countQueries({ ...ctx, prisma: w.prisma }, () => edit(w, shop.id, order, { shippingFee: ['2.50', '4.00'] }));
      };
      const [dollars, syp] = [await queries(DOLLARS), await queries(ORDER)];
      assert.ok(syp <= dollars + 2, `${syp} queries, dollars ${dollars}`);
    }),
  },
];
