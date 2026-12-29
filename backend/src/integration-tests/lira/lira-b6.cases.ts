/** D-176 (task B6): an amount typed on a SYP line is whole lira of that settlement alone. It never reaches a dollar field. */
import assert from 'node:assert/strict';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { amounts, build, example, ORDER, saved, service, type Detail } from './lira-b2.cases';
import { setRate, type LiraCase } from './lira-harness';

const WHOLE = /whole number/i;
const reason = 'agreed';
const net = (s: Detail, currency: 'SYP_NEW' | 'USD') => s.parts.find((p) => p.currency === currency)?.net;
const row = (w: LiraWorld, s: Detail, i = 0) => w.prisma.settlementLine.findUniqueOrThrow({ where: { id: s.lines[i].id } });
const usd = async (w: LiraWorld, s: Detail) => {
  const l = await row(w, s);
  return [l.shippingFeeUsd, l.fulfillmentFeeUsd].map((v) => v?.toFixed(2) ?? null);
};
const orderOf = (w: LiraWorld, id: string) => w.prisma.omsOrder.findUniqueOrThrow({ where: { id } });
const type = (w: LiraWorld, s: Detail, dto: object, user: AuthPrincipal = w.admin) => service(w).editAmounts(user, s.id, s.lines[0].id, { reason, ...dto });
const custom = (w: LiraWorld, id: string, amount: string, currency?: 'SYP' | 'USD') =>
  service(w).addCustomLine(w.admin, id, { description: 'Boxes', amount, reason, currency });
const issue = (w: LiraWorld, s: Detail) => service(w).issue(w.admin, s.id, { expectedNetSyp: net(s, 'SYP_NEW')!, expectedRate: s.rate!.newSypPerUsd });
const code = (want: string) => (e: Error & { getResponse?: () => unknown }) => {
  assert.equal((e.getResponse?.() as { code?: string })?.code, want);
  return true;
};

export const liraTypedAmountsCases: LiraCase[] = [
  {
    name: 'B6 1: shipping 350 typed as 300: the line has 300 and no dollar price behind it, and the order still costs $2.50',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const before = await orderOf(w, order.omsOrderId);
      const s = await type(w, draft, { shippingFee: '300' });
      const after = await orderOf(w, order.omsOrderId);
      assert.equal(String(after.shippingFee), '2.5');
      assert.deepEqual([after.updatedAt, after.clientShippingRateBreakdown], [before.updatedAt, before.clientShippingRateBreakdown]);
      assert.deepEqual([amounts(s), net(s, 'SYP_NEW'), await usd(w, s)], [[3000, 30, 300, 140, 2530], '2530', [null, '1.00']]);
      // 300 / 140, for super admins only.
      assert.equal(s.lines[0].feesUsd?.shipping, '2.14');
      // The older way to change only the shipping fee follows the same rule.
      const other = await service(w).editShippingFee(w.admin, draft.id, draft.lines[0].id, { shippingFee: '310', reason });
      assert.deepEqual([amounts(other)[2], await usd(w, other), String((await orderOf(w, order.omsOrderId)).shippingFee)], [310, [null, '1.00'], '2.5']);
      // The order was not changed, so its own history says nothing; the settlement's says the currency.
      const own = await w.prisma.$queryRaw<unknown[]>`SELECT 1 FROM audit_logs WHERE resource_id::text = ${order.omsOrderId} AND action = 'finance.shipping_fee.adjusted'`;
      assert.equal(own.length, 0);
    }),
  },
  {
    name: 'B6 2, 3: the rate goes 140 to 150: the typed 300 stays, packing follows; "Back to the calculated price" gives 380 and $2.50',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await type(w, draft, { shippingFee: '300' });
      await setRate(w.prisma, 150);
      const moved = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([amounts(moved), await usd(w, moved)], [[3000, 30, 300, 150, 2520], [null, '1.00']]);

      await assert.rejects(type(w, moved, { calculated: ['shippingFee'], reason: '' }), /reason/i);
      const back = await type(w, moved, { calculated: ['shippingFee'] });
      assert.deepEqual([amounts(back), await usd(w, back), back.lines[0].shippingFeeEdited], [[3000, 30, 380, 150, 2440], ['2.50', '1.00'], false]);
      await assert.rejects(type(w, back, { calculated: ['shippingFee'] }), /Nothing changed/);
      // It follows the rate again.
      await setRate(w.prisma, 140);
      assert.equal(amounts(await service(w).refresh(w.admin, draft.id))[2], 350);
    }),
  },
  {
    name: 'B6 3: packing and the COD fee go back too, one at a time; the price is the one of the settlement\'s own rate',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const typed = await type(w, draft, { fulfillmentFee: '100', codFee: '5', shippingFee: '300' });
      assert.deepEqual([amounts(typed), await usd(w, typed)], [[3000, 5, 300, 100, 2595], [null, null]]);
      const one = await type(w, typed, { calculated: ['fulfillmentFee'], shippingFee: '320' });
      assert.deepEqual([amounts(one), await usd(w, one), one.lines[0].amountOverrides], [[3000, 5, 320, 140, 2535], [null, '1.00'], { codFee: '5.00' }]);
      await assert.rejects(type(w, one, { calculated: ['codFee'], codFee: '7' }), /not both/);

      const special = await service(w).setRate(w.admin, draft.id, { newSypPerUsd: '160' });
      const fee = await type(w, special, { calculated: ['codFee', 'shippingFee'] });
      assert.deepEqual([amounts(fee), fee.lines[0].amountOverrides, fee.lines[0].shippingFeeEdited], [[3000, 30, 400, 160, 2410], null, false]);
    }),
  },
  {
    name: 'B6 3: issued at 140 and typed there: going back gives the price of the fixed rate, not of today',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await issue(w, await type(w, draft, { shippingFee: '300' }));
      await setRate(w.prisma, 150);
      const back = await type(w, s, { calculated: ['shippingFee'] });
      assert.deepEqual([amounts(back), (await service(w).refresh(w.admin, s.id)).lines[0].sourceChangedAt], [[3000, 30, 350, 140, 2480], null]);
    }),
  },
  {
    name: 'B6 4: 300.5, 0.5 on the COD and a custom line of 12.50 are refused as "whole lira", and nothing is saved',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const before = await saved(w, draft.id);
      for (const dto of [{ shippingFee: '300.5' }, { codAmount: '2500.5' }, { codFee: '0.01' }, { fulfillmentFee: '99.99' }]) {
        await assert.rejects(type(w, draft, dto), code('WHOLE_LIRA'));
      }
      await assert.rejects(service(w).editShippingFee(w.admin, draft.id, draft.lines[0].id, { shippingFee: '300.5', reason }), WHOLE);
      await assert.rejects(custom(w, draft.id, '12.50', 'SYP'), code('WHOLE_LIRA'));
      assert.equal(await saved(w, draft.id), before);
      // 300.00 is a whole number.
      assert.equal(amounts(await type(w, draft, { shippingFee: '300.00' }))[2], 300);
    }),
  },
  {
    name: 'B6 5: a custom line of -500 SYP, with a reason; it is typed again in whole lira',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await assert.rejects(service(w).addCustomLine(w.admin, draft.id, { description: 'Boxes', amount: '-500', reason: '' }), /reason/);
      // One currency on the settlement: nobody has to name it.
      const s = await custom(w, draft.id, '-500');
      const line = s.lines.find((l) => l.lineType === 'custom')!;
      assert.deepEqual([line.currency, Number(line.net), net(s, 'SYP_NEW'), s.parts.length], ['SYP_NEW', -500, '1980', 1]);
      const edit = (adjustment: string) => service(w).editAmounts(w.admin, s.id, line.id, { adjustment, reason });
      await assert.rejects(edit('-400.5'), code('WHOLE_LIRA'));
      assert.equal(net(await edit('-400'), 'SYP_NEW'), '2080');
    }),
  },
  {
    name: 'B6 6: COD typed 2,500 at 150: the COD record and the order have 2,500 lira and the COD fee is 25',
    run: at('USD', 150, async (w) => {
      const { order, draft } = await example(w);
      const s = await type(w, draft, { codAmount: '2500' });
      assert.deepEqual(amounts(s), [2500, 25, 380, 150, 1945]);
      const cod = await w.prisma.codRecord.findUniqueOrThrow({ where: { id: order.codRecordId! }, include: { adjustments: true } });
      const o = await orderOf(w, order.omsOrderId);
      assert.deepEqual([cod.currency, Number(cod.originalAmount) + Number(cod.adjustments[0].amount), cod.adjustments.length], ['SYP_NEW', 2500, 1]);
      assert.deepEqual([o.currency, Number(o.codAmount), String(o.shippingFee)], ['SYP_NEW', 2500, '2.5']);
      assert.deepEqual(amounts(await service(w).refresh(w.admin, s.id)), [2500, 25, 380, 150, 1945]);
    }),
  },
  {
    name: 'B6 7: cancel and build again: the typed 300 is gone and the calculated price is back',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await example(w);
      await type(w, draft, { shippingFee: '300', fulfillmentFee: '0' });
      await service(w).cancel(w.admin, draft.id, 'start again');
      const s = await build(w, shop.id);
      assert.deepEqual([amounts(s), await usd(w, s), s.lines[0].shippingFeeEdited, s.lines[0].amountOverrides], [[3000, 30, 350, 140, 2480], ['2.50', '1.00'], false, null]);
    }),
  },
  {
    name: 'B6 8: a dollar line of a settlement with both: decimals, the order follows and the SYP part does not move',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const s = await build(w, shop.id);
      const line = s.lines.find((l) => l.currency === 'USD')!;
      const edited = await service(w).editAmounts(w.admin, s.id, line.id, { shippingFee: '3.75', reason });
      assert.equal(String((await orderOf(w, line.sourceId!)).shippingFee), '3.75');
      assert.equal((Number(net(edited, 'USD')) - Number(net(s, 'USD'))).toFixed(2), '-1.25');
      assert.equal(net(edited, 'SYP_NEW'), net(s, 'SYP_NEW'));
      await assert.rejects(service(w).editAmounts(w.admin, s.id, line.id, { calculated: ['shippingFee'], reason }), /SYP/);
    }),
  },
  {
    name: 'B6 9: a warehouse manager types a lira amount; the carrier\'s cost of a SYP line, in dollars, is a super admin\'s',
    run: at('USD', 140, async (w) => {
      const { order, draft } = await example(w);
      const manager = { ...w.admin, role: 'wh_manager' } as AuthPrincipal;
      const s = await type(w, draft, { shippingFee: '300' }, manager);
      assert.deepEqual([amounts(s)[2], s.lines[0].feesUsd], [300, undefined]);
      const before = await saved(w, s.id);
      await assert.rejects(type(w, s, { carrierCost: '1.75' }, manager), /super admin/);
      await assert.rejects(type(w, s, { calculated: ['carrierCost'] }, manager), /super admin/);
      assert.equal(await saved(w, s.id), before);
      const cost = await type(w, s, { carrierCost: '1.75' });
      assert.deepEqual([cost.lines[0].carrierCost, amounts(cost), String((await orderOf(w, order.omsOrderId)).shippingFee)], ['1.75', amounts(s), '2.5']);
    }),
  },
  {
    name: 'B6 10: a typed 0 is a gift: it stays 0 when the rate moves and does not become 10',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      await type(w, draft, { shippingFee: '0', fulfillmentFee: '0' });
      await setRate(w.prisma, 150);
      const s = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([amounts(s), await usd(w, s)], [[3000, 30, 0, 0, 2970], [null, null]]);
      assert.deepEqual([s.lines[0].feesUsd?.shipping, s.lines[0].feesUsd?.packing], ['0.00', '0.00']);
    }),
  },
  {
    name: 'B6 11: mixed: a custom line without a currency is refused; -500 SYP moves only the SYP, 12.50 dollars only the dollars',
    run: at('USD', 140, async (w) => {
      const { shop } = await createDemoSet(w.prisma, 'mixed');
      const s = await build(w, shop.id);
      const before = await saved(w, s.id);
      await assert.rejects(custom(w, s.id, '-500'), /Choose SYP or dollars/);
      assert.equal(await saved(w, s.id), before);
      const lira = await custom(w, s.id, '-500', 'SYP');
      assert.deepEqual([Number(net(lira, 'SYP_NEW')), net(lira, 'USD')], [Number(net(s, 'SYP_NEW')) - 500, net(s, 'USD')]);
      const both = await custom(w, s.id, '12.50', 'USD');
      assert.deepEqual([net(both, 'SYP_NEW'), Number(net(both, 'USD'))], [net(lira, 'SYP_NEW'), Number(net(s, 'USD')) + 12.5]);
      // Half paid: the open currency still takes a line, the paid one does not.
      const issued = await issue(w, both);
      await service(w).settle(w.admin, s.id, { paymentReference: 'R-1', currency: 'USD' });
      await assert.rejects(custom(w, s.id, '5', 'USD'), /USD part of this settlement is paid/);
      assert.equal(Number(net(await custom(w, s.id, '100', 'SYP'), 'SYP_NEW')), Number(net(issued, 'SYP_NEW')) + 100);
    }),
  },
  {
    name: 'B6: a SYP custom line on a dollar settlement: a draft takes today\'s rate and follows it; without a rate or once issued it is refused',
    run: at('USD', null, async (w) => {
      const make = async () => {
        const shop = await createDemoShop(w.prisma);
        await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'USD', cod: '45', estimateRate: undefined });
        return build(w, shop.id);
      };
      const [draft, issued] = [await make(), await make()];
      await assert.rejects(custom(w, draft.id, '500', 'SYP'), /There is no exchange rate/);
      await setRate(w.prisma, 140);
      await service(w).issue(w.admin, issued.id);
      await assert.rejects(custom(w, issued.id, '500', 'SYP'), /issued in dollars/);
      const s = await custom(w, draft.id, '500', 'SYP');
      assert.deepEqual([net(s, 'SYP_NEW'), s.rate?.newSypPerUsd, net(s, 'USD')], ['500', '140', net(draft, 'USD')]);
      // No order in SYP is on it, and still its rate follows, or it could never be issued.
      await setRate(w.prisma, 150);
      const moved = await service(w).refresh(w.admin, draft.id);
      assert.deepEqual([moved.rate?.newSypPerUsd, moved.rate?.moved, net(moved, 'SYP_NEW')], ['150', false, '500']);
      assert.equal((await issue(w, moved)).status, 'issued');
    }),
  },
  {
    name: 'B6: the history of a typed amount names its currency, and nothing but the COD and the settlement changes',
    run: at('USD', 140, async (w) => {
      const { draft } = await example(w);
      const s = await type(w, draft, { shippingFee: '300' });
      const last = s.events[s.events.length - 1];
      const details = last.details as Record<string, unknown>;
      assert.deepEqual([last.action, last.reason, details.currency, details.changed], ['amounts_edited', reason, 'SYP_NEW', ['shippingFee']]);
      const audits = await w.prisma.$queryRaw<Array<{ currency: string | null }>>`
        SELECT new_state->>'currency' AS currency FROM audit_logs WHERE resource_id::text = ${s.lines[0].id}`;
      assert.deepEqual(audits, [{ currency: 'SYP_NEW' }]);
    }),
  },
  {
    name: 'B6 speed: one edit on a settlement of 100 lines takes less than 500 ms',
    run: at('USD', 140, async (w) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const shop = await createDemoShop(w.prisma);
      const order = { ...ORDER, companyId: shop.id };
      await createDemoOrder(w.prisma, order);
      for (let i = 0; i < 33; i += 1) await Promise.all([1, 2, 3].map(() => createDemoOrder(w.prisma, order)));
      const s = await own.createDraft(w.admin, { companyId: shop.id, build: true });
      assert.equal(s.lines.length, 100);
      await own.editAmounts(w.admin, s.id, s.lines[1].id, { shippingFee: '300', reason });
      for (const dto of [{ shippingFee: '300' }, { calculated: ['shippingFee' as const] }]) {
        const started = Date.now();
        await own.editAmounts(w.admin, s.id, s.lines[0].id, { ...dto, reason });
        const ms = Date.now() - started;
        console.log(`     one edit of 100 lines: ${ms} ms`);
        assert.ok(ms < 500, `${ms} ms`);
      }
    }),
  },
];
