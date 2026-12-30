/** D-188: a dollar part without money is no part of its own; Emdad reads its fees in dollars where it reads the total. */
import assert from 'node:assert/strict';

import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { ClientSettlementsController } from '../../modules/settlements/client-settlements.controller';
import { createDemoOrder, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, ORDER, service, type Detail } from './lira-b2.cases';
import type { LiraCase } from './lira-harness';

const FREE = { currency: 'USD' as const, shippingUsd: '0', packingUsd: '0', codFeePercent: '0' };
const DOLLARS = { ...ORDER, currency: 'USD' as const, cod: '45.00', estimateRate: undefined };
const row = (w: LiraWorld, id: string) => w.prisma.settlement.findUniqueOrThrow({ where: { id } });
const cod = (w: LiraWorld, id: string) => w.prisma.codRecord.findUniqueOrThrow({ where: { id } });
const lira = (s: Detail) => s.parts.find((p) => p.currency === 'SYP_NEW')!;
const parts = (s: { parts: Array<{ currency: string; lines?: number; net: string }> }) => s.parts.map((p) => [p.currency, p.net]);
const actions = (s: Detail) => s.events.map((e) => e.action);
const issue = (w: LiraWorld, s: Detail) => service(w).issue(w.admin, s.id, { expectedNetSyp: lira(s).net, expectedRate: s.rate!.newSypPerUsd });
const pay = (w: LiraWorld, id: string, paymentReference: string, currency?: 'SYP' | 'USD') => service(w).settle(w.admin, id, { paymentReference, currency });
const asShop = (w: LiraWorld, shop: { id: string; name: string }) => ({ ...w.client, companyId: shop.id, companyName: shop.name }) as ClientPrincipal;

/** One lira order of 3,000, a stock delivery and a subscription from before the switch that cost nothing, and a $20 COD set to 0. */
async function withFree(w: LiraWorld) {
  const shop = await createDemoShop(w.prisma, 'd188');
  await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
  const broken = await createDemoOrder(w.prisma, { ...FREE, companyId: shop.id, cod: '20.00' });
  await w.prisma.codAdjustment.create({ data: { codRecordId: broken.codRecordId!, amount: '-20', reason: 'broken product', createdBy: w.admin.id } });
  return { shop, broken, draft: await build(w, shop.id) };
}

export const liraFreeDollarsCases: LiraCase[] = [
  {
    name: 'D188 1: lira and a free dollar line: one part, the line is still on it, and one payment settles everything',
    run: at('USD', 140, async (w) => {
      const { shop, broken, draft } = await withFree(w);
      assert.deepEqual([parts(draft), lira(draft).lines, draft.lines.length], [[['SYP_NEW', '2480']], 2, 2]);
      // In the database it stays what it is: a dollar line.
      assert.equal((await w.prisma.settlementLine.findFirstOrThrow({ where: { settlementId: draft.id, sourceId: broken.omsOrderId } })).currency, 'USD');

      const issued = await issue(w, draft);
      const done = await pay(w, issued.id, 'R-1');
      assert.deepEqual([done.status, done.paymentReference, actions(done).filter((a) => a === 'currency_paid')], ['settled', 'R-1', []]);
      const r = await row(w, done.id);
      assert.deepEqual([r.sypPaymentReference, r.usdPaymentReference, !!r.usdPaidAt, r.usdPaidBy], ['R-1', 'R-1', true, w.admin.id]);
      const settled = await cod(w, broken.codRecordId!);
      assert.deepEqual([settled.status, settled.settlementId], ['settled', done.id]);

      const told = await w.prisma.notification.findMany({ where: { companyId: shop.id } });
      assert.equal(told.length > 0, true);
      assert.doesNotMatch(JSON.stringify(told.map((n) => [n.title, n.body])), /dollar|\$|دولار/i);
    }),
  },
  {
    name: 'D188 2: the shop reads no dollar in the list or on the settlement',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await withFree(w);
      const { id } = await issue(w, draft);
      const own = w.app.get(ClientSettlementsController, { strict: false });
      const list = (await own.list(asShop(w, shop))).items;
      const one = await own.get(asShop(w, shop), id);
      assert.deepEqual([list.map(parts), parts(one)], [[[['SYP', '2480']]], [['SYP', '2480']]]);
      assert.doesNotMatch(JSON.stringify([list, one]), /USD|\$/);
      assert.deepEqual(one.lines.map((l) => l.currency), ['SYP', 'SYP']);
    }),
  },
  {
    name: 'D188 3: paying "dollars" that hold no money is refused, and the currency filter finds it under SYP only',
    run: at('USD', 140, async (w) => {
      const { shop, draft } = await withFree(w);
      const { id } = await issue(w, draft);
      await assert.rejects(pay(w, id, 'R-2', 'USD'), /no open USD/);
      const found = async (currency: 'SYP' | 'USD') => (await service(w).list(w.admin, { companyId: shop.id, currency })).total;
      assert.deepEqual([await found('SYP'), await found('USD')], [1, 0]);
    }),
  },
  {
    name: 'D188 4: the free line gets a price: on a draft the dollar part comes back; on an issued one the payment waits for a look',
    run: at('USD', 140, async (w) => {
      const { broken, draft } = await withFree(w);
      const free = draft.lines.find((l) => l.sourceId === broken.omsOrderId)!;
      const priced = await service(w).editAmounts(w.admin, draft.id, free.id, { shippingFee: '3.00', reason: 'agreed' });
      assert.deepEqual(parts(priced), [['SYP_NEW', '2480'], ['USD', '-3.00']]);
      const back = await service(w).editAmounts(w.admin, draft.id, free.id, { shippingFee: '0', reason: 'agreed' });
      assert.deepEqual(parts(back), [['SYP_NEW', '2480']]);

      const { id } = await issue(w, back);
      await w.prisma.codAdjustment.create({ data: { codRecordId: broken.codRecordId!, amount: '20', reason: 'not broken', createdBy: w.admin.id } });
      await assert.rejects(pay(w, id, 'R-1'), /need review before settling/);
      assert.equal((await service(w).get(w.admin, id)).status, 'issued');
    }),
  },
  {
    name: 'D188 5: SYP paid, then the last dollar amount becomes 0 or its line goes: the settlement closes and does not hang',
    run: at('USD', 140, async (w) => {
      for (const way of ['edit', 'remove'] as const) {
        const shop = await createDemoShop(w.prisma, 'd188');
        await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
        const prepaid = await createDemoOrder(w.prisma, { ...DOLLARS, cod: null, packingUsd: '0', companyId: shop.id });
        const broken = await createDemoOrder(w.prisma, { ...FREE, companyId: shop.id, cod: '20.00' });
        await w.prisma.codAdjustment.create({ data: { codRecordId: broken.codRecordId!, amount: '-20', reason: 'broken product', createdBy: w.admin.id } });
        const { id } = await issue(w, await build(w, shop.id));
        const half = await pay(w, id, 'R-1', 'SYP');
        assert.deepEqual([half.status, parts(half)], ['issued', [['SYP_NEW', '2480'], ['USD', '-2.50']]]);
        const line = half.lines.find((l) => l.sourceId === prepaid.omsOrderId)!;
        const done = way === 'edit' ? await service(w).editAmounts(w.admin, id, line.id, { shippingFee: '0', reason: 'our mistake' }) : await service(w).removeLine(w.admin, id, line.id, 'our mistake');
        assert.deepEqual([way, done.status, done.paymentReference, parts(done)], [way, 'settled', 'R-1', [['SYP_NEW', '2480']]]);
        assert.equal((await cod(w, broken.codRecordId!)).status, 'settled');
      }
    }),
  },
  {
    name: 'D188 6: Emdad charges in dollars: the same number on the page, in the list and on the dashboard; not for a manager',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma, 'd188');
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, cod: '3145' });
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const s = await build(w, shop.id);
      // Per order: 2.50 + 1.00, and a COD fee of 30 and 31 lira at 140: 0.21 and 0.22.
      assert.equal(lira(s).chargesUsd, '7.43');
      const typed = await service(w).editAmounts(w.admin, s.id, s.lines.find((l) => l.currency === 'SYP_NEW')!.id, { shippingFee: '300', reason: 'agreed' });
      const total = lira(typed).chargesUsd;
      assert.equal(total, '7.07');
      const list = await service(w).list(w.admin, { companyId: shop.id });
      assert.deepEqual(list.totals.parts.map((p) => [p.currency, (p as { chargesUsd?: string }).chargesUsd]), [['SYP_NEW', total], ['USD', undefined]]);
      assert.equal(list.items[0].company.name, shop.name);
      const open = (await service(w).dashboard(w.admin, { companyId: shop.id })).open[0];
      assert.deepEqual([open.company, open.parts.map((p) => [p.currency, p.chargesUsd])], [{ id: shop.id, name: shop.name }, [['SYP_NEW', total], ['USD', undefined]]]);

      const manager = { ...w.admin, role: 'wh_manager' as never };
      const [seen, rows, dash] = [await service(w).get(manager, s.id), await service(w).list(manager, { companyId: shop.id }), await service(w).dashboard(manager, { companyId: shop.id })];
      for (const answer of [seen, rows, dash]) assert.doesNotMatch(JSON.stringify(answer), /chargesUsd|feesUsd/);
    }),
  },
];
