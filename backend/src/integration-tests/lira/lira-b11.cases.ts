/** D-181 (task B11): a shop reads a SYP order in SYP only: the shipping fee is an estimate first, then what was really charged. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiCredentialScope } from '@prisma/client';
import cookieParser from 'cookie-parser';

import { AppModule } from '../../app.module';
import type { ClientPrincipal } from '../../common/auth/client-principal.types';
import { ResponseInterceptor } from '../../common/interceptors/response.interceptor';
import { shippingFeeViews } from '../../common/money/shipping-fee-view';
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from '../../common/validation/app-validation-pipe';
import { hashApiSecret } from '../../modules/client-portal/api-credentials/api-credential.util';
import { ClientBillingService } from '../../modules/client-portal/billing/client-billing.service';
import { ExternalOmsService } from '../../modules/client-portal/external-api/external-oms.service';
import { ClientOmsExportService } from '../../modules/client-portal/order-export/client-oms-export.service';
import { applyOrderEditMoney } from '../../modules/settlements/order-edit-money';
import { createDemoLogin, createDemoOrder, createDemoShop, type DemoOrder } from '../../scripts/lira-demo';
import { at } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { build, example, ORDER, service, type Detail } from './lira-b2.cases';
import { countQueries, setOrderCurrency, setRate, type LiraCase } from './lira-harness';

type Order = Awaited<ReturnType<typeof createDemoOrder>>;
const clientOf = (w: LiraWorld, shop: { id: string; name: string }) =>
  ({ id: w.admin.id, role: 'client_admin', companyId: shop.id, companyName: shop.name }) as unknown as ClientPrincipal;
/** [amount, state] of one order. */
const fee = async (w: LiraWorld, id: string) => {
  const v = (await shippingFeeViews(w.prisma, [id])).get(id);
  return v && [v.amount, v.state];
};
const issue = (w: LiraWorld, s: Detail) =>
  service(w).issue(w.admin, s.id, { expectedNetSyp: s.parts.find((p) => p.currency === 'SYP_NEW')!.net, expectedRate: s.rate!.newSypPerUsd });
const DOLLARS: DemoOrder = { ...ORDER, currency: 'USD', cod: '30', estimateRate: undefined };
const COLUMNS = { columnIds: ['order_number', 'cod_amount', 'shipping_fee'] } as never;

/** What a shop must never find. Ids, times and order numbers are left out: they may hold any digits. */
export const textOf = (raw: string) => raw.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?|[0-9a-f]{8}-[0-9a-f-]{27}|(STL|OMS|OUT|INB|RET)-[\w-]+|eyJ[\w.-]+/g, '');
const FORBIDDEN = /2\.5|\b120\b|usd|\$|exchange.?rate|SILA|babel/i;

/** The app as it runs, with its answer filter; the other cases call services, which the filter never sees. */
export async function overHttp<T>(fn: (base: string, app: INestApplication) => Promise<T>): Promise<T> {
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  app.use(cookieParser());
  app.useGlobalPipes(new AppValidationPipe(APP_VALIDATION_OPTIONS));
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    return await fn((await app.getUrl()).replace('[::1]', '127.0.0.1'), app);
  } finally {
    await app.close();
  }
}
type Layer = { route?: { path: string; methods: Record<string, boolean> } };
export const getRoutes = (app: INestApplication): string[] => {
  const http = app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } };
  return [...new Set(http.router.stack.filter((l) => l.route?.methods.get).map((l) => l.route!.path))];
};

export const liraShopOrdersCases: LiraCase[] = [
  {
    name: 'B11 1, 2, 3, 4: made at 120: 300 estimate whatever the rate does and on a draft; issued at 140: 350 final; cancelled: 300 estimate again',
    run: at('USD', 120, async (w) => {
      const { shop, order, draft } = await example(w);
      for (const rate of [130, 90, null]) {
        await setRate(w.prisma, rate);
        assert.deepEqual(await fee(w, order.omsOrderId), ['300', 'estimate']);
      }
      await setRate(w.prisma, 140);
      const s = await issue(w, await service(w).refresh(w.admin, draft.id));
      assert.deepEqual(await fee(w, order.omsOrderId), ['350', 'final']);
      // The warehouse order of the same order says the same.
      assert.deepEqual(await fee(w, order.outboundOrderId), ['350', 'final']);
      await service(w).cancel(w.admin, s.id, 'Wrong period');
      assert.deepEqual(await fee(w, order.omsOrderId), ['300', 'estimate']);
      assert.ok(shop.id);
    }),
  },
  {
    name: 'B11 5: no fee, a fee of 0 or no rate of the creation day: calculated at the settlement, never 0 SYP; cancelled and never charged: nothing',
    run: at('USD', 120, async (w) => {
      const make = (over: Partial<DemoOrder>) => createDemoOrder(w.prisma, { ...ORDER, ...over });
      const [noRate, zero, noFee, cancelled] = [await make({ estimateRate: undefined }), await make({ shippingUsd: '0' }), await make({}), await make({})];
      await w.prisma.omsOrder.update({ where: { id: noFee.omsOrderId }, data: { shippingFee: null } });
      await w.prisma.omsOrder.update({ where: { id: cancelled.omsOrderId }, data: { status: 'cancelled' } });
      for (const o of [noRate, zero, noFee]) assert.deepEqual(await fee(w, o.omsOrderId), [null, 'at_settlement']);
      assert.deepEqual(await fee(w, cancelled.omsOrderId), [null, null]);
    }),
  },
  {
    name: 'B11 6: paid at 140, then the price becomes $4.00: 350 final until the correction is issued, then 560',
    run: at('USD', 140, async (w) => {
      const { shop, order, draft } = await example(w);
      await service(w).settle(w.admin, (await issue(w, draft)).id, { paymentReference: 'R-1' } as never);
      await w.prisma.$transaction(async (tx) => {
        await applyOrderEditMoney(tx, w.admin, {
          sourceType: 'oms_order', sourceId: order.omsOrderId, companyId: shop.id, orderNumber: order.orderNumber, reason: 'Edited',
          shippingFee: { before: '2.50', after: '4.00' },
        });
        await tx.omsOrder.update({ where: { id: order.omsOrderId }, data: { shippingFee: '4.00' } });
      });
      assert.deepEqual(await fee(w, order.omsOrderId), ['350', 'final']);
      const next = await build(w, shop.id);
      assert.deepEqual(await fee(w, order.omsOrderId), ['350', 'final']);
      await issue(w, next);
      assert.deepEqual(await fee(w, order.omsOrderId), ['560', 'final']);
    }),
  },
  {
    name: 'B11 15: a SYP warehouse order without an online order: calculated at the settlement; a dollar order and an unknown one have no view',
    run: at('USD', 120, async (w) => {
      const alone = await createDemoOrder(w.prisma, ORDER);
      await w.prisma.omsOrder.update({ where: { id: alone.omsOrderId }, data: { outboundOrderId: null } });
      const dollar = await createDemoOrder(w.prisma, DOLLARS);
      assert.deepEqual(await fee(w, alone.outboundOrderId), [null, 'at_settlement']);
      assert.deepEqual([await fee(w, dollar.omsOrderId), await fee(w, randomUUID())], [undefined, undefined]);
      assert.equal((await shippingFeeViews(w.prisma, [])).size, 0);
    }),
  },
  {
    name: 'B11 speed: a hundred orders are one query',
    run: at('USD', 120, async (w, ctx) => {
      const ids: string[] = [];
      const shop = await createDemoShop(w.prisma);
      for (let i = 0; i < 100; i += 1) ids.push((await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id })).omsOrderId);
      let found = 0;
      assert.equal(await countQueries(ctx, async () => void (found = (await shippingFeeViews(w.prisma, ids)).size)), 1);
      assert.equal(found, 100);
    }),
  },
  {
    name: 'B11 8, 11: the API, one order and the list: SYP, 300, estimate; a dollar order as before',
    run: at('USD', 120, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const lira = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const dollar = await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      const api = w.app.get(ExternalOmsService);
      const client = clientOf(w, shop);
      const list = await api.list(client, { limit: 20, offset: 0 } as never);
      const row = (o: Order) => list.items.find((i) => i.orderNumber === o.orderNumber) as Record<string, unknown>;
      for (const answer of [await api.findOne(client, lira.omsOrderId), row(lira)] as Array<Record<string, unknown>>) {
        assert.deepEqual([answer.currency, answer.shippingFee, answer.shippingFeeState], ['SYP', '300', 'estimate']);
        assert.doesNotMatch(textOf(JSON.stringify(answer)), FORBIDDEN);
      }
      const one = (await api.findOne(client, dollar.omsOrderId)) as Record<string, unknown>;
      assert.deepEqual([one.currency, Number(one.shippingFee), 'shippingFeeState' in one], ['USD', 2.5, false]);
      assert.deepEqual(['shippingFee' in row(dollar), 'shippingFeeState' in row(dollar)], [false, false]);
    }),
  },
  {
    name: 'B11 10: the Excel file and the CSV: the fee, beside it estimate or final, and the currency also when nobody ticked it; dollars alone as before',
    run: at('USD', 120, async (w) => {
      const shop = await createDemoShop(w.prisma);
      const client = clientOf(w, shop);
      const file = async (over: object = {}) => (await w.app.get(ClientOmsExportService).exportCsv(client, { ...(COLUMNS as object), ...over } as never)).body;
      const dollar = await createDemoOrder(w.prisma, { ...DOLLARS, companyId: shop.id });
      assert.deepEqual((await file()).trim().split(/\r?\n/).map((l) => l.replace(/^\uFEFF/, '').replace(/"/g, '')), [
        'Order #,COD amount,EMDAD shipping fee', `${dollar.orderNumber},30,2.5`,
      ]);
      const lira = await createDemoOrder(w.prisma, { ...ORDER, companyId: shop.id });
      const lines = (await file()).replace(/"/g, '').split(/\r?\n/);
      assert.match(lines[0], /EMDAD shipping fee,Shipping fee: estimate or final,Currency$/);
      assert.ok(lines.includes(`${lira.orderNumber},3000,300,Estimate,SYP`), lines.join('\n'));
      assert.ok(lines.includes(`${dollar.orderNumber},30,2.5,,USD`), lines.join('\n'));
      assert.match(await file({ arabicHeaders: true }), /3000"?,"?300"?,"?تقديري/);
    }),
  },
  {
    name: 'B11 13, 14: the subscription answer: with the switch on SYP no price, percentage or fee; on dollars as before',
    run: at('SYP_NEW', 120, async (w) => {
      const { client } = w;
      await w.prisma.billingPlan.updateMany({ where: { companyId: w.company.id }, data: { fixedSubscriptionFee: 77, codFeePercent: 9 } });
      const billing = w.app.get(ClientBillingService, { strict: false });
      const read = async () => JSON.parse(JSON.stringify(await billing.getSummary(client as never))) as Record<string, any>;
      const lira = await read();
      assert.deepEqual([lira.plan.cycleLengthDays, lira.usage.map((u: object) => 'orders' in u)], [30, [true, true, true]]);
      const keys = JSON.stringify(lira).match(/"(\w*(fee|price|percent|amount|rules)\w*)"/gi) ?? [];
      assert.deepEqual([keys, lira.currentInvoice], [[], null]);
      await setOrderCurrency(w.prisma, 'USD');
      const dollars = await read();
      assert.deepEqual([Number(dollars.plan.fixedSubscriptionFee), Number(dollars.plan.codFeePercent), dollars.usage[0].fulfillmentFees], [77, 9, '0.00']);
    }),
  },
  {
    name: 'B11 7, 8, 12: every route a shop can open, as the shop and by API key: no dollar, no rate, no carrier; the history gives no numbers',
    run: at('SYP_NEW', 120, async (w) => {
      const { id } = await w.create({ currency: 'SYP' });
      // The history then holds the old and the new dollar fee.
      await w.orders.adjustShippingFee(w.admin, id, { shippingFee: 4, reason: 'was $2.50' });
      await w.orders.adjustShippingFee(w.admin, id, { shippingFee: 2.5, reason: 'back to $2.50 at 120' });
      await w.approve(id);
      const events = await w.prisma.omsOrderEvent.count({ where: { omsOrderId: id, eventType: 'shipping_fee.adjusted' } });
      assert.equal(events, 2);
      const order = await w.read(id);
      const paid = await createDemoOrder(w.prisma, { ...ORDER, companyId: w.company.id });
      await setRate(w.prisma, 137);
      const settlement = await issue(w, await build(w, w.company.id));
      await setRate(w.prisma, 120);
      const email = await createDemoLogin(w.prisma, w.company);
      const user = await w.prisma.user.findUniqueOrThrow({ where: { email } });
      const key = async (scope: ApiCredentialScope) => {
        const apiKey = `emd_live_${randomUUID().replace(/-/g, '')}`;
        await w.prisma.apiCredential.create({ data: { companyId: w.company.id, name: scope, scope, apiKey, keyPrefix: 'x', secretHash: hashApiSecret('s'), createdByUserId: user.id } });
        return { 'x-api-key': apiKey, 'x-api-secret': 's' };
      };
      const keys = Object.fromEntries(await Promise.all(Object.values(ApiCredentialScope).map(async (s) => [s, await key(s)] as const)));
      const ids = [id, order.outboundOrderId!, paid.omsOrderId, paid.outboundOrderId, settlement.id];

      await overHttp(async (base, app) => {
        const login = await fetch(`${base}/api/client/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'demo123' }) });
        const token = ((await login.json()) as { data: { access_token: string } }).data.access_token;
        const shop = { authorization: `Bearer ${token}` };
        const read: string[] = [];
        const leaks: string[] = [];
        const check = async (path: string, headers: Record<string, string>, init: RequestInit = {}) => {
          const res = await fetch(base + path, { ...init, headers: { ...headers, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
          const body = await res.text();
          if (res.ok) read.push(path);
          const hit = textOf(body).match(FORBIDDEN);
          // The balance of the old money system is in dollars and holds no SYP order.
          if (path !== '/api/client/finances/account' && res.ok && hit && /json|text/.test(res.headers.get('content-type') ?? '')) leaks.push(`${path}: ${textOf(body).slice(Math.max(0, hit.index! - 70), hit.index! + 30)}`);
          return body;
        };
        const routes = getRoutes(app).filter((r) => /^\/api\/(client|v1)\//.test(r) && !/google|\/pdf|\/media/.test(r));
        assert.ok(routes.length > 40, `${routes.length} routes`);
        for (const r of routes) {
          const headers: Array<Record<string, string>> = r.startsWith('/api/v1/') ? Object.values(keys) : [shop];
          for (const h of headers) for (const one of r.includes('/:') ? ids : ['']) await check(r.replace(/:\w+/g, one), h);
        }
        await check('/api/client/oms/orders/export', shop, { method: 'POST', body: JSON.stringify({ columnIds: ['order_number', 'cod_amount', 'shipping_fee'], format: 'csv' }) });
        await check('/api/client/oms/cod-report/export?format=csv', shop);
        for (const must of ['/api/client/oms/orders', `/api/client/oms/orders/${id}`, `/api/client/oms/orders/${id}/timeline`, `/api/client/outbound-orders/${order.outboundOrderId}`, '/api/client/billing/summary', '/api/client/dashboard/overview', `/api/client/settlements/${settlement.id}`, '/api/v1/oms/orders']) {
          assert.ok(read.includes(must), `${must} was not read; read: ${read.join(' ')}`);
        }
        assert.deepEqual([...new Set(leaks)], []);

        const detail = JSON.parse(await check(`/api/client/oms/orders/${id}`, shop)).data;
        assert.deepEqual([detail.currency, detail.shippingFee, detail.shippingFeeState], ['SYP_NEW', '300', 'estimate']);
        const charged = JSON.parse(await check(`/api/client/oms/orders/${paid.omsOrderId}`, shop)).data;
        assert.deepEqual([charged.shippingFee, charged.shippingFeeState], ['340', 'final']);
        const timeline = JSON.parse(await check(`/api/client/oms/orders/${id}/timeline`, shop)).data as Array<{ eventType: string; payload: object }>;
        const changes = timeline.filter((e) => e.eventType === 'shipping_fee.adjusted');
        assert.equal(changes.length, 2, 'the shop still sees that the fee was changed');
        assert.doesNotMatch(JSON.stringify(changes.map((e) => e.payload)), /fee"|difference|reason/i);
      });
    }),
  },
];
