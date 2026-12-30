/** D-184 (task B14): the dashboards, the reports and the assistant's figures: one total per currency, dollars behind SYP for super admins only. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { BUILTIN_REPORTS } from '../../modules/ai-reports/builtin-reports.catalog';
import { REPORTING_ENTITIES } from '../../modules/ai-reports/reporting-query/reporting-schema.allowlist';
import { ReportingQueryService } from '../../modules/ai-reports/reporting-query/reporting-query.service';
import { BillingOnDemandService } from '../../modules/billing/on-demand/billing-on-demand.service';
import { CodRecordsService } from '../../modules/cod/cod-records.service';
import { BusinessDashboardService } from '../../modules/dashboard/business-dashboard.service';
import { DashboardService } from '../../modules/dashboard/dashboard.service';
import { OmsDashboardService } from '../../modules/oms/oms-dashboard.service';
import { OmsReportsRunner } from '../../modules/reports/oms-reports.runner';
import { createDemoOrder, createDemoShop, type DemoOrder } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, ORDER, service } from './lira-b2.cases';
import { countQueries, setOrderCurrency, setRate, type LiraCase } from './lira-harness';

type Order = Awaited<ReturnType<typeof createDemoOrder>>;
const get = <T>(w: LiraWorld, type: new (...a: never[]) => T): T => w.app.get(type as never, { strict: false }) as T;
const DOLLARS: DemoOrder = { ...ORDER, currency: 'USD', cod: '45', estimateRate: undefined };

/** What the carrier asked for the parcel of an order. */
const parcel = async (w: LiraWorld, o: Order, cost: string, currency: string) => {
  const provider = await w.prisma.shippingProvider.findFirstOrThrow({ where: { code: 'SILA_SY' } });
  await w.prisma.carrierShipment.create({
    data: { outboundOrderId: o.outboundOrderId, providerId: provider.id, providerCode: provider.code, status: 'created', externalAwb: `AWB-${randomUUID().slice(0, 6)}`, shippingCost: cost, currency } as never,
  });
};
/** A shop with one order of 3,000 lira and one of $45, both of today. */
async function bothOrders(w: LiraWorld) {
  const shop = await createDemoShop(w.prisma);
  const lira = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
  const dollar = await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
  for (const [o, subtotal] of [[lira, 3000], [dollar, 45]] as const) await w.prisma.omsOrder.update({ where: { id: o.omsOrderId }, data: { subtotal } });
  return { shop, lira, dollar };
}
const byCode = <T extends { currency: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.currency, r])) as Record<string, T>;
const reporting = (w: LiraWorld) => get(w, ReportingQueryService);
const live = (w: LiraWorld, who: AuthPrincipal, companyId: string, spec: { filters?: unknown[] } & Record<string, unknown>) =>
  reporting(w).executeLive(who, { ...spec, filters: [{ field: 'companyId', op: 'eq', value: companyId }, ...(spec.filters ?? [])] }, { allowContact: false });

export const liraDashboardCases: LiraCase[] = [
  {
    name: 'B14 1, 2: today 3,000 lira and $45: two sales figures and two COD figures, equal to the COD page; the week per currency; 3,045 nowhere',
    run: at('USD', 140, async (w, ctx) => {
      const { shop, lira } = await bothOrders(w);
      await w.prisma.codAdjustment.create({ data: { codRecordId: lira.codRecordId!, amount: '-500', reason: 'agreed', createdBy: w.admin.id } as never });
      const oms = await get(w, OmsDashboardService).summary(w.admin, shop.id);
      const sales = byCode(oms.byCurrency);
      assert.deepEqual(Object.keys(sales), ['USD', 'SYP_NEW']);
      assert.deepEqual([sales.USD.todaysRevenue, sales.SYP_NEW.todaysRevenue], ['45.00', '3000']);
      assert.deepEqual([sales.USD.codCollectedAmount, sales.SYP_NEW.codCollectedAmount], ['45.00', '2500']);
      assert.deepEqual([Number(oms.todaysRevenue), oms.codCollectedAmount, oms.codPendingAmount], [45, '45.00', '0.00']);
      const counts = await get(w, CodRecordsService).statusCounts(w.admin, { companyId: shop.id } as never);
      assert.deepEqual(counts.byCurrency.map((c) => c.amount), [sales.USD.codCollectedAmount, sales.SYP_NEW.codCollectedAmount]);
      const today = oms.ordersPerDay.at(-1)!;
      assert.deepEqual([today.count, Number(today.revenue), today.byCurrency.map((c) => [c.currency, Number(c.revenue)])], [2, 45, [['USD', 45], ['SYP_NEW', 3000]]]);
      const home = await get(w, DashboardService).overview(w.admin, { companyId: shop.id } as never) as unknown as { oms: { codCollectedAmount: string; byCurrency: Array<Record<string, string>> } };
      assert.equal(home.oms.codCollectedAmount, '45.00');
      assert.deepEqual(home.oms.byCurrency, [
        { currency: 'USD', codPendingAmount: '0.00', codCollectedAmount: '45.00' },
        { currency: 'SYP_NEW', codPendingAmount: '0', codCollectedAmount: '2500' },
      ]);
      assert.doesNotMatch(JSON.stringify([oms, home]), /3[,.]?045|2[,.]?545/);

      const dollarShop = await createDemoShop(w.prisma);
      await createDemoOrder(w.prisma, { ...DOLLARS, companyId: dollarShop.id });
      for (const read of [
        (id: string) => get(w, OmsDashboardService).summary(w.admin, id),
        (id: string) => get(w, DashboardService).overview(w.admin, { companyId: id } as never),
      ]) {
        const [one, two] = [await countQueries(ctx, () => read(dollarShop.id)), await countQueries(ctx, () => read(shop.id))];
        assert.ok(two - one <= 2, `${one} queries for one currency, ${two} for two`);
      }
    }),
  },
  {
    name: 'B14 3: fees and profit of a settlement with both currencies, in dollars at its own rate, equal to its page; other staff read the dollar orders only',
    run: at('USD', 140, async (w) => {
      const { shop, lira, dollar } = await bothOrders(w);
      await parcel(w, lira, '280', 'SYP_NEW');
      await parcel(w, dollar, '1.30', 'USD');
      const business = async (who = w.admin) => (await get(w, BusinessDashboardService).business(who, { companyId: shop.id } as never));
      const draft = await build(w, shop.id);
      const open = await business();
      // Lira: 0.21 + 2.50 + 1.00; dollars: 0.45 + 2.50 + 1.00.
      assert.deepEqual([(open.money as { notBilled: { fees: string } }).notBilled.fees, (open.money as { profit: { fees: string } }).profit.fees], ['7.66', '0.00']);
      const lines = draft.parts.find((p) => p.currency === 'SYP_NEW')!;
      const issued = await service(w).issue(w.admin, draft.id, { expectedNetSyp: lines.net, expectedRate: draft.rate!.newSypPerUsd });
      await setRate(w.prisma, 70);
      const page = issued.parts.find((p) => p.currency === 'SYP_NEW')!.feesUsd!;
      const profit = ((await business()).money as { profit: Record<string, unknown> }).profit;
      assert.deepEqual(profit, {
        subscription: '0.00', fulfillment: '2.00', shipping: '5.00', codFee: '0.66', fees: '7.66', carrierCost: '3.30', profit: '4.36', linesMissingCarrierCost: 0, dollarOrdersOnly: false,
      });
      assert.equal(profit.codFee, (Number(page.codFee) + 0.45).toFixed(2));
      assert.deepEqual([profit.shipping, profit.carrierCost], [issued.profit!.feeUsd, issued.profit!.costUsd]);

      const theirs = await business(w.manager);
      const m = theirs.money as { profit: Record<string, unknown>; carrierUnpaid: unknown };
      assert.deepEqual([m.profit.fees, m.profit.carrierCost, m.profit.profit, m.profit.dollarOrdersOnly], ['3.95', '1.30', '2.65', true]);
      assert.deepEqual(m.carrierUnpaid, { totals: [{ currency: 'USD', amount: '1.30', count: 1 }], withoutCost: 0, dollarOrdersOnly: true });
      const row = (b: typeof theirs) => b.carriers.rows.find((r) => r.key === 'provider:SILA_SY')!;
      assert.deepEqual([row(theirs).delivered, row(theirs).shippingFee, row(theirs).carrierCost], [2, { average: '2.50', count: 1 }, { averages: [{ currency: 'USD', average: '1.30', count: 1 }], withoutCost: 0 }]);
      assert.deepEqual(row(await business()).carrierCost!.averages.map((a) => [a.currency, a.average]), [['USD', '1.30'], ['SYP_NEW', '280.00']]);
    }),
  },
  {
    name: 'B14: the rate card counts in new lira, and without a rate there is none; only dollar orders: every role reads the profit as before',
    run: at('USD', 138.5, async (w) => {
      const shop = await createDemoShop(w.prisma);
      await parcel(w, await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id }), '1.30', 'USD');
      const s = await build(w, shop.id);
      await service(w).issue(w.admin, s.id, {});
      const money = async (who: AuthPrincipal) => (await get(w, BusinessDashboardService).business(who, { companyId: shop.id } as never)).money as unknown as { exchangeRate: { newSypPerUsd: string } | null; profit: { profit: string; dollarOrdersOnly: boolean } };
      const [mine, theirs] = [await money(w.admin), await money(w.manager)];
      assert.equal(mine.exchangeRate!.newSypPerUsd, '138.5');
      assert.deepEqual([mine.profit, theirs.profit.profit, theirs.profit.dollarOrdersOnly], [theirs.profit, '2.65', false]);
      await setRate(w.prisma, null);
      assert.equal((await money(w.admin)).exchangeRate, null);
    }),
  },
  {
    name: 'B14 4: every built-in report with money has a currency column and a total per currency; the order reports write SYP and never put a dollar fee beside it',
    run: at('USD', 140, async (w) => {
      const { shop, lira } = await bothOrders(w);
      await parcel(w, lira, '280', 'SYP');
      await w.prisma.invoice.create({ data: { companyId: shop.id, periodStart: new Date(), periodEnd: new Date(), issuedAt: new Date(), grandTotal: '10' } as never });
      for (const report of BUILTIN_REPORTS) {
        const entity = REPORTING_ENTITIES[report.querySpec.entity];
        const summed = (report.querySpec.aggregations ?? []).filter((a) => entity.perCurrencyFields?.includes(a.field)).map((a) => a.as);
        const money = (report.querySpec.aggregations ?? []).filter((a) => /amount|total|cost|fee|price|cod/i.test(a.field)).map((a) => a.as);
        assert.deepEqual(summed, money, `${report.key}: a sum of money without a currency`);
        const res = await reporting(w).execute(w.admin, report.querySpec, { companyId: shop.id });
        if (!summed.length) continue;
        assert.equal(res.currencyColumn, 'currency', report.key);
        assert.ok(res.rows.length && res.rows.every((r) => ['USD', 'SYP'].includes(String(r.currency))), `${report.key}: ${JSON.stringify(res.rows)}`);
        assert.doesNotMatch(JSON.stringify([res.rows, res.summaryStats]), /3045|SYP_NEW/, report.key);
      }
      const cod = await reporting(w).execute(w.admin, BUILTIN_REPORTS.find((r) => r.key === 'cod_summary')!.querySpec, { companyId: shop.id });
      assert.deepEqual(cod.rows.map((r) => [r.currency, r.cod_amount]).sort(), [['SYP', 3000], ['USD', 45]]);

      const run = async (id: string) => (await new OmsReportsRunner(w.prisma as never, get(w, CompanyAccessService)).run(w.admin, id, { companyId: shop.id, limit: 50, offset: 0 } as never)).items as Array<Record<string, string>>;
      const rows = (list: Array<Record<string, string>>, ...keys: string[]) => list.map((r) => keys.map((k) => r[k])).sort();
      assert.deepEqual(rows(await run('cod-report'), 'currency', 'codAmount'), [['SYP', '3000'], ['USD', '45']]);
      assert.deepEqual(rows(await run('sales-report'), 'currency', 'total', 'shippingFee'), [['SYP', '3000', ''], ['USD', '45', '2.5']]);
      await w.prisma.outboundOrder.update({ where: { id: lira.outboundOrderId }, data: { status: 'returned', returnedAt: new Date() } });
      assert.deepEqual(rows(await run('returns-report'), 'currency', 'codAmount'), [['SYP', '3000']]);
    }),
  },
  {
    name: 'B14 5: "how much COD is available?": two amounts, each with its currency; SYP and dollars can be asked for by those names',
    run: at('USD', 140, async (w) => {
      const { shop } = await bothOrders(w);
      const cod = await live(w, w.admin, shop.id, { entity: 'cod_records', filters: [{ field: 'status', op: 'eq', value: 'available' }], aggregations: [{ fn: 'sum', field: 'originalAmount', as: 'total' }] });
      assert.deepEqual(cod.rows.map((r) => [r.currency, r.total]).sort(), [['SYP', 3000], ['USD', 45]]);
      for (const entity of ['cod_records', 'oms_orders', 'outbound_orders', 'oms_order_lines']) {
        const list = await live(w, w.admin, shop.id, { entity });
        assert.deepEqual(list.rows.map((r) => r.currency).sort(), ['SYP', 'USD'], entity);
        const only = await live(w, w.admin, shop.id, { entity, filters: [{ field: 'currency', op: 'eq', value: 'SYP' }] });
        assert.deepEqual([only.total, only.rows[0]?.currency], [1, 'SYP'], entity);
      }
      const picked = await live(w, w.admin, shop.id, { entity: 'oms_orders', fields: ['codAmount'], filters: [{ field: 'currency', op: 'in', value: ['usd'] }] });
      assert.deepEqual(picked.rows, [{ codAmount: 45, currency: 'USD' }]);
      const s = await build(w, shop.id);
      const [mine] = (await live(w, w.manager, shop.id, { entity: 'settlements', fields: ['number', 'codTotal', 'codTotalSyp', 'netSyp', 'newSypPerUsd'] })).rows;
      assert.deepEqual(mine, { number: s.number, codTotal: 45, codTotalSyp: 3000, netSyp: 2480, newSypPerUsd: 140 });
      const lines = await live(w, w.manager, shop.id, { entity: 'settlement_lines', aggregations: [{ fn: 'sum', field: 'shippingFee', as: 'fees' }] });
      assert.deepEqual(lines.rows.map((r) => [r.currency, r.fees]).sort(), [['SYP', 350], ['USD', 2.5]]);
    }),
  },
  {
    name: 'D-187: a COD total in the COD Summary and in the assistant counts the corrections, like the COD page; the amount before them is still there',
    run: at('USD', 140, async (w) => {
      const { shop, lira, dollar } = await bothOrders(w);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, cod: '2800' });
      const correct = (codRecordId: string, amount: string) => w.prisma.codAdjustment.create({ data: { codRecordId, amount, reason: 'agreed', createdBy: w.admin.id } as never });
      await correct(lira.codRecordId!, '-700');
      await correct(lira.codRecordId!, '200');
      await correct(dollar.codRecordId!, '-0.35');
      const page = (await get(w, CodRecordsService).statusCounts(w.admin, { companyId: shop.id } as never)).byCurrency.map((c) => Number(c.amount));
      assert.deepEqual(page, [44.65, 5300]);

      const cod = await reporting(w).execute(w.admin, BUILTIN_REPORTS.find((r) => r.key === 'cod_summary')!.querySpec, { companyId: shop.id });
      const summary = byCode(cod.rows as Array<{ currency: string } & Record<string, unknown>>);
      assert.deepEqual([summary.USD.cod_amount, summary.SYP.cod_amount], page);
      assert.deepEqual(cod.summaryStats.filter((s) => /Cod Amount/.test(s.label)).map((s) => s.value).sort(), [...page].sort());

      const ask = (spec: Record<string, unknown>) => live(w, w.admin, shop.id, { entity: 'cod_records', ...spec });
      const total = async (field: string) => byCode((await ask({ aggregations: [{ fn: 'sum', field, as: 'total' }] })).rows as Array<{ currency: string; total: number }>);
      const [now, before] = [await total('codAmount'), await total('originalAmount')];
      assert.deepEqual([now.USD.total, now.SYP.total], page);
      assert.deepEqual([before.USD.total, before.SYP.total], [45, 5800]);

      // The list says the same, and "the largest COD" is found by the amount that is left: 2,800, not 3,000 less 500.
      const list = await ask({ orderBy: [{ field: 'codAmount', dir: 'desc' }] });
      assert.deepEqual(list.rows.map((r) => [r.codAmount, r.currency]), [[2800, 'SYP'], [2500, 'SYP'], [44.65, 'USD']]);
      const largest = await ask({ fields: ['orderNumber'], orderBy: [{ field: 'currency', dir: 'asc' }, { field: 'codAmount', dir: 'desc' }], limit: 2 });
      assert.deepEqual([largest.total, largest.truncated, largest.rows.map((r) => r.orderNumber)], [3, true, list.rows.slice(0, 2).map((r) => r.orderNumber)]);
    }),
  },
  {
    name: 'D-187: a COD total of the assistant that names no status comes per status, so paid or cancelled COD is never read as available',
    run: at('USD', 140, async (w) => {
      const { shop, lira } = await bothOrders(w);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, cod: '2800' });
      await w.prisma.codRecord.update({ where: { id: lira.codRecordId! }, data: { status: 'invalidated' } });
      const sum = (spec: Record<string, unknown> = {}) => live(w, w.admin, shop.id, { entity: 'cod_records', aggregations: [{ fn: 'sum', field: 'codAmount', as: 'total' }], limit: 1, ...spec });
      const rows = async (spec?: Record<string, unknown>) => (await sum(spec)).rows.map((r) => [r.status, r.currency, r.total]).sort();
      const perStatus = [['available', 'SYP', 2800], ['available', 'USD', 45], ['invalidated', 'SYP', 3000]];
      assert.deepEqual(await rows(), perStatus);
      assert.deepEqual(await rows({ groupBy: ['status'], limit: 10 }), perStatus);
      // A question that names the status, by a filter, keeps its shape.
      assert.deepEqual(await rows({ filters: [{ field: 'status', op: 'in', value: ['available'] }], limit: 10 }), [[undefined, 'SYP', 2800], [undefined, 'USD', 45]]);
    }),
  },
  {
    name: 'D-187: an answer of the assistant with old lira says that it is another currency than SYP; one without does not',
    run: at('USD', 140, async (w) => {
      const { shop } = await bothOrders(w);
      const ask = (spec: Record<string, unknown>) => live(w, w.admin, shop.id, { entity: 'cod_records', ...spec });
      const total = { aggregations: [{ fn: 'sum', field: 'codAmount', as: 'total' }] };
      const available = { ...total, filters: [{ field: 'status', op: 'eq', value: 'available' }] };
      const old = /"SYP \(before the change\)" is the old lira/;
      assert.deepEqual([(await ask({})).note, (await ask(available)).note], [undefined, undefined]);
      assert.match((await ask(total)).note ?? '', /available = collected, not paid to the client yet/);
      await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id, currency: 'SYP', cod: '450000', estimateRate: undefined });
      for (const spec of [{}, available, total]) assert.match((await ask(spec)).note ?? '', old);
    }),
  },
  {
    name: 'B14 7: a warehouse manager reads no dollar behind a SYP order in a report or a chat, not by a filter either; a super admin does',
    run: at('USD', 140, async (w) => {
      const { shop, lira, dollar } = await bothOrders(w);
      await parcel(w, lira, '280', 'SYP_NEW');
      await parcel(w, dollar, '1.30', 'USD');
      await build(w, shop.id);
      const ask = (who: AuthPrincipal, entity: string, over: object = {}) => live(w, who, shop.id, { entity, ...over });
      const values = async (who: AuthPrincipal, entity: string, field: string) => Object.fromEntries((await ask(who, entity, { fields: [field, ...(entity === 'carrier_shipments' ? [] : ['currency'])] })).rows.map((r) => [r.currency, r[field]]));
      for (const [entity, field, mine] of [
        ['oms_orders', 'shippingFee', { SYP: 2.5, USD: 2.5 }], ['outbound_orders', 'shippingFee', { SYP: 2.5, USD: 2.5 }],
        ['carrier_shipments', 'shippingCost', { SYP: 280, USD: 1.3 }], ['settlement_lines', 'carrierCost', { SYP: 2, USD: 1.3 }],
      ] as const) {
        assert.deepEqual(await values(w.admin, entity, field), mine, entity);
        assert.deepEqual(await values(w.manager, entity, field), { ...mine, SYP: null }, entity);
      }
      const named = { fields: ['shippingFeeUsd'] };
      assert.deepEqual((await ask(w.admin, 'settlement_lines', named)).rows.map((r) => r.shippingFeeUsd).sort(), [2.5, null]);
      const refusal = /Only a super admin sees/;
      await assert.rejects(ask(w.manager, 'settlement_lines', named), refusal);
      await assert.rejects(reporting(w).execute(w.manager, { entity: 'settlement_lines', aggregations: [{ fn: 'sum', field: 'shippingFeeUsd', as: 'x' }] }), refusal);
      await assert.rejects(ask(w.manager, 'settlement_lines', { fields: ['carrierCost'], filters: [{ field: 'currency', op: 'eq', value: 'SYP' }] }), refusal);
      const above = { filters: [{ field: 'shippingFee', op: 'gt', value: 2 }] };
      assert.deepEqual([(await ask(w.admin, 'oms_orders', above)).total, (await ask(w.manager, 'oms_orders', above)).total], [2, 1]);
      const sum = await ask(w.manager, 'oms_orders', { aggregations: [{ fn: 'avg', field: 'shippingFee', as: 'fee' }] });
      assert.deepEqual([sum.rows, /super admin/.test(sum.note ?? '')], [[{ fee: 2.5 }], true]);
      // The prices of a plan are hidden while new orders are in lira, as on their page.
      await w.prisma.billingPlan.create({ data: { companyId: shop.id, active: true, cycleLengthDays: 30, fixedSubscriptionFee: '10' } });
      const plan = { fields: ['fixedSubscriptionFee'] };
      assert.equal((await ask(w.manager, 'billing_plans', plan)).rows.length, 1);
      await setOrderCurrency(w.prisma, 'SYP_NEW');
      await assert.rejects(ask(w.manager, 'billing_plans', plan), refusal);
      assert.equal((await ask(w.admin, 'billing_plans', plan)).rows.length, 1);
    }),
  },
  {
    name: 'B14: an old invoice preview counts a carrier cost of 385 lira as $2.75, and without a rate as unknown, never $385',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      await parcel(w, await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id }), '385', 'SYP_NEW');
      const day = new Date().toISOString().slice(0, 10);
      const cost = async () => (await get(w, BillingOnDemandService).preview(w.admin, { companyId: shop.id, from: day, to: day, include: { oms: true, shipping: true, inbound: true, outbound: true, storage: false } } as never)).items.map((i) => i.carrierCostUsd);
      assert.deepEqual((await cost()).filter(Boolean).map(Number), [2.75]);
      await setRate(w.prisma, null);
      assert.deepEqual((await cost()).filter(Boolean), []);
    }),
  },
];
