/** D-179 (task B9): the finance totals have one number per currency, and one settlement is counted once. */
import assert from 'node:assert/strict';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, ORDER, service, type Detail } from './lira-b2.cases';
import { countQueries, type LiraCase } from './lira-harness';

const net = (s: Detail, currency: string) => s.parts.find((p) => p.currency === currency)!.net;
const issue = (w: LiraWorld, s: Detail) =>
  service(w).issue(w.admin, s.id, s.rate ? { expectedNetSyp: net(s, 'SYP_NEW'), expectedRate: s.rate.newSypPerUsd } : {});
const dashboard = (w: LiraWorld, companyId: string) => service(w).dashboard(w.admin, { companyId });
const positive = (amount: string) => amount.replace(/^-/, '');

/** One issued settlement with 6 SYP orders and 3 dollar orders; one more COD has the old code SYP. */
async function mixed(w: LiraWorld) {
  const { shop } = await createDemoSet(w.prisma, 'mixed');
  return { shop, s: await issue(w, await build(w, shop.id)) };
}
/** A shop with one settlement in this currency alone. */
async function alone(w: LiraWorld, currency: 'USD' | 'SYP_NEW') {
  const shop = await createDemoShop(w.prisma, 'b9');
  await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency, cod: '100', estimateRate: currency === 'USD' ? undefined : '120' });
  return { shop, s: await build(w, shop.id) };
}

export const liraTotalsCases: LiraCase[] = [
  {
    name: 'B9 1, 6, 7: one settlement in both currencies: two amounts, one settlement; a paid currency is not owed any more',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const [lira, dollars] = [net(s, 'SYP_NEW'), net(s, 'USD')];
      const both = await dashboard(w, shop.id);
      const amounts = [...both.emdadOwesClients.byCurrency, ...both.clientsOweEmdad.byCurrency.filter((x) => x.count)];
      assert.deepEqual(amounts.map((x) => [x.currency, x.amount, x.count]).sort(), [['SYP_NEW', positive(lira), 1], ['USD', positive(dollars), 1]].sort());
      assert.deepEqual([both.issued, both.drafts, both.open.length], [1, 0, 1]);
      assert.deepEqual(both.open[0].parts.map((p) => [p.currency, p.paid]), [['SYP_NEW', false], ['USD', false]]);
      if (!lira.startsWith('-') && !dollars.startsWith('-')) {
        assert.equal(both.emdadOwesClients.count, 1, 'one settlement, not two');
        assert.deepEqual(both.emdadOwesClients.byCurrency.map((x) => x.currency), ['SYP_NEW', 'USD'], 'SYP first');
      }

      await service(w).settle(w.admin, s.id, { paymentReference: 'R-1', currency: 'SYP' });
      const half = await dashboard(w, shop.id);
      const left = [...half.emdadOwesClients.byCurrency, ...half.clientsOweEmdad.byCurrency].filter((x) => x.count);
      assert.deepEqual(left.map((x) => [x.currency, x.amount]), [['USD', positive(dollars)]]);
      assert.deepEqual(half.open[0].parts.map((p) => [p.currency, p.paid]), [['SYP_NEW', true], ['USD', false]]);
    }),
  },
  {
    name: 'B9 4: COD per currency; a COD with the old code SYP is an amount of its own',
    run: at('USD', 140, async (w) => {
      const { shop } = await mixed(w);
      const d = await dashboard(w, shop.id);
      const old = await w.prisma.codRecord.findFirstOrThrow({ where: { companyId: shop.id, currency: 'SYP' } });
      assert.deepEqual(d.availableUnsettledCod, { count: 1, byCurrency: [{ currency: 'SYP', amount: old.originalAmount.toFixed(2), count: 1 }] });
      assert.deepEqual(d.codOnOpenSettlements.byCurrency.map((x) => [x.currency, x.count]), [['SYP_NEW', 5], ['USD', 3]]);
      assert.equal(d.codOnOpenSettlements.count, 8);
    }),
  },
  {
    name: 'B9 3: a shop with dollars alone has one amount in every figure and the list totals of before',
    run: at('USD', null, async (w) => {
      const { shop, s } = await alone(w, 'USD');
      const d = await dashboard(w, shop.id);
      for (const f of [d.emdadOwesClients, d.clientsOweEmdad, d.availableUnsettledCod, d.codOnOpenSettlements, d.pendingCod, d.unsettledSubscriptions, d.openAdjustments])
        assert.deepEqual(f.byCurrency.map((x) => x.currency), ['USD']);
      const { totals } = await service(w).list(w.admin, { companyId: shop.id });
      assert.deepEqual([totals.count, totals.codTotal, totals.net], [1, '100.00', s.adminAmount]);
      assert.deepEqual(totals.parts.map((p) => p.currency), ['USD']);
    }),
  },
  {
    name: 'B9: the totals of the list: a part per currency, no single number when there is lira, no cancelled money',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const { totals } = await service(w).list(w.admin, { companyId: shop.id });
      assert.deepEqual([totals.count, totals.codTotal, totals.chargesTotal, totals.adjustmentsTotal, totals.net], [1, null, null, null, null]);
      assert.deepEqual(
        totals.parts.map((p) => [p.currency, p.codTotal, p.chargesTotal, p.adjustmentsTotal, p.net]),
        s.parts.map((p) => [p.currency, p.codTotal, p.chargesTotal, p.adjustmentsTotal, p.adminAmount]),
      );
      const lira = await alone(w, 'SYP_NEW');
      await service(w).cancel(w.admin, lira.s.id, 'test reason');
      const empty = (await service(w).list(w.admin, { companyId: lira.shop.id })).totals;
      assert.deepEqual([empty.count, empty.net, empty.parts.length], [0, '0.00', 1]);
    }),
  },
  {
    name: 'B9 5: the currency filter finds every settlement that has it; one with both is under each',
    run: at('USD', 140, async (w) => {
      const [both, dollars, lira] = [await mixed(w), await alone(w, 'USD'), await alone(w, 'SYP_NEW')];
      const found = async (companyId: string, currency: 'USD' | 'SYP') => {
        const page = await service(w).list(w.admin, { companyId, currency });
        assert.equal(page.total, page.items.length);
        assert.equal(page.totals.count, page.items.length);
        return page.items.length;
      };
      const hits = [];
      for (const { shop } of [both, dollars, lira]) hits.push([await found(shop.id, 'SYP'), await found(shop.id, 'USD')]);
      assert.deepEqual(hits, [[1, 1], [0, 1], [1, 0]]);

      // A removed line does not count, and a draft without lines reads as dollars, as the list shows it.
      for (const l of lira.s.lines) await service(w).removeLine(w.admin, lira.s.id, l.id, 'test reason');
      assert.deepEqual([await found(lira.shop.id, 'SYP'), await found(lira.shop.id, 'USD')], [0, 1]);
    }),
  },
  {
    name: 'B9 speed: the dashboard and the list ask the database as often as before (8 and 9)',
    run: at('USD', 140, async (w, ctx) => {
      const { shop } = await mixed(w);
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const dash = await countQueries(ctx, () => own.dashboard(w.admin, { companyId: shop.id }));
      const list = await countQueries(ctx, () => own.list(w.admin, { companyId: shop.id }));
      console.log(`     queries: dashboard ${dash}, list ${list}`);
      assert.ok(dash > 0 && dash <= DASHBOARD_BEFORE && list > 0 && list <= LIST_BEFORE, `${dash}, ${list}`);
    }),
  },
];
/** Measured on the code before B9. */
const DASHBOARD_BEFORE = 8;
const LIST_BEFORE = 9;
