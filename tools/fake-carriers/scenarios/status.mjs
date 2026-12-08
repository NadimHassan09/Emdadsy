#!/usr/bin/env node
// Carrier-side status changes on the orders created by orders.mjs, and what our system does with them.
// After each step it prints the order status, the movement-log size and the carrier-event list.
// Rules being checked (owner): a movement entry never changes the order status; nothing switches
// status on its own; repeats of the same carrier state are not stored again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, fake, setCompany, sleep } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(here, '..', '.state');
const corpus = JSON.parse(fs.readFileSync(path.join(STATE, 'corpus.json'), 'utf8'));
setCompany(corpus.companyId);
const orders = JSON.parse(fs.readFileSync(path.join(STATE, 'orders.json'), 'utf8')).filter((o) => o.awb);
const by = (n) => orders.find((o) => o.orderNumber === n);
const report = [];

async function snapshot(o) {
  const d = await call('GET', `/oms/orders/${o.orderId}`);
  const mv = await call('GET', `/oms/orders/${o.orderId}/shipping-movement`, undefined, { allowFail: true });
  const ev = await call('GET', `/oms/orders/${o.orderId}/carrier-events`, undefined, { allowFail: true });
  const movement = mv.ok ? (mv.data?.events ?? mv.data?.items ?? mv.data ?? []) : [];
  const events = ev.ok ? (ev.data?.events ?? ev.data?.items ?? ev.data ?? []) : [];
  return {
    status: d.status,
    movement: Array.isArray(movement) ? movement.length : '?',
    lastMovement: Array.isArray(movement) && movement.length ? (movement[movement.length - 1].title ?? movement[movement.length - 1].description ?? movement[movement.length - 1].code) : null,
    events: Array.isArray(events) ? events.map((e) => `${e.normalizedStatus ?? e.status}/${e.decision ?? e.action ?? e.state ?? ''}`).join(', ') : '?',
  };
}

async function poll(o) {
  return call('POST', `/shipping/shipments/${o.outboundId}/sync-tracking`, {}, { allowFail: true });
}

async function stepLog(o, label, fn) {
  const r = await fn();
  await sleep(400);
  const s = await snapshot(o);
  const line = `${o.provider} ${o.orderNumber} | ${label} | status=${s.status} movement=${s.movement} last="${s.lastMovement ?? ''}" | events: ${s.events}`;
  console.log(line, r?.webhook ? `| webhook→${JSON.stringify(r.webhook)}` : r?.ok === false ? `| HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}` : '');
  report.push({ order: o.orderNumber, provider: o.provider, step: label, ...s, webhook: r?.webhook ?? null });
}

const babelEvent = (o, body) => fake('POST', `/_control/babel/${o.awb}/event`, body);

// 1) Babel, the owner's case: out for delivery, then a RETURN follow-up (Babel: isDelivered=true).
{
  const o = by('OMS-2026-00001');
  await stepLog(o, 'start', async () => null);
  await stepLog(o, 'Babel ArrivedToHub (webhook)', () => babelEvent(o, { code: 'ArrivedToHub', location: 'المالكي, محافظة دمشق', details: { name: 'مركز دمشق' } }));
  await stepLog(o, 'Babel OutForDelivery (webhook)', () => babelEvent(o, { code: 'OutForDelivery', location: 'المالكي, محافظة دمشق' }));
  for (let i = 1; i <= 3; i++) await stepLog(o, `poll #${i} (GPS moved)`, () => poll(o));
  await stepLog(o, 'Babel DeliveryFailed (webhook)', () => babelEvent(o, { code: 'DeliveryFailed', details: { reason: 'تم الاتصال ولم يتم الرد', note: 'الهاتف مغلق' } }));
  await stepLog(o, 'Babel CreatedFollowupShipment return, NO webhook', () => babelEvent(o, { code: 'CreatedFollowupShipment', text: 'تم تكوين شحنة الاعادة', details: { followupType: 'return' }, webhook: false }));
  for (let i = 1; i <= 3; i++) await stepLog(o, `poll #${i} after return (isDelivered=true)`, () => poll(o));
}

// 2) Babel "waiting to return" at a hub (isDelivered=true), polls only.
{
  const o = by('OMS-2026-00002');
  await stepLog(o, 'Babel ArrivedToHub "بانتظار الاعادة" closed, NO webhook', () => babelEvent(o, { code: 'ArrivedToHub', text: 'تم ايقاف الشحنة', statusText: 'بانتظار الاعادة الى المرسل', close: true, webhook: false }));
  for (let i = 1; i <= 2; i++) await stepLog(o, `poll #${i}`, () => poll(o));
}

// 3) Babel real delivery through the webhook, then a duplicate of the same webhook.
{
  const o = by('OMS-2026-00004');
  await stepLog(o, 'Babel OutForDelivery (webhook)', () => babelEvent(o, { code: 'OutForDelivery' }));
  await stepLog(o, 'Babel Delivered (webhook)', () => babelEvent(o, { code: 'Delivered', location: 'الانشاءات, مدينة حمص' }));
  await stepLog(o, 'poll after delivered', () => poll(o));
}

// 4) Babel returned to sender, polls only (last update text "تم تسليم الشحنة الى المرسل").
{
  const o = by('OMS-2026-00005');
  await stepLog(o, 'Babel ReturnedToSender, NO webhook', () => babelEvent(o, { code: 'ReturnedToSender', statusText: 'تمت الاعادة الى المرسل', webhook: false }));
  await stepLog(o, 'poll', () => poll(o));
}

// 5) SENA: out for delivery, refused, in return, returned to sender (signed webhooks).
{
  const o = by('OMS-2026-00006');
  for (const st of ['out_for_delivery', 'refused', 'delivery_attempts_completed', 'in_return', 'returned_to_sender']) {
    await stepLog(o, `SENA ${st}`, () => fake('POST', `/_control/sena/${o.awb}/event`, { status: st }));
  }
  const d = by('OMS-2026-00007');
  await stepLog(d, 'SENA out_for_delivery', () => fake('POST', `/_control/sena/${d.awb}/event`, { status: 'out_for_delivery' }));
  await stepLog(d, 'SENA delivered (COD collected)', () => fake('POST', `/_control/sena/${d.awb}/event`, { status: 'delivered' }));
}

// 6) Sila: courier barcode, delivered (two events), then an OLD event arriving late.
{
  const o = by('OMS-2026-00010');
  await stepLog(o, 'Sila courier barcode assigned', () => fake('POST', `/_control/sila/${o.awb}/event`, { courier_barcode: 'QDM-4471209' }));
  await stepLog(o, 'Sila picked_up', () => fake('POST', `/_control/sila/${o.awb}/event`, { status: 'picked_up' }));
  await stepLog(o, 'Sila out_for_delivery', () => fake('POST', `/_control/sila/${o.awb}/event`, { status: 'out_for_delivery' }));
  await stepLog(o, 'Sila delivered (status_changed + cargo.delivered)', () => fake('POST', `/_control/sila/${o.awb}/event`, { status: 'delivered' }));
  await stepLog(o, 'Sila late old event: out_for_delivery after delivered', () => fake('POST', `/_control/sila/${o.awb}/event`, { status: 'out_for_delivery', at: new Date(Date.now() - 3600e3).toISOString() }));
  const f = by('OMS-2026-00011');
  await stepLog(f, 'Sila failed', () => fake('POST', `/_control/sila/${f.awb}/event`, { status: 'failed', note: 'العنوان غير واضح' }));
  await stepLog(f, 'Sila postponed', () => fake('POST', `/_control/sila/${f.awb}/event`, { status: 'postponed' }));
  await stepLog(f, 'Sila returned', () => fake('POST', `/_control/sila/${f.awb}/event`, { status: 'returned' }));
}

// 7) Fatih: in transit, out for delivery, delivered (Standard Webhooks signature).
{
  const o = by('OMS-2026-00012');
  for (const st of ['picked_up', 'out_for_delivery', 'delivered']) {
    await stepLog(o, `Fatih ${st}`, () => fake('POST', `/_control/fatih/${o.awb}/event`, { status: st }));
  }
  const r = by('OMS-2026-00013');
  for (const st of ['out_for_delivery', 'delivery_failed', 'returning', 'returned']) {
    await stepLog(r, `Fatih ${st}`, () => fake('POST', `/_control/fatih/${r.awb}/event`, { status: st }));
  }
}

// 8) Delivery Joud: no webhooks; status changes on their portal, we only learn by polling.
{
  const o = by('OMS-2026-00015');
  for (const st of ['تم الاستلام من التاجر', 'مع المندوب', 'تم التسليم']) {
    await stepLog(o, `Joud portal: ${st} + poll`, async () => { await fake('POST', `/_control/joud/${o.awb}/event`, { status: st }); return poll(o); });
  }
  const r = by('OMS-2026-00016');
  for (const st of ['مع المندوب', 'رفض الاستلام', 'مرتجع', 'تم تسليم المرتجع للتاجر']) {
    await stepLog(r, `Joud portal: ${st} + poll`, async () => { await fake('POST', `/_control/joud/${r.awb}/event`, { status: st }); return poll(r); });
  }
}

fs.writeFileSync(path.join(STATE, 'status-report.json'), JSON.stringify(report, null, 2));
