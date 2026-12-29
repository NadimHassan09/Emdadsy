/** D-182 (task B12): on a SYP order only a super admin reads dollars; the server takes them out of every answer to other staff. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { UserRole } from '@prisma/client';
import { hash } from 'bcrypt';
import { lastValueFrom, of } from 'rxjs';

import { MoneyFieldsInterceptor } from '../../common/interceptors/money-fields.interceptor';
import { DOLLAR_FIELDS } from '../../common/money/hide-dollars';
import { BillingPlansService } from '../../modules/billing/billing-plans.service';
import { createDemoOrder, createDemoShop, type DemoOrder } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, ORDER, service } from './lira-b2.cases';
import { getRoutes, overHttp, textOf } from './lira-b11.cases';
import { setOrderCurrency, setRate, type LiraCase } from './lira-harness';

/** Amounts found nowhere else: shipping 7.77, packing 1.11, carrier 3.33, profit 4.44 (with packing 5.55), made at 117.3. */
const PRICES = { shippingUsd: '7.77', packingUsd: '1.11', estimateRate: '117.3' };
const DOLLARS = /(?<![\d.])(7\.77|1\.11|3\.33|4\.44|5\.55|8\.88|0\.22|117\.3|11730)(?!\d)/;

const addCarrierCost = async (w: LiraWorld, outboundOrderId: string) => {
  const provider = await w.prisma.shippingProvider.findFirstOrThrow();
  const cost = { shippingCost: '3.33', currency: 'USD', quotedAmount: '3.33', quotedCurrency: 'USD', costUsd: '3.33' };
  const row = await w.prisma.carrierShipment.create({
    data: {
      outboundOrderId, providerId: provider.id, providerCode: provider.code, externalAwb: `AWB-${randomUUID().slice(0, 6)}`, status: 'created', ...cost,
      costChanges: { create: { source: 'webhook', amount: '3.33', currency: 'USD', previousAmount: '4.44', previousCurrency: 'USD', providerCode: provider.code } },
    } as never,
  });
  await w.prisma.outboundOrder.update({ where: { id: outboundOrderId }, data: { shippingQuotedPrice: '3.33', shippingQuotedCurrency: 'USD' } as never });
  return row;
};

/** One open and one settled SYP order with every kind of dollar amount, and the same two in dollars. */
export async function staffScene(w: LiraWorld) {
  await setOrderCurrency(w.prisma, 'SYP_NEW');
  const { id } = await w.create({ currency: 'SYP' });
  await w.orders.adjustShippingFee(w.admin, id, { shippingFee: 3.33, reason: 'first' });
  await w.orders.adjustShippingFee(w.admin, id, { shippingFee: 7.77, reason: 'was $3.33' });
  await w.approve(id);
  const open = await w.read(id);
  await addCarrierCost(w, open.outboundOrderId!);
  const demo = (over: Partial<DemoOrder>) => createDemoOrder(w.prisma, { ...ORDER, ...PRICES, companyId: w.company.id, ...over });
  const paid = await demo({});
  await addCarrierCost(w, paid.outboundOrderId);
  for (const [omsOrderId, field] of [[id, 'shipping_fee'], [paid.omsOrderId, 'carrier_cost']]) {
    await w.prisma.financeMissingValue.create({ data: { companyId: w.company.id, entityType: 'oms_order', entityId: omsOrderId, field, defaultValue: '3.33', correctedValue: '7.77' } });
  }
  const batch = await w.prisma.omsBatch.create({ data: { batchNumber: `B-${randomUUID().slice(0, 8)}`, createdBy: w.admin.id, orders: { create: [{ omsOrderId: id }, { omsOrderId: paid.omsOrderId }] } } });
  await setRate(w.prisma, 137);
  const s = await build(w, w.company.id);
  return { id, open, paid, batch, settlement: s, ids: [id, open.outboundOrderId!, paid.omsOrderId, paid.outboundOrderId, s.id, batch.id, w.company.id, paid.codRecordId!] };
}

/** Signs in as a new person with this role. */
export async function signIn(w: LiraWorld, base: string, role: UserRole): Promise<Record<string, string>> {
  const email = `${role}-${randomUUID().slice(0, 8)}@example.test`;
  await w.prisma.user.create({ data: { email, passwordHash: await hash('demo123', 4), fullName: role, role, status: 'active' } });
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'demo123' }) });
  const token = ((await res.json()) as { data: { access_token: string } }).data.access_token;
  return { authorization: `Bearer ${token}` };
}

/** Not read: the shop's own routes (B11), backups, the carriers' and Google's servers, and streams that never end. */
const SKIP = /^\/api\/(client|v1)\/|backup|google|oauth|babel|geo|stream|webhook|sse|\/api$|providers\/|\.pdf$|\/pdf$|tracking|ops\/health/;
/** B14: averages of the business dashboard over all orders. */
const LATER = /^\/api\/dashboard\/business/;
const STAFF: UserRole[] = ['wh_manager', 'finance', 'viewer', 'wh_operator'];

type Answer = { path: string; text: string; json: unknown };

/** What these addresses answer to this person, eight at a time. An error of the server or a refusal to hurry is a failure. */
async function readAll(base: string, headers: Record<string, string>, paths: string[]): Promise<Answer[]> {
  const out: Answer[] = [];
  const read = async (path: string) => {
    const res = await fetch(base + path, { headers, signal: AbortSignal.timeout(20_000) });
    assert.ok(res.status !== 429 && res.status < 500, `${path}: ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !/json|text/.test(type)) return void (await res.body?.cancel());
    const text = await res.text();
    out.push({ path, text: textOf(text), json: /json/.test(type) ? JSON.parse(text) : null });
  };
  for (let i = 0; i < paths.length; i += 8) await Promise.all(paths.slice(i, i + 8).map(read));
  return out;
}

/** Money-like names that hold no dollars on something in lira. A new name is either here or in DOLLAR_FIELDS. */
const LIRA_NAMES = new Set(['codFee', 'codFeeTotal', 'codFeePercent', 'subscriptionFee', 'shippingFeeLira', 'unitPrice', 'clientShippingRateWeightKg', 'newSypPerUsd']);

/** Every money-like name with a number in it, on something in lira, that the rule does not know. */
function unknownNames(value: unknown, lira = false, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => unknownNames(v, lira, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const here = lira || o.currency === 'SYP_NEW' || o.orderCurrency === 'SYP_NEW';
    for (const [key, v] of Object.entries(o)) {
      if (here && DOLLAR_FIELDS.has(key)) continue;
      const number = typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v));
      if (here && number && /usd|cost|margin|quote|fee|price|rate/i.test(key) && !LIRA_NAMES.has(key)) out.add(key);
      unknownNames(v, here, out);
    }
  }
  return out;
}

export const liraStaffDollarsCases: LiraCase[] = [
  {
    name: 'B12 2, 5, 6, 7, 10: every staff route, as each role that is not a super admin: no dollar of a SYP order; and no new name',
    run: at('SYP_NEW', 117.3, async (w) => {
      const scene = await staffScene(w);
      await overHttp(async (base, app) => {
        const paths = getRoutes(app)
          .filter((r) => r.startsWith('/api/') && !SKIP.test(r) && !LATER.test(r))
          .flatMap((r) => (r.includes('/:') ? scene.ids : ['']).map((id) => r.replace(/:\w+/g, id)));
        const seen = await readAll(base, await signIn(w, base, 'super_admin'), paths);
        const withDollars = seen.filter((a) => DOLLARS.test(a.text)).map((a) => a.path);
        assert.ok(withDollars.length >= 15, `the scan found dollars on ${withDollars.length} addresses only`);
        assert.deepEqual([...unknownNames(seen.map((a) => a.json))], [], 'a new field on something in lira: put it in DOLLAR_FIELDS, or in LIRA_NAMES when it holds no dollars');
        const answers = await Promise.all(STAFF.map(async (role) => ({ role, all: await readAll(base, await signIn(w, base, role), seen.map((a) => a.path)) })));
        const leaks = answers.flatMap(({ role, all }) => all.flatMap(({ path, text }) => {
          const hit = text.match(DOLLARS);
          return hit ? [`${role} ${path}: ${text.slice(Math.max(0, hit.index! - 60), hit.index! + 20)}`] : [];
        }));
        assert.deepEqual(leaks, []);
        const order = (role: string) => (answers.find((a) => a.role === role)!.all.find((a) => a.path === `/api/oms/orders/${scene.id}`)!.json as { data: Record<string, unknown> }).data;
        for (const role of ['wh_manager', 'finance', 'viewer']) {
          const o = order(role);
          // 7.77 x 117.3 = 911, rounded to tens: the number the shop reads.
          assert.deepEqual([o.shippingFee, o.shippingFeeLira, o.shippingFeeState, o.shippingFeeHidden, Number(o.codAmount)], [null, '910', 'estimate', true, 3000]);
        }
        const full = (seen.find((a) => a.path === `/api/oms/orders/${scene.id}`)!.json as { data: Record<string, unknown> }).data;
        assert.deepEqual([Number(full.shippingFee), full.shippingFeeLira, 'shippingFeeHidden' in full], [7.77, '910', false]);
      });
    }),
  },
  {
    name: 'B12 3, 4: a dollar order, and a list with both: each row by its own rule',
    run: at('SYP_NEW', 117.3, async (w) => {
      const scene = await staffScene(w);
      const usd = await createDemoOrder(w.prisma, { ...ORDER, ...PRICES, currency: 'USD', cod: '45', estimateRate: undefined, companyId: w.company.id } as DemoOrder);
      await overHttp(async (base) => {
        const [manager, admin] = await Promise.all((['wh_manager', 'super_admin'] as UserRole[]).map((r) => signIn(w, base, r)));
        const paths = [`/api/oms/orders/${usd.omsOrderId}`, `/api/oms/orders/${usd.omsOrderId}/timeline`, `/api/shipping/orders/${usd.omsOrderId}/carrier-costs`];
        const text = async (h: Record<string, string>) => (await readAll(base, h, paths)).sort((a, b) => a.path.localeCompare(b.path)).map((a) => a.text.replaceAll(',"orderCurrency":"USD"', ''));
        assert.deepEqual(await text(manager), await text(admin));
        const [{ json }] = await readAll(base, manager, ['/api/oms/orders?limit=100']);
        const rows = (json as { data: { items: Array<Record<string, unknown>> } }).data.items;
        const row = (id: string) => rows.find((r) => r.id === id)!;
        assert.equal(Number(row(usd.omsOrderId).shippingFee), 7.77);
        assert.deepEqual([row(scene.id).shippingFee, row(scene.id).shippingFeeLira], [null, '910']);
      });
    }),
  },
  {
    name: 'B12 6: the file of a settlement: carrier cost and margin of SYP lines only for a super admin',
    run: at('SYP_NEW', 117.3, async (w) => {
      const { settlement } = await staffScene(w);
      const csv = async (user: typeof w.admin) => {
        const f = (await service(w).exportOne(user, settlement.id, 'csv')) as { buffer?: Buffer; body?: string };
        return String(f.buffer ?? f.body);
      };
      assert.match(await csv(w.admin), /3\.33/);
      const seen = await csv(w.manager);
      assert.doesNotMatch(seen.split('\n').filter((l) => l.trim().endsWith(',SYP')).join('\n'), DOLLARS);
      assert.match(seen, /,1060,/); // shipping 7.77 at 137
    }),
  },
  {
    name: 'B12 6: the page of a settlement for a warehouse manager: every lira amount, and the dollar block as today',
    run: at('SYP_NEW', 117.3, async (w) => {
      const scene = await staffScene(w);
      const usd = await createDemoOrder(w.prisma, { ...ORDER, currency: 'USD', cod: '45', estimateRate: undefined, shippingUsd: '2.50', packingUsd: '1.00', companyId: w.company.id } as DemoOrder);
      await service(w).addItems(w.admin, scene.settlement.id, [{ sourceType: 'oms_order', sourceId: usd.omsOrderId }]);
      await overHttp(async (base) => {
        const [manager, admin] = await Promise.all((['wh_manager', 'super_admin'] as UserRole[]).map(async (r) => (await readAll(base, await signIn(w, base, r), [`/api/finance/settlements/${scene.settlement.id}`]))[0].json as { data: any }));
        const money = (s: any) => s.data.parts.map((p: any) => [p.currency, p.net, p.codTotal, p.chargesTotal, p.statement.summary]);
        assert.deepEqual(money(manager), money(admin));
        const line = (s: any, c: string) => s.data.lines.filter((l: any) => l.currency === c).map((l: any) => [l.codAmount, l.shippingFee, l.fulfillmentFee, l.codFee, l.net]);
        assert.deepEqual(line(manager, 'SYP_NEW'), line(admin, 'SYP_NEW'));
        assert.deepEqual(manager.data.lines.filter((l: any) => l.currency === 'USD'), admin.data.lines.filter((l: any) => l.currency === 'USD'));
      });
    }),
  },
  {
    name: 'B12 9: plan prices while new orders are in SYP: only a super admin reads and saves them; the rest of the plan can be saved',
    run: at('SYP_NEW', 117.3, async (w) => {
      const shop = await createDemoShop(w.prisma, `Demo plan ${randomUUID().slice(0, 6)}`);
      const price = { basePrice: '8.88', baseWeightKg: '1', baseUnits: 1, weightStepKg: '1', weightStepPrice: '8.88', unitStep: 1, unitStepPrice: '8.88' };
      await w.prisma.billingPlan.updateMany({ where: { companyId: shop.id }, data: { active: false } });
      const plan = await w.prisma.billingPlan.create({
        data: { companyId: shop.id, cycleLengthDays: 30, fixedSubscriptionFee: '8.88', codFeePercent: '1', feeRules: { create: (['inbound_order', 'outbound_order', 'oms_order'] as const).map((kind) => ({ kind, companyId: shop.id, ...price })) } } as never,
      });
      const plans = w.app.get(BillingPlansService, { strict: false });
      const refused = (dto: object) => assert.rejects(plans.update(w.manager, plan.id, dto as never), (e: any) => e.getResponse().code === 'DOLLAR_PRICE_FORBIDDEN');
      await refused({ fixedSubscriptionFee: 0 });
      await refused({ rules: {} });
      await plans.update(w.manager, plan.id, { cycleLengthDays: 45, codFeePercent: 2, autoRenew: false });
      const now = await w.prisma.billingPlan.findUniqueOrThrow({ where: { id: plan.id }, include: { feeRules: true } });
      assert.deepEqual([now.cycleLengthDays, Number(now.fixedSubscriptionFee), ...now.feeRules.map((r) => Number(r.basePrice))], [45, 8.88, 8.88, 8.88, 8.88]);
      await overHttp(async (base, app) => {
        const paths = getRoutes(app).filter((r) => /^\/api\/(billing|companies|audit-logs)/.test(r) && !SKIP.test(r)).flatMap((r) => (r.includes('/:') ? [plan.id, shop.id] : ['']).map((id) => r.replace(/:\w+/g, id)));
        const [admin, manager] = await Promise.all((['super_admin', 'wh_manager'] as UserRole[]).map(async (r) => readAll(base, await signIn(w, base, r), paths)));
        assert.ok(admin.some((a) => a.path.endsWith(`/plans/${plan.id}`) && /8\.88/.test(a.text)));
        assert.deepEqual(manager.filter((a) => /8\.88/.test(a.text)).map((a) => a.path), []);
      });
    }),
  },
  {
    name: 'B12 speed: the answer for a list of 100 orders takes about 10 ms (40 on a busy machine)',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP' });
      const one = JSON.parse(JSON.stringify(await w.orders.findById(id, w.admin)));
      const body = { items: Array.from({ length: 100 }, () => one) };
      const icpt = new MoneyFieldsInterceptor(w.prisma as never);
      const run = async () => {
        const context = { getType: () => 'http', switchToHttp: () => ({ getRequest: () => ({ user: w.manager, originalUrl: '/api/oms/orders' }) }) };
        const from = performance.now();
        await lastValueFrom(icpt.intercept(context as never, { handle: () => of(body) }));
        return performance.now() - from;
      };
      const times: number[] = [];
      for (let i = 0; i < 20; i++) times.push(await run());
      const median = times.sort((a, b) => a - b)[10];
      console.log(`     whole order pages x 100: ${median.toFixed(1)} ms, ${Math.round(JSON.stringify(body).length / 1024)} KB`);
      assert.ok(median < 40, `${median} ms`);
    }),
  },
];
