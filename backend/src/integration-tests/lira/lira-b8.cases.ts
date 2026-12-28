/** D-178 (task B8): an inbound order and a subscription keep the currency of the day they were made. */
import assert from 'node:assert/strict';

import { BillingCycleProcessorService } from '../../modules/billing/billing-cycle-processor.service';
import { BillingPlansService } from '../../modules/billing/billing-plans.service';
import { createPlanWithFirstCycle, fixFeeWhenInboundCompleted } from '../../modules/billing/plan/plan-store';
import { ClientInboundOrdersService } from '../../modules/client-portal/inbound/client-inbound-orders.service';
import { InboundService } from '../../modules/inbound/inbound.service';
import { createDemoShop } from '../../scripts/lira-demo';
import { planInput } from '../finance/finance-m8.cases';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, type Detail } from './lira-b2.cases';
import { countQueries, setOrderCurrency, type LiraCase } from './lira-harness';

const DAY = 86_400_000;
const inbounds = (w: LiraWorld) => w.app.get(InboundService, { strict: false });
const shopInbounds = (w: LiraWorld) => w.app.get(ClientInboundOrdersService, { strict: false });

/** A shop with one product and a plan whose first cycle started `startedDaysAgo` days ago. */
async function shopWithPlan(w: LiraWorld, startedDaysAgo = 1, subscription = '50') {
  const shop = await createDemoShop(w.prisma, 'b8');
  const product = await w.prisma.product.create({ data: { companyId: shop.id, sku: `B8-${shop.id.slice(0, 8)}`, name: 'Product', weightKg: 1 }, select: { id: true } });
  const plan = await w.prisma.$transaction((tx) =>
    createPlanWithFirstCycle(tx, shop.id, { ...planInput(), fixedSubscriptionFee: subscription }, { cycleStartsAt: new Date(Date.now() - startedDaysAgo * DAY) }),
  );
  return { ...shop, productId: product.id, plan };
}
type Shop = Awaited<ReturnType<typeof shopWithPlan>>;

const form = (shop: Shop) => ({
  companyId: shop.id,
  expectedArrivalDate: new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10),
  lines: [{ productId: shop.productId, expectedQuantity: 4 }],
});
const makeInbound = (w: LiraWorld, shop: Shop) => inbounds(w).create(w.admin, { ...form(shop), executionMode: 'workers' } as never);

/** Everything arrived: the order is completed and its fee is fixed, as the warehouse steps do. */
async function receive(w: LiraWorld, id: string) {
  await w.prisma.$transaction(async (tx) => {
    await tx.inboundOrderLine.updateMany({ where: { inboundOrderId: id }, data: { receivedQuantity: 4 } });
    await tx.inboundOrder.update({ where: { id }, data: { status: 'completed', completedAt: new Date() } });
    await fixFeeWhenInboundCompleted(tx, id);
  });
}
const feeOf = async (w: LiraWorld, orderId: string) => Number((await w.prisma.orderFeeSnapshot.findFirstOrThrow({ where: { orderId } })).fulfillmentFee);
const cycles = (w: LiraWorld, shop: Shop) => w.prisma.billingCycle.findMany({ where: { companyId: shop.id }, orderBy: { startsAt: 'asc' } });
const lineOf = async (w: LiraWorld, s: Detail, sourceId: string) => w.prisma.settlementLine.findFirstOrThrow({ where: { settlementId: s.id, sourceId } });
const dollarsOf = (snapshot: unknown) => (snapshot as { fixedSubscriptionFee?: string }).fixedSubscriptionFee;
const shopUser = (shop: Shop, w: LiraWorld) => ({ ...w.client, companyId: shop.id, companyName: shop.name });

export const liraInboundAndSubscriptionCases: LiraCase[] = [
  {
    name: 'B8 1: switch on dollars: a new inbound order and a new subscription are in dollars, as today',
    run: at('USD', 140, async (w) => {
      const shop = await shopWithPlan(w);
      const order = await w.prisma.inboundOrder.findUniqueOrThrow({ where: { id: (await makeInbound(w, shop)).id } });
      assert.deepEqual([order.currency, (await cycles(w, shop)).map((c) => c.currency)], ['USD', ['USD']]);
    }),
  },
  {
    name: 'B8 2: switch on lira: both are lira, from the admin and from the shop; the prices are still stored in dollars',
    run: at('SYP_NEW', 140, async (w) => {
      const shop = await shopWithPlan(w);
      const mine = await makeInbound(w, shop);
      const theirs = await shopInbounds(w).create(shopUser(shop, w) as never, form(shop) as never);
      const rows = await w.prisma.inboundOrder.findMany({ where: { id: { in: [mine.id, theirs.id] } } });
      assert.deepEqual(rows.map((r) => r.currency), ['SYP_NEW', 'SYP_NEW']);
      const [cycle] = await cycles(w, shop);
      assert.deepEqual([cycle.currency, Number(dollarsOf(cycle.rateSnapshot))], ['SYP_NEW', 50]);
      await receive(w, mine.id);
      const fee = await feeOf(w, mine.id);
      assert.ok(fee > 0 && fee < 20, `a dollar price, not lira: ${fee}`);
    }),
  },
  {
    name: 'B8 3, 6: a cycle that started in dollars is settled in dollars after the switch; a $50 lira cycle at 140 is 7,000',
    run: at('USD', 140, async (w) => {
      const old = await shopWithPlan(w);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const s = await build(w, old.id);
      assert.deepEqual(s.parts.map((p) => [p.currency, p.net]), [['USD', '-50.00']]);

      const fresh = await shopWithPlan(w);
      const lira = await build(w, fresh.id);
      assert.deepEqual(lira.parts.map((p) => [p.currency, p.net]), [['SYP_NEW', '-7000']]);
      const line = await lineOf(w, lira, (await cycles(w, fresh))[0].id);
      assert.deepEqual([line.currency, Number(line.subscriptionFee), Number(line.subscriptionFeeUsd)], ['SYP_NEW', 7000, 50]);
    }),
  },
  {
    name: 'B8 4: a dollar cycle ends and the next one starts by itself after the switch: that one is lira, in one settlement with two parts',
    run: at('USD', 140, async (w) => {
      const shop = await shopWithPlan(w, 31);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const policy = { where: { key: 'cutover_active' } };
      assert.notEqual((await w.prisma.financialPolicy.findUnique(policy))?.value, 'true', 'the renewal job is switched off in this database');
      await w.app.get(BillingCycleProcessorService, { strict: false }).processExpiredCycles({ companyId: shop.id });
      assert.deepEqual((await cycles(w, shop)).map((c) => [c.currency, c.status]), [['USD', 'expired'], ['SYP_NEW', 'active']]);
      const s = await build(w, shop.id);
      assert.deepEqual(s.parts.map((p) => [p.currency, p.net]), [['SYP_NEW', '-7000'], ['USD', '-50.00']]);
    }),
  },
  {
    name: 'B8 4: a plan that is started again by hand after the switch gets a lira cycle',
    run: at('USD', 140, async (w) => {
      const shop = await shopWithPlan(w, 31);
      await w.prisma.billingCycle.updateMany({ where: { companyId: shop.id }, data: { status: 'expired' } });
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      await w.app.get(BillingPlansService, { strict: false }).renew(w.admin, shop.plan.id);
      assert.deepEqual((await cycles(w, shop)).map((c) => c.currency), ['USD', 'SYP_NEW']);
    }),
  },
  {
    name: "B8 5: the plan's prices are edited in the middle of a dollar cycle, after the switch: the cycle stays dollars",
    run: at('USD', 140, async (w) => {
      const shop = await shopWithPlan(w);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      await w.app.get(BillingPlansService, { strict: false }).update(w.admin, shop.plan.id, { ...planInput(), fixedSubscriptionFee: '60', applyMode: 'immediate' } as never);
      const [cycle, ...more] = await cycles(w, shop);
      assert.deepEqual([cycle.currency, Number(dollarsOf(cycle.rateSnapshot)), more.length], ['USD', 60, 0]);
      const line = (await build(w, shop.id)).parts;
      assert.deepEqual(line.map((p) => [p.currency, p.net]), [['USD', '-60.00']]);
    }),
  },
  {
    name: 'B8 7: an inbound order made before the switch and received after it is dollars; one made after it is lira, in the same settlement',
    run: at('USD', 140, async (w) => {
      const shop = await shopWithPlan(w, 1, '0');
      const before = await makeInbound(w, shop);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      const after = await makeInbound(w, shop);
      for (const o of [before, after]) await receive(w, o.id);
      const fee = await feeOf(w, before.id);
      const s = await build(w, shop.id);
      const [inDollars, inLira] = [await lineOf(w, s, before.id), await lineOf(w, s, after.id)];
      assert.deepEqual([inDollars.currency, Number(inDollars.fulfillmentFee), inDollars.fulfillmentFeeUsd], ['USD', fee, null]);
      assert.deepEqual([inLira.currency, Number(inLira.fulfillmentFee), Number(inLira.fulfillmentFeeUsd)], ['SYP_NEW', Math.round((fee * 140) / 10) * 10, fee]);
    }),
  },
  {
    name: 'B8: without a rate a lira subscription waits and is named; the dollars are settled',
    run: at('USD', null, async (w) => {
      const shop = await shopWithPlan(w);
      const order = await makeInbound(w, shop);
      await receive(w, order.id);
      await w.prisma.billingCycle.deleteMany({ where: { companyId: shop.id } });
      await w.prisma.billingCycle.create({
        data: { companyId: shop.id, billingPlanId: shop.plan.id, startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY), currency: 'SYP_NEW', rateSnapshot: { fixedSubscriptionFee: '50' } },
      });
      const s = await build(w, shop.id);
      assert.deepEqual(s.parts.map((p) => [p.currency, p.lines]), [['USD', 1]]);
      assert.equal((s as { built?: { skippedNoRate: number } }).built?.skippedNoRate, 1);
    }),
  },
  {
    name: 'B8: the shop reads SYP on its inbound orders, never the code of the database',
    run: at('SYP_NEW', 140, async (w) => {
      const shop = await shopWithPlan(w);
      const client = shopUser(shop, w) as never;
      const made = await shopInbounds(w).create(client, form(shop) as never);
      const edited = await shopInbounds(w).updateEditable(client, made.id, { notes: 'Two boxes' } as never);
      const answers = { made, edited, one: await shopInbounds(w).findOne(client, made.id), list: await shopInbounds(w).list(client, { limit: 10, offset: 0 } as never) };
      assert.doesNotMatch(JSON.stringify(answers), /SYP_NEW/);
      assert.deepEqual([answers.one.currency, answers.list.items[0].currency], ['SYP', 'SYP']);
    }),
  },
  {
    name: 'B8 speed: making an inbound order takes one more query than before',
    run: at('SYP_NEW', 140, async (w, ctx) => {
      const shop = await shopWithPlan(w);
      await makeInbound(w, shop);
      // The same service on the connection that counts.
      const counted: InboundService = Object.assign(Object.create(InboundService.prototype), inbounds(w), { prisma: w.prisma });
      const made = await countQueries(ctx, () => counted.create(w.admin, { ...form(shop), executionMode: 'workers' } as never));
      console.log(`     queries of one new inbound order: ${made}`);
      assert.equal(made, 13, 'it was 12');
    }),
  },
];
