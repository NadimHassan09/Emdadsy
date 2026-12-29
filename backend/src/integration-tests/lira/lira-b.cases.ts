/** D-171 (task B1): one settlement can hold lira and dollars, and nothing adds the two. */
import assert from 'node:assert/strict';

import type { SettlementLine } from '@prisma/client';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource, settlementItem } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { recomputeSettlementTotals } from '../../modules/settlements/order-edit-money';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { createDemoOrder, createDemoSet, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { countQueries, type LiraCase } from './lira-harness';

const service = (w: LiraWorld) => w.app.get(SettlementsService, { strict: false });
const eligibility = (w: LiraWorld) => w.app.get(EligibilityService, { strict: false });

const FEES = { shippingUsd: '0', packingUsd: '0', codFeePercent: '0' };
/** The text a person or a program reads. A date or an id may hold any digits, so they are taken out. */
export const textOf = (answer: unknown) =>
  JSON.stringify(answer).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z|[0-9a-f]{8}-[0-9a-f-]{27}|(STL|OMS|OUT)-\d{4}-\d+/g, '');
const parts = (s: { parts?: Array<{ currency: string; lines: number; codTotal: string }> }) => (s.parts ?? []).map((p) => [p.currency, p.lines, p.codTotal]);

/** A draft with dollar lines from the builder and lira lines put in by the test, so any lira amount can be tried. */
async function draftWith(w: LiraWorld, dollars: string[], lira: number[]) {
  const shop = await createDemoShop(w.prisma);
  for (const cod of dollars) await createDemoOrder(w.prisma, { ...FEES, companyId: shop.id, currency: 'USD', cod });
  const draft = await service(w).createDraft(w.admin, { companyId: shop.id, build: true });
  const lines: SettlementLine[] = [];
  for (const cod of lira) {
    lines.push(
      await w.prisma.settlementLine.create({
        data: { settlementId: draft.id, companyId: shop.id, lineType: 'custom', description: 'Lira order', reason: 'Put in by the test', currency: 'SYP_NEW', codAmount: cod, net: cod, createdBy: w.admin.id },
      }),
    );
  }
  // Any real edit of the draft counts its totals again.
  const read = await service(w).refresh(w.admin, draft.id);
  return { shop, id: draft.id, lira: lines, read };
}

export const liraPartsCases: LiraCase[] = [
  {
    name: 'B1 1, 3: the mixed shop without a rate: only the 3 dollar orders are settled; 6 lira orders wait for the rate; the old row waits for a super admin',
    run: at('USD', null, async (w) => {
      const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
      const s = await service(w).createDraft(w.admin, { companyId: shop.id, build: true });
      assert.deepEqual([s.lines.length, s.codTotal, parts(s)], [3, '90.00', [['USD', 3, '90.00']]]);
      assert.deepEqual((s as { built?: unknown }).built, { added: 3, skippedWithoutPrice: 0, skippedNoRule: 0, skippedCorrected: 0, skippedNoRate: 6, skippedOldCurrency: 1 });
      const left = await service(w).leftOut(w.admin, s.id);
      const texts = left.map((l) => l.reason.en).sort();
      assert.deepEqual(texts, ['Saved before the change: a super admin must decide', ...Array(6).fill('There is no exchange rate. A super admin sets it on the Carriers page.')]);
      assert.equal(left.find((l) => l.code === 'old_currency')?.sourceId, orders[8].omsOrderId);
      assert.doesNotMatch(textOf(s), /6,?590/);
      // Neither can be put on it by hand.
      for (const [o, why] of [[orders[0], /no exchange rate/], [orders[8], /not eligible/]] as const) {
        await assert.rejects(service(w).addItems(w.admin, s.id, [{ sourceType: 'oms_order', sourceId: o.omsOrderId }]), why);
      }
    }),
  },
  {
    name: 'B1 1, 3: the page of eligible items: every row has its currency, one COD total per currency, the old row is not eligible',
    run: at('USD', 120, async (w) => {
      const { shop, orders } = await createDemoSet(w.prisma, 'mixed');
      const page = await eligibility(w).preview(w.admin, { companyId: shop.id });
      assert.doesNotMatch(textOf(page), /6,?590|456,?590/);
      assert.deepEqual(page.items.map((i) => i.currency).sort(), [...Array(6).fill('SYP_NEW'), 'USD', 'USD', 'USD']);
      assert.deepEqual([page.totals.cod, page.totals.codByCurrency], [null, [{ currency: 'USD', amount: '90.00' }, { currency: 'SYP_NEW', amount: '6500' }]]);
      assert.ok(page.items.every((i) => i.flags.length === 0));
      const old = page.excluded.find((e) => e.sourceId === orders[8].omsOrderId);
      assert.deepEqual([old?.reason, old?.reasonText.en], ['old_currency', 'Saved before the change: a super admin must decide']);
    }),
  },
  {
    name: 'B1 2, 6: 3,000 lira and 45.50 dollars: two totals, lira first; without the lira line it is a dollar settlement again',
    run: at('USD', 120, async (w) => {
      const d = await draftWith(w, ['45.50'], [3000]);
      assert.doesNotMatch(textOf(d.read), /3,?045/);
      assert.deepEqual(parts(d.read), [['SYP_NEW', 1, '3000'], ['USD', 1, '45.50']]);
      const { net, codTotal, chargesTotal, adjustmentsTotal, adminAmount, whoOwes, statement } = d.read;
      assert.deepEqual([net, codTotal, chargesTotal, adjustmentsTotal, adminAmount, whoOwes, statement], Array(7).fill(null));
      assert.deepEqual(d.read.parts.map((p) => [p.statement.summary.net, p.statement.reconciles, p.adminAmount]), [['-3000', true, '-3000'], ['-45.50', true, '-45.50']]);
      const [row] = (await service(w).list(w.admin, { companyId: d.shop.id })).items;
      assert.deepEqual([row.codTotal, row.net, row.lineCount, parts(row)], [null, null, 2, [['SYP_NEW', 1, '3000'], ['USD', 1, '45.50']]]);

      const after = await service(w).removeLine(w.admin, d.id, d.lira[0].id);
      assert.deepEqual([parts(after), after.codTotal, after.net, after.statement?.summary.codCollected], [[['USD', 1, '45.50']], '45.50', '45.50', '45.50']);
      const saved = await w.prisma.settlement.findUniqueOrThrow({ where: { id: d.id } });
      assert.deepEqual([saved.codTotalSyp, saved.chargesTotalSyp, saved.adjustmentsTotalSyp, saved.netSyp].map(Number), [0, 0, 0, 0]);
    }),
  },
  {
    name: 'B1 4: 3,000 and 2,000 lira, 45 and 30 dollars: 5,000 and 75.00',
    run: at('USD', 120, async (w) => {
      const { read } = await draftWith(w, ['45', '30'], [3000, 2000]);
      assert.deepEqual(parts(read), [['SYP_NEW', 2, '5000'], ['USD', 2, '75.00']]);
      assert.doesNotMatch(textOf(read), /5,?075/);
    }),
  },
  {
    name: 'B1 5, 8: a dollar settlement reads as before with one part; paid, the part has the old reference',
    run: at('USD', 120, async (w) => {
      const { id, read } = await draftWith(w, ['45.50', '10'], []);
      assert.deepEqual([read.codTotal, read.chargesTotal, read.adjustmentsTotal, read.net, read.adminAmount, read.whoOwes], ['55.50', '0.00', '0.00', '55.50', '-55.50', 'emdad_owes_client']);
      assert.deepEqual(read.statement, read.parts[0].statement);
      await service(w).issue(w.admin, id);
      const paid = await service(w).settle(w.admin, id, { paymentReference: 'BANK-7' });
      assert.deepEqual([paid.parts.length, paid.parts[0].payment?.reference, paid.parts[0].payment?.paidAt.getTime()], [1, 'BANK-7', paid.settledAt?.getTime()]);
    }),
  },
  {
    name: 'B1 7: the COD fee of a lira order is a whole lira: 1% of 3,050 is 31; its other fees stay in dollars',
    run: at('USD', 120, async (w) => {
      const { omsOrderId } = await createDemoOrder(w.prisma, { currency: 'SYP_NEW', cod: '3050', shippingUsd: '2.50', packingUsd: '1.00', codFeePercent: '1' });
      const { companyId } = await w.prisma.omsOrder.findUniqueOrThrow({ where: { id: omsOrderId } });
      const [eligible] = await eligibility(w).listEligibleItems(companyId);
      const item = settlementItem(eligible, { usd: null, lira: null });
      assert.deepEqual([item.currency, item.codAmount, item.codFee, item.shippingFee, item.fulfillmentFee], ['SYP_NEW', '3050', '31', '2.50', '1.00']);
    }),
  },
  {
    name: 'B1 9: the totals counted by an order edit are the same two totals',
    run: at('USD', 120, async (w) => {
      const { id } = await draftWith(w, ['45.50'], [3000]);
      await w.prisma.$transaction((tx) => recomputeSettlementTotals(tx, id));
      assert.deepEqual(parts(await service(w).get(w.admin, id)), [['SYP_NEW', 1, '3000'], ['USD', 1, '45.50']]);
    }),
  },
  {
    name: 'B1 speed: the eligible list and the settlement page take the same number of queries for 10 and for 100 orders',
    run: at('USD', 120, async (w, ctx) => {
      // Built on the test's own connection: only that one is counted.
      const items = new EligibilityService(w.prisma as never, w.app.get(CompanyAccessService, { strict: false }));
      const settlements = new SettlementsService(w.prisma as never, w.app.get(CompanyAccessService, { strict: false }), new Milestone9EligibilitySource(w.prisma as never, items));
      const counts: number[][] = [];
      for (const n of [10, 100]) {
        const shop = await createDemoShop(w.prisma);
        await createDemoOrder(w.prisma, { ...FEES, companyId: shop.id, currency: 'USD', cod: '10' });
        for (let i = 1; i < n; i += 3) {
          await Promise.all(Array.from({ length: Math.min(3, n - i) }, (_, k) => createDemoOrder(w.prisma, { ...FEES, companyId: shop.id, currency: k ? 'USD' : 'SYP_NEW', cod: '10' })));
        }
        const draft = await service(w).createDraft(w.admin, { companyId: shop.id, build: true });
        counts.push([
          await countQueries(ctx, () => items.preview(w.admin, { companyId: shop.id })),
          await countQueries(ctx, () => settlements.get(w.admin, draft.id)),
          await countQueries(ctx, () => settlements.list(w.admin, { companyId: shop.id })),
        ]);
      }
      assert.ok(counts[0].every((n) => n > 0), `nothing was counted: ${counts[0]}`);
      assert.deepEqual(counts[0], counts[1]);
    }),
  },
];
