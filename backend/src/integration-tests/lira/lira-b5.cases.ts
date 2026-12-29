/** D-175 (task B5): each currency of a settlement is paid on its own, and a paid half is as closed as a paid settlement. */
import assert from 'node:assert/strict';

import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { createPlanWithFirstCycle, writePlanRules } from '../../modules/billing/plan/plan-store';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { assertOrderMayBeCancelledForSettlement } from '../../modules/oms/oms-cancellation.settlement';
import { ClientSettlementsController } from '../../modules/settlements/client-settlements.controller';
import { applyOrderEditMoney, orderMoneyState } from '../../modules/settlements/order-edit-money';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { planInput } from '../finance/finance-m8.cases';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, example, ORDER, saved, service, type Detail } from './lira-b2.cases';
import { countQueries, type LiraCase } from './lira-harness';

type Currency = 'SYP' | 'USD';
const part = (s: Detail, currency: Currency) => s.parts.find((p) => p.currency === (currency === 'SYP' ? 'SYP_NEW' : 'USD'))!;
const linesOf = (s: Detail, currency: Currency) => s.lines.filter((l) => !l.removedAt && l.currency === (currency === 'SYP' ? 'SYP_NEW' : 'USD'));
const reference = (s: Detail, currency: Currency) => part(s, currency)?.payment?.reference ?? null;
const actions = (s: Detail) => s.events.map((e) => e.action);
const issue = (w: LiraWorld, s: Detail) => service(w).issue(w.admin, s.id, { expectedNetSyp: part(s, 'SYP').net, expectedRate: s.rate!.newSypPerUsd });
const pay = (w: LiraWorld, id: string, currency?: Currency, paymentReference = currency === 'USD' ? 'R-2' : 'R-1') =>
  service(w).settle(w.admin, id, { paymentReference, currency });
const row = (w: LiraWorld, id: string) => w.prisma.settlement.findUniqueOrThrow({ where: { id } });

/** The mixed shop, issued: 6 SYP orders (5 with COD) and 3 dollar orders. */
async function mixed(w: LiraWorld) {
  const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
  return { shop, orders, s: await issue(w, await build(w, shop.id)) };
}
const cods = async (w: LiraWorld, companyId: string) => {
  const rows = await w.prisma.codRecord.groupBy({ by: ['currency', 'status'], where: { companyId }, _count: true });
  return Object.fromEntries(rows.map((r) => [`${r.currency} ${r.status}`, r._count]));
};

export const liraPayEachCases: LiraCase[] = [
  {
    name: 'B5 1, 2, 11: the SYP is paid with R-1, then the dollars with R-2; each part keeps its own reference and date',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const half = await pay(w, s.id, 'SYP');
      assert.deepEqual([half.status, reference(half, 'SYP'), reference(half, 'USD'), half.paymentReference, half.settledAt], ['issued', 'R-1', null, null, null]);
      assert.deepEqual(half.parts.map((p) => [p.currency, p.net]), s.parts.map((p) => [p.currency, p.net]));
      assert.deepEqual(await cods(w, shop.id), { 'SYP_NEW settled': 5, 'USD available': 3, 'SYP available': 1 });

      const done = await pay(w, s.id, 'USD');
      assert.deepEqual([done.status, reference(done, 'SYP'), reference(done, 'USD'), done.paymentReference], ['settled', 'R-1', 'R-2', 'SYP: R-1 / USD: R-2']);
      assert.deepEqual(part(done, 'SYP').payment, part(half, 'SYP').payment);
      assert.deepEqual(await cods(w, shop.id), { 'SYP_NEW settled': 5, 'USD settled': 3, 'SYP available': 1 });
      const r = await row(w, s.id);
      assert.deepEqual([r.sypPaidBy, r.usdPaidBy, r.settledBy, !!r.settledAt], [w.admin.id, w.admin.id, w.admin.id, true]);
      assert.deepEqual(actions(done).slice(2), ['issued', 'currency_paid', 'currency_paid', 'settled']);
      assert.deepEqual(
        done.events.filter((e) => e.action === 'currency_paid').map((e) => e.details),
        [
          { currency: 'SYP_NEW', paymentReference: 'R-1', net: part(s, 'SYP').net, codSettled: 5 },
          { currency: 'USD', paymentReference: 'R-2', net: part(s, 'USD').net, codSettled: 3 },
        ],
      );
    }),
  },
  {
    name: 'B5 3: the dollars first, then the SYP: the same end',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const half = await pay(w, s.id, 'USD');
      assert.deepEqual([half.status, reference(half, 'SYP'), reference(half, 'USD')], ['issued', null, 'R-2']);
      assert.deepEqual(await cods(w, shop.id), { 'SYP_NEW available': 5, 'USD settled': 3, 'SYP available': 1 });
      // One part is open, so the currency may be left out.
      const done = await pay(w, s.id);
      assert.deepEqual([done.status, done.paymentReference], ['settled', 'SYP: R-1 / USD: R-2']);
    }),
  },
  {
    name: 'B5 4: two parts are open and no currency is named: refused; a currency that is not on it: refused; nothing changes',
    run: at('USD', 140, async (w) => {
      const { s } = await mixed(w);
      const before = await saved(w, s.id);
      await assert.rejects(pay(w, s.id), /Choose which currency was paid/);
      await assert.rejects(pay(w, s.id, 'SYP', '  '), /payment reference/);
      assert.equal(await saved(w, s.id), before);
      const alone = await issue(w, (await example(w)).draft);
      await assert.rejects(pay(w, alone.id, 'USD'), /no open USD/);
      assert.equal((await service(w).get(w.admin, alone.id)).status, 'issued');
    }),
  },
  {
    name: 'B5 4: the SYP is paid twice, also by two people at once: one payment, the other reads "already paid"',
    run: at('USD', 140, async (w) => {
      const { s } = await mixed(w);
      const both = await Promise.allSettled([pay(w, s.id, 'SYP', 'A'), pay(w, s.id, 'SYP', 'B')]);
      const refused = both.flatMap((b) => (b.status === 'rejected' ? [String(b.reason.message)] : []));
      assert.equal(refused.length, 1);
      assert.match(refused[0], /SYP part of this settlement is already paid/);
      const before = await saved(w, s.id);
      await assert.rejects(pay(w, s.id, 'SYP', 'C'), /already paid/);
      assert.equal(await saved(w, s.id), before);
      assert.equal(actions(await service(w).get(w.admin, s.id)).filter((a) => a === 'currency_paid').length, 1);
    }),
  },
  {
    name: 'B5: the SYP and the dollars are paid at the same moment by two people: both count and it is settled once',
    run: at('USD', 140, async (w) => {
      const { s } = await mixed(w);
      await Promise.all([pay(w, s.id, 'SYP'), pay(w, s.id, 'USD')]);
      const done = await service(w).get(w.admin, s.id);
      assert.deepEqual([done.status, done.paymentReference, actions(done).filter((a) => a === 'settled').length], ['settled', 'SYP: R-1 / USD: R-2', 1]);
    }),
  },
  {
    name: 'B5 5: SYP paid: its lines are not edited, removed or added, and the settlement is not cancelled; each refusal says why',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const half = await pay(w, s.id, 'SYP');
      const line = linesOf(half, 'SYP')[0].id;
      const more = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const before = await saved(w, s.id);
      const why = /SYP part of this settlement is paid/;
      const api = service(w);
      await assert.rejects(api.removeLine(w.admin, s.id, line, 'agreed'), why);
      await assert.rejects(api.editAmounts(w.admin, s.id, line, { shippingFee: '300', reason: 'agreed' }), why);
      await assert.rejects(api.editShippingFee(w.admin, s.id, line, { shippingFee: '300', reason: 'agreed' }), why);
      await assert.rejects(api.applySourceChange(w.admin, s.id, line, 'agreed'), why);
      await assert.rejects(api.addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: more.omsOrderId }], 'forgotten'), why);
      await assert.rejects(api.cancel(w.admin, s.id, 'wrong period'), /SYP part of this settlement is paid.*cannot be cancelled/);
      assert.equal(await saved(w, s.id), before);
      // And in the database.
      await assert.rejects(w.prisma.settlementLine.update({ where: { id: line }, data: { net: 1 } }), /paid currency of a settlement cannot change/);
      await assert.rejects(w.prisma.settlement.update({ where: { id: s.id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'x' } }), /cannot be cancelled/);
    }),
  },
  {
    name: 'B5 5: dollars paid: no custom or correction line in dollars goes on it, and the SYP part can still change',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const half = await pay(w, s.id, 'USD');
      const why = /USD part of this settlement is paid/;
      await assert.rejects(service(w).addCustomLine(w.admin, s.id, { description: 'Gift', amount: '5', reason: 'agreed', currency: 'USD' }), why);
      await assert.rejects(service(w).removeLine(w.admin, s.id, linesOf(half, 'USD')[0].id, 'agreed'), why);
      const more = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const added = await service(w).addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: more.omsOrderId }], 'forgotten');
      assert.deepEqual([part(added, 'SYP').lines, part(added, 'USD')], [7, part(half, 'USD')]);
    }),
  },
  {
    name: 'B5 6: SYP paid: a dollar line is edited with a reason and only the dollar total moves; "Check sources" marks nothing',
    run: at('USD', 140, async (w) => {
      const { s } = await mixed(w);
      const half = await pay(w, s.id, 'SYP');
      const line = linesOf(half, 'USD')[0].id;
      await assert.rejects(service(w).editAmounts(w.admin, s.id, line, { shippingFee: '3.50', reason: '' }), /reason/i);
      const edited = await service(w).editAmounts(w.admin, s.id, line, { shippingFee: '3.50', reason: 'agreed' });
      assert.equal((Number(part(edited, 'USD').net) - Number(part(half, 'USD').net)).toFixed(2), '-1.00');
      assert.deepEqual(part(edited, 'SYP'), part(half, 'SYP'));
      const checked = await service(w).refresh(w.admin, s.id);
      assert.deepEqual([checked.lines.filter((l) => l.sourceChangedAt).length, part(checked, 'SYP')], [0, part(half, 'SYP')]);
      assert.equal((await pay(w, s.id, 'USD')).status, 'settled');
    }),
  },
  {
    name: 'B5 7: SYP paid: a changed COD or fee of one of its orders goes to the next settlement in SYP (B7), prepaid too; the edit window says it is paid',
    run: at('USD', 140, async (w) => {
      const { shop, orders, s } = await mixed(w);
      await pay(w, s.id, 'SYP');
      const before = await saved(w, s.id);
      for (const o of [orders[0], orders[9]]) {
        assert.equal((await w.prisma.$transaction((tx) => orderMoneyState(tx, 'oms_order', o.omsOrderId))).state, 'settled');
        const edit = { sourceType: 'oms_order' as const, sourceId: o.omsOrderId, companyId: shop.id, orderNumber: o.orderNumber, reason: 'Edited' };
        const apply = (money: object) => w.prisma.$transaction((tx) => applyOrderEditMoney(tx, w.admin, { ...edit, ...money }));
        assert.equal((await apply({ shippingFee: { before: '2.50', after: '4.00' } })).nextSettlementAmount, '-210.00');
        if (o === orders[0]) assert.equal((await apply({ cod: { before: '3000', after: '3050' } })).nextSettlementAmount, '49.00');
      }
      assert.equal(await saved(w, s.id), before);
    }),
  },
  {
    name: 'B5 7: dollars paid, SYP open: a changed dollar order waits for the next settlement; the paid line does not move',
    run: at('USD', 140, async (w) => {
      const { shop, orders, s } = await mixed(w);
      await pay(w, s.id, 'USD');
      const before = await saved(w, s.id);
      const o = orders[5];
      const result = await w.prisma.$transaction((tx) =>
        applyOrderEditMoney(tx, w.admin, {
          sourceType: 'oms_order', sourceId: o.omsOrderId, companyId: shop.id, orderNumber: o.orderNumber, reason: 'Edited', shippingFee: { before: '2.50', after: '4.00' },
        }),
      );
      assert.deepEqual([result.state, result.nextSettlementAmount], ['settled', '-1.50']);
      assert.equal(await saved(w, s.id), before);
      const next = await build(w, shop.id);
      assert.deepEqual([next.lines.length, next.lines[0].lineType, next.net], [1, 'correction', '-1.50']);
    }),
  },
  {
    name: 'B5 8: SYP paid: cancelling one of its orders is refused as paid; an order of the open dollars reads what to do first',
    run: at('USD', 140, async (w) => {
      const { orders, s } = await mixed(w);
      await pay(w, s.id, 'SYP');
      const cancel = (id: string) => w.prisma.$transaction((tx) => assertOrderMayBeCancelledForSettlement(tx, id));
      for (const o of [orders[0], orders[9]]) await assert.rejects(cancel(o.omsOrderId), /already paid on settlement STL-\d+-\d+, so it cannot be cancelled/);
      await assert.rejects(cancel(orders[5].omsOrderId), /\(issued\)\. Remove its lines/);
    }),
  },
  {
    name: 'B5 8: SYP paid: saving the plan prices changes no fee of a paid order; an open dollar order gets its price',
    run: at('USD', 140, async (w) => {
      const { shop, orders, s } = await mixed(w);
      await pay(w, s.id, 'SYP');
      const [paid, open] = [orders[0].omsOrderId, orders[5].omsOrderId];
      const plan = await w.prisma.$transaction((tx) => createPlanWithFirstCycle(tx, shop.id, planInput()));
      await w.prisma.orderFeeSnapshot.updateMany({ where: { orderId: { in: [paid, open] } }, data: { rule: { missingRule: true }, fulfillmentFee: 0 } });
      await w.prisma.$transaction((tx) => writePlanRules(tx, { id: plan.id, companyId: shop.id }, planInput().rules, null));
      const fee = async (orderId: string) => Number((await w.prisma.orderFeeSnapshot.findFirstOrThrow({ where: { orderId } })).fulfillmentFee);
      assert.equal(await fee(paid), 0);
      assert.ok((await fee(open)) > 0);
    }),
  },
  {
    name: 'B5 9: SYP paid, then the last dollar line is removed: nothing is open, so it becomes Settled by itself',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      let now = await pay(w, s.id, 'SYP');
      const dollars = linesOf(now, 'USD');
      for (const [i, l] of dollars.entries()) {
        assert.equal(now.status, 'issued');
        now = await service(w).removeLine(w.admin, s.id, l.id, 'on the next one');
        assert.equal(now.status, i === dollars.length - 1 ? 'settled' : 'issued');
      }
      assert.deepEqual([now.paymentReference, now.parts.map((p) => p.currency), actions(now).at(-1)], ['R-1', ['SYP_NEW'], 'settled']);
      // Its dollar orders are free again.
      assert.deepEqual((await build(w, shop.id)).parts.map((p) => [p.currency, p.lines]), [['USD', 3]]);
    }),
  },
  {
    name: 'B5 10: a dollar order changed elsewhere: the SYP is paid; the dollars are refused with the line marked',
    run: at('USD', 140, async (w) => {
      const { orders, s } = await mixed(w);
      await w.prisma.codAdjustment.create({ data: { codRecordId: orders[5].codRecordId!, amount: 5, reason: 'Changed elsewhere', createdBy: w.admin.id } });
      assert.equal(reference(await pay(w, s.id, 'SYP'), 'SYP'), 'R-1');
      await assert.rejects(pay(w, s.id, 'USD'), /1 line\(s\) need review/);
      const marked = await service(w).get(w.admin, s.id);
      assert.deepEqual(marked.lines.filter((l) => l.sourceChangedAt).map((l) => l.sourceId), [orders[5].omsOrderId]);
      await service(w).applySourceChange(w.admin, s.id, marked.lines.find((l) => l.sourceChangedAt)!.id, 'agreed');
      assert.equal((await pay(w, s.id, 'USD')).status, 'settled');
    }),
  },
  {
    name: 'B5 11: Emdad owes 2,480 SYP and the shop owes $20.00: two results, each with its direction',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await issue(w, await service(w).addCustomLine(w.admin, draft.id, { description: 'Boxes', amount: '-20', reason: 'agreed', currency: 'USD' }));
      const done = [await pay(w, s.id, 'SYP'), await pay(w, s.id, 'USD')][1];
      assert.deepEqual(done.parts.map((p) => [p.net, p.whoOwes, p.payment?.reference]), [['2480', 'emdad_owes_client', 'R-1'], ['-20.00', 'client_owes_emdad', 'R-2']]);
    }),
  },
  {
    name: 'B5 13: a line of the paid dollars is corrected on the next draft while the SYP is open; a line of the open part is not',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const half = await pay(w, s.id, 'USD');
      const next = await service(w).createDraft(w.admin, { companyId: shop.id });
      const correct = (lineId: string) => service(w).addCorrectionLine(w.admin, next.id, { correctsLineId: lineId, amount: '-3', reason: 'agreed' });
      assert.equal((await correct(linesOf(half, 'USD')[0].id)).net, '-3.00');
      await assert.rejects(correct(linesOf(half, 'SYP')[0].id), /Only a line of a Settled settlement, or of a currency that is already paid/);
      await pay(w, s.id, 'SYP');
      const both = await correct(linesOf(half, 'SYP')[0].id);
      assert.deepEqual([part(both, 'SYP').net, part(both, 'USD').net], ['-3', '-3.00']);
    }),
  },
  {
    name: 'B5 (D-170): paid in SYP as a returned order while the dollars are open, then delivered: only its COD goes on the next settlement',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const o = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const now = new Date();
      const { id } = await w.prisma.settlement.create({ data: { companyId: shop.id, number: `STL-T-${shop.id.slice(0, 8)}`, newSypPerUsd: 140, createdBy: w.admin.id } });
      const line = { settlementId: id, companyId: shop.id, createdBy: w.admin.id };
      await w.prisma.settlementLine.create({
        data: {
          ...line, lineType: 'oms_order', sourceType: 'oms_order', sourceId: o.omsOrderId, currency: 'SYP_NEW', description: 'Returned order',
          shippingFee: 350, fulfillmentFee: 140, net: -490, ruleSnapshot: { eligibility: 'oms_returned' },
        },
      });
      await w.prisma.settlementLine.create({ data: { ...line, lineType: 'custom', description: 'Open dollars', adjustment: 5, net: 5, reason: 'test' } });
      await w.prisma.settlement.update({ where: { id }, data: { status: 'issued', issuedAt: now, rateFixedAt: now } });
      assert.equal((await service(w).leftOut(w.admin, id)).length, 0);
      await w.prisma.settlement.update({ where: { id }, data: { sypPaidAt: now, sypPaidBy: w.admin.id, sypPaymentReference: 'R-1' } });

      const next = await build(w, shop.id);
      assert.deepEqual(next.lines.map((l) => [l.lineType, l.currency, Number(l.codAmount), Number(l.net)]), [['correction', 'SYP_NEW', 3000, 2970]]);
      assert.equal((await pay(w, (await issue(w, next)).id)).status, 'settled');
      assert.equal((await w.prisma.codRecord.findUniqueOrThrow({ where: { id: o.codRecordId! } })).status, 'settled');
    }),
  },
  {
    name: 'B5: the finance dashboard no longer says that paid dollars are owed',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const owed = async () => (await service(w).dashboard(w.admin, { companyId: shop.id })).emdadOwesClients.byCurrency.find((x) => x.currency === 'USD');
      assert.deepEqual(await owed(), { currency: 'USD', amount: part(s, 'USD').net, count: 1 });
      await pay(w, s.id, 'USD');
      assert.equal(await owed(), undefined);
    }),
  },
  {
    name: 'B5: the shop sees a half paid settlement and gets one message for each payment (D-180)',
    run: at('USD', 140, async (w) => {
      const { shop, s } = await mixed(w);
      const client = { id: w.admin.id, companyId: shop.id, companyName: shop.name } as unknown as ClientPrincipal;
      for (const [i, currency] of (['SYP', 'USD'] as const).entries()) {
        await pay(w, s.id, currency);
        const [row] = (await w.app.get(ClientSettlementsController, { strict: false }).list(client)).items;
        assert.deepEqual([row.status, row.parts.map((p) => p.paid)], [i ? 'settled' : 'issued', [true, i === 1]]);
        assert.equal(await w.prisma.notification.count({ where: { companyId: shop.id } }), 2 + i);
      }
    }),
  },
  {
    name: 'B5 speed: paying the SYP half of 100 lines takes no more queries than paying a dollar settlement of 50 lines',
    run: at('USD', 140, async (w, ctx) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const make = async (currencies: Array<'USD' | 'SYP_NEW'>) => {
        const shop = await createDemoShop(w.prisma);
        for (const currency of currencies) {
          const order = { ...ORDER, companyId: shop.id, currency, cod: '10', estimateRate: currency === 'USD' ? undefined : '120' };
          for (let i = 0; i < 2; i += 1) await createDemoOrder(w.prisma, order);
          for (let i = 0; i < 16; i += 1) await Promise.all([1, 2, 3].map(() => createDemoOrder(w.prisma, order)));
        }
        const s = await own.createDraft(w.admin, { companyId: shop.id, build: true });
        await own.issue(w.admin, s.id, s.rate ? { expectedNetSyp: part(s, 'SYP').net, expectedRate: s.rate.newSypPerUsd } : {});
        return s.id;
      };
      const [dollars, both] = [await make(['USD']), await make(['SYP_NEW', 'USD'])];
      const usd = await countQueries(ctx, () => own.settle(w.admin, dollars, { paymentReference: 'R' }));
      const started = Date.now();
      const syp = await countQueries(ctx, () => own.settle(w.admin, both, { paymentReference: 'R', currency: 'SYP' }));
      const ms = Date.now() - started;
      console.log(`     queries: paying 50 dollar lines ${usd}, the SYP half of 100 lines ${syp} (${ms} ms)`);
      assert.ok(usd > 0 && syp <= usd, `${syp} > ${usd}`);
      assert.ok(ms < 3000, `${ms} ms`);
    }),
  },
];
