/** D-183 (task B13): the carrier cost and the profit of a settlement, in dollars, at the settlement's own rate. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { CompanyAccessService } from '../../common/company-access/company-access.service';
import { activeNewSypPerUsd } from '../../common/money/money-settings';
import { EligibilityService } from '../../modules/finance/eligibility/eligibility.service';
import { Milestone9EligibilitySource } from '../../modules/finance/eligibility/settlement-eligibility.source';
import { FxRatesService } from '../../modules/money/fx-rates.service';
import { SettlementsService } from '../../modules/settlements/settlements.service';
import { refreshCarrierCost } from '../../modules/shipping/carrier-cost.store';
import { createDemoOrder, createDemoShop } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { overHttp } from './lira-b11.cases';
import { signIn } from './lira-b12.cases';
import { build, ORDER, service, type Detail } from './lira-b2.cases';
import { paidAsReturned } from './lira-b7.cases';
import { countQueries, setRate, type LiraCase } from './lira-harness';

type Order = Awaited<ReturnType<typeof createDemoOrder>>;

/** The parcel of an order, with what the carrier asked for it. */
async function parcel(w: LiraWorld, o: Order, cost: string | null, currency: string | null = 'SYP_NEW') {
  const provider = await w.prisma.shippingProvider.findFirstOrThrow();
  return w.prisma.carrierShipment.create({
    data: {
      outboundOrderId: o.outboundOrderId, providerId: provider.id, providerCode: provider.code, status: 'created',
      externalAwb: `AWB-${randomUUID().slice(0, 6)}`, shippingCost: cost, currency,
    } as never,
  });
}
const lira = async (w: LiraWorld, cost: string | null, currency?: string | null) => {
  const shop = await createDemoShop(w.prisma);
  const order = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
  return { shop, order, shipment: await parcel(w, order, cost, currency) };
};
const dollarOrder = (w: LiraWorld, companyId: string, shippingUsd = '2.50') =>
  createDemoOrder(w.prisma, { ...ORDER, companyId, currency: 'USD', cod: '45', shippingUsd, estimateRate: undefined });
/** Cost and profit of the first line of a currency, and whether its row warns about a loss. */
const row = (s: Detail, currency: 'SYP_NEW' | 'USD' = 'SYP_NEW') => {
  const l = s.lines.find((x) => x.currency === currency && !x.removedAt)!;
  const r = s.parts.find((p) => p.currency === currency)!.statement.tables.flatMap((t) => t.rows).find((x) => x.id === l.id) as { margin?: string | null; flags?: string[] };
  assert.equal(r.margin, l.margin);
  return [l.carrierCost, l.margin, r.flags!.includes('negative_margin')];
};
const issue = (w: LiraWorld, s: Detail) => {
  const part = s.parts.find((p) => p.currency === 'SYP_NEW');
  return service(w).issue(w.admin, s.id, part ? { expectedNetSyp: part.net, expectedRate: s.rate!.newSypPerUsd } : {});
};
const setCost = (w: LiraWorld, o: Order, amount: number, currency: 'SYP' | 'USD' = 'SYP') =>
  w.orders.adjustCarrierCost(w.admin, o.omsOrderId, { amount, currency, reason: `invoice of ${amount}.00` });
const marker = (w: LiraWorld, o: Order) => w.prisma.financeMissingValue.findFirst({ where: { entityId: o.omsOrderId, field: 'carrier_cost' }, orderBy: { createdAt: 'desc' } });

export const liraCarrierCostCases: LiraCase[] = [
  {
    name: 'B13 1, 2, 4, 5, 9: 280 SYP at 140 earns $0.50; 490 warns about a loss; the old code SYP is the same lira; no currency is missing',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await lira(w, '280');
      const s = await build(w, shop.id);
      assert.deepEqual(row(s), ['2.00', '0.50', false]);
      await setCost(w, order, 490);
      assert.deepEqual(row(await service(w).refresh(w.admin, s.id)), ['3.50', '-1.00', true]);
      const of = async (cost: string, currency: string | null) => row(await build(w, (await lira(w, cost, currency)).shop.id));
      assert.deepEqual(await of('595', 'SYP'), ['4.25', '-1.75', true]);
      assert.deepEqual(await of('22000', 'SYP'), ['157.14', '-154.64', true]);
      assert.deepEqual(await of('280', null), [null, null, false]);
    }),
  },
  {
    name: 'B13 3: a fee typed as 300 SYP at 150 is $2.00, so a cost of $2.00 leaves nothing; a typed cost is kept',
    run: at('USD', 150, async (w) => {
      const { shop } = await lira(w, '2', 'USD');
      const s = await build(w, shop.id);
      const typed = await service(w).editAmounts(w.admin, s.id, s.lines[0].id, { shippingFee: '300', reason: 'agreed' });
      assert.deepEqual(row(typed), ['2.00', '0.00', false]);
      await service(w).editAmounts(w.admin, s.id, s.lines[0].id, { carrierCost: '1.25', reason: 'invoice' });
      await service(w).setRate(w.admin, s.id, { newSypPerUsd: '160' });
      assert.equal(row(await service(w).get(w.admin, s.id))[0], '1.25');
    }),
  },
  {
    name: 'B13 6: a draft follows its rate, a special one too; after issuing neither the rate nor a new cost changes the profit',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await lira(w, '280');
      const s = await build(w, shop.id);
      await service(w).setRate(w.admin, s.id, { newSypPerUsd: '112' });
      assert.deepEqual(row(await service(w).get(w.admin, s.id)), ['2.50', '0.00', false]);
      await service(w).setRate(w.admin, s.id, { newSypPerUsd: null });
      const issued = await issue(w, await service(w).get(w.admin, s.id));
      assert.deepEqual(row(issued), ['2.00', '0.50', false]);
      await setRate(w.prisma, 150);
      await setCost(w, order, 490);
      assert.deepEqual(row(await service(w).refresh(w.admin, s.id)), ['2.00', '0.50', false]);
    }),
  },
  {
    name: 'B13 7: dollar orders: a dollar cost as before; a lira cost at the rate of the day, fixed when the settlement is issued',
    run: at('USD', 140, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const [a, b] = [await dollarOrder(w, shop.id), await dollarOrder(w, shop.id)];
      await parcel(w, a, '1.30', 'USD');
      await parcel(w, b, '280');
      const s = await build(w, shop.id);
      const of = (d: Detail, o: Order) => { const l = d.lines.find((x) => x.sourceId === o.omsOrderId)!; return [l.carrierCost, l.margin]; };
      assert.deepEqual([of(s, a), of(s, b)], [['1.30', '1.20'], ['2.00', '0.50']]);
      assert.deepEqual([s.rate, s.profit], [null, null]);
      await setRate(w.prisma, 112);
      assert.deepEqual(of(await service(w).refresh(w.admin, s.id), b), ['2.50', '0.00']);
      const issued = await issue(w, s);
      await setRate(w.prisma, 150);
      assert.deepEqual([of(issued, b), of(await service(w).refresh(w.admin, s.id), b)], [['2.50', '0.00'], ['2.50', '0.00']]);
    }),
  },
  {
    name: 'B13 8: no rate: the cost is kept, the profit is not known yet, and Needs attention closes when a rate comes',
    run: at('USD', null, async (w) => {
      const { order, shipment } = await lira(w, '280');
      await w.prisma.$transaction((tx) => refreshCarrierCost(tx, shipment.id));
      assert.deepEqual([(await marker(w, order))?.reason, (await marker(w, order))?.status], ['no_rate', 'open']);
      const cost = async () => {
        const o = (await w.orders.findById(order.omsOrderId, w.admin)) as unknown as { carrierCost: Record<string, unknown>; shippingMargin: { margin: string | null } };
        return [o.carrierCost.originalAmount, o.carrierCost.usd, o.carrierCost.estimated, o.shippingMargin.margin];
      };
      assert.deepEqual(await cost(), ['280.00', null, false, null]);
      await w.app.get(FxRatesService, { strict: false }).saveManual('140', w.admin, { confirmBigChange: true });
      assert.equal(String(await activeNewSypPerUsd(w.prisma)), '140');
      assert.equal((await marker(w, order))?.status, 'resolved');
      assert.deepEqual(await cost(), ['280.00', '2.00', true, '0.50']);
      // With a rate in use a lira cost is never listed.
      const next = await lira(w, '280');
      await w.prisma.$transaction((tx) => refreshCarrierCost(tx, next.shipment.id));
      assert.equal(await marker(w, next.order), null);
      assert.equal((await w.prisma.carrierShipment.findUniqueOrThrow({ where: { id: next.shipment.id } })).costUsd, null, 'an estimate is never saved');
    }),
  },
  {
    name: 'B13: an order paid as returned and delivered later: its carrier cost is not counted a second time',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await paidAsReturned(w);
      await parcel(w, order, '280');
      const s = await build(w, shop.id);
      assert.deepEqual([s.lines.length, s.lines[0].lineType, s.lines[0].carrierCost, s.profit], [1, 'correction', null, null]);
    }),
  },
  {
    name: 'B13: the order page uses the rate its settlement was issued at, no estimate any more',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await lira(w, '280');
      await issue(w, await build(w, shop.id));
      await setRate(w.prisma, 200);
      const o = (await w.orders.findById(order.omsOrderId, w.admin)) as unknown as { carrierCost: Record<string, unknown> };
      assert.deepEqual([o.carrierCost.usd, o.carrierCost.fxRate, o.carrierCost.estimated], ['2.00', '140', false]);
    }),
  },
  {
    name: 'B13 10: SYP and dollar orders in one settlement: one profit of $1.70, and only a super admin reads it',
    run: at('USD', 140, async (w) => {
      const { shop, order } = await lira(w, '280');
      const usd = await dollarOrder(w, shop.id);
      await parcel(w, usd, '1.30', 'USD');
      const withoutCost = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const s = await build(w, shop.id);
      assert.deepEqual(s.profit, { feeUsd: '5.00', costUsd: '3.30', profitUsd: '1.70', ordersWithoutCost: 1 });
      assert.deepEqual((await issue(w, s)).profit?.profitUsd, '1.70');
      assert.ok(withoutCost);

      await setCost(w, order, 490);
      await overHttp(async (base) => {
        const read = async (role: 'wh_manager' | 'finance' | 'super_admin', path: string) => {
          const res = await fetch(base + path, { headers: await signIn(w, base, role) });
          return { status: res.status, text: await res.text() };
        };
        const paths = [`/api/finance/settlements/${s.id}`, `/api/finance/settlements/${s.id}/eligible`, `/api/oms/orders/${order.omsOrderId}`, `/api/oms/orders/${order.omsOrderId}/timeline`];
        const logs = await w.prisma.$queryRaw<Array<{ id: string }>>`SELECT id::text FROM audit_logs WHERE resource_id = ${order.omsOrderId}::uuid AND action = 'finance.carrier_cost.adjusted'`;
        assert.equal(logs.length, 1);
        paths.push(`/api/audit-logs/${logs[0].id}`);
        for (const role of ['wh_manager', 'finance'] as const) {
          for (const path of paths) {
            const { text } = await read(role, path);
            // 280 is also the packing of two SYP orders at 140, on the settlement.
            const cost = !path.includes('/finance/') ? /\b(3\.50(00)?|490(\.00)?|280(\.00)?)\b/ : /"(1\.70|3\.50|490(\.00)?)"|carrierCostLira/;
            const hit = text.match(cost);
            assert.equal(hit && text.slice(Math.max(0, hit.index! - 80), hit.index! + 20), null, `${role} ${path}`);
          }
          const page = JSON.parse((await read(role, paths[0])).text) as { data: Detail };
          assert.equal(page.data.profit, null);
          const dollar = page.data.lines.find((l) => l.currency === 'USD')!;
          assert.deepEqual([dollar.carrierCost, dollar.margin], ['1.30', '1.20'], 'a dollar order as before');
        }
        assert.match((await read('super_admin', paths[2])).text, /"490\.00"/);
      });
    }),
  },
  {
    name: 'B13: the loss warning of a SYP line is only for a super admin, in the page and in the file',
    run: at('USD', 140, async (w) => {
      const s = await build(w, (await lira(w, '490')).shop.id);
      const manager = { ...w.admin, role: 'wh_manager' as const };
      const flags = (d: Detail) => d.parts[0].statement.tables.flatMap((t) => t.rows).flatMap((r) => (r as { flags?: string[] }).flags ?? []);
      assert.deepEqual([flags(await service(w).get(w.admin, s.id)), flags(await service(w).get(manager as never, s.id))], [['negative_margin'], []]);
      const file = async (user: unknown) => { const f = (await service(w).exportOne(user as never, s.id, 'csv')) as { buffer?: Buffer; body?: string }; return String(f.buffer ?? f.body); };
      assert.match(await file(w.admin), /3\.5,-1/);
      assert.doesNotMatch(await file(manager), /3\.5,-1/);
    }),
  },
  {
    name: 'B13 speed: 100 lines with a lira cost: building takes at most one query more, the page takes the same',
    run: at('USD', 140, async (w, ctx) => {
      const access = w.app.get(CompanyAccessService, { strict: false });
      const own = new SettlementsService(w.prisma as never, access, new Milestone9EligibilitySource(w.prisma as never, new EligibilityService(w.prisma as never, access)));
      const counts: number[][] = [];
      for (const cost of ['2', '280']) {
        const shop = await createDemoShop(w.prisma);
        for (let i = 0; i < 34; i += 1) {
          await Promise.all((i ? [1, 2, 3] : [1]).map(async (k) => {
            const o = k === 3 ? await dollarOrder(w, shop.id) : await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
            await parcel(w, o, cost, cost === '2' ? 'USD' : 'SYP_NEW');
          }));
        }
        let id = '';
        const made = await countQueries(ctx, async () => { const s = await own.createDraft(w.admin, { companyId: shop.id, build: true }); id = s.id; assert.equal(s.lines.length, 100); });
        counts.push([made, await countQueries(ctx, () => own.get(w.admin, id)), await countQueries(ctx, () => own.refresh(w.admin, id))]);
      }
      console.log(`     queries (build, page, check): dollar costs ${counts[0]}, lira costs ${counts[1]}`);
      assert.ok(counts[0][0] > 0 && counts[1][0] <= counts[0][0] + 1, JSON.stringify(counts));
      assert.deepEqual(counts[0].slice(1), counts[1].slice(1));
    }),
  },
];
