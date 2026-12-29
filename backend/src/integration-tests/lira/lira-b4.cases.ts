/** D-174 (task B4): a special exchange rate for one settlement changes that settlement and nothing else, and nothing overrules it. */
import assert from 'node:assert/strict';

import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { FxRatesService } from '../../modules/money/fx-rates.service';
import { ClientSettlementsController, INTERNAL_EVENT_ACTIONS } from '../../modules/settlements/client-settlements.controller';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at, refusalOf } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { amounts, build, example, ORDER, saved, service, type Detail } from './lira-b2.cases';
import { textOf } from './lira-b.cases';
import { countQueries, setRate, type LiraCase } from './lira-harness';

const part = (s: Detail, currency = 'SYP_NEW') => s.parts.find((p) => p.currency === currency)!;
const seen = (s: Detail) => ({ expectedNetSyp: part(s).net, expectedRate: s.rate!.newSypPerUsd });
const special = (w: LiraWorld, id: string, newSypPerUsd: string | null, confirmBigChange?: boolean) =>
  service(w).setRate(w.admin, id, { newSypPerUsd, confirmBigChange });
const AT_130 = [3000, 30, 330, 130, 2510];
const AT_140 = [3000, 30, 350, 140, 2480];
const AT_150 = [3000, 30, 380, 150, 2440];
const rateEvents = (s: Detail) => s.events.filter((e) => /rate/.test(e.action)).map((e) => [e.action, e.details, e.actorId]);

export const liraSpecialRateCases: LiraCase[] = [
  {
    name: 'B4 1, 2, 16: global 140, special 130: 2,510; the global rate becomes 150 by hand: still 130; the database refuses another rate over it',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await special(w, draft.id, '130');
      assert.deepEqual(amounts(s), AT_130);
      assert.equal(part(s).net, '2510');
      assert.deepEqual(s.rate, { newSypPerUsd: '130', from: 'settlement', fixedAt: null, moved: false, now: '130' });
      assert.deepEqual([s.rateChoice?.special, s.rateChoice?.global], ['130', '140']);
      assert.deepEqual(rateEvents(s), [['special_rate_changed', { from: '140', to: '130', special: true }, w.admin.id]]);
      const { fullName } = await w.prisma.user.findUniqueOrThrow({ where: { id: w.admin.id } });
      assert.deepEqual(s.events.map((e) => e.actorName ?? null), [null, null, fullName]);
      const [audit] = await w.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM audit_logs
        WHERE resource_id = ${s.id}::uuid AND action = 'finance.settlement.special_rate_changed' AND actor_id = ${w.admin.id}::uuid`;
      assert.equal(audit.n, 1);

      await setRate(w.prisma, 150);
      const read = await service(w).get(w.admin, s.id);
      assert.deepEqual([amounts(read), read.rate], [AT_130, s.rate]);
      const before = await saved(w, s.id);
      await service(w).refresh(w.admin, s.id);
      assert.equal(await saved(w, s.id), before);
      await assert.rejects(w.prisma.settlement.update({ where: { id: s.id }, data: { newSypPerUsd: 150 } }), /chk_settlements_own_rate_wins/);
    }),
  },
  {
    name: 'B4 3: no other draft and no global setting moves: this shop and another one are at the global rate',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const other = await example(w);
      const rates = w.app.get(FxRatesService, { strict: false });
      const global = async () => JSON.stringify([await rates.current(), await rates.history()]);
      const before = await global();
      const others = await saved(w, other.draft.id);
      await special(w, draft.id, '130');
      assert.equal(await global(), before);
      assert.equal(await saved(w, other.draft.id), others);
      await setRate(w.prisma, 150);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const sameShop = await build(w, shop.id);
      assert.deepEqual([amounts(sameShop), sameShop.rate?.from], [AT_150, 'global']);
      assert.deepEqual(amounts(await service(w).refresh(w.admin, other.draft.id)), AT_150);
      assert.deepEqual(amounts(await service(w).get(w.admin, draft.id)), AT_130);
    }),
  },
  {
    name: 'B4 2, 3: the global rate is read from an API: the special one stays and another draft follows',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const other = (await example(w)).draft;
      await special(w, draft.id, '130');
      const rates = w.app.get(FxRatesService, { strict: false });
      const was = await w.prisma.moneySettings.findUniqueOrThrow({ where: { id: 'default' } });
      // What the hourly check does with a good answer.
      await rates.locked(async (tx) => {
        const row = await tx.fxRate.create({ data: { source: 'cbs_bulletin', newSypPerUsd: '150', status: 'usable' } });
        await rates.use(tx, row, 'api', null, null);
      });
      try {
        assert.deepEqual([(await rates.current())?.mode, (await rates.current())?.newSypPerUsd], ['api', '150']);
        assert.deepEqual(amounts(await service(w).refresh(w.admin, draft.id)), AT_130);
        assert.deepEqual(amounts(await service(w).refresh(w.admin, other.id)), AT_150);
      } finally {
        await w.prisma.moneySettings.update({ where: { id: 'default' }, data: { rateMode: was.rateMode, activeRateId: was.activeRateId } });
      }
    }),
  },
  {
    name: 'B4 4: back to the global rate: 150 and 2,440, and from then on it follows again',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await special(w, draft.id, '130');
      await setRate(w.prisma, 150);
      const s = await special(w, draft.id, null);
      assert.deepEqual([amounts(s), s.rate?.from, s.rateChoice?.special, s.ownSypPerUsd], [AT_150, 'global', null, null]);
      assert.deepEqual(rateEvents(s).map((e) => e[1]), [{ from: '140', to: '130', special: true }, { from: '130', to: '150', special: false }]);
      await setRate(w.prisma, 140);
      assert.deepEqual(amounts(await service(w).refresh(w.admin, s.id)), AT_140);
    }),
  },
  {
    name: 'B4 4: no global rate: "back to the global rate" is refused, nothing changes',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await special(w, draft.id, '130');
      await setRate(w.prisma, null);
      const before = await saved(w, draft.id);
      await assert.rejects(special(w, draft.id, null), (e: Error & { code?: string }) => e.code === 'NO_USABLE_RATE');
      assert.equal(await saved(w, draft.id), before);
    }),
  },
  {
    name: 'B4: the same choice twice, and "global" on a draft that is on it: no second entry in the history',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      assert.deepEqual(rateEvents(await special(w, draft.id, null)), []);
      await special(w, draft.id, '130');
      assert.equal(rateEvents(await special(w, draft.id, '130.00')).length, 1);
      // The same number as the global one is still a choice: it no longer follows.
      const other = (await example(w)).draft;
      const s = await special(w, other.id, '140');
      assert.deepEqual(rateEvents(s).map((e) => e[1]), [{ from: '140', to: '140', special: true }]);
      await setRate(w.prisma, 150);
      assert.deepEqual(amounts(await service(w).refresh(w.admin, other.id)), AT_140);
    }),
  },
  {
    name: 'B4 5, 6: issued at the special 130 while the global rate is 160, paid 2,510; after issuing the rate is not changed',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await special(w, draft.id, '130');
      await setRate(w.prisma, 160);
      const issued = await service(w).issue(w.admin, s.id, seen(s));
      const row = await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } });
      assert.deepEqual([String(row.newSypPerUsd), String(row.ownSypPerUsd), row.rateSource, issued.rate?.from], ['130', '130', 'settlement', 'settlement']);
      assert.equal(issued.lines[0].feesUsd?.codFee, '0.23');
      const before = await saved(w, s.id);
      for (const next of ['135', null]) {
        await assert.rejects(special(w, s.id, next), /issued settlement cannot change\. Cancel it and build a new one/);
      }
      assert.equal(await saved(w, s.id), before);
      const paid = await service(w).settle(w.admin, s.id, { paymentReference: 'BANK-1' });
      assert.deepEqual([paid.status, amounts(paid)], ['settled', AT_130]);
      await assert.rejects(special(w, s.id, '135'), /can never change/);
    }),
  },
  {
    name: 'B4 7: 13850, 19.99, empty and abc are refused with the message of the Carriers page, and nothing changes',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const before = await saved(w, draft.id);
      for (const typed of ['13850', '19.99', '', 'abc', '١٣٠', '-130', '2000.01']) {
        const refusal = await refusalOf(special(w, draft.id, typed, true));
        assert.deepEqual([refusal.code, /Between 20 and 2,000/.test(refusal.message ?? '')], ['RATE_RANGE', true], typed);
      }
      assert.equal(await saved(w, draft.id), before);
      for (const typed of ['20', '2000']) assert.equal((await special(w, draft.id, typed, true)).rate?.newSypPerUsd, typed);
    }),
  },
  {
    name: 'B4 8: 185 while the global rate is 140 asks once with both numbers; it is saved after a yes; 175 does not ask',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const before = await saved(w, draft.id);
      const asked = await refusalOf(special(w, draft.id, '185'));
      assert.deepEqual([asked.code, asked.fields], ['RATE_BIG_CHANGE', { current: '140', next: '185' }]);
      assert.equal(await saved(w, draft.id), before);
      assert.equal((await special(w, draft.id, '185', true)).rate?.newSypPerUsd, '185');
      // Compared with the global rate, not with the special one before it; going back never asks.
      assert.equal((await special(w, draft.id, '175')).rate?.newSypPerUsd, '175');
      assert.equal((await special(w, draft.id, null)).rate?.newSypPerUsd, '140');
    }),
  },
  {
    name: 'B4 9: a warehouse manager and finance read the rate and the mark; the change is refused',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await special(w, draft.id, '130');
      for (const role of ['wh_manager', 'finance'] as const) {
        const user = { ...w.admin, role };
        const s = await service(w).get(user, draft.id);
        assert.deepEqual([s.rate?.from, s.rateChoice?.global], ['settlement', '140']);
        await assert.rejects(service(w).setRate(user, draft.id, { newSypPerUsd: '135' }), (e: Error & { getStatus?: () => number }) => e.getStatus?.() === 403);
      }
    }),
  },
  {
    name: 'B4 10: no global rate at all: at a special rate the SYP orders can be added and the settlement issued',
    run: at('USD', null, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'example');
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45', estimateRate: undefined });
      const draft = await build(w, shop.id);
      assert.deepEqual([draft.parts.map((p) => p.currency), draft.rate, draft.rateChoice], [['USD'], null, null]);
      const left = async () => (await service(w).leftOut(w.admin, draft.id)).map((i) => i.code);
      assert.deepEqual(await left(), ['no_rate']);
      const chosen = await special(w, draft.id, '130');
      assert.deepEqual([chosen.rate, chosen.rateChoice], [null, { special: '130', global: null }]);
      assert.deepEqual(await left(), []);
      const [item] = await service(w).eligible(w.admin, draft.id);
      const s = await service(w).addItems(w.admin, draft.id, [{ sourceType: item.sourceType, sourceId: item.sourceId }]);
      assert.deepEqual([part(s).net, part(s, 'USD').net], ['2510', '41.05']);
      assert.equal((await service(w).issue(w.admin, s.id, seen(s))).status, 'issued');
    }),
  },
  {
    name: 'B4: a special rate on a draft without SYP orders, then back: the draft is as it was, and keeps no old rate',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const draft = await service(w).createDraft(w.admin, { companyId: shop.id });
      await special(w, draft.id, '130');
      const s = await special(w, draft.id, null);
      const row = await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } });
      assert.deepEqual([row.newSypPerUsd, row.ownSypPerUsd, s.rateChoice], [null, null, null]);
    }),
  },
  {
    name: 'B4 11: both currencies: only the SYP block changes; the dollar block is the same to the cent',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const draft = await build(w, shop.id);
      const s = await special(w, draft.id, '130');
      assert.notEqual(part(s).net, part(draft).net);
      assert.equal(part(s).codTotal, part(draft).codTotal);
      assert.deepEqual(part(s, 'USD'), part(draft, 'USD'));
    }),
  },
  {
    name: 'B4 12: cancelled and built again: the new one starts at the global rate',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      await special(w, draft.id, '130');
      await service(w).cancel(w.admin, draft.id, 'wrong period');
      const next = await build(w, shop.id);
      assert.deepEqual([amounts(next), next.rate?.from, next.ownSypPerUsd], [AT_140, 'global', null]);
    }),
  },
  {
    name: 'B4 13: the shop reads its amounts and nothing of the rate: not in the history, the page, the list or the message',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const s = await special(w, draft.id, '130');
      const issued = await service(w).issue(w.admin, s.id, seen(s));
      for (const e of rateEvents(issued)) assert.ok(INTERNAL_EVENT_ACTIONS.has(String(e[0])), String(e[0]));
      const portal = w.app.get(ClientSettlementsController, { strict: false });
      const client = { id: w.admin.id, companyId: shop.id, companyName: shop.name } as unknown as ClientPrincipal;
      const own = await portal.get(client, s.id);
      const told = await w.prisma.notification.findMany({ where: { companyId: shop.id }, select: { title: true, body: true } });
      assert.doesNotMatch(textOf([await portal.list(client), own, told]), /rate|usd|special|\$/i);
      // The number 130 is on the page only as the packing fee of this order ($1 at 130).
      const { fees } = own.parts[0].statement;
      assert.equal(fees.fulfillment, '130');
      assert.doesNotMatch(textOf([told, own.events, own.parts.map(({ statement: _, ...part }) => part)]), /130/);

      // A dollar settlement the shop does open, that once had a special rate.
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45', estimateRate: undefined });
      const dollars = await build(w, shop.id);
      await special(w, dollars.id, '131');
      await service(w).issue(w.admin, dollars.id);
      const page = [await portal.get(client, dollars.id), (await portal.list(client)).items.filter((i) => i.id === dollars.id), await w.prisma.notification.findMany({ where: { companyId: shop.id, referenceId: dollars.id } })];
      assert.doesNotMatch(textOf(page), /rate|131|syp|special/i);
    }),
  },
  {
    name: 'B4 14: the order keeps its estimate and its dollar price',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const read = async () => JSON.stringify(await w.prisma.omsOrder.findUniqueOrThrow({ where: { id: order.omsOrderId } }));
      const before = await read();
      await special(w, draft.id, '130');
      assert.equal(await read(), before);
      const [line] = await w.prisma.settlementLine.findMany({ where: { settlementId: draft.id } });
      assert.deepEqual([String(line.shippingFeeUsd), String(line.fulfillmentFeeUsd)], ['2.5', '1']);
    }),
  },
  {
    name: 'B4 15: the Issue window is open at 140 and a super admin saves 130: not issued, and the new amount is known',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await special(w, draft.id, '130');
      await assert.rejects(service(w).issue(w.admin, draft.id, seen(draft)), (e: Error & { code?: string; details?: unknown }) => {
        assert.deepEqual([e.code, e.details], ['SETTLEMENT_RATE_CHANGED', { newSypPerUsd: '130', netSyp: '2510' }]);
        return true;
      });
      assert.equal((await service(w).get(w.admin, draft.id)).status, 'draft');
    }),
  },
  {
    name: 'B4: an order that joins later comes in at the special rate',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      await special(w, draft.id, '130');
      await setRate(w.prisma, 150);
      const more = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const s = await service(w).addItems(w.admin, draft.id, [{ sourceType: 'oms_order', sourceId: more.omsOrderId }]);
      assert.deepEqual([part(s).lines, part(s).net, s.rate?.newSypPerUsd], [2, '5020', '130']);
    }),
  },
  {
    name: 'B4 speed: a special rate on 100 lines is saved in under 1 second',
    run: at('USD', 140, async (w, ctx) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const shop = await createDemoShop(w.prisma);
      const order = { ...ORDER, companyId: shop.id, cod: '10' };
      await createDemoOrder(w.prisma, order);
      for (let i = 0; i < 33; i += 1) await Promise.all([1, 2, 3].map(() => createDemoOrder(w.prisma, order)));
      const s = await own.createDraft(w.admin, { companyId: shop.id, build: true });
      let took = 0;
      const queries = await countQueries(ctx, async () => {
        const started = Date.now();
        await own.setRate(w.admin, s.id, { newSypPerUsd: '130' });
        took = Date.now() - started;
      });
      console.log(`     100 lines at a special rate: ${took} ms, ${queries} queries`);
      assert.ok(took < 1000, `${took} ms`);
    }),
  },
];
