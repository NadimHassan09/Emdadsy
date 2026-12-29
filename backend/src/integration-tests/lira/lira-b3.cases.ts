/** D-173 (task B3): issuing fixes the exchange rate, nobody issues an amount they did not see, and paying never needs a rate. */
import assert from 'node:assert/strict';

import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { ClientSettlementsController } from '../../modules/settlements/client-settlements.controller';
import { applyOrderEditMoney } from '../../modules/settlements/order-edit-money';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { amounts, build, example, ORDER, saved, service, type Detail } from './lira-b2.cases';
import { countQueries, setRate, type LiraCase } from './lira-harness';

const lira = (s: Detail) => s.parts.find((p) => p.currency === 'SYP_NEW')!;
/** What the Issue window sends: the rate and the SYP total the person reads. */
const seen = (s: Detail) => ({ expectedNetSyp: lira(s).net, expectedRate: s.rate!.newSypPerUsd });
const issue = (w: LiraWorld, s: Detail) => service(w).issue(w.admin, s.id, seen(s));
const pay = (w: LiraWorld, id: string) => service(w).settle(w.admin, id, { paymentReference: 'BANK-1' });
const messages = (w: LiraWorld, companyId: string) => w.prisma.notification.count({ where: { companyId, referenceType: 'settlement' } });
const codOf = (w: LiraWorld, id: string) => w.prisma.codRecord.findUniqueOrThrow({ where: { id } });
/** The COD of an order changed on another page, so the settlement does not know yet. */
const changeCod = (w: LiraWorld, codRecordId: string, amount: number) =>
  w.prisma.codAdjustment.create({ data: { codRecordId, amount, reason: 'Changed elsewhere', createdBy: w.admin.id } });

export const liraIssueCases: LiraCase[] = [
  {
    name: 'B3 1, 4, 12: made at 120, drafted at 135, issued at 140, paid at 150: shipping 350, paid 2,480',
    run: at('USD', 135, async (w) => {
      const { order, draft } = await example(w);
      await setRate(w.prisma, 140);
      const s = await issue(w, await service(w).refresh(w.admin, draft.id));
      assert.deepEqual([s.status, amounts(s)], ['issued', [3000, 30, 350, 140, 2480]]);
      const row = await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } });
      assert.deepEqual([String(row.newSypPerUsd), row.rateSource, !!row.rateFixedAt], ['140', 'manual', true]);

      await setRate(w.prisma, 150);
      const later = await service(w).refresh(w.admin, s.id);
      assert.deepEqual([amounts(later), later.lines[0].sourceChangedAt, later.lines[0].feesUsd?.codFee], [[3000, 30, 350, 140, 2480], null, '0.21']);
      assert.deepEqual([later.rate?.newSypPerUsd, later.rate?.moved, !!later.rate?.fixedAt], ['140', false, true]);

      const paid = await pay(w, s.id);
      assert.deepEqual([paid.status, amounts(paid), lira(paid).net, lira(paid).payment?.reference], ['settled', [3000, 30, 350, 140, 2480], '2480', 'BANK-1']);
      const cod = await codOf(w, order.codRecordId!);
      assert.deepEqual([cod.status, cod.settlementId], ['settled', s.id]);
      const after = await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } });
      assert.deepEqual([after.paymentReference, after.sypPaymentReference, after.sypPaidBy, after.usdPaidAt], ['BANK-1', 'BANK-1', w.admin.id, null]);
    }),
  },
  {
    name: 'B3 2: the same order issued at 150 pays 2,440',
    run: at('USD', 150, async (w) => {
      const { draft } = await example(w);
      assert.deepEqual(amounts(await issue(w, draft)), [3000, 30, 380, 150, 2440]);
    }),
  },
  {
    name: 'B3 3: the window says 2,480 and the rate becomes 150: not issued, nothing is saved, and the new amount is known',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const before = await saved(w, draft.id);
      await setRate(w.prisma, 150);
      await assert.rejects(issue(w, draft), (e: Error & { code?: string; details?: unknown }) => {
        assert.deepEqual([e.code, e.details], ['SETTLEMENT_RATE_CHANGED', { newSypPerUsd: '150', netSyp: '2440' }]);
        return true;
      });
      assert.equal(await saved(w, draft.id), before);
      const again = await issue(w, await service(w).refresh(w.admin, draft.id));
      assert.deepEqual([again.status, lira(again).net], ['issued', '2440']);
    }),
  },
  {
    name: 'B3: the rate is the same but a COD changed: not issued either; without the two seen values: refused in words',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      await assert.rejects(service(w).issue(w.admin, draft.id), /Open the Issue window/);
      await assert.rejects(service(w).issue(w.admin, draft.id, { expectedRate: '140' }), /Open the Issue window/);
      await changeCod(w, order.codRecordId!, 50);
      await assert.rejects(issue(w, draft), (e: Error & { code?: string }) => e.code === 'SETTLEMENT_RATE_CHANGED');
      assert.equal((await service(w).get(w.admin, draft.id)).status, 'draft');
    }),
  },
  {
    name: 'B3 5: issued, then there is no rate at all: checked and paid as before',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await issue(w, draft);
      await setRate(w.prisma, null);
      assert.equal((await service(w).refresh(w.admin, s.id)).lines[0].sourceChangedAt, null);
      assert.deepEqual([(await pay(w, s.id)).status, amounts(await service(w).get(w.admin, s.id))], ['settled', [3000, 30, 350, 140, 2480]]);
    }),
  },
  {
    name: 'B3 6: no rate: a draft is not issued and stays a draft',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await setRate(w.prisma, null);
      await assert.rejects(issue(w, draft), (e: Error & { code?: string }) => e.code === 'NO_USABLE_RATE');
      const s = await service(w).get(w.admin, draft.id);
      assert.deepEqual([s.status, amounts(s)], ['draft', [3000, 30, 350, 140, 2480]]);
    }),
  },
  {
    name: 'B3 7: issued, then its COD changes elsewhere: paying is refused and the line is marked at once; after a yes it is paid',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const s = await issue(w, draft);
      await setRate(w.prisma, 150);
      await changeCod(w, order.codRecordId!, 100);
      await assert.rejects(pay(w, s.id), /1 line\(s\) need review.*"Apply source change" on the marked line/);
      const marked = await service(w).get(w.admin, s.id);
      assert.deepEqual([marked.status, !!marked.lines[0].sourceChangedAt, amounts(marked)], ['issued', true, [3000, 30, 350, 140, 2480]]);
      assert.equal((await codOf(w, order.codRecordId!)).status, 'available');
      // The new COD comes in; the fees stay at the fixed rate.
      const applied = await service(w).applySourceChange(w.admin, s.id, marked.lines[0].id, 'COD agreed');
      assert.deepEqual(amounts(applied), [3100, 31, 350, 140, 2579]);
      assert.equal((await pay(w, s.id)).status, 'settled');
    }),
  },
  {
    name: 'B3 7: the same in dollars: the mark stays after the refusal, on a draft too',
    run: at('USD', null, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const order = { ...ORDER, companyId: shop.id, currency: 'USD' as const, cod: '45', estimateRate: undefined };
      const first = await createDemoOrder(w.prisma, order);
      const s = await build(w, shop.id);
      await service(w).issue(w.admin, s.id);
      await changeCod(w, first.codRecordId!, 5);
      await assert.rejects(pay(w, s.id), /need review/);
      assert.ok((await service(w).get(w.admin, s.id)).lines[0].sourceChangedAt);

      const second = await createDemoOrder(w.prisma, order);
      const draft = await build(w, shop.id);
      await w.prisma.codRecord.update({ where: { id: second.codRecordId! }, data: { status: 'invalidated' } });
      await assert.rejects(service(w).issue(w.admin, draft.id), /need review/);
      const after = await service(w).get(w.admin, draft.id);
      assert.deepEqual([after.status, !!after.lines[0].sourceChangedAt], ['draft', true]);
    }),
  },
  {
    name: 'B3 8: cancel an issued one and build again at 150: 2,440; the cancelled one is 0 and lists its removed line',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const s = await issue(w, draft);
      await setRate(w.prisma, 150);
      const gone = await service(w).cancel(w.admin, s.id, 'wrong period');
      assert.deepEqual([gone.status, gone.parts, gone.lines.length, !!gone.lines[0].removedAt], ['cancelled', [], 1, true]);
      const next = await build(w, shop.id);
      assert.deepEqual([next.id === s.id, amounts(next)], [false, [3000, 30, 380, 150, 2440]]);
    }),
  },
  {
    name: 'B3 9: two people press Issue, then two press Pay: each happens once and the other reads why',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const once = async (both: Promise<Detail>[], why: RegExp) => {
        const done = await Promise.allSettled(both);
        const refused = done.flatMap((d) => (d.status === 'rejected' ? [String(d.reason.message)] : []));
        assert.equal(refused.length, 1);
        assert.match(refused[0], why);
      };
      await once([issue(w, draft), issue(w, draft)], /Only a Draft/);
      await once([pay(w, draft.id), pay(w, draft.id)], /Settled and can never change/);
      const s = await service(w).get(w.admin, draft.id);
      assert.deepEqual(s.events.map((e) => e.action), ['created', 'lines_added', 'issued', 'settled']);
    }),
  },
  {
    name: 'B3 10: the rate of an issued settlement cannot change in the database either',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await issue(w, draft);
      await assert.rejects(w.prisma.settlement.update({ where: { id: s.id }, data: { newSypPerUsd: 150 } }), /exchange rate of an issued settlement cannot change/);
    }),
  },
  {
    name: 'B3 11: dollars alone, without any rate: issued and paid as today, one message each',
    run: at('USD', null, async (w) => {
      const shop = await createDemoShop(w.prisma);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45', estimateRate: undefined });
      const draft = await build(w, shop.id);
      const s = await service(w).issue(w.admin, draft.id);
      assert.deepEqual([s.status, s.rate, s.net], ['issued', null, '41.05']);
      assert.equal(await messages(w, shop.id), 1);
      const paid = await pay(w, s.id);
      const row = await w.prisma.settlement.findUniqueOrThrow({ where: { id: s.id } });
      assert.deepEqual([paid.status, paid.paymentReference, row.rateFixedAt, row.newSypPerUsd, row.usdPaymentReference, row.sypPaidAt], ['settled', 'BANK-1', null, null, 'BANK-1', null]);
      assert.equal(await messages(w, shop.id), 2);
    }),
  },
  {
    name: 'B3 13: both currencies, the rate moves while the window is open: not issued; the SYP moves and the dollars do not',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const draft = await build(w, shop.id);
      const usd = (s: Detail) => s.parts.find((p) => p.currency === 'USD')!.net;
      await setRate(w.prisma, 150);
      await assert.rejects(issue(w, draft), (e: Error & { code?: string }) => e.code === 'SETTLEMENT_RATE_CHANGED');
      const fresh = await service(w).refresh(w.admin, draft.id);
      assert.notEqual(lira(fresh).net, lira(draft).net);
      assert.equal(usd(fresh), usd(draft));
      const s = await issue(w, fresh);
      assert.deepEqual([s.status, lira(s).net, usd(s)], ['issued', lira(fresh).net, usd(draft)]);
    }),
  },
  {
    name: 'B3 14: an issued SYP settlement takes one more SYP order, with a reason, at its own fixed rate',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      const s = await issue(w, draft);
      await setRate(w.prisma, 150);
      const more = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const added = await service(w).addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: more.omsOrderId }], 'forgotten');
      assert.deepEqual([lira(added).lines, lira(added).net, added.rate?.newSypPerUsd], [2, '4960', '140']);
    }),
  },
  {
    name: 'B3: the money of a paid SYP order is corrected in SYP on the next settlement (B7): 50 SYP is never $50',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      const s = await issue(w, draft);
      const edit = { sourceType: 'oms_order' as const, sourceId: order.omsOrderId, companyId: shop.id, orderNumber: order.orderNumber, reason: 'Edited by the test' };
      const apply = (money: object) => w.prisma.$transaction((tx) => applyOrderEditMoney(tx, w.admin, { ...edit, ...money }));
      // Issued and not paid: the line follows, at the fixed rate.
      await setRate(w.prisma, 150);
      await apply({ shippingFee: { before: '2.50', after: '4.00' } });
      assert.deepEqual(amounts(await service(w).get(w.admin, s.id)), [3000, 30, 560, 140, 2270]);
      await w.prisma.omsOrder.update({ where: { id: order.omsOrderId }, data: { shippingFee: '4.00' } });
      const paid = await pay(w, s.id);

      const before = await saved(w, paid.id);
      // +50, and 1% of 3,050 is 31 whole SYP instead of 30; then 700 instead of 560.
      assert.equal((await apply({ cod: { before: '3000', after: '3050' } })).nextSettlementAmount, '49.00');
      assert.equal((await apply({ shippingFee: { before: '4.00', after: '5.00' } })).nextSettlementAmount, '-140.00');
      const stored = await w.prisma.orderEditCorrection.findMany({ where: { sourceId: order.omsOrderId } });
      assert.deepEqual(stored.map((c) => c.currency), ['SYP_NEW', 'SYP_NEW', 'SYP_NEW']);
      assert.equal(await saved(w, paid.id), before);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const next = await build(w, shop.id);
      const typed = await service(w).addCorrectionLine(w.admin, next.id, { correctsLineId: paid.lines[0].id, amount: '300', reason: 'agreed' });
      assert.deepEqual([typed.parts.length, Number(lira(typed).net) - Number(lira(next).net)], [1, 300]);
    }),
  },
  {
    name: 'B3: the shop reads its SYP settlement as SYP and its dollar settlement as dollars, each with its messages (D-180)',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45', estimateRate: undefined });
      const dollars = await build(w, shop.id);
      await service(w).issue(w.admin, dollars.id);
      const s = await issue(w, draft);
      await pay(w, s.id);
      const portal = w.app.get(ClientSettlementsController, { strict: false });
      const client = { id: w.admin.id, companyId: shop.id, companyName: shop.name } as unknown as ClientPrincipal;
      assert.deepEqual((await portal.list(client)).items.map((i) => [i.id, i.parts.map((p) => p.currency)]), [[s.id, ['SYP']], [dollars.id, ['USD']]]);
      assert.equal((await portal.get(client, s.id)).net, null);
      assert.equal(await messages(w, shop.id), 3);
    }),
  },
  {
    name: 'B3: issued with both currencies, then its SYP orders are removed: the dollars are paid, and the message says that the settlement is settled, in dollars',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      let s = await issue(w, await build(w, shop.id));
      for (const l of s.lines.filter((x) => x.currency === 'SYP_NEW')) s = await service(w).removeLine(w.admin, s.id, l.id, 'agreed with the shop');
      const paid = await pay(w, s.id);
      assert.deepEqual([paid.status, paid.parts.map((p) => [p.currency, p.payment?.reference])], ['settled', [['USD', 'BANK-1']]]);
      assert.equal(await messages(w, shop.id), 2);
      const last = await w.prisma.notification.findFirstOrThrow({ where: { companyId: shop.id, title: { endsWith: 'settled' } } });
      assert.match(last.body, /is settled \(payment reference BANK-1\): .*\$/);
      assert.doesNotMatch(last.body, /SYP/);
    }),
  },
  {
    name: 'B3 speed: issuing 100 lira lines takes one query more than 100 dollar lines (it reads the rate), and under 3 seconds',
    run: at('USD', 140, async (w, ctx) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const counts: Record<string, number> = {};
      for (const currency of ['USD', 'SYP_NEW'] as const) {
        const shop = await createDemoShop(w.prisma);
        const order = { ...ORDER, companyId: shop.id, currency, cod: '10', estimateRate: currency === 'USD' ? undefined : '120' };
        await createDemoOrder(w.prisma, order);
        for (let i = 0; i < 33; i += 1) await Promise.all([1, 2, 3].map(() => createDemoOrder(w.prisma, order)));
        const s = await own.createDraft(w.admin, { companyId: shop.id, build: true });
        const started = Date.now();
        counts[currency] = await countQueries(ctx, () => own.issue(w.admin, s.id, currency === 'USD' ? {} : seen(s)));
        assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
      }
      console.log(`     queries: issuing 100 dollar lines ${counts.USD}, 100 lira lines ${counts.SYP_NEW}`);
      // Since D-180 both send the shop a message; the one more is the exchange rate, whatever the number of lines.
      assert.ok(counts.USD > 0 && counts.SYP_NEW <= counts.USD + 1, JSON.stringify(counts));
    }),
  },
];
