/** D-172 (task B2): one press takes both currencies; the dollar fees of a lira order become lira at today's rate. */
import assert from 'node:assert/strict';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { applyOrderEditMoney } from '../../modules/settlements/order-edit-money';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop, type DemoOrder } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { countQueries, setRate, type LiraCase } from './lira-harness';

const service = (w: LiraWorld) => w.app.get(SettlementsService, { strict: false });
const build = (w: LiraWorld, companyId: string) => service(w).createDraft(w.admin, { companyId, build: true });
type Detail = Awaited<ReturnType<SettlementsService['get']>>;

const NO_RATE = /There is no exchange rate\. A super admin sets it on the Carriers page\./;
const ORDER: DemoOrder = { currency: 'SYP_NEW', cod: '3000', shippingUsd: '2.50', packingUsd: '1.00', codFeePercent: '1', estimateRate: '120' };
const textOf = (answer: unknown) =>
  JSON.stringify(answer).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z|[0-9a-f]{8}-[0-9a-f-]{27}|(STL|OMS|OUT)-\d{4}-\d+/g, '');
const parts = (s: Detail) => s.parts.map((p) => [p.currency, p.lines, p.codTotal, p.chargesTotal, p.net]);
/** COD, COD fee, shipping, packing, net of the first line. */
const amounts = (s: Detail, i = 0) => [s.lines[i].codAmount, s.lines[i].codFee, s.lines[i].shippingFee, s.lines[i].fulfillmentFee, s.lines[i].net].map(Number);
const saved = async (w: LiraWorld, id: string) => {
  const { updatedAt: _u, ...s } = await w.prisma.settlement.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { id: 'asc' } }, events: { orderBy: { id: 'asc' } } } });
  return JSON.stringify(s);
};
const actions = (s: Detail) => s.events.map((e) => e.action);
async function example(w: LiraWorld) {
  const { shop, orders } = await createDemoSet(w.prisma, 'example');
  return { shop, order: orders[0], draft: await build(w, shop.id) };
}

export const liraFeesCases: LiraCase[] = [
  {
    name: 'B2 1, 11: made at 120, settled at 140: shipping 350, paid 2,480; the exact dollars are kept beside the lira',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      assert.deepEqual(amounts(draft), [3000, 30, 350, 140, 2480]);
      assert.deepEqual(parts(draft), [['SYP_NEW', 1, '3000', '520', '2480']]);
      const [line] = await w.prisma.settlementLine.findMany({ where: { settlementId: draft.id } });
      assert.deepEqual([line.currency, String(line.shippingFeeUsd), String(line.fulfillmentFeeUsd)], ['SYP_NEW', '2.5', '1']);
      assert.deepEqual(draft.rate, { newSypPerUsd: '140', from: 'global', fixedAt: null, moved: false, now: '140' });
      const fees = { codFee: '0.21', shipping: '2.50', packing: '1.00', subscription: '0.00' };
      assert.deepEqual([draft.lines[0].feesUsd, draft.parts[0].feesUsd], [fees, fees]);
    }),
  },
  {
    name: 'B2 10: the mixed shop, one press: one settlement with two blocks and no joined number',
    run: at('USD', 140, async (w) => {
      const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
      const s = await build(w, shop.id);
      assert.deepEqual(s.parts.map((p) => [p.currency, p.lines, p.codTotal]), [['SYP_NEW', 6, '6500'], ['USD', 3, '90.00']]);
      assert.equal(await w.prisma.settlement.count({ where: { companyId: shop.id } }), 1);
      assert.doesNotMatch(textOf(s), /6,?590/);
      assert.deepEqual((s as { built?: unknown }).built, { added: 9, skippedWithoutPrice: 0, skippedNoRule: 0, skippedCorrected: 0, skippedNoRate: 0, skippedOldCurrency: 1 });
      const left = await service(w).leftOut(w.admin, s.id);
      assert.deepEqual(left.map((l) => [l.sourceId, l.reason.en]), [[orders[8].omsOrderId, 'Saved before the change: a super admin must decide']]);
      await assert.rejects(service(w).addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: orders[8].omsOrderId }]), /not eligible/);
      // Every line has the currency of its order, and only lira lines have a second dollar amount.
      const lines = await w.prisma.settlementLine.findMany({ where: { settlementId: s.id } });
      assert.ok(lines.every((l) => (l.currency === 'SYP_NEW') === (l.shippingFeeUsd !== null)));
    }),
  },
  {
    name: 'B2 2: the rate becomes 150: reading changes nothing, checking the draft gives 2,440, once',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await setRate(w.prisma, 150);
      const before = await saved(w, draft.id);
      const read = await service(w).get(w.admin, draft.id);
      assert.deepEqual([read.rate?.newSypPerUsd, read.rate?.now, read.rate?.moved, Number(read.lines[0].net)], ['140', '150', true, 2480]);
      assert.equal(await saved(w, draft.id), before);

      const fresh = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual(amounts(fresh), [3000, 30, 380, 150, 2440]);
      assert.deepEqual([parts(fresh), fresh.rate?.newSypPerUsd, fresh.rate?.moved], [[['SYP_NEW', 1, '3000', '560', '2440']], '150', false]);
      assert.deepEqual([fresh.lines[0].feesUsd?.codFee, fresh.lines[0].sourceChangedAt], ['0.20', null]);
      // One entry says that the rate moved, not one per order.
      assert.deepEqual(actions(fresh), ['created', 'lines_added', 'rate_changed']);
      const again = await service(w).refresh(w.admin, draft.id);
      assert.equal(again.events.length, 3);
    }),
  },
  {
    name: 'B2 3: no rate and only lira orders: refused in words, nothing is created',
    run: at('USD', null, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'example');
      await assert.rejects(build(w, shop.id), (e: Error & { code?: string; getStatus?: () => number }) => {
        assert.match(e.message, NO_RATE);
        assert.deepEqual([e.code, e.getStatus?.()], ['NO_USABLE_RATE', 409]);
        return true;
      });
      assert.equal(await w.prisma.settlement.count({ where: { companyId: shop.id } }), 0);
    }),
  },
  {
    name: 'B2 4: the rate is gone: an existing draft keeps its last numbers, also when it is checked',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await setRate(w.prisma, null);
      for (const s of [await service(w).get(w.admin, draft.id), await service(w).refresh(w.admin, draft.id)]) {
        assert.deepEqual(amounts(s), [3000, 30, 350, 140, 2480]);
        assert.deepEqual([s.rate?.newSypPerUsd, s.rate?.now, s.rate?.moved], ['140', null, false]);
        assert.equal(s.lines[0].sourceChangedAt, null);
      }
    }),
  },
  {
    name: 'B2 5, 6, 7, 12: a tiny fee is 10; prepaid: the shop owes; five fees at 150 are 1,900; 10% of 5,000 is $3.57',
    run: at('USD', 150, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const only = { ...ORDER, companyId: shop.id, cod: null, packingUsd: '0' };
      for (let i = 0; i < 5; i += 1) await createDemoOrder(w.prisma, only);
      const five = await build(w, shop.id);
      assert.deepEqual(parts(five), [['SYP_NEW', 5, '0', '1900', '-1900']]);
      assert.equal(five.parts[0].whoOwes, 'client_owes_emdad');
      await setRate(w.prisma, 140);
      const tiny = await createDemoOrder(w.prisma, { ...ORDER, cod: '5000', codFeePercent: '10', shippingUsd: '0.01', packingUsd: '0' });
      const { companyId } = await w.prisma.omsOrder.findUniqueOrThrow({ where: { id: tiny.omsOrderId } });
      const s = await build(w, companyId);
      assert.deepEqual(amounts(s), [5000, 500, 10, 0, 4490]);
      assert.equal(s.lines[0].feesUsd?.codFee, '3.57');
    }),
  },
  {
    name: 'B2 8: a draft in dollars alone does not know the rate',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45.50', estimateRate: undefined });
      const s = await build(w, shop.id);
      await setRate(w.prisma, 150);
      const after = await service(w).refresh(w.admin, s.id);
      assert.deepEqual([after.rate, after.net, after.net === s.net, after.events.length], [null, '41.54', true, s.events.length]);
      assert.equal((await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } })).newSypPerUsd, null);
    }),
  },
  {
    name: 'B2 9, 11: a warehouse manager sees lira and the rate, and no dollar price',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const read = await service(w).get(w.manager, draft.id);
      assert.deepEqual([read.lines[0].feesUsd, read.parts[0].feesUsd, read.rate?.newSypPerUsd], [undefined, undefined, '140']);
      assert.doesNotMatch(JSON.stringify(read), /FeeUsd/i);
      assert.ok(!('feesUsd' in read.lines[0]));
    }),
  },
  {
    name: 'B2 13: the mixed shop without a rate: the dollar orders go on, the lira orders wait with the reason; with a rate they can be added',
    run: at('USD', null, async (w) => {
      const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
      const s = await build(w, shop.id);
      assert.deepEqual([parts(s).map((p) => p.slice(0, 3)), s.rate], [[['USD', 3, '90.00']], null]);
      assert.deepEqual((s as { built?: { skippedNoRate: number } }).built?.skippedNoRate, 6);
      const left = (await service(w).leftOut(w.admin, s.id)).filter((l) => l.code === 'no_rate');
      assert.equal(left.length, 6);
      assert.match(left[0].reason.en, NO_RATE);
      assert.deepEqual(await service(w).eligible(w.admin, s.id), []);
      const refs = orders.slice(0, 1).map((o) => ({ sourceType: 'oms_order' as const, sourceId: o.omsOrderId }));
      await assert.rejects(service(w).addItems(w.admin, s.id, refs), NO_RATE);

      await setRate(w.prisma, 140);
      const ready = await service(w).eligible(w.admin, s.id);
      assert.deepEqual([ready.length, ready.find((i) => i.sourceId === orders[0].omsOrderId)?.shippingFee], [6, '350']);
      const added = await service(w).addItems(w.admin, s.id, refs);
      assert.deepEqual(parts(added).map((p) => p.slice(0, 3)), [['SYP_NEW', 1, '3000'], ['USD', 3, '90.00']]);
      assert.equal(added.rate?.newSypPerUsd, '140');
    }),
  },
  {
    name: 'B2: a lira order added after the rate moved: the whole draft counts with one rate',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const second = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      await setRate(w.prisma, 150);
      const s = await service(w).addItems(w.admin, draft.id, [{ sourceType: 'oms_order', sourceId: second.omsOrderId }]);
      assert.deepEqual([parts(s), s.rate?.newSypPerUsd], [[['SYP_NEW', 2, '6000', '1120', '4880']], '150']);
    }),
  },
  {
    name: 'B2 14: the mixed shop pressed twice at once: no order is on two settlements',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const pressed = await Promise.allSettled([build(w, shop.id), build(w, shop.id)]);
      assert.ok(pressed.some((p) => p.status === 'fulfilled'));
      for (const p of pressed) if (p.status === 'rejected') assert.match(String(p.reason.message), /already on another settlement/);
      const lines = await w.prisma.settlementLine.findMany({ where: { companyId: shop.id, removedAt: null } });
      assert.deepEqual([lines.length, new Set(lines.map((l) => l.sourceId)).size], [9, 9]);
    }),
  },
  {
    name: 'B2 15: the mixed shop, 140 to 150: the lira block moves, the dollar block does not',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const s = await build(w, shop.id);
      await setRate(w.prisma, 150);
      const after = await service(w).refresh(w.admin, s.id);
      assert.notEqual(after.parts[0].net, s.parts[0].net);
      assert.deepEqual(after.parts[1], s.parts[1]);
    }),
  },
  {
    name: 'B2: a new dollar price that rounds to the same lira is saved without a warning; another one is a change of the order',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const price = (shippingFee: string) => w.prisma.omsOrder.update({ where: { id: order.omsOrderId }, data: { shippingFee } });
      await price('2.51');
      const same = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([amounts(same)[2], same.lines[0].feesUsd?.shipping, actions(same)], [350, '2.51', ['created', 'lines_added']]);
      await price('4.00');
      const moved = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([amounts(moved)[2], actions(moved).at(-1)], [560, 'line_refreshed']);
    }),
  },
  {
    name: 'B2: an order edited while it is on a draft: 4 dollars are 560 lira, never 4; the COD fee is a whole lira',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      const edit = { sourceType: 'oms_order' as const, sourceId: order.omsOrderId, companyId: shop.id, orderNumber: order.orderNumber, reason: 'Edited by the test' };
      await w.prisma.$transaction((tx) => applyOrderEditMoney(tx, w.admin, { ...edit, shippingFee: { before: '2.50', after: '4.00' } }));
      const fee = await service(w).get(w.admin, draft.id);
      assert.deepEqual([amounts(fee), fee.lines[0].feesUsd?.shipping], [[3000, 30, 560, 140, 2270], '4.00']);
      await w.prisma.$transaction((tx) => applyOrderEditMoney(tx, w.admin, { ...edit, cod: { before: '3000', after: '3050' } }));
      assert.deepEqual(amounts(await service(w).get(w.admin, draft.id)), [3050, 31, 560, 140, 2319]);
    }),
  },
  {
    name: 'B2: until B3 and B6 a lira settlement is not issued and its amounts are not typed: the order keeps its dollar price',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const line = draft.lines[0].id;
      await assert.rejects(service(w).issue(w.admin, draft.id), /SYP.*not ready yet/);
      // Both files say "US dollars", or no currency at all, until B10.
      await assert.rejects(service(w).clientPdfData(w.admin, draft.id), /SYP.*not ready yet/);
      await assert.rejects(service(w).exportOne(w.admin, draft.id, 'xlsx'), /SYP.*not ready yet/);
      await assert.rejects(service(w).editShippingFee(w.admin, draft.id, line, { shippingFee: '300', reason: 'agreed' }), /SYP.*not ready yet/);
      await assert.rejects(service(w).editAmounts(w.admin, draft.id, line, { shippingFee: '300', reason: 'agreed' }), /SYP.*not ready yet/);
      assert.equal(String((await w.prisma.omsOrder.findUniqueOrThrow({ where: { id: order.omsOrderId } })).shippingFee), '2.5');
      // Removing it frees the order, and cancelling works.
      assert.deepEqual((await service(w).removeLine(w.admin, draft.id, line)).parts, []);
      assert.equal((await service(w).cancel(w.admin, draft.id, 'not needed')).status, 'cancelled');
    }),
  },
  {
    name: 'B2: a settlement already issued in dollars takes no lira order',
    run: at('USD', 140, async (w) => {
      const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
      await setRate(w.prisma, null);
      const s = await build(w, shop.id);
      await service(w).issue(w.admin, s.id);
      await setRate(w.prisma, 140);
      await assert.rejects(service(w).addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: orders[0].omsOrderId }], 'forgotten'), /SYP orders go on the next settlement/);
    }),
  },
  {
    name: 'B2: a warehouse order without an online order, in lira: only its fees, in the lira block',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await example(w);
      const from = await w.prisma.outboundOrder.findUniqueOrThrow({ where: { id: order.outboundOrderId } });
      const alone = await w.prisma.outboundOrder.create({
        data: {
          companyId: shop.id, destinationAddress: 'Damascus', requiredShipDate: from.requiredShipDate, status: 'shipped', shippedAt: new Date(), currency: 'SYP_NEW', shippingFee: '2.50', createdBy: w.admin.id,
        },
      });
      await w.prisma.orderFeeSnapshot.create({
        data: { companyId: shop.id, orderKind: 'outbound_order', orderId: alone.id, rule: { basePrice: '1.00', missingPlan: false, missingRule: false, unmeasuredLines: 0 }, weightKg: 1, units: 1, weightSteps: 0, unitSteps: 0, fulfillmentFee: '1.00', codFeePercent: '1' },
      });
      const s = await build(w, shop.id);
      assert.deepEqual([parts(s), s.lines[0].sourceId, s.lines[0].codRecordId], [[['SYP_NEW', 1, '0', '490', '-490']], alone.id, null]);
    }),
  },
  {
    name: 'B2: a lira order paid as returned and delivered later: its COD goes on a lira line, without its other fees',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      // The payment of a lira settlement comes with B5, so the test writes what it will leave behind.
      const cod = order.codRecordId!;
      await w.prisma.settlementLine.update({ where: { id: draft.lines[0].id }, data: { removedAt: new Date() } });
      const paid = await w.prisma.settlementLine.create({
        data: {
          settlementId: draft.id, companyId: shop.id, lineType: 'oms_order', sourceType: 'oms_order', sourceId: order.omsOrderId, description: 'Returned', currency: 'SYP_NEW',
          shippingFee: 350, shippingFeeUsd: '2.50', net: -350, ruleSnapshot: { eligibility: 'oms_returned' }, createdBy: w.admin.id,
        },
      });
      const now = new Date();
      await w.prisma.settlement.update({ where: { id: draft.id }, data: { status: 'issued', issuedAt: now, rateFixedAt: now } });
      await w.prisma.settlement.update({ where: { id: draft.id }, data: { status: 'settled', settledAt: now, paymentReference: 'BANK-1', sypPaidAt: now, sypPaymentReference: 'BANK-1' } });
      const next = await build(w, shop.id);
      assert.deepEqual([next.lines[0].currency, next.lines[0].codRecordId, next.lines[0].correctsLineId, amounts(next)], ['SYP_NEW', cod, paid.id, [3000, 30, 0, 0, 2970]]);
      await setRate(w.prisma, 150);
      assert.deepEqual(amounts(await service(w).refresh(w.admin, next.id)), [3000, 30, 0, 0, 2970]);
    }),
  },
  {
    name: 'B2 speed: building 100 lira lines takes no more queries than 100 dollar lines',
    run: at('USD', 140, async (w, ctx) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const counts: Record<string, number> = {};
      for (const currency of ['USD', 'SYP_NEW'] as const) {
        const shop = await createDemoShop(w.prisma);
        const order = { ...ORDER, companyId: shop.id, currency, cod: '10', estimateRate: currency === 'USD' ? undefined : '120' };
        await createDemoOrder(w.prisma, order);
        for (let i = 0; i < 33; i += 1) {
          await Promise.all([1, 2, 3].map(() => createDemoOrder(w.prisma, order)));
        }
        counts[currency] = await countQueries(ctx, async () => {
          const s = await own.createDraft(w.admin, { companyId: shop.id, build: true });
          assert.equal(s.lines.length, 100);
        });
      }
      console.log(`     queries: 100 dollar lines ${counts.USD}, 100 lira lines ${counts.SYP_NEW}`);
      assert.ok(counts.USD > 0 && counts.SYP_NEW <= counts.USD, JSON.stringify(counts));
    }),
  },
];
