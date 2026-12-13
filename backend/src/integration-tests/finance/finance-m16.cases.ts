/**
 * Milestone 16: end-to-end scenarios (FIN-0161..FIN-0169) and the parent integration cases.
 * Nothing here calls a service directly: the whole application is booted (as `main.ts` sets it up)
 * and every step is the HTTP request the button, the client portal or the carrier sends. Each
 * scenario runs on a throwaway client with its own portal user and reads the final settlement in
 * both portals (admin sign and client sign, D-097, D-100).
 * The only direct database write is the carrier shipment row, which only a live carrier creates.
 * Settlements are never deleted (D-010): each scenario's company is left archived.
 */
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { createHmac, randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';

import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import express from 'express';

process.env.BACKUP_ENABLED = process.env.BACKUP_ENABLED ?? 'false';
process.env.BACKUP_STORAGE_PATH = process.env.BACKUP_STORAGE_PATH ?? path.join(os.tmpdir(), 'emdad-m16-backups');

import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../../common/interceptors/response.interceptor';

import { m105Cases } from './finance-m1-05.cases';
import { m106Cases } from './finance-m1-06.cases';
import { d138Cases } from './finance-d138.cases';

type Case = { name: string; run: () => Promise<void> };

const WAREHOUSE_ID = '00000000-0000-4000-8000-000000000010';
const FATIH_SECRET = 'm16-fatih-webhook-test-secret';
const PASSWORD = 'demo123';
const CLIENT_PASSWORD = 'M16-client-pass-1';

const today = () => new Date().toISOString().slice(0, 10);
const uid = () => randomUUID().slice(0, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let app: INestApplication | null = null;
let base = '';
let adminToken = '';

/** Closes the application the cases booted; the suite's main() calls it after the last case. */
export async function closeM16App(): Promise<void> {
  await app?.close();
  app = null;
}

async function boot(): Promise<void> {
  if (app) return;
  process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';
  process.env.FATIH_WEBHOOK_SECRET = FATIH_SECRET;
  // No Redis in the database test job: without this every request waits for a connection.
  process.env.REDIS_ENABLED = process.env.REDIS_ENABLED ?? 'false';
  // Loaded late so the environment above is in place before the configuration is read.
  const { AppModule } = await import('../../app.module');
  const created = await NestFactory.create(AppModule, { logger: ['error'] });
  created.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  created.use(cookieParser());
  created.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      stopAtFirstError: true,
      transformOptions: { enableImplicitConversion: false, exposeDefaultValues: true },
    }),
  );
  created.useGlobalInterceptors(new ResponseInterceptor());
  created.useGlobalFilters(new AllExceptionsFilter());
  created.setGlobalPrefix('api');
  await created.listen(0, '127.0.0.1');
  app = created;
  base = `${(await created.getUrl()).replace('[::1]', '127.0.0.1')}/api`;
  const login = await raw('POST', '/auth/login', { body: { email: 'superadmin@emdad.example', password: PASSWORD } });
  assert.equal(login.status < 300, true, `admin login: ${login.status} ${login.text.slice(0, 300)}`);
  adminToken = login.data.access_token;
}

type Res = { status: number; data: any; text: string };

async function raw(
  method: string,
  url: string,
  opts: { token?: string; companyId?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {},
): Promise<Res> {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.companyId ? { 'x-company-id': opts.companyId } : {}),
        ...opts.headers,
      },
      body: opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });
    const text = await res.text();
    // The application limits each route to 120 requests a minute; wait for the window.
    if (res.status === 429 && attempt < 4) {
      await sleep(20_000);
      continue;
    }
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, data: json && typeof json === 'object' && 'data' in json ? json.data : json, text };
  }
}

/** The total of the "Net" column of a settlement CSV export. */
function csvNet(text: string): number {
  const cells = (line: string) => (line.match(/("(?:[^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''));
  const lines = text.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => cells(l).some((c) => c.startsWith('Net (')));
  assert.ok(at >= 0, `no Net column in the export: ${text.slice(0, 300)}`);
  const column = cells(lines[at]).findIndex((c) => c.startsWith('Net ('));
  return Math.round(lines.slice(at + 1).reduce((t, l) => t + (Number(cells(l)[column]) || 0), 0) * 100) / 100;
}

export function m16Cases(prisma: PrismaClient): Case[] {
  type World = Awaited<ReturnType<typeof newClient>>;

  /** A new client through the admin "New client" and "New user" forms, with its portal sign-in. */
  async function newClient() {
    await boot();
    const tag = uid();
    const zero = { baseWeightKg: 0, baseUnits: 0, basePrice: 0, weightStepKg: 0, weightStepPrice: 0, unitStep: 0, unitStepPrice: 0 };
    // Subscription 10, a flat 1.00 fulfillment fee per OMS order, COD fee 10 %; inbound costs nothing.
    const plan = {
      cycleLengthDays: 30,
      fixedSubscriptionFee: 10,
      codFeePercent: 10,
      rules: { inbound: zero, outbound: zero, oms: { ...zero, baseWeightKg: 1000, baseUnits: 1000, basePrice: 1 } },
    };
    const company = await admin('POST', '/companies', {
      name: `Finance M16 ${tag}`,
      contactEmail: `m16-${tag}@emdad.example`,
      country: 'Syria',
      city: 'Damascus',
      plan,
    });
    const companyId: string = company.id;
    const email = `m16-client-${tag}@emdad.example`;
    await admin('POST', '/users', { kind: 'client', email, fullName: 'Scenario client', password: CLIENT_PASSWORD, companyId, clientRole: 'client_admin' }, companyId);
    const login = await raw('POST', '/client/auth/login', { body: { email, password: CLIENT_PASSWORD } });
    assert.equal(login.status < 300, true, `client login: ${login.status} ${login.text.slice(0, 300)}`);
    const clientToken: string = login.data.access_token;

    const dock = async (type: string) => {
      const found = await admin('GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=${type}&status=active&limit=1`, undefined, companyId);
      const items: any[] = Array.isArray(found) ? found : (found?.items ?? found?.data ?? []);
      if (items[0]?.id) return items[0].id as string;
      const made = await admin('POST', '/locations', { warehouseId: WAREHOUSE_ID, name: `M16 ${type} ${tag}`, type, barcode: `M16-${type}-${tag}`.toUpperCase() }, companyId);
      return made.id as string;
    };
    const inputId = await dock('input');
    await dock('packing');
    await dock('output');
    const storageId = await dock('internal');

    const product = await admin('POST', '/products', { companyId, name: `M16 product ${tag}`, weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 }, companyId);
    const inbound = await admin('POST', '/inbound-orders', {
      companyId,
      expectedArrivalDate: today(),
      executionMode: 'admin',
      executionPlan: { warehouseId: WAREHOUSE_ID, receivingDockId: inputId, lines: [{ productId: product.id, expectedQty: 100, putaway: [{ locationId: storageId, qty: 100 }] }] },
      lines: [{ productId: product.id, expectedQuantity: 100 }],
    }, companyId);
    for (const step of ['approve', 'complete-receiving', 'complete-putaway']) {
      await admin('POST', `/inbound-orders/${inbound.id}/${step}`, {}, companyId);
    }

    const archive = async () => {
      await prisma.billingPlan.updateMany({ where: { companyId }, data: { active: false } });
      await prisma.company.update({ where: { id: companyId }, data: { status: 'archived' } });
    };
    return { companyId, clientToken, productId: product.id as string, storageId, archive };
  }

  /** A request of a signed-in staff member; fails the case with the server's message on an error. */
  async function admin(method: string, url: string, body?: unknown, companyId?: string): Promise<any> {
    const res = await raw(method, url, { token: adminToken, companyId, body });
    assert.ok(res.status < 300, `${method} ${url}: HTTP ${res.status} ${res.text.slice(0, 400)}`);
    return res.data;
  }
  const staff = (w: World, method: string, url: string, body?: unknown) => admin(method, url, body, w.companyId);
  const attempt = (w: World, method: string, url: string, body?: unknown) =>
    raw(method, url, { token: adminToken, companyId: w.companyId, body });

  /** Staff refused (4xx, never a server error). */
  async function refused(w: World, method: string, url: string, body?: unknown) {
    const res = await attempt(w, method, url, body);
    assert.ok(res.status >= 400 && res.status < 500, `${method} ${url} must be refused, got HTTP ${res.status} ${res.text.slice(0, 300)}`);
    return res;
  }

  const orderBody = (w: World, quantity: number, unitPrice: number) => ({
    companyId: w.companyId,
    requiredShipDate: today(),
    recipientName: 'Scenario Recipient',
    recipientPhone: '+963944123456',
    shippingPhoneCountry: 'SY',
    city: 'إدلب',
    district: 'أبو الظهور',
    addressLine1: 'أبو الظهور',
    paymentMethod: 'COD',
    currency: 'USD',
    shippingFee: 3,
    lines: [{ productId: w.productId, requestedQuantity: quantity, unitPrice }],
  });

  const getOrder = (w: World, id: string) => staff(w, 'GET', `/oms/orders/${id}`);

  /** A COD order (shipping fee 3.00) taken to dispatch through the warehouse buttons. */
  async function dispatched(w: World, cod = 10) {
    const order = await staff(w, 'POST', '/oms/orders', orderBody(w, 1, cod));
    const o = await ship(w, order);
    // Configured shipping rates may price the order at approval: set the scenario's fee with "Edit shipping fee".
    await staff(w, 'POST', `/oms/orders/${o.id}/adjust-shipping-fee`, { shippingFee: 3, reason: 'scenario rate' });
    return o;
  }

  async function ship(w: World, order: { id: string; orderNumber: string }) {
    await staff(w, 'POST', `/oms/orders/${order.id}/confirm`, {});
    const approved = await staff(w, 'POST', `/oms/orders/${order.id}/approve`, {});
    const outboundId: string = approved?.outboundOrderId ?? (await getOrder(w, order.id)).outboundOrderId;
    assert.ok(outboundId, 'approval creates the outbound order');
    const ob = `/outbound-orders/${outboundId}`;
    for (const step of ['approve', 'complete-picking', 'complete-packing']) await staff(w, 'POST', `${ob}/${step}`, {});
    await staff(w, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
    await staff(w, 'POST', `${ob}/complete-shipping-details`, {});
    await staff(w, 'POST', `${ob}/complete-dispatch`, {});
    return { id: order.id as string, orderNumber: order.orderNumber as string, outboundId };
  }

  const codOf = (w: World, orderId: string) => staff(w, 'GET', `/cod/by-order/${orderId}`);
  const setCod = (w: World, codId: string, status: string) => staff(w, 'PATCH', `/cod/records/${codId}/status`, { status });

  async function delivered(w: World, cod = 10) {
    const o = await dispatched(w, cod);
    await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
    const rec = await codOf(w, o.id);
    assert.ok(rec?.id, 'delivery creates the COD');
    return { ...o, codId: rec.id as string };
  }

  async function available(w: World, cod = 10) {
    const o = await delivered(w, cod);
    await setCod(w, o.codId, 'available');
    return o;
  }

  /** "Create return" on a Delivered order, then "Confirm return receipt". */
  async function returnReceived(w: World, orderId: string) {
    await staff(w, 'POST', '/oms/returns', { omsOrderId: orderId, reason: 'customer sent it back', lines: [{ productId: w.productId, quantity: 1 }] });
    await receive(w, orderId);
  }

  /** M1-01 (D-127): "Record failed attempt" (the order stays Out for delivery), "Return pending receipt", then "Confirm return receipt". */
  async function failedAndReturned(w: World, orderId: string) {
    await staff(w, 'POST', `/oms/orders/${orderId}/failed-delivery`, {});
    await staff(w, 'POST', `/oms/orders/${orderId}/returned`, {});
    await receive(w, orderId);
  }

  async function receive(w: World, orderId: string) {
    await staff(w, 'POST', `/oms/orders/${orderId}/confirm-return-receipt`, {});
    assert.equal((await getOrder(w, orderId)).status, 'returned');
  }

  /** The carrier shipment a live carrier would have created at dispatch (representing its answer). */
  async function carrierShipment(outboundId: string, awb: string) {
    const provider = await prisma.shippingProvider.upsert({
      where: { code: 'FATIH_CARGO' },
      update: {},
      create: { code: 'FATIH_CARGO', name: 'Fatih Cargo' },
    });
    return prisma.carrierShipment.create({
      data: { outboundOrderId: outboundId, providerId: provider.id, providerCode: 'FATIH_CARGO', externalAwb: awb, trackingNumber: awb, status: 'created' },
      select: { id: true },
    });
  }

  /** One signed Fatih webhook, exactly as the carrier sends it (the same id can be sent again). */
  async function webhook(awb: string, orderNumber: string, status: string, at: Date, opts: { id?: string; cost?: number } = {}) {
    const id = opts.id ?? `evt_${randomUUID()}`;
    const body = JSON.stringify({
      id,
      type: 'shipment.status_changed',
      created_at: at.toISOString(),
      ...(opts.cost === undefined ? {} : { shipping_cost: opts.cost, currency: 'USD' }),
      data: { shipment: { id: 1, tracking_number: awb, reference: orderNumber, status, status_label: status, status_changed_at: at.toISOString() } },
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = createHmac('sha256', Buffer.from(FATIH_SECRET, 'utf8')).update(`${id}.${timestamp}.${body}`).digest('base64');
    const res = await raw('POST', '/shipping/webhooks/FATIH_CARGO', {
      rawBody: body,
      headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` },
    });
    assert.ok(res.status < 300, `webhook ${status}: HTTP ${res.status} ${res.text.slice(0, 300)}`);
    return res.data;
  }

  // ---- settlements, through the admin settlement buttons and both portals ----

  const build = (w: World) => staff(w, 'POST', '/finance/settlements', { companyId: w.companyId, build: true });
  const adminView = (w: World, id: string) => staff(w, 'GET', `/finance/settlements/${id}`);
  async function clientView(w: World, id: string) {
    const res = await raw('GET', `/client/settlements/${id}`, { token: w.clientToken });
    assert.ok(res.status < 300, `client settlement: HTTP ${res.status} ${res.text.slice(0, 300)}`);
    return res;
  }
  async function issueAndSettle(w: World, id: string) {
    await staff(w, 'POST', `/finance/settlements/${id}/issue`, {});
    return staff(w, 'POST', `/finance/settlements/${id}/settle`, { paymentReference: `TRX-${uid()}` });
  }
  const orderLines = (view: any, orderId: string) => view.lines.filter((l: any) => l.sourceId === orderId && !l.removedAt);

  type Expected = { cod: string; fulfillment: string; shipping: string; codFee: string; subscription: string; charges: string; clientNet: string };

  const negate = (v: string) => (v === '0.00' ? v : v.startsWith('-') ? v.slice(1) : `-${v}`);

  /** Both portals show the same settlement: same COD and charges, the net with opposite signs. */
  async function assertBothPortals(w: World, id: string, e: Expected) {
    const a = await adminView(w, id);
    const c = (await clientView(w, id)).data;
    for (const [who, s, net] of [
      ['admin', a.statement, negate(e.clientNet)],
      ['client', c.statement, e.clientNet],
    ] as const) {
      assert.equal(s.reconciles, true, `${who}: every view reconciles`);
      assert.deepEqual(
        { cod: s.summary.codCollected, fulfillment: s.fees.fulfillment, shipping: s.fees.shipping, codFee: s.fees.codFee, subscription: s.fees.subscription, charges: s.summary.charges, net: s.summary.net },
        { cod: e.cod, fulfillment: e.fulfillment, shipping: e.shipping, codFee: e.codFee, subscription: e.subscription, charges: e.charges, net },
        `${who} numbers`,
      );
      assert.equal(s.overview.net, net, `${who}: overview net`);
    }
    return { admin: a, client: c };
  }

  async function inWorld(fn: (w: World) => Promise<void>) {
    const w = await newClient();
    try {
      await fn(w);
    } finally {
      await w.archive();
    }
  }

  return [
    {
      name: 'FIN-0161 return after delivery: the Available COD is cancelled, the fees are charged once with no COD fee',
      run: () =>
        inWorld(async (w) => {
          const o = await available(w);
          await returnReceived(w, o.id);
          assert.equal((await codOf(w, o.id)).status, 'returned');
          const s = await build(w);
          const view = await adminView(w, s.id);
          assert.equal(orderLines(view, o.id).length, 1, 'the returned order is charged once');
          await issueAndSettle(w, s.id);
          await assertBothPortals(w, s.id, { cod: '0.00', fulfillment: '1.00', shipping: '3.00', codFee: '0.00', subscription: '10.00', charges: '14.00', clientNet: '-14.00' });
          assert.equal((await codOf(w, o.id)).status, 'returned', 'a returned COD is never settled');
          const next = await build(w);
          assert.equal((await adminView(w, next.id)).lines.length, 0, 'nothing is charged again');
        }),
    },
    {
      name: 'FIN-0162 reverted return: delivered again, one active COD with its history, no double fee',
      run: () =>
        inWorld(async (w) => {
          const o = await available(w);
          await returnReceived(w, o.id);
          await staff(w, 'POST', `/oms/orders/${o.id}/rollback-return`, { targetStatus: 'out_for_delivery' });
          await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
          assert.equal((await getOrder(w, o.id)).status, 'delivered');
          const rec = await codOf(w, o.id);
          assert.equal(rec.id, o.codId, 'the same COD record');
          assert.equal(rec.status, 'pending');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id } }), 1);
          const history = await prisma.omsOrderEvent.findMany({ where: { omsOrderId: o.id, eventType: 'cod.status_changed' } });
          assert.ok(history.some((h) => (h.payload as { to?: string }).to === 'returned'), 'the return stays in the history');
          await setCod(w, o.codId, 'available');
          const s = await build(w);
          assert.equal(orderLines(await adminView(w, s.id), o.id).length, 1);
          await issueAndSettle(w, s.id);
          await assertBothPortals(w, s.id, { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '10.00', charges: '15.00', clientNet: '-5.00' });
        }),
    },
    {
      name: 'FIN-0163 reverted delivery: the invalid COD is in no total; delivered again there is one active COD',
      run: () =>
        inWorld(async (w) => {
          const o = await available(w, 20);
          // D-126: refused while the COD is Available; staff move it back to Pending first.
          await refused(w, 'POST', `/oms/orders/${o.id}/delivery-revert`, { reason: 'delivered by mistake' });
          await setCod(w, o.codId, 'pending');
          await staff(w, 'POST', `/oms/orders/${o.id}/delivery-revert`, { reason: 'delivered by mistake' });
          assert.equal((await codOf(w, o.id))?.status ?? 'invalidated', 'invalidated');
          const early = await build(w);
          const view = await adminView(w, early.id);
          assert.equal(orderLines(view, o.id).length, 0, 'a reverted delivery is not chargeable');
          assert.equal(view.statement.summary.codCollected, '0.00');
          await staff(w, 'POST', `/finance/settlements/${early.id}/cancel`, { reason: 'checking only' });
          await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id } }), 1);
          const rec = await codOf(w, o.id);
          assert.equal(rec.status, 'pending');
          await setCod(w, rec.id, 'available');
          const s = await build(w);
          assert.equal(orderLines(await adminView(w, s.id), o.id).length, 1);
          await issueAndSettle(w, s.id);
          await assertBothPortals(w, s.id, { cod: '20.00', fulfillment: '1.00', shipping: '3.00', codFee: '2.00', subscription: '10.00', charges: '16.00', clientNet: '4.00' });
        }),
    },
    {
      name: 'FIN-0164 late or repeated webhooks: one COD, the order stays delivered and the carrier cost never goes back',
      run: () =>
        inWorld(async (w) => {
          const o = await dispatched(w);
          const awb = `M16-${o.orderNumber}`;
          const shipment = await carrierShipment(o.outboundId, awb);
          const t1 = new Date(Date.now() - 60_000);
          const t0 = new Date(Date.now() - 3_600_000);
          const id = `evt_${randomUUID()}`;
          await webhook(awb, o.orderNumber, 'delivered', t1, { id, cost: 2 });
          await webhook(awb, o.orderNumber, 'delivered', t1, { id, cost: 2 });
          await webhook(awb, o.orderNumber, 'delivered', t1);
          await webhook(awb, o.orderNumber, 'in_transit', t0, { cost: 5 });
          assert.equal((await getOrder(w, o.id)).status, 'delivered', 'an older event never takes Delivered back');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id } }), 1);
          const row = await prisma.carrierShipment.findUniqueOrThrow({ where: { id: shipment.id } });
          assert.equal(row.shippingCost?.toFixed(2), '2.00', 'the older cost is not applied');
          const rec = await codOf(w, o.id);
          assert.equal(rec.status, 'pending');
          await setCod(w, rec.id, 'available');
          const s = await build(w);
          await issueAndSettle(w, s.id);
          const both = await assertBothPortals(w, s.id, { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '10.00', charges: '15.00', clientNet: '-5.00' });
          const line = orderLines(both.admin, o.id);
          assert.equal(line.length, 1);
          assert.equal(Number(line[0].carrierCost), 2);
          // The same events after the settlement change nothing.
          await webhook(awb, o.orderNumber, 'delivered', t1, { id, cost: 2 });
          await webhook(awb, o.orderNumber, 'in_transit', t0, { cost: 5 });
          assert.equal((await codOf(w, o.id)).status, 'settled');
          assert.equal((await adminView(w, s.id)).statement.summary.net, '5.00');
        }),
    },
    {
      name: 'FIN-0165 FIN-0077 FIN-0195 cancel and revert: nothing reaches a settlement, stock returns once, and a deletion leaves one archive record',
      run: () =>
        inWorld(async (w) => {
          const onHand = async () => {
            const a = await prisma.currentStock.aggregate({ where: { productId: w.productId }, _sum: { quantityOnHand: true } });
            return Number(a._sum.quantityOnHand ?? 0);
          };
          const start = await onHand();

          // The client cancels before approval, without a reason.
          const waiting = await staff(w, 'POST', '/oms/orders', orderBody(w, 1, 10));
          const own = await raw('POST', `/client/oms/orders/${waiting.id}/cancel`, { token: w.clientToken, body: {} });
          assert.ok(own.status < 300, `client cancel: HTTP ${own.status} ${own.text.slice(0, 300)}`);
          assert.equal((await getOrder(w, waiting.id)).status, 'cancelled');

          // Staff cancel after dispatch, with a live carrier shipment: a reason is required.
          const o = await dispatched(w);
          const awb = `M16-${o.orderNumber}`;
          await carrierShipment(o.outboundId, awb);
          assert.equal(await onHand(), start - 1);
          await refused(w, 'POST', `/oms/orders/${o.id}/cancel`, {});
          await staff(w, 'POST', `/oms/orders/${o.id}/cancel`, { reason: 'customer cancelled by phone' });
          assert.equal(await onHand(), start - 1, 'with a live shipment the stock waits for the goods');
          await staff(w, 'POST', `/oms/orders/${o.id}/cancellation/restore-stock`, {});
          assert.equal(await onHand(), start);
          await refused(w, 'POST', `/oms/orders/${o.id}/cancellation/restore-stock`, {});

          // A carrier "delivered" afterwards changes nothing.
          await webhook(awb, o.orderNumber, 'delivered', new Date());
          assert.equal((await getOrder(w, o.id)).status, 'cancelled');
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: o.id, status: { in: ['pending', 'available'] } } }), 0);

          const s = await build(w);
          const view = await adminView(w, s.id);
          assert.equal(orderLines(view, o.id).length + orderLines(view, waiting.id).length, 0, 'a cancelled order is in no settlement');
          await issueAndSettle(w, s.id);
          const both = await assertBothPortals(w, s.id, { cod: '0.00', fulfillment: '0.00', shipping: '0.00', codFee: '0.00', subscription: '10.00', charges: '10.00', clientNet: '-10.00' });
          assert.equal(JSON.stringify(both.client).includes(o.orderNumber), false);

          // Revert: status, stock and ledger come back, once.
          const preview = await staff(w, 'GET', `/oms/orders/${o.id}/cancel-revert/preview`);
          assert.equal(preview.canRevert, true, JSON.stringify(preview.blockers));
          await staff(w, 'POST', `/oms/orders/${o.id}/cancel-revert`, { reason: 'customer called back' });
          assert.notEqual((await getOrder(w, o.id)).status, 'cancelled');
          assert.equal(await onHand(), start - 1);
          await refused(w, 'POST', `/oms/orders/${o.id}/cancel-revert`, { reason: 'customer called back' });
          const ledger = await prisma.inventoryLedger.findMany({ where: { referenceId: o.outboundId }, select: { idempotencyKey: true } });
          assert.equal(new Set(ledger.map((l) => l.idempotencyKey)).size, ledger.length, 'no duplicate movement');

          // Delete the never-dispatched cancelled order: nothing stays behind but the archive record.
          const check = await staff(w, 'GET', `/oms/orders/${waiting.id}/delete-check`);
          assert.ok(check, 'delete check answers');
          const gone = await attempt(w, 'DELETE', `/oms/orders/${waiting.id}`, { reason: 'entered twice' });
          assert.ok(gone.status < 300, `delete: HTTP ${gone.status} ${gone.text.slice(0, 300)}`);
          assert.equal(await prisma.omsOrder.count({ where: { id: waiting.id } }), 0);
          assert.equal(await prisma.omsOrderLine.count({ where: { omsOrderId: waiting.id } }), 0);
          assert.equal(await prisma.codRecord.count({ where: { omsOrderId: waiting.id } }), 0);
          assert.equal(await prisma.omsDeletedOrderArchive.count({ where: { omsOrderId: waiting.id } }), 1);
        }),
    },
    {
      name: 'FIN-0166 an order that becomes eligible after its subscription was settled joins the next settlement; the subscription is not charged again',
      run: () =>
        inWorld(async (w) => {
          const first = await available(w);
          const late = await delivered(w);
          const s1 = await build(w);
          assert.equal(orderLines(await adminView(w, s1.id), late.id).length, 0, 'a Pending COD waits');
          await issueAndSettle(w, s1.id);
          await assertBothPortals(w, s1.id, { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '10.00', charges: '15.00', clientNet: '-5.00' });
          await setCod(w, late.codId, 'available');
          const s2 = await build(w);
          const view = await adminView(w, s2.id);
          assert.equal(orderLines(view, late.id).length, 1);
          assert.equal(orderLines(view, first.id).length, 0);
          assert.equal(view.lines.filter((l: any) => l.lineType === 'subscription_cycle').length, 0);
          await issueAndSettle(w, s2.id);
          await assertBothPortals(w, s2.id, { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '0.00', charges: '5.00', clientNet: '5.00' });
          await assertBothPortals(w, s1.id, { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '10.00', charges: '15.00', clientNet: '-5.00' });
        }),
    },
    {
      name: 'FIN-0167 FIN-0160 FIN-0020 FIN-0120 FIN-0140 positive example: 10 x 10 USD COD, charges 60, net 40 (client) / -40 (admin), margin 10',
      run: () =>
        inWorld(async (w) => {
          const orders: Array<{ id: string }> = [];
          for (let i = 0; i < 10; i += 1) {
            const o = await dispatched(w);
            await carrierShipment(o.outboundId, `M16-${o.orderNumber}`);
            await staff(w, 'POST', `/oms/orders/${o.id}/adjust-carrier-cost`, { amount: 2, currency: 'USD', reason: 'carrier invoice' });
            await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
            await setCod(w, (await codOf(w, o.id)).id, 'available');
            orders.push(o);
          }
          const s = await build(w);
          await issueAndSettle(w, s.id);
          const both = await assertBothPortals(w, s.id, { cod: '100.00', fulfillment: '10.00', shipping: '30.00', codFee: '10.00', subscription: '10.00', charges: '60.00', clientNet: '40.00' });
          assert.equal(both.admin.statement.summary.whoOwes, both.client.statement.summary.whoOwes);
          const rows: any[] = both.admin.statement.tables.find((t: any) => t.key === 'oms').rows;
          const total = (k: string) => rows.reduce((t, r) => t + Number(r[k]), 0);
          assert.equal(rows.length, 10);
          assert.equal(total('carrierCost'), 20);
          assert.equal(total('margin'), 10);
          // FIN-0003 / FIN-0140: the client never receives the carrier cost or the margin.
          const text = (await clientView(w, s.id)).text;
          assert.equal(/carrierCost|carrier_cost|margin/i.test(text), false);
          const list = await raw('GET', '/client/settlements', { token: w.clientToken });
          assert.equal(list.data.items.length, 1);
          const dash = await staff(w, 'GET', `/finance/settlements/dashboard?companyId=${w.companyId}`);
          assert.ok(dash, 'the dashboard answers for the client');
        }),
    },
    {
      name: 'FIN-0168 negative example: everything returned, the client owes the fees and the subscription',
      run: () =>
        inWorld(async (w) => {
          for (let i = 0; i < 3; i += 1) {
            const o = await dispatched(w);
            await failedAndReturned(w, o.id);
          }
          const s = await build(w);
          await issueAndSettle(w, s.id);
          const both = await assertBothPortals(w, s.id, { cod: '0.00', fulfillment: '3.00', shipping: '9.00', codFee: '0.00', subscription: '10.00', charges: '22.00', clientNet: '-22.00' });
          assert.match(String(both.client.statement.summary.whoOwes), /client/i);
        }),
    },
    {
      name: 'FIN-0169 FIN-0040 FIN-0090 FIN-0091 COD settled through its settlement: it shows settled with the link, every way back is refused, the totals stay',
      run: () =>
        inWorld(async (w) => {
          const o = await delivered(w);
          assert.equal((await codOf(w, o.id)).status, 'pending');
          await setCod(w, o.codId, 'available');
          const s = await build(w);
          await refused(w, 'PATCH', `/cod/records/${o.codId}/status`, { status: 'pending' });
          await issueAndSettle(w, s.id);
          const expected: Expected = { cod: '10.00', fulfillment: '1.00', shipping: '3.00', codFee: '1.00', subscription: '10.00', charges: '15.00', clientNet: '-5.00' };
          await assertBothPortals(w, s.id, expected);
          const rec = await codOf(w, o.id);
          assert.equal(rec.status, 'settled');
          assert.equal(rec.settlement?.id, s.id, 'the COD links to its settlement');

          for (const status of ['pending', 'available', 'paid_out', 'settled']) {
            await refused(w, 'PATCH', `/cod/records/${o.codId}/status`, { status });
          }
          await refused(w, 'POST', `/cod/records/${o.codId}/adjustments`, { amount: -1, reason: 'late change' });
          await refused(w, 'POST', `/oms/orders/${o.id}/delivery-revert`, { reason: 'delivered by mistake' });
          await refused(w, 'POST', `/oms/orders/${o.id}/cancel`, { reason: 'too late' });
          await refused(w, 'POST', `/finance/settlements/${s.id}/settle`, { paymentReference: 'TRX-again' });
          await refused(w, 'POST', `/finance/settlements/${s.id}/cancel`, { reason: 'undo' });
          const line = (await adminView(w, s.id)).lines.find((l: any) => l.sourceId === o.id);
          await refused(w, 'POST', `/finance/settlements/${s.id}/lines/${line.id}/remove`, { reason: 'undo' });
          // FIN-0091: the retired money systems accept nothing.
          const pay = await raw('POST', '/client/finances/payouts/request', { token: w.clientToken, body: { amount: 1 } });
          assert.ok(pay.status >= 400 && pay.status < 500, `payout request: HTTP ${pay.status}`);

          // A return of the settled order never changes its COD or the settled numbers.
          const back = await attempt(w, 'POST', '/oms/returns', { omsOrderId: o.id, reason: 'late return', lines: [{ productId: w.productId, quantity: 1 }] });
          if (back.status < 300) await attempt(w, 'POST', `/oms/orders/${o.id}/confirm-return-receipt`, {});
          assert.ok(back.status < 500, `return of a settled order: HTTP ${back.status} ${back.text.slice(0, 300)}`);
          const after = await codOf(w, o.id);
          assert.equal(after.status, 'settled');
          assert.equal(after.settlement?.id, s.id);
          await assertBothPortals(w, s.id, expected);
          const next = await build(w);
          assert.equal(orderLines(await adminView(w, next.id), o.id).length, 0, 'the order is never charged twice');
        }),
    },
    // ---- Parent integration cases: the children of an area verified together. ----
    {
      name: 'FIN-0001 foundations together: roles read or write only what they may, money rounds half up, the change is audited, another client sees nothing',
      run: () =>
        inWorld(async (w) => {
          const o = await available(w, 10.05);
          const s = await build(w);
          const staffToken = async (systemRole: string) => {
            const email = `m16-${systemRole}-${uid()}@emdad.example`;
            await admin('POST', '/users', { kind: 'system', email, fullName: 'Scenario staff', password: CLIENT_PASSWORD, systemRole });
            return (await raw('POST', '/auth/login', { body: { email, password: CLIENT_PASSWORD } })).data.access_token as string;
          };
          const operator = await staffToken('worker');
          assert.equal((await raw('GET', `/finance/settlements/${s.id}`, { token: operator, companyId: w.companyId })).status, 403);
          assert.equal((await raw('POST', `/finance/settlements/${s.id}/issue`, { token: operator, companyId: w.companyId, body: {} })).status, 403);
          const accountant = await staffToken('accountant');
          assert.equal((await raw('GET', `/finance/settlements/${s.id}`, { token: accountant, companyId: w.companyId })).status, 200);
          const draft = await raw('GET', `/client/settlements/${s.id}`, { token: w.clientToken });
          assert.equal(draft.status, 404, 'the client never sees a draft');
          const anon = await raw('GET', `/finance/settlements/${s.id}`, { token: w.clientToken });
          assert.ok(anon.status === 401 || anon.status === 403, `client token on the admin API: HTTP ${anon.status}`);
          await issueAndSettle(w, s.id);
          // COD fee 10 % of 10.05 = 1.005, rounded half up to 1.01.
          await assertBothPortals(w, s.id, { cod: '10.05', fulfillment: '1.00', shipping: '3.00', codFee: '1.01', subscription: '10.00', charges: '15.01', clientNet: '-4.96' });
          const other = await newClient();
          try {
            assert.equal((await raw('GET', `/client/settlements/${s.id}`, { token: other.clientToken })).status, 404);
          } finally {
            await other.archive();
          }
          const audits = await prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*)::bigint AS n FROM audit_logs WHERE resource_id = ${s.id}::uuid AND action LIKE 'finance.settlement.%'`;
          assert.ok(Number(audits[0].n) >= 3, 'created, issued and settled are audited');
          assert.equal((await codOf(w, o.id)).status, 'settled');
        }),
    },
    {
      name: 'FIN-0011 (D-139) an outbound order with an unmeasured product is accepted from the client page and API, waits at admin approval and continues once measured; inbound approval is never held',
      run: () =>
        inWorld(async (w) => {
          // Weight only: not measured (weight, length, width and height are all needed).
          const p = await staff(w, 'POST', '/products', { companyId: w.companyId, name: `Unmeasured outbound ${uid()}`, weightKg: 1 });
          const found = await staff(w, 'GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=input&status=active&limit=1`);
          const inputId = (Array.isArray(found) ? found : (found?.items ?? found?.data ?? []))[0].id as string;
          // Inbound is approved as usual: that is how the product arrives to be measured.
          const inbound = await staff(w, 'POST', '/inbound-orders', {
            companyId: w.companyId,
            expectedArrivalDate: today(),
            executionMode: 'admin',
            executionPlan: { warehouseId: WAREHOUSE_ID, receivingDockId: inputId, lines: [{ productId: p.id, expectedQty: 5, putaway: [{ locationId: w.storageId, qty: 5 }] }] },
            lines: [{ productId: p.id, expectedQuantity: 5 }],
          });
          for (const step of ['approve', 'complete-receiving', 'complete-putaway']) {
            await staff(w, 'POST', `/inbound-orders/${inbound.id}/${step}`, {});
          }

          // Client page: accepted, waiting for approval, and named as still to measure.
          const page = await raw('POST', '/client/outbound-orders', {
            token: w.clientToken,
            body: { destinationAddress: 'Damascus', requiredShipDate: today(), lines: [{ productId: p.id, requestedQuantity: 1 }] },
          });
          assert.ok(page.status < 300, `client outbound: HTTP ${page.status} ${page.text.slice(0, 300)}`);
          const viewed = await staff(w, 'GET', `/outbound-orders/${page.data.id}`);
          assert.equal(viewed.status, 'pending_approval');
          assert.deepEqual(viewed.needsMeasuring, [p.sku], 'the order page names the product to measure');
          const listed = await staff(w, 'GET', `/outbound-orders?limit=50`);
          const row = (listed.items ?? []).find((o: { id: string }) => o.id === page.data.id);
          assert.deepEqual(row?.needsMeasuring, [p.sku], 'the list names it too');

          // Client API: accepted, and the store gets its order number and reference back.
          const key = await raw('POST', '/client/apis', { token: w.clientToken, body: { name: `M16 outbound ${uid()}`, scope: 'outbound' } });
          assert.ok(key.status < 300, `api key: HTTP ${key.status} ${key.text.slice(0, 300)}`);
          const ref = `M16-OUT-${uid()}`;
          const api = await raw('POST', '/v1/outbound/orders', {
            headers: { 'x-api-key': key.data.apiKey, 'x-api-secret': key.data.apiSecret },
            body: { externalOrderId: ref, destination: 'Damascus', requiredShipDate: today(), lines: [{ sku: p.sku, quantity: 1 }] },
          });
          assert.ok(api.status < 300, `API outbound: HTTP ${api.status} ${api.text.slice(0, 300)}`);
          assert.match(String(api.data.orderNumber), /^OUT-/);
          assert.equal(api.data.externalOrderId, ref);

          // Admin approval (Approve and Confirm) waits for the measurements.
          const hold = await refused(w, 'POST', `/outbound-orders/${page.data.id}/approve`, {});
          assert.match(hold.text, /Waiting for measurements/);
          assert.match(hold.text, new RegExp(p.sku));
          await refused(w, 'POST', `/outbound-orders/${page.data.id}/confirm`, { warehouseId: WAREHOUSE_ID });
          assert.equal((await staff(w, 'GET', `/outbound-orders/${page.data.id}`)).status, 'pending_approval');

          // Measured on the product form: the order is approved and the warehouse work starts.
          await staff(w, 'PATCH', `/products/${p.id}`, { lengthCm: 10, widthCm: 10, heightCm: 10 });
          assert.deepEqual((await staff(w, 'GET', `/outbound-orders/${page.data.id}`)).needsMeasuring, []);
          await staff(w, 'POST', `/outbound-orders/${page.data.id}/approve`, {});
          assert.equal((await staff(w, 'GET', `/outbound-orders/${page.data.id}`)).status, 'picking');
        }),
    },
    {
      name: 'FIN-0010 FIN-0021 FIN-0025 FIN-0020 order data together: admin and client creation store payment, COD and the previewed fee (or mark it), and the settlement charges exactly that',
      run: () =>
        inWorld(async (w) => {
          const unmeasured = await staff(w, 'POST', '/products', { companyId: w.companyId, name: `Unmeasured ${uid()}` });
          // FIN-0011 (owner 2026-12-13): the order is accepted and marked; it waits at approval until measured.
          const held = await staff(w, 'POST', '/oms/orders', { ...orderBody(w, 1, 10), lines: [{ productId: unmeasured.id, requestedQuantity: 1, unitPrice: 10 }] });
          assert.deepEqual(held.needsMeasuring, [unmeasured.sku], 'the accepted order names the product to measure');
          await staff(w, 'POST', `/oms/orders/${held.id}/confirm`, {});
          const hold = await refused(w, 'POST', `/oms/orders/${held.id}/approve`, {});
          assert.match(hold.text, /Waiting for measurements/);
          const preview = await attempt(w, 'POST', '/shipping/fee-rates/preview', { scope: 'local', companyId: w.companyId, governorate: 'إدلب', cityRegion: 'أبو الظهور', townNeighborhood: 'أبو الظهور', weightKg: 1 });
          assert.ok(preview.status < 300 || /NO_FEE_RATE/.test(preview.text), `preview: HTTP ${preview.status} ${preview.text.slice(0, 300)}`);
          const { shippingFee: _fee, ...noFee } = orderBody(w, 1, 10);
          const byAdmin = await staff(w, 'POST', '/oms/orders', noFee);
          const { companyId: _c, currency: _u, requiredShipDate, ...rest } = noFee;
          const byClient = await raw('POST', '/client/oms/orders', { token: w.clientToken, body: { ...rest, requiredShipDate } });
          assert.ok(byClient.status < 300, `client create: HTTP ${byClient.status} ${byClient.text.slice(0, 300)}`);
          const fees: string[] = [];
          for (const id of [byAdmin.id as string, byClient.data.id as string]) {
            const row = await prisma.omsOrder.findUniqueOrThrow({ where: { id } });
            assert.equal(row.paymentMethod, 'COD');
            assert.equal(row.codAmount?.toFixed(2), '10.00');
            assert.ok(row.shippingFee != null, 'a fee is stored on every creation path');
            const marked = await prisma.financeMissingValue.count({ where: { entityId: id, status: 'open' } });
            if (row.shippingFee.isZero()) assert.ok(marked >= 1, 'a defaulted fee is marked for finance');
            fees.push(row.shippingFee.toFixed(2));
          }
          assert.equal(fees[0], fees[1], 'both creation paths price the same order the same');
          if (preview.status >= 300) assert.equal(fees[0], '0.00', 'without a rate the order gets the marked default');
          else {
            const previewed = preview.data?.fee ?? preview.data?.shippingFee ?? preview.data?.amount;
            if (previewed != null) assert.equal(fees[0], Number(previewed).toFixed(2), 'the stored fee is the previewed fee');
          }
          // The settlement charges exactly the stored fee.
          const o = await ship(w, byAdmin);
          await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
          await setCod(w, (await codOf(w, o.id)).id, 'available');
          const s = await build(w);
          assert.equal(orderLines(await adminView(w, s.id), o.id)[0].shippingFee, fees[0]);
        }),
    },
    {
      name: 'FIN-0060 FIN-0075 plan and eligibility together: no client without a plan, a changed rate never reprices a dispatched order, a suspended client is read only',
      run: () =>
        inWorld(async (w) => {
          const noPlan = await raw('POST', '/companies', { token: adminToken, body: { name: 'Finance Without Plan', contactEmail: `m16-noplan-${uid()}@emdad.example`, country: 'Syria', city: 'Damascus' } });
          assert.equal(noPlan.status, 400, `a client needs a plan: HTTP ${noPlan.status}`);
          const before = await dispatched(w);
          const plan = await prisma.billingPlan.findFirstOrThrow({ where: { companyId: w.companyId, active: true } });
          const zero = { baseWeightKg: 0, baseUnits: 0, basePrice: 0, weightStepKg: 0, weightStepPrice: 0, unitStep: 0, unitStepPrice: 0 };
          await staff(w, 'PATCH', `/billing/plans/${plan.id}`, { rules: { inbound: zero, outbound: zero, oms: { ...zero, baseWeightKg: 1000, baseUnits: 1000, basePrice: 2 } } });
          const after = await dispatched(w);
          const waiting = await dispatched(w);
          for (const o of [before, after]) {
            await staff(w, 'POST', `/oms/orders/${o.id}/delivered`, {});
            await setCod(w, (await codOf(w, o.id)).id, 'available');
          }
          const s = await build(w);
          const view = await adminView(w, s.id);
          assert.equal(orderLines(view, waiting.id).length, 0, 'an order not yet delivered is not eligible');
          await issueAndSettle(w, s.id);
          await assertBothPortals(w, s.id, { cod: '20.00', fulfillment: '3.00', shipping: '6.00', codFee: '2.00', subscription: '10.00', charges: '21.00', clientNet: '-1.00' });
          await admin('POST', `/companies/${w.companyId}/suspend`, { reason: 'scenario check' });
          const create = await raw('POST', '/client/oms/orders', { token: w.clientToken, body: { requiredShipDate: today() } });
          assert.equal(create.status, 403, `a suspended client cannot order: HTTP ${create.status} ${create.text.slice(0, 200)}`);
          await clientView(w, s.id);
        }),
    },
    {
      name: 'FIN-0090 FIN-0091 FIN-0120 FIN-0122 FIN-0140 the settlement engine and both portals together: edit, cancel after issue, rebuild, settle, correct, export',
      run: () =>
        inWorld(async (w) => {
          const o = await available(w);
          const first = await build(w);
          let view = await adminView(w, first.id);
          const line = orderLines(view, o.id)[0];
          await staff(w, 'POST', `/finance/settlements/${first.id}/lines/${line.id}/remove`, {});
          await staff(w, 'POST', `/finance/settlements/${first.id}/items`, { items: [{ sourceType: 'oms_order', sourceId: o.id }] });
          await staff(w, 'POST', `/finance/settlements/${first.id}/custom-lines`, { description: 'Goodwill', amount: '2', reason: 'late pickup' });
          view = await adminView(w, first.id);
          await staff(w, 'PATCH', `/finance/settlements/${first.id}/lines/${orderLines(view, o.id)[0].id}/shipping-fee`, { shippingFee: '4.00', reason: 'remote area' });
          await staff(w, 'POST', `/finance/settlements/${first.id}/issue`, {});
          await staff(w, 'POST', `/finance/settlements/${first.id}/cancel`, { reason: 'issued too early' });
          const second = await build(w);
          view = await adminView(w, second.id);
          assert.equal(orderLines(view, o.id).length, 1, 'a cancelled settlement frees its items');
          assert.equal(orderLines(view, o.id)[0].shippingFee, '4.00', 'the edited fee stays on the order');
          await staff(w, 'POST', `/finance/settlements/${second.id}/custom-lines`, { description: 'Goodwill', amount: '2', reason: 'late pickup' });
          await issueAndSettle(w, second.id);
          const expected = { cod: '10.00', fulfillment: '1.00', shipping: '4.00', codFee: '1.00', subscription: '10.00', charges: '16.00', clientNet: '-4.00' };
          const both = await assertBothPortals(w, second.id, expected);
          const third = await staff(w, 'POST', '/finance/settlements', { companyId: w.companyId });
          const settled = orderLines(both.admin, o.id)[0];
          await staff(w, 'POST', `/finance/settlements/${third.id}/correction-lines`, { correctsLineId: settled.id, amount: '1', reason: 'shipping overcharged' });
          await issueAndSettle(w, third.id);
          assert.equal((await adminView(w, third.id)).statement.summary.net, '-1.00');
          assert.equal((await clientView(w, third.id)).data.statement.summary.net, '1.00');
          await assertBothPortals(w, second.id, expected);
          const adminCsv = await attempt(w, 'GET', `/finance/settlements/${second.id}/export?format=csv`);
          const clientCsv = await raw('GET', `/client/settlements/${second.id}/export?format=csv`, { token: w.clientToken });
          assert.equal(adminCsv.status, 200);
          assert.equal(clientCsv.status, 200);
          assert.equal(csvNet(adminCsv.text), 4, 'the admin export adds up to the net in the admin sign');
          assert.equal(csvNet(clientCsv.text), -4, 'the client export adds up to the net in the client sign');
          assert.equal(/carrier|margin/i.test(clientCsv.text), false);
        }),
    },
    // M1-05 (D-129, D-134): one-click return and partial receipt, on the same booted application.
    ...m105Cases<World>(prisma, {
      inWorld,
      newOrder: (w, quantity, unitPrice) => staff(w, 'POST', '/oms/orders', orderBody(w, quantity, unitPrice)),
      ship,
      staff,
      attempt,
      clientGet: (w, url) => raw('GET', url, { token: w.clientToken }),
      getOrder,
      codOf,
      setCod,
      build,
      adminView,
      issueAndSettle,
      assertBothPortals,
      orderLines,
      companyOf: (w) => w.companyId,
      productOf: (w) => w.productId,
    }),
    // D-138 (Fix A): undo a confirmed return, ship again, carrier costs of every attempt, on the same booted application.
    ...d138Cases<World>(prisma, {
      inWorld,
      dispatched,
      staff,
      getOrder,
      codOf,
      setCod,
      build,
      adminView,
      issueAndSettle,
      orderLines,
      companyOf: (w) => w.companyId,
      productOf: (w) => w.productId,
    }),
    // M1-06 (D-132, D-136): fixed read-only roles and hidden money fields, on the same booted application.
    ...m106Cases<World>(prisma, {
      inWorld,
      dispatched,
      build,
      raw,
      admin: (method, url, body) => admin(method, url, body),
      companyOf: (w) => w.companyId,
      productOf: (w) => w.productId,
    }),
  ];
}
