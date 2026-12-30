/** D-168 (task A10): the real send, re-ship and bulk job, with the real adapters over a connection that stays here. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { HttpException } from '@nestjs/common';

import { EncryptionService } from '../../common/crypto/encryption.service';
import { OutboundService } from '../../modules/outbound/outbound.service';
import { ClientOmsOrdersService } from '../../modules/client-portal/oms/client-oms-orders.service';
import { OmsOrdersService } from '../../modules/oms/oms-orders.service';
import { OmsWaybillService } from '../../modules/oms/oms-waybill.service';
import { BulkShippingService } from '../../modules/shipping/bulk-shipping.service';
import { CarrierEventsService } from '../../modules/shipping/carrier-events.service';
import { ShippingController } from '../../modules/shipping/shipping.controller';
import { ShippingProviderRegistry } from '../../modules/shipping/shipping-provider.registry';
import { ShippingSyncScheduler } from '../../modules/shipping/shipping-sync.scheduler';
import { ShippingTrackingService } from '../../modules/shipping/shipping-tracking.service';
import { ShippingWebhookController } from '../../modules/shipping/shipping-webhook.controller';
import { SilaSyApiError } from '../../modules/shipping/providers/sila-sy/sila-sy.http-client';
import { ShippingService } from '../../modules/shipping/shipping.service';
import { ADAPTERS, recordingHttp, TARABUT, type Courier } from './carrier-http';
import { at, refusalOf } from './lira-a-create.cases';
import type { LiraWorld } from './lira-app';
import { countQueries, type LiraCase, type LiraCtx } from './lira-harness';

const MERSAL = '268f9ddf-a3b8-44bf-8bb3-cf06b2f22f1f';
const SILA_JOUD = '3237a246-e521-461a-9417-ad859176e846';
const CREATE = ['createShipment', 'cargos', 'create_order', 'shipments'];
type Code = keyof typeof ADAPTERS;

/** Every carrier connected, and every call it would get. No request can leave: each adapter's connection is replaced. */
export async function carriers(w: LiraWorld, courier: Courier = { id: TARABUT, name: 'TARABUT' }) {
  const { sent, http } = recordingHttp(courier);
  const registry = w.app.get(ShippingProviderRegistry);
  const secret = w.app.get(EncryptionService).encrypt('sila_live_test');
  for (const code of Object.keys(ADAPTERS) as Code[]) {
    (registry.get(code) as unknown as { http: unknown }).http = http;
    const row = await w.prisma.shippingProvider.update({ where: { code }, data: { enabled: true, liraCodAllowed: null } });
    const data = { status: 'connected' as const, encryptedUsername: secret, encryptedPassword: secret };
    await w.prisma.shippingProviderConnection.upsert({ where: { providerId: row.id }, create: { providerId: row.id, ...data }, update: data });
  }
  await w.prisma.shippingOriginAddress.upsert({
    where: { id: 'default' }, update: {},
    create: { id: 'default', contactName: 'Emdad', phone: '+963944000000', city: 'دمشق', district: 'المزة', street: 'Warehouse street 1', lat: 33.5, lng: 36.25 },
  });
  return { sent, created: () => sent.filter((r) => CREATE.includes(r.path)).map((r) => r.body as Record<string, any>) };
}

/** An approved order with its shipping details saved, ready to be sent. */
export async function ready(w: LiraWorld, code: string, over: object = { currency: 'SYP' }, details: object = {}) {
  const { id } = await w.create(over);
  await w.approve(id);
  const outboundId = (await w.read(id)).outboundOrder!.id;
  const serviceId = code in ADAPTERS ? ADAPTERS[code as Code][1] : null;
  await w.prisma.outboundOrder.update({
    where: { id: outboundId },
    data: {
      status: 'ready_to_ship', shippingMethod: 'carrier', shippingProviderCode: code, shippingServiceId: serviceId, shippingPackageType: 'box', shippingContents: 'Goods',
      shippingDeliveryType: 'address', shippingPickupType: 'address', shippingPayer: 'sender', shippingWeightKg: 2, shippingReceiverLat: 33.52, shippingReceiverLng: 36.28,
      shippingQuotedPrice: 3.5, shippingQuotedCurrency: 'USD', shippingPhoneCountry: '963', babelNeighbourhoodId: 6, ...details,
    },
  });
  return { id, outboundId };
}
/** `at`, and no carrier stays connected for the next case. */
export const withCarriersAt = (currency: 'USD' | 'SYP_NEW', rate: number, fn: (w: LiraWorld, ctx: LiraCtx) => Promise<void>) =>
  at(currency, rate, async (w, ctx) => {
    try {
      await fn(w, ctx);
    } finally {
      await w.prisma.shippingProviderConnection.updateMany({ data: { status: 'disconnected' } });
      await w.prisma.shippingProvider.updateMany({ data: { liraCodAllowed: null } });
      shipping(w).forgetQuotes();
    }
  });
const shipping = (w: LiraWorld) => w.app.get(ShippingService);
export const shipment = (w: LiraWorld, outboundOrderId: string) =>
  w.prisma.carrierShipment.findFirstOrThrow({ where: { outboundOrderId }, orderBy: { createdAt: 'desc' } });
const PREPAID = { currency: 'SYP', paymentMethod: 'PREPAID' };
const DOLLARS = (w: LiraWorld) => ({ currency: 'USD', lines: [{ productId: w.product.id, requestedQuantity: 1, unitPrice: 45.5 }] });

/** Sends one order and gives back what the carrier was asked to create, and the shipment row. */
async function send(w: LiraWorld, box: Awaited<ReturnType<typeof carriers>>, code: string, over?: object, details?: object) {
  const o = await ready(w, code, over, details);
  const before = box.created().length;
  await shipping(w).ensureShipmentForOutbound(o.outboundId);
  return { ...o, asked: box.created().slice(before), row: await shipment(w, o.outboundId) };
}
const cod = (body: Record<string, any>) => body.shipment?.cod ?? body.pay_on_delivery ?? body.cod ?? { cost: body.cost, paid: body.paid };

const prices = async (w: LiraWorld, over: object) =>
  (await shipping(w).quoteDestinationRates({ governorate: 'دمشق', city: 'دمشق', neighborhood: 'أبو رمانة', packageType: 'box', weightKg: 2, deliveryType: 'address', ...over } as never)).quotes;

export const liraCarrierCases: LiraCase[] = [
  {
    name: 'A10 1, 2: Babel is told 3,000 new lira, and exactly the same when it is sent again after a failed delivery',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w);
      const first = await send(w, box, 'BABEL_EXPRESS');
      assert.equal(first.row.status, 'created', first.row.lastErrorSafe ?? '');
      assert.deepEqual(cod(first.asked[0]), { amount: 3000, currency: 'SYP', isNewSYP: true });
      const again = await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: first.outboundId });
      assert.equal(again.ok, true, again.message);
      assert.deepEqual(cod(box.created().at(-1)!), { amount: 3000, currency: 'SYP', isNewSYP: true });
    }),
  },
  {
    name: "A10 3, 4: Joud's direct connection: a lira COD is refused before any call, also on a second send; a prepaid order is sent",
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w);
      const refused = await send(w, box, 'DELIVERY_JOUD');
      assert.deepEqual([refused.asked.length, box.sent.length, refused.row.status], [0, 0, 'failed']);
      assert.match(refused.row.lastErrorSafe!, /lira/i);
      assert.match(refused.row.lastErrorSafe!, /[\u0600-\u06FF]/);
      const again = await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: refused.outboundId });
      assert.deepEqual([again.ok, box.sent.length], [false, 0]);
      const prepaid = await send(w, box, 'DELIVERY_JOUD', PREPAID);
      assert.equal(prepaid.row.status, 'created', prepaid.row.lastErrorSafe ?? '');
      assert.deepEqual(cod(prepaid.asked[0]), { cost: 0, paid: true });
    }),
  },
  {
    name: 'A10 5: Sila with courier Joud, and Fatih direct: 3,000 SYP, and SYP_NEW is in no request',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w, { id: SILA_JOUD, name: 'Deliveroo Joud' });
      const sila = await send(w, box, 'SILA_SY', undefined, { shippingServiceId: `SILA_SY:${SILA_JOUD}:7` });
      assert.equal(sila.row.status, 'created', sila.row.lastErrorSafe ?? '');
      assert.deepEqual(cod(sila.asked[0]), { amount: 3000, currency: 'SYP' });
      const fatih = await send(w, box, 'FATIH_CARGO');
      assert.equal(fatih.row.status, 'created', fatih.row.lastErrorSafe ?? '');
      assert.deepEqual(cod(fatih.asked[0]), { amount: 3000, currency: 'SYP' });
      assert.doesNotMatch(JSON.stringify(box.sent), /SYP_NEW/);
    }),
  },
  {
    name: 'A10 6: Mersal through Sila: a lira COD is refused and a prepaid order is sent; a new courier known only from the live answer too',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w, { id: MERSAL, name: 'Mersal' });
      const details = { shippingServiceId: `SILA_SY:${MERSAL}:7` };
      const refused = await send(w, box, 'SILA_SY', undefined, details);
      assert.deepEqual([refused.asked.length, refused.row.status], [0, 'failed']);
      assert.match(refused.row.lastErrorSafe!, /dollars only/);
      assert.equal((await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: refused.outboundId })).ok, false);
      assert.equal((await send(w, box, 'SILA_SY', PREPAID, details)).row.status, 'created');
      const unknownId = '11111111-2222-4333-8444-555555555555';
      const live = await carriers(w, { id: unknownId, name: 'Mersal Express' });
      const byName = await send(w, live, 'SILA_SY', undefined, { shippingServiceId: `SILA_SY:${unknownId}:7` });
      assert.deepEqual([byName.asked.length, byName.row.status], [0, 'failed']);
      assert.match(byName.row.lastErrorSafe!, /dollars only/);
    }),
  },
  {
    name: 'A10 7: an old row with the code SYP is refused on both paths and never sent as old lira',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w);
      const o = await ready(w, 'BABEL_EXPRESS');
      // The database refuses to change a saved currency, so a row from before is planted past its triggers.
      await w.prisma.$transaction([
        w.prisma.$executeRaw`SET LOCAL session_replication_role = replica`,
        w.prisma.$executeRaw`UPDATE oms_orders SET currency = 'SYP', fee_estimate_rate = NULL WHERE id = ${o.id}::uuid`,
        w.prisma.$executeRaw`UPDATE outbound_orders SET currency = 'SYP' WHERE id = ${o.outboundId}::uuid`,
      ]);
      await shipping(w).ensureShipmentForOutbound(o.outboundId);
      const row = await shipment(w, o.outboundId);
      assert.match(row.lastErrorSafe!, /before the change/);
      assert.equal((await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: o.outboundId })).ok, false);
      assert.equal(box.sent.length, 0);
    }),
  },
  {
    name: 'A10 8: a dollar order: 45.50 USD to every carrier, on both paths',
    run: withCarriersAt('USD', 120, async (w) => {
      const box = await carriers(w);
      const expected: Record<Code, object> = {
        BABEL_EXPRESS: { amount: 45.5, currency: 'USD' }, SILA_SY: { amount: 45.5, currency: 'USD' },
        FATIH_CARGO: { amount: 45.5, currency: 'USD' }, DELIVERY_JOUD: { cost: 45.5, paid: false },
      };
      for (const code of Object.keys(ADAPTERS) as Code[]) {
        const o = await send(w, box, code, DOLLARS(w));
        assert.equal(o.row.status, 'created', o.row.lastErrorSafe ?? '');
        assert.deepEqual(cod(o.asked[0]), expected[code]);
        assert.equal((await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: o.outboundId })).ok, true);
        assert.deepEqual(cod(box.created().at(-1)!), expected[code]);
      }
    }),
  },
  {
    name: 'A10: the recipient pays shipping through Sila: a dollar fee is never added to a lira COD',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w);
      for (const shippingQuotedCurrency of ['USD', null]) {
        const o = await send(w, box, 'SILA_SY', undefined, { shippingPayer: 'receiver', shippingQuotedCurrency });
        assert.deepEqual([o.asked.length, o.row.status], [0, 'failed']);
      }
      const o = await send(w, box, 'SILA_SY', undefined, { shippingPayer: 'receiver', shippingQuotedPrice: 480, shippingQuotedCurrency: 'SYP_NEW' });
      assert.deepEqual(cod(o.asked[0]), { amount: 3480, currency: 'SYP' });
    }),
  },
  {
    name: 'A10 9: a bulk send of 5 with two that may not collect lira: 3 sent, 2 listed with their reason; the check adds no query per order',
    run: withCarriersAt('SYP_NEW', 120, async (w, ctx) => {
      const box = await carriers(w);
      const orders = [];
      for (const code of ['BABEL_EXPRESS', 'BABEL_EXPRESS', 'FATIH_CARGO', 'DELIVERY_JOUD', 'DELIVERY_JOUD']) orders.push({ code, ...(await ready(w, code)) });
      const bulk = w.app.get(BulkShippingService);
      const job = await bulk.confirmAndStart(w.admin.id, orders.map((o) => ({ outboundOrderId: o.outboundId, providerCode: o.code })) as never);
      let view = job;
      for (let i = 0; i < 100 && !view.completedAt; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        view = await bulk.getJob(job.id);
      }
      assert.deepEqual([view.successCount, view.failedCount, box.created().length], [3, 2, 3]);
      const failed = view.items.filter((i: { status: string }) => i.status === 'failed');
      assert.ok(failed.every((i: { lastErrorSafe: string | null }) => /lira/i.test(i.lastErrorSafe ?? '')));
      const one = await ready(w, 'BABEL_EXPRESS');
      const liraQueries = await countQueries(ctx, () => shipping(w).ensureShipmentForOutbound(one.outboundId));
      const free = await ready(w, 'BABEL_EXPRESS', PREPAID);
      assert.ok(liraQueries <= (await countQueries(ctx, () => shipping(w).ensureShipmentForOutbound(free.outboundId))) + 1);
    }),
  },
  {
    name: 'A10 10, 11: "May collect lira" off for Babel stops the next lira COD and not a prepaid order; only a super admin, with a reason, audited',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const box = await carriers(w);
      const api = w.app.get(ShippingController);
      const press = (user: LiraWorld['admin'], body: object, code = 'BABEL_EXPRESS') => refusalOf(Promise.resolve().then(() => api.setProviderLiraCod(code, body as never, user)));
      const shown = async (code: string) => (await api.listProviders()).find((p) => p.code === code)?.liraCodAllowed;
      assert.deepEqual([await shown('BABEL_EXPRESS'), await shown('SILA_SY'), await shown('FATIH_CARGO'), await shown('DELIVERY_JOUD')], [true, true, true, false]);
      assert.match((await press(w.manager, { allowed: false, reason: 'Test' })).message ?? '', /super admin/i);
      assert.match((await press(w.admin, { allowed: false, reason: ' ' })).message ?? '', /reason/i);
      assert.match((await press(w.admin, { allowed: 'no', reason: 'Test' })).message ?? '', /on or off/i);
      assert.match((await press(w.admin, { allowed: false, reason: 'Test' }, 'NOBODY')).message ?? '', /not found/i);
      assert.equal(await shown('BABEL_EXPRESS'), true);

      assert.equal((await press(w.admin, { allowed: false, reason: 'Wrong amount reported' })).code, 'accepted');
      assert.equal(await shown('BABEL_EXPRESS'), false);
      const refused = await send(w, box, 'BABEL_EXPRESS');
      assert.deepEqual([refused.asked.length, box.sent.length, refused.row.status], [0, 0, 'failed']);
      assert.equal((await send(w, box, 'BABEL_EXPRESS', PREPAID)).row.status, 'created');
      const [audit] = await w.prisma.$queryRaw<Array<{ new_state: object; actor_role: string }>>`
        SELECT new_state, actor_role FROM audit_logs WHERE action = 'SHIPPING_PROVIDER_LIRA_COD_OFF' ORDER BY created_at DESC LIMIT 1`;
      assert.match(JSON.stringify(audit.new_state), /Wrong amount reported/);
      assert.equal((await press(w.admin, { allowed: true, reason: 'Checked with them' })).code, 'accepted');
      assert.equal((await send(w, box, 'BABEL_EXPRESS')).row.status, 'created');
    }),
  },
  {
    name: 'A10: prices: a carrier or courier that may not collect this lira COD is shown with its reason, not offered',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      await carriers(w, { id: MERSAL, name: 'Mersal' });
      const quote = (over: object) => prices(w, over);
      const lira = await quote({ codAmount: 3000, currency: 'SYP', collectionMode: 'all' });
      const by = (list: typeof lira, code: string) => list.find((q) => q.carrierId === code);
      assert.match(by(lira, 'DELIVERY_JOUD')?.unavailableReason ?? '', /lira/i);
      assert.equal(by(lira, 'DELIVERY_JOUD')?.available, false);
      assert.equal(by(lira, 'BABEL_EXPRESS')?.available ?? true, true);
      const none = await quote({ codAmount: 0, currency: 'SYP', collectionMode: 'all' });
      assert.equal(by(none, 'DELIVERY_JOUD')?.available, true);

      // The switch is seen at once, by the prices and by the bulk form's recommendation.
      const { outboundId } = await ready(w, 'BABEL_EXPRESS', undefined, { shippingDeliveryType: 'hub' });
      const recommended = async () => (await w.app.get(BulkShippingService).preview([outboundId])).lines[0].quotes.some((q) => q.providerCode === 'BABEL_EXPRESS');
      assert.equal(await recommended(), true);
      await w.app.get(ShippingController).setProviderLiraCod('BABEL_EXPRESS', { allowed: false, reason: 'Test' }, w.admin);
      assert.equal(by(await quote({ codAmount: 3000, currency: 'SYP', collectionMode: 'all' }), 'BABEL_EXPRESS')?.available, false);
      assert.equal(await recommended(), false);
    }),
  },
];

const COLLECTION = { codCollectionCurrency: null, codCollectionAmount: null, codFxRate: null, codFxSource: null };
const collectionOf = async (w: LiraWorld, id: string) => {
  const o = await w.read(id);
  const of = (r: Record<string, unknown>) => Object.fromEntries(Object.keys(COLLECTION).map((k) => [k, r[k] ?? null]));
  return { oms: of(o), warehouse: of(o.outboundOrder!), cod: [Number(o.codAmount), Number(o.outboundOrder!.codAmount), o.currency] };
};
const UNTOUCHED = { oms: COLLECTION, warehouse: COLLECTION, cod: [3000, 3000, 'SYP_NEW'] };
const SEEN_ERROR = /\[\[se:(\{.*\})\]\]/;

export const liraShippingFormCases: LiraCase[] = [
  {
    name: 'A11 1, 2: shipping details of a lira order saved three times: 3,000 lira, no collection; a collection currency is 400 and changes nothing',
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      const outbound = w.app.get(OutboundService);
      const o = await ready(w, 'BABEL_EXPRESS', undefined, { status: 'waiting_for_shipping_details' });
      const details = (over: object = {}) => outbound.saveShippingDetails(w.admin, o.outboundId, { shippingMethod: 'carrier', shippingProviderCode: 'BABEL_EXPRESS', ...over } as never);
      for (const shippingWeightKg of [3, 4, 5]) await details({ shippingWeightKg });
      assert.deepEqual(await collectionOf(w, o.id), UNTOUCHED);
      for (const codCollectionCurrency of ['USD', 'SYP', 'SYP_NEW']) {
        const refused = await refusalOf(details({ shippingWeightKg: 9, codCollectionCurrency }));
        assert.equal(refused.code, 'LIRA_COD_IS_FIXED');
        assert.match(refused.message ?? '', / \/ .*[\u0600-\u06FF]/);
      }
      assert.equal(Number((await w.read(o.id)).outboundOrder!.shippingWeightKg), 5);
      assert.equal((await refusalOf(shipping(w).saveCodCollection(o.outboundId, 'USD'))).code, 'LIRA_COD_IS_FIXED');
      const bulk = [{ outboundOrderId: (await ready(w, 'BABEL_EXPRESS')).outboundId, providerCode: 'BABEL_EXPRESS', codCollectionCurrency: 'USD' }];
      const jobs = await w.prisma.bulkShippingJob.count();
      assert.equal((await refusalOf(w.app.get(BulkShippingService).confirmAndStart(w.admin.id, bulk as never))).code, 'LIRA_COD_IS_FIXED');
      assert.equal(await w.prisma.bulkShippingJob.count(), jobs);
      assert.deepEqual(await collectionOf(w, o.id), UNTOUCHED);
    }),
  },
  {
    name: 'A11 3: a dollar order may still be collected in lira, by the rate, and goes out so',
    run: withCarriersAt('USD', 120, async (w) => {
      const box = await carriers(w);
      const o = await ready(w, 'BABEL_EXPRESS', DOLLARS(w));
      await shipping(w).saveCodCollection(o.outboundId, 'SYP');
      const saved = await w.read(o.id);
      assert.deepEqual([saved.codCollectionCurrency, Number(saved.codCollectionAmount), Number(saved.codAmount), saved.currency], ['SYP_NEW', 5460, 45.5, 'USD']);
      await shipping(w).ensureShipmentForOutbound(o.outboundId);
      assert.deepEqual(cod(box.created().at(-1)!), { amount: 5460, currency: 'SYP', isNewSYP: true });
    }),
  },
  {
    name: "A11 6: a lira shipment the carrier refused over currency: still 3,000 lira, and staff are not offered to change it into dollars",
    run: withCarriersAt('SYP_NEW', 120, async (w) => {
      await carriers(w);
      const babel = w.app.get(ShippingProviderRegistry).get('BABEL_EXPRESS') as unknown as { http: { post: unknown } };
      babel.http = { ...babel.http, post: async (path: string) => {
        if (path === 'createShipment') throw new Error('COD currency SYP does not match carrier quote currency USD');
        return { status: 'success', price: 480, details: {} };
      } };
      const o = await ready(w, 'BABEL_EXPRESS');
      await shipping(w).ensureShipmentForOutbound(o.outboundId);
      const text = (await shipment(w, o.outboundId)).lastErrorSafe!;
      const fields = JSON.parse(SEEN_ERROR.exec(text)![1]) as Record<string, string>;
      assert.deepEqual([fields.shippingField, fields.currentValue], ['provider', '3000 SYP']);
      assert.doesNotMatch(text, /SYP_NEW/);
      assert.deepEqual(await collectionOf(w, o.id), UNTOUCHED);
    }),
  },
  ...(['SYP_NEW', 'USD'] as const).map((currency): LiraCase => ({
    name: `D189: Sila refuses a ${currency === 'USD' ? 'dollar' : 'lira'} COD with its code currency_mismatch and an Arabic text: staff read what to choose`,
    run: withCarriersAt(currency, 120, async (w) => {
      await carriers(w);
      const sila = w.app.get(ShippingProviderRegistry).get('SILA_SY') as unknown as { http: { post: (path: string, ...rest: unknown[]) => Promise<unknown> } };
      const answers = sila.http;
      sila.http = { ...answers, post: async (path, ...rest) => {
        if (path === 'cargos') throw new SilaSyApiError('عملة التحصيل تختلف عن عملة أجرة الشركة', 400, null, 'currency_mismatch');
        return answers.post(path, ...rest);
      } };
      const o = await ready(w, 'SILA_SY', currency === 'USD' ? DOLLARS(w) : undefined);
      await shipping(w).ensureShipmentForOutbound(o.outboundId);
      const seen = JSON.parse(SEEN_ERROR.exec((await shipment(w, o.outboundId)).lastErrorSafe!)![1]) as Record<string, string>;
      assert.equal(seen.shippingField, currency === 'USD' ? 'currency' : 'provider');
      assert.match(seen.requiredAction, currency === 'USD' ? /or collect the COD in the currency of this courier's price/ : /^Choose another carrier for this lira order/);
    }),
  })),
];

const LIRA_COD = { codAmount: 3000, currency: 'SYP', collectionMode: 'all' };
const NO_COD = { codAmount: 0, currency: 'USD', collectionMode: 'all' };
const noRate = (w: LiraWorld) => w.prisma.shippingFxSettings.updateMany({ data: { manualRate: null } });

export const liraCarrierPriceCases: LiraCase[] = [
  {
    name: 'A12 1, 2: 480 SYP beats $3.50 at 140; without a rate no carrier is recommended, here and in the bulk form',
    run: withCarriersAt('SYP_NEW', 140, async (w) => {
      await carriers(w);
      await w.prisma.shippingProviderConnection.updateMany({ where: { provider: { code: { in: ['FATIH_CARGO', 'DELIVERY_JOUD'] } } }, data: { status: 'disconnected' } });
      shipping(w).forgetQuotes();
      const only = (list: Awaited<ReturnType<typeof prices>>) =>
        list.filter((q) => ['BABEL_EXPRESS', 'SILA_SY'].includes(q.carrierId)).map((q) => [q.carrierId, q.price, q.currency, q.isRecommended, q.comparableValueUsd?.toFixed(2)]);
      assert.deepEqual(only(await prices(w, NO_COD)), [['BABEL_EXPRESS', 480, 'SYP_NEW', true, '3.43'], ['SILA_SY', 3.5, 'USD', false, '3.50']]);
      const { outboundId } = await ready(w, 'BABEL_EXPRESS', PREPAID);
      const bulk = w.app.get(BulkShippingService);
      const answers: Record<string, [number, string]> = { BABEL_EXPRESS: [480, 'SYP_NEW'], SILA_SY: [3.5, 'USD'] };
      const answering = Object.create(bulk) as { tryQuoteOrder: unknown; preview: BulkShippingService['preview'] };
      answering.tryQuoteOrder = async (_o: unknown, providerCode: string) =>
        answers[providerCode] ? { providerCode, providerName: providerCode, price: answers[providerCode][0], currency: answers[providerCode][1], supportedCodCurrencies: [] } : null;
      const line = async () => (await answering.preview([outboundId])).lines[0];
      assert.deepEqual([(await line()).recommendedProviderCode, (await line()).recommendationNote], ['BABEL_EXPRESS', null]);
      await noRate(w);
      shipping(w).forgetQuotes();
      const unranked = await prices(w, NO_COD);
      assert.deepEqual([unranked.some((q) => q.isRecommended || q.isCheapest), unranked.length === 2], [false, true]);
      const without = await line();
      assert.deepEqual([without.recommendedPrice, without.quotes.length], [null, 2]);
      assert.match(without.recommendationNote ?? '', /no exchange rate.*سعر صرف/);
    }),
  },
  {
    name: 'A12 3: the estimate of a bulk send is one line per currency, never 483.50',
    run: withCarriersAt('SYP_NEW', 140, async (w) => {
      await carriers(w);
      const bulk = w.app.get(BulkShippingService);
      const [a, b] = [await ready(w, 'BABEL_EXPRESS', PREPAID), await ready(w, 'SILA_SY', PREPAID)];
      const item = (outboundOrderId: string, providerCode: string, quotedPrice: number, quotedCurrency: string) => ({ outboundOrderId, providerCode, quotedPrice, quotedCurrency });
      const both = await bulk.confirmAndStart(w.admin.id, [item(a.outboundId, 'BABEL_EXPRESS', 480, 'SYP'), item(b.outboundId, 'SILA_SY', 3.5, 'USD')] as never);
      assert.deepEqual(both.estimatedTotals, [{ currency: 'USD', amount: '3.50' }, { currency: 'SYP_NEW', amount: '480' }]);
      assert.deepEqual([both.estimatedTotalCost, both.estimatedCurrency], [null, null]);
      for (let i = 0; i < 100 && !(await bulk.getJob(both.id)).completedAt; i += 1) await new Promise((r) => setTimeout(r, 100));
    }),
  },
  {
    name: 'A12 4: a carrier that answers 595 SYP: 595 new lira is saved as its price and as its cost, on a send and on a re-ship',
    run: withCarriersAt('SYP_NEW', 140, async (w) => {
      const box = await carriers(w, { id: TARABUT, name: 'TARABUT', lira: 595 });
      const listed = (await prices(w, LIRA_COD)).find((q) => q.carrierId === 'SILA_SY')!;
      assert.deepEqual([listed.price, listed.currency, listed.comparableValueUsd?.toFixed(2), listed.available], [595, 'SYP_NEW', '4.25', true]);
      const o = await send(w, box, 'SILA_SY', undefined, { shippingQuotedPrice: 595, shippingQuotedCurrency: 'SYP' });
      assert.deepEqual([Number(o.row.quotedAmount), o.row.quotedCurrency, Number(o.row.shippingCost), o.row.currency], [595, 'SYP_NEW', 595, 'SYP_NEW']);
      // Sent again without a saved price: the price asked at that moment.
      await w.prisma.outboundOrder.update({ where: { id: o.outboundId }, data: { shippingQuotedPrice: null, shippingQuotedCurrency: null } });
      const again = await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: o.outboundId });
      assert.deepEqual([again.ok, again.quote], [true, { amount: 595, currency: 'SYP_NEW' }], again.message);
    }),
  },
  {
    name: 'A12 6: Sila and a lira COD: asked for lira prices; a courier that answers only in dollars is shown as not available in lira, and offered for a prepaid order',
    run: withCarriersAt('SYP_NEW', 140, async (w) => {
      const box = await carriers(w);
      const sila = async (over: object) => (await prices(w, over)).find((q) => q.carrierId === 'SILA_SY')!;
      const lira = await sila(LIRA_COD);
      assert.deepEqual([lira.available, /not available in lira.*غير متاح بالليرة/.test(lira.unavailableReason ?? '')], [false, true]);
      const asked = box.sent.filter((r) => r.path === 'cargos/quote').map((r) => (r.body as { currency?: string }).currency);
      assert.deepEqual(asked.sort(), ['SYP', 'USD']);
      assert.equal((await sila(NO_COD)).available, true);
      assert.equal((await sila({ codAmount: 45.5, currency: 'USD', collectionMode: 'all' })).available, true);
    }),
  },
];

const RETIRED = /not offered any more.*لم يعد متاحاً/;
/** The name or the code, but not "webhookSENAbled". */
const SENA = /\bsena(_|\b)|سينا/i;
const retireSql = () => readFileSync(join(__dirname, '../../../prisma/migrations/20270302120000_retire_sena/migration.sql'), 'utf8');

/** Sena as it is in a database from before the release: switched on and connected; then the release's migration runs. */
async function senaRetired(w: LiraWorld) {
  const row = await w.prisma.shippingProvider.upsert({
    where: { code: 'SENA_EXPRESS' },
    create: { code: 'SENA_EXPRESS', name: 'شركة سينا (SENA Express)', enabled: true },
    update: { enabled: true, webhooksEnabled: true, retiredAt: null },
  });
  const secret = w.app.get(EncryptionService).encrypt('sena_mk_test');
  const data = { status: 'connected' as const, encryptedUsername: secret, encryptedPassword: secret, webhookSecret: 'sena_test' };
  await w.prisma.shippingProviderConnection.upsert({ where: { providerId: row.id }, create: { providerId: row.id, ...data }, update: data });
  await w.prisma.$executeRawUnsafe(retireSql());
  shipping(w).forgetQuotes();
  return w.prisma.shippingProvider.findUniqueOrThrow({ where: { id: row.id } });
}

export const liraRetiredCarrierCases: LiraCase[] = [
  {
    name: 'A14 1, 5: Sena is retired by the migration: on no list, and refused by name on every way to send',
    run: withCarriersAt('USD', 120, async (w) => {
      const box = await carriers(w);
      const before = await w.prisma.shippingProvider.findMany({ where: { code: { not: 'SENA_EXPRESS' } }, orderBy: { code: 'asc' } });
      const row = await senaRetired(w);
      assert.deepEqual([row.enabled, row.webhooksEnabled, row.retiredAt instanceof Date], [false, false, true]);
      assert.deepEqual(await w.prisma.shippingProvider.findMany({ where: { code: { not: 'SENA_EXPRESS' } }, orderBy: { code: 'asc' } }), before);
      await shipping(w).ensureSeedProviders();
      assert.equal((await w.prisma.shippingProvider.findUniqueOrThrow({ where: { id: row.id } })).enabled, false, 'a restart does not bring it back');

      const o = await ready(w, 'SENA_EXPRESS', DOLLARS(w), { shippingServiceId: null });
      const bulk = w.app.get(BulkShippingService);
      const lists = [await w.app.get(ShippingController).listProviders(), await prices(w, NO_COD), (await bulk.preview([o.outboundId])).selectableProviders, await w.app.get(ShippingController).carrierFilterOptions()];
      assert.doesNotMatch(JSON.stringify(lists), SENA);

      await shipping(w).ensureShipmentForOutbound(o.outboundId);
      const failed = await shipment(w, o.outboundId);
      assert.equal(failed.status, 'failed');
      assert.match(failed.lastErrorSafe ?? '', RETIRED);
      assert.match((await shipping(w).reshipOutboundWithCarrier({ outboundOrderId: o.outboundId })).message ?? '', RETIRED);
      assert.match((await refusalOf(bulk.confirmAndStart(w.admin.id, [{ outboundOrderId: o.outboundId, providerCode: 'SENA_EXPRESS' }] as never))).message ?? '', RETIRED);
      assert.match((await refusalOf(w.app.get(ShippingController).connect('SENA_EXPRESS', { username: 'x' }, w.admin))).message ?? '', RETIRED);
      assert.doesNotMatch(JSON.stringify(box.sent), SENA);
    }),
  },
  {
    name: 'A14 2, 3, 4, 6: an old Sena shipment opens with its history and waybill, the shop never reads the name, its webhook is 410 and moves nothing, the status check passes it by',
    run: withCarriersAt('USD', 120, async (w) => {
      const row = await senaRetired(w);
      const o = await ready(w, 'SENA_EXPRESS', DOLLARS(w), { status: 'shipped' });
      const awb = `SENA-${o.id.slice(0, 8)}`;
      const old = await w.prisma.carrierShipment.create({ data: { outboundOrderId: o.outboundId, providerId: row.id, providerCode: 'SENA_EXPRESS', externalAwb: awb, trackingNumber: awb, status: 'created' } });
      await w.prisma.carrierShipmentEvent.create({
        data: { carrierShipmentId: old.id, omsOrderId: o.id, providerCode: 'SENA_EXPRESS', awb, eventType: 'status', sourceType: 'webhook', originalCarrierStatus: 'with_courier', normalizedStatus: 'in_transit', eventDescription: 'SENA has the parcel', eventTimestamp: new Date('2026-12-01'), payloadHash: awb, payload: {} },
      });
      const seen = await w.app.get(OmsWaybillService).getWaybillData(o.id, w.admin);
      assert.equal(seen.carrierTrackingNumber, awb);
      const staff = JSON.stringify(await w.app.get(OmsOrdersService).findByIdForStaff(o.id, w.admin));
      assert.match(staff, new RegExp(awb));
      const history = JSON.stringify(await w.app.get(CarrierEventsService).list(o.id, w.admin));
      assert.match(history, /with_courier/);
      const shop = JSON.stringify(await w.app.get(ClientOmsOrdersService).findOne(w.client, o.id));
      assert.doesNotMatch(shop, SENA);

      const before = await w.read(o.id);
      const hook = w.app.get(ShippingWebhookController);
      const refused = await hook.handleWebhook('SENA_EXPRESS', {}, { shipment_number: awb, status: 'delivered' }, {} as never).then(() => null, (e: HttpException) => e);
      assert.deepEqual([refused?.getStatus(), RETIRED.test(refused?.message ?? '')], [410, true]);
      const asked = w.app.get(ShippingTrackingService);
      const calls: string[] = [];
      const real = asked.syncShipmentByAwb.bind(asked);
      asked.syncShipmentByAwb = async (a: string, code?: string) => { calls.push(a); return real(a, code); };
      try {
        await w.app.get(ShippingSyncScheduler).handlePeriodicTrackingSync();
      } finally {
        asked.syncShipmentByAwb = real;
      }
      assert.equal(calls.includes(awb), false);
      const byHand = await real(awb, 'SENA_EXPRESS');
      assert.deepEqual([byHand.success, RETIRED.test(byHand.message ?? '')], [false, true]);
      const after = await w.read(o.id);
      assert.deepEqual([after.status, after.updatedAt], [before.status, before.updatedAt]);
    }),
  },
];
