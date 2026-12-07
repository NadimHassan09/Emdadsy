// Fake Babel Express webservice. Source of truth: Babel's published OpenAPI + webhooks.yaml
// (https://www.babel-express.com/api/v1/documents/webservice/openapi.yaml) and what production returned
// (history snapshot, counts and shapes only). Every route is POST {base}/{action} with Basic auth.
//
// Production behaviours reproduced on purpose:
//  - trackShipment sets isDelivered=true + deliverDate when a shipment is CLOSED, also for a return
//    (CreatedFollowupShipment, ReturnedToSender) and for "waiting to return" at a hub.
//  - lastLocation (courier GPS) moves on every trackShipment call once the map is available, also after
//    the shipment is closed, so the reply is never byte-identical between polls.
//  - Created is not a webhook event (cannot be subscribed); every other code can be.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  basicAuth, haversineKm, jitter, maskName, nowSec, postWebhook, randomDigits, send, sha256Hex,
} from '../lib/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const GEO_FILE = process.env.BABEL_GEO_FILE || path.resolve(here, '../../../shared/syria-locations/babel-geo-snapshot.json');
const geo = JSON.parse(fs.readFileSync(GEO_FILE, 'utf8'));

// Real neighbourhood ids from the snapshot, with their approximate real centre. Coordinates far
// (> 6 km) from all of them answer "Not found a close neighbourhood", like Babel does outside coverage.
const ANCHORS = [
  { id: 2, lat: 33.517, lng: 36.284 }, // دمشق - أبو رمانة
  { id: 12, lat: 33.5205, lng: 36.279 }, // دمشق - المالكي
  { id: 36, lat: 33.513, lng: 36.317 }, // دمشق - باب توما
  { id: 31, lat: 33.539, lng: 36.298 }, // دمشق - ركن الدين
  { id: 50, lat: 33.5115, lng: 36.304 }, // دمشق - الحميدية
  { id: 2361, lat: 33.487, lng: 36.346 }, // ريف دمشق - جرمانا
  { id: 2581, lat: 33.431, lng: 36.282 }, // ريف دمشق - صحنايا
  { id: 180, lat: 36.1983, lng: 37.0936 }, // حلب - حلب الجديدة
  { id: 118, lat: 36.216, lng: 37.123 }, // حلب - الفرقان
  { id: 135, lat: 36.223, lng: 37.135 }, // حلب - الشهباء
  { id: 101, lat: 36.2085, lng: 37.144 }, // حلب - العزيزية
  { id: 223, lat: 34.722, lng: 36.7 }, // حمص - الانشاءات
  { id: 219, lat: 34.732, lng: 36.713 }, // حمص - البغطاسية
  { id: 243, lat: 34.74, lng: 36.665 }, // حمص - الوعر
  { id: 230, lat: 34.738, lng: 36.705 }, // حمص - جورة الشياح
  { id: 263, lat: 35.139, lng: 36.753 }, // حماة - الحميدية
  { id: 356, lat: 34.89, lng: 35.887 }, // طرطوس - المحطة
];

const byNeighbourhood = new Map();
for (const city of geo.cities) {
  for (const area of city.areas) {
    for (const n of area.neighbourhoods) {
      byNeighbourhood.set(n.id, { city, area, n: { ...n, name: n.name.trim() } });
    }
  }
}
// Babel serves most neighbourhoods by address; a few are hub-only (hasService false).
const hasService = (id) => id % 23 !== 0;
const anchorOf = (id) => ANCHORS.find((a) => a.id === id);

const ORIGIN_CITY_ID = 1; // the reseller ships from Damascus
const NEW_SYP = String(process.env.BABEL_NEW_SYP ?? 'true') !== 'false';

const STATUS_TEXT = {
  Created: ['تم تكوين الشحنة', 'default'],
  ChangedReceiver: ['تم تغيير المستلم', 'default'],
  ArrivedToHub: ['وصلت الشحنة الى نقطة التحويل', 'default'],
  EnRoute: ['الشحنة ضمن النقل', 'default'],
  DeliveryContact: ['تم الاتصال بالمستلم', 'info'],
  DeliveryFailed: ['فشل تسليم الشحنة', 'danger'],
  CreatedFollowupShipment: ['تم تكوين شحنة متابعة', 'default'],
  OutForDelivery: ['خرجت الشحنة للتسليم', 'info'],
  Delivered: ['تم تسليم الشحنة', 'success'],
  ReturnedToSender: ['تم تسليم الشحنة الى المرسل', 'success'],
  Disposed: ['تم اتلاف الشحنة', 'danger'],
  ShipmentLost: ['تم فقدان الشحنة', 'danger'],
};
const CLOSING = new Set(['Delivered', 'ReturnedToSender', 'CreatedFollowupShipment', 'Disposed', 'ShipmentLost']);
export const BABEL_SUBSCRIBABLE = [
  'ChangedReceiver', 'ArrivedToHub', 'EnRoute', 'DeliveryContact', 'DeliveryFailed',
  'CreatedFollowupShipment', 'OutForDelivery', 'Delivered', 'ReturnedToSender', 'Disposed', 'ShipmentLost',
];

const err = (res, msg, status = 400) => send(res, status, { status: 'error', errorMessage: msg });

function resolveNeighbourhood(nb) {
  if (!nb || typeof nb !== 'object') return { error: 'neighbourhood is required' };
  if (nb.id != null) {
    const hit = byNeighbourhood.get(Number(nb.id));
    return hit ? { hit } : { error: `Invalid neighbourhood #${nb.id}#` };
  }
  const c = nb.coordinates;
  if (c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng))) {
    const p = { lat: Number(c.lat), lng: Number(c.lng) };
    let best = null;
    for (const a of ANCHORS) {
      const d = haversineKm(p, a);
      if (!best || d < best.d) best = { a, d };
    }
    if (!best || best.d > 6) return { error: 'Not found a close neighbourhood' };
    return { hit: byNeighbourhood.get(best.a.id) };
  }
  return { error: 'neighbourhood is required' };
}

function price({ hit, parts, deliveryType, pickupType }) {
  const weight = (parts || []).reduce((s, p) => s + (Number(p?.weight) || 0), 0) || 1;
  const sameCity = hit.city.id === ORIGIN_CITY_ID;
  let shipping = sameCity ? 15000 : 25000;
  if (weight > 2) shipping += Math.ceil(weight - 2) * 2500;
  const addressOk = hasService(hit.n.id);
  let dropoff = deliveryType === 'hub' ? 0 : addressOk ? 3000 : null;
  const pickup = pickupType === 'address' ? 2000 : 0;
  const scale = NEW_SYP ? 100 : 1;
  const sc = (v) => (v == null ? null : Math.round(v / scale));
  return {
    price: sc(shipping) + (sc(dropoff) || 0) + sc(pickup),
    details: { pickup: sc(pickup), dropoff: sc(dropoff), shipping: sc(shipping) },
  };
}

export function createBabel(store) {
  const shipments = store.bucket('babel_shipments');
  const cfg = store.bucket('babel_config'); // webhook settings per username
  const accounts = (process.env.BABEL_ACCOUNTS || 'emdad.reseller:Babel-Fake-2026').split(',').map((s) => {
    const [u, ...p] = s.split(':');
    return { username: u, password: p.join(':') };
  });

  function trackingReply(s, awb) {
    const last = s.events[s.events.length - 1];
    const closed = s.closed;
    const statusCode = s.statusOverride?.code || last.code;
    const statusText = s.statusOverride?.text || STATUS_TEXT[statusCode]?.[0] || statusCode;
    const mapOn = s.events.some((e) => e.code === 'OutForDelivery');
    const tracking = {
      step: Math.min(4, s.events.length),
      isDelivered: closed,
      ...(closed ? { deliverDate: s.closedAt } : {}),
      awb,
      shipmentStatus: { text: statusText, color: STATUS_TEXT[statusCode]?.[1] || 'default', code: statusCode },
      updates: s.events.map((e) => ({ text: e.text, time: e.time, location: e.location || '', color: e.color, code: e.code })),
      from: { neighbourhood: 'المالكي', area: 'محافظة دمشق', city: 'دمشق', name: maskName(s.senderName) },
      to: { neighbourhood: s.to.n.name, area: s.to.area.name, city: s.to.city.name, name: maskName(s.receiverName) },
      isMapAvailable: mapOn,
    };
    if (mapOn) {
      const base = anchorOf(s.to.n.id) || { lat: 33.513, lng: 36.292 };
      tracking.lastLocation = jitter(base);
    }
    return { status: 'success', tracking };
  }

  async function fire(username, s, awb, code, details) {
    const c = cfg[username];
    if (!c?.enabled || !c.url || !(c.subscribedEvents || []).includes(code)) return null;
    const time = nowSec();
    const body = { type: code, awb, reference: s.reference || '', time, verify: sha256Hex(`${awb}|${code}|${c.key}`) };
    if (details && Object.keys(details).length) body.details = details;
    return postWebhook('babel', c.url, JSON.stringify(body), {});
  }

  /** Control API: push a carrier event onto a shipment (what a Babel hub/courier would do). */
  async function pushEvent(awb, input) {
    const s = shipments[awb];
    if (!s) return { error: 'Shipment not found' };
    const code = input.code;
    if (!STATUS_TEXT[code]) return { error: `unknown code ${code}` };
    const time = input.time || nowSec();
    const text = input.text || STATUS_TEXT[code][0];
    const details = input.details || {};
    s.events.push({ code, text, time, location: input.location || '', color: STATUS_TEXT[code][1] });
    s.statusOverride = input.statusText ? { code, text: input.statusText } : null;
    if (CLOSING.has(code) || input.close) {
      s.closed = true;
      s.closedAt = time;
    }
    if (code === 'CreatedFollowupShipment' && !details.newAwb) {
      details.newAwb = `26${randomDigits(10)}`;
      details.followupType = details.followupType || 'return';
    }
    store.save();
    const delivery = input.webhook === false ? null : await fire(s.username, s, awb, code, details);
    return { ok: true, awb, code, webhook: delivery && { status: delivery.status, response: delivery.response } };
  }

  async function handle(req, res, action, body) {
    const auth = basicAuth(req);
    const account = auth && accounts.find((a) => a.username === auth.username && a.password === auth.password);
    if (!account) return err(res, 'Unauthorized', 401);
    if (body === undefined) body = {};
    if (body === null || typeof body !== 'object') return err(res, 'Unknown Request');

    switch (action) {
      case 'getCities':
        return send(res, 200, { status: 'success', cities: geo.cities.map((c) => ({ id: c.id, name: c.name })) });
      case 'getAreas': {
        if (body.cityID == null) return err(res, 'cityID field is required');
        const city = geo.cities.find((c) => c.id === Number(body.cityID));
        return send(res, 200, { status: 'success', areas: (city?.areas || []).map((a) => ({ id: a.id, name: a.name })) });
      }
      case 'getNeighbourhoods': {
        if (body.areaID == null) return err(res, 'areaID field is required');
        const area = geo.cities.flatMap((c) => c.areas).find((a) => a.id === Number(body.areaID));
        return send(res, 200, {
          status: 'success',
          neighbourhoods: (area?.neighbourhoods || []).map((n) => ({ id: n.id, name: n.name.trim(), hasService: hasService(n.id) })),
        });
      }
      case 'findNeighbourhoodByCoordinates': {
        const r = resolveNeighbourhood({ coordinates: body.coordinates });
        if (r.error) return err(res, r.error);
        return send(res, 200, { status: 'success', neighbourhood: { id: r.hit.n.id, name: r.hit.n.name, hasService: hasService(r.hit.n.id) } });
      }
      case 'findNeighbourhoodByAddress': {
        const q = String(body.address || '').trim();
        if (!q) return err(res, 'address field is required');
        for (const [, hit] of byNeighbourhood) {
          if (q.includes(hit.n.name) && q.includes(hit.city.name)) {
            return send(res, 200, {
              status: 'success',
              city: { id: hit.city.id, name: hit.city.name },
              area: { id: hit.area.id, name: hit.area.name },
              neighbourhood: { id: hit.n.id, name: hit.n.name, hasService: hasService(hit.n.id) },
            });
          }
        }
        return err(res, 'Address not found');
      }
      case 'calculatePrice': {
        const d = body.delivery;
        if (!d?.receiver?.neighbourhood) return err(res, 'delivery.receiver.neighbourhood is required');
        const r = resolveNeighbourhood(d.receiver.neighbourhood);
        if (r.error) return err(res, r.error);
        if (!Array.isArray(d.parts) || d.parts.length === 0) return err(res, 'delivery.parts is required');
        const p = price({ hit: r.hit, parts: d.parts, deliveryType: d.deliveryType, pickupType: d.pickupType });
        return send(res, 200, { status: 'success', price: p.price, currency: 'SYP', isNewSYP: NEW_SYP, details: p.details });
      }
      case 'createShipment': {
        const s = body.shipment;
        if (!s || typeof s !== 'object') return err(res, 'Missing shipment field');
        const rcv = s.receiver || {};
        if (!rcv.name) return err(res, 'Missing receiver.name field');
        if (!rcv.phone?.phone || !rcv.phone?.country) return err(res, 'Missing receiver.phone field');
        if (!rcv.address) return err(res, 'Missing receiver.address field');
        if (!rcv.neighbourhood) return err(res, 'Missing receiver.neighbourhood field');
        if (!s.type) return err(res, 'Missing type field');
        if (!Array.isArray(s.parts) || !s.parts.length) return err(res, 'Missing parts field');
        if (s.parts.some((p) => !(Number(p?.weight) > 0))) return err(res, 'Invalid parts weight');
        if (!['address', 'hub'].includes(s.deliveryType)) return err(res, 'Missing deliveryType field');
        if (!['reseller', 'receiver'].includes(s.payer)) return err(res, 'Missing payer field');
        const r = resolveNeighbourhood(rcv.neighbourhood);
        if (r.error) return err(res, `shipment creation error: ${r.error}`);
        if (s.deliveryType === 'address' && !hasService(r.hit.n.id)) {
          return err(res, 'shipment creation error: Invalid service #address#');
        }
        if (s.cod && !(Number(s.cod.amount) >= 0 && s.cod.currency)) return err(res, 'Invalid cod field');
        const d = new Date();
        const awb = `26${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${randomDigits(6)}`;
        const partBarcodes = s.parts.map(() => `PB-${randomDigits(4)}-${randomDigits(5)}`);
        shipments[awb] = {
          username: account.username,
          reference: s.reference || '',
          receiverName: rcv.name,
          senderName: 'متجر بيت الشام للعطور',
          to: r.hit,
          request: s,
          price: price({ hit: r.hit, parts: s.parts, deliveryType: s.deliveryType, pickupType: s.pickupType }),
          events: [{ code: 'Created', text: STATUS_TEXT.Created[0], time: nowSec(), location: '', color: 'default' }],
          closed: false,
          deleted: false,
        };
        store.save();
        return send(res, 200, { status: 'success', awb, partBarcodes });
      }
      case 'createReturnShipment': {
        const awb = String(body.shipment?.awb || '').trim();
        if (!awb) return err(res, 'Missing shipment.awb field');
        const s = shipments[awb];
        if (!s || s.deleted || s.username !== account.username) return err(res, 'Shipment not found');
        if (!s.events.some((e) => e.code === 'Delivered')) {
          return err(res, 'shipment creation error: The original shipment is not delivered');
        }
        const newAwb = `26${randomDigits(10)}`;
        shipments[newAwb] = { ...s, reference: s.reference, events: [{ code: 'Created', text: STATUS_TEXT.Created[0], time: nowSec(), location: '', color: 'default' }], closed: false };
        store.save();
        return send(res, 200, { status: 'success', awb: newAwb });
      }
      case 'trackShipment': {
        const awb = String(body.awb || '').trim();
        if (!awb) return err(res, 'awb is required');
        const s = shipments[awb];
        if (!s || s.deleted || s.username !== account.username) return err(res, 'Shipment not found');
        return send(res, 200, trackingReply(s, awb));
      }
      case 'getAWBLink': {
        const awb = String(body.awb || '').trim();
        if (!awb) return err(res, 'AWB is required');
        const s = shipments[awb];
        if (!s || s.deleted) return err(res, 'Shipment not found');
        return send(res, 200, { status: 'success', url: `http://127.0.0.1:${process.env.PORT || 4010}/babel/documents/awb.php?uid=${awb}` });
      }
      case 'getAWBPdf': {
        const awb = String(body.awb || '').trim();
        if (!awb) return err(res, 'awb is required');
        const s = shipments[awb];
        if (!s || s.deleted) return err(res, 'Shipment not found');
        // Documented field name is `base64`.
        return send(res, 200, { status: 'success', base64: minimalPdf(`Babel AWB ${awb}`) });
      }
      case 'deleteShipment': {
        const awb = String(body.awb || '').trim();
        if (!awb) return err(res, 'awb is required');
        const s = shipments[awb];
        if (!s || s.deleted || s.username !== account.username) return err(res, 'Shipment not found');
        // Not documented: Babel refuses once the shipment has reached a hub. Assumed message.
        if (s.events.some((e) => e.code !== 'Created')) return err(res, 'Shipment can not be deleted');
        s.deleted = true;
        store.save();
        return send(res, 200, { status: 'success' });
      }
      case 'registerWebhook': {
        const w = body.webhook;
        if (!w || typeof w.enabled !== 'boolean' || !w.key) return err(res, 'webhook.enabled and webhook.key are required');
        if (String(w.key).length < 32) return err(res, 'webhook.key should be at least 32 characters long');
        if (!w.enabled) {
          cfg[account.username] = { enabled: false, key: w.key };
          store.save();
          return send(res, 200, { status: 'success' });
        }
        let url;
        try {
          url = new URL(String(w.url || ''));
        } catch {
          return err(res, 'webhook.url is required');
        }
        if (url.protocol !== 'https:') return err(res, 'webhook.url must use https');
        const events = Array.isArray(w.subscribedEvents) ? w.subscribedEvents.filter((e) => BABEL_SUBSCRIBABLE.includes(e)) : [];
        if (!events.length) return err(res, 'webhook.subscribedEvents must contain at least one valid event');
        const probe = await postWebhook('babel', url.toString(), JSON.stringify({ type: 'test' }), {});
        if (probe.status !== 200) return err(res, `Webhook URL validation failed (HTTP ${probe.status})`);
        cfg[account.username] = { enabled: true, key: w.key, url: url.toString(), subscribedEvents: events };
        store.save();
        return send(res, 200, { status: 'success' });
      }
      default:
        return err(res, 'Unknown Request');
    }
  }

  return { handle, pushEvent, shipments, cfg };
}

export function minimalPdf(text) {
  const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 298 420]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${text.length + 30}>>stream\nBT /F1 14 Tf 20 380 Td (${text}) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
  return Buffer.from(pdf).toString('base64');
}
