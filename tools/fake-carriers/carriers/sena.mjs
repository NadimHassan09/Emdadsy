// Fake SENA Express merchant API. Source of truth: SENA's merchant integration guide (Arabic PDF,
// "MERCHANT SHIPMENT API / TECHNICAL INTEGRATION GUIDE"). Base {prefix}/api/v1/merchant, header X-SENA-API-Key.
// The webhook URL and secret are set in SENA's merchant dashboard (no API for it): here, POST /_control/sena/webhook.
import { hmacHex, nowIso, postWebhook, randomDigits, send, uuid } from '../lib/common.mjs';

export const SENA_STATUS = {
  pending: 'قيد الانتظار',
  awaiting_pickup: 'قيد الانتظار',
  awaiting_address_confirmation: 'قيد المعالجة',
  customer_confirmed: 'تم تأكيد العميل',
  out_for_delivery: 'الطلب مع المندوب',
  delivered: 'تم التسليم',
  client_no_response: 'لا يستجيب',
  customer_not_responding: 'لا يستجيب',
  phone_off: 'الهاتف مغلق',
  rescheduled: 'تم التأجيل',
  refused: 'رفض الاستلام',
  delivery_attempts_completed: 'اكتملت محاولات التسليم',
  in_return: 'ضمن الإرجاع',
  returned_to_sender: 'تم إعادة الشحنة للمرسل',
  shipment_problem: 'مشكلة في الشحنة',
  damaged: 'مشكلة في الشحنة',
  lost: 'مشكلة في الشحنة',
  cancelled: 'ملغاة',
};

const EVENT_FOR = {
  out_for_delivery: 'shipment.out_for_delivery',
  delivered: 'shipment.delivered',
  refused: 'shipment.delivery_failed',
  in_return: 'shipment.in_return',
  returned_to_sender: 'shipment.returned_to_sender',
  cancelled: 'shipment.cancelled',
};

// Zones of a Syrian SENA merchant account. Like Sena's sandbox (2026-12-12): prices in USD (3.8 / 4.8)
// with "currency" on every zone; delivery_price null is what the guide's example returns.
const ZONES = [
  { id: 11, name: 'دمشق', zone_code: 'DAM', display_name: 'Syria - SENA EXPRESS SY - دمشق', warehouse_id: 5, warehouse_name: 'Damascus warehouse', country: 'Syria', delivery_price: 3.8, currency: 'USD' },
  { id: 12, name: 'ريف دمشق', zone_code: 'RDM', display_name: 'Syria - SENA EXPRESS SY - ريف دمشق', warehouse_id: 5, warehouse_name: 'Damascus warehouse', country: 'Syria', delivery_price: 3.8, currency: 'USD' },
  { id: 13, name: 'حلب', zone_code: 'ALP', display_name: 'Syria - SENA EXPRESS SY - حلب', warehouse_id: 6, warehouse_name: 'Aleppo warehouse', country: 'Syria', delivery_price: 4.8, currency: 'USD' },
  { id: 14, name: 'حمص', zone_code: 'HMS', display_name: 'Syria - SENA EXPRESS SY - حمص', warehouse_id: 5, warehouse_name: 'Damascus warehouse', country: 'Syria', delivery_price: 4.8, currency: 'USD' },
  { id: 15, name: 'اللاذقية', zone_code: 'LTK', display_name: 'Syria - SENA EXPRESS SY - اللاذقية', warehouse_id: 5, warehouse_name: 'Damascus warehouse', country: 'Syria', delivery_price: null, currency: 'USD' },
];

export function createSena(store) {
  const shipments = store.bucket('sena_shipments');
  const cfg = store.bucket('sena_config');
  const keys = (process.env.SENA_API_KEYS || 'sena_mk_7Qd2Lx9VbR4pT1zW8nE3').split(',');
  let nextId = 6700 + Object.keys(shipments).length;

  const fail = (res, status, message) => send(res, status, { status: 'error', message });

  function view(s, full = true) {
    const out = {
      id: s.id,
      shipment_number: s.shipment_number,
      reference: s.reference,
      shipment_reference: s.shipment_reference,
      merchant_reference: s.reference,
      fulfillment_type: s.fulfillment_type,
      tracking_url: `https://syria.sena-express.com/shipments_tracking/${s.shipment_number}`,
      receiver: s.receiver,
      delivery_zone: { id: s.zone.id, name: s.zone.name, zone_code: s.zone.zone_code },
      pickup_address: s.pickup_address,
      cod: s.cod,
      status: s.status,
      public_status: SENA_STATUS[s.status] || s.status,
      created_at: s.created_at,
      updated_at: s.updated_at,
    };
    if (full) {
      out.items = s.items;
      out.timeline = s.timeline;
    }
    return out;
  }

  async function fire(s, event) {
    if (!cfg.url || !cfg.secret) return null;
    const body = JSON.stringify({
      event,
      shipment: view(s, false),
      shipment_number: s.shipment_number,
      reference: s.reference,
      status: s.status,
      public_status: SENA_STATUS[s.status] || s.status,
      occurred_at: s.updated_at,
    });
    return postWebhook('sena', cfg.url, body, {
      'x-sena-event': event,
      'x-sena-delivery': uuid(),
      'x-sena-signature': `sha256=${hmacHex(cfg.secret, body)}`,
    });
  }

  async function pushEvent(number, input) {
    const s = shipments[number];
    if (!s) return { error: 'Shipment not found' };
    if (!SENA_STATUS[input.status]) return { error: `unknown status ${input.status}` };
    s.status = input.status;
    s.updated_at = input.at || nowIso();
    if (input.status === 'delivered') s.cod = { ...s.cod, collected_amount: s.cod.expected_amount, status: 'collected' };
    if (input.status === 'returned_to_sender') s.cod = { ...s.cod, status: 'returned' };
    s.timeline.push({ status: s.status, public_status: SENA_STATUS[s.status], occurred_at: s.updated_at, location: input.location || null, note: input.note || null });
    store.save();
    const event = input.event || EVENT_FOR[s.status] || 'shipment.status.updated';
    const delivery = input.webhook === false ? null : await fire(s, event);
    return { ok: true, number, status: s.status, event, webhook: delivery && { status: delivery.status, response: delivery.response } };
  }

  async function handle(req, res, route, body, query) {
    const key = String(req.headers['x-sena-api-key'] || '').trim();
    if (!keys.includes(key)) return fail(res, 401, 'Unauthorized / Invalid API key');
    const method = req.method;

    if (method === 'GET' && route === '/zones') return send(res, 200, { status: 'success', data: { zones: ZONES } });
    if (method === 'GET' && route === '/pickup-addresses') {
      return send(res, 200, {
        status: 'success',
        data: { pickup_addresses: [{ id: 3, title: 'مستودع إمداد', contact_name: 'Emdad Warehouse', phone: '963944000111', city: 'دمشق', address: 'دمشق - القدم - المنطقة الصناعية', is_default: true }] },
      });
    }
    if (method === 'GET' && route === '/stock-items') return send(res, 200, { status: 'success', data: { stock_items: [] } });
    if (method === 'GET' && route === '/shipment-statuses') {
      return send(res, 200, {
        status: 'success',
        statuses: Object.entries(SENA_STATUS).map(([status, public_status], i) => ({ id: i + 1, status, public_status, type: status === 'delivered' ? 'final' : 'progress', color: '#888' })),
      });
    }
    if (method === 'GET' && route === '/shipments') {
      let list = Object.values(shipments).filter((s) => s.key === key);
      if (query.get('status')) list = list.filter((s) => s.status === query.get('status'));
      if (query.get('updated_since')) list = list.filter((s) => s.updated_at >= query.get('updated_since'));
      return send(res, 200, { status: 'success', data: { shipments: list.map((s) => view(s, false)) } });
    }
    const one = route.match(/^\/shipments\/([^/]+)$/);
    if (method === 'GET' && one) {
      const s = shipments[decodeURIComponent(one[1])];
      if (!s || s.key !== key) return fail(res, 404, 'Shipment not found');
      return send(res, 200, { status: 'success', data: { shipment: view(s) } });
    }
    if (method === 'POST' && route === '/shipments') {
      const b = body || {};
      if (!b.reference) return fail(res, 422, 'Reference is required.');
      const existing = Object.values(shipments).find((s) => s.key === key && s.reference === b.reference);
      if (existing) return send(res, 200, { status: 'success', data: { shipment: { ...view(existing, false), idempotent: true } } });
      if (b.delivery_zone_id == null) return fail(res, 422, 'Delivery zone is required.');
      const zone = ZONES.find((z) => z.id === Number(b.delivery_zone_id));
      if (!zone) return fail(res, 422, 'Delivery zone is invalid or not available for this merchant.');
      for (const f of ['customer_name', 'customer_phone', 'city', 'address']) {
        if (!String(b[f] || '').trim()) return fail(res, 422, `The ${f} field is required.`);
      }
      if (!Array.isArray(b.items) || !b.items.length) return fail(res, 422, 'The items field is required.');
      // Owner 2026-12-12: Sena's merchant dashboard shows the account currency USD, and a SYP COD create
      // was refused with this message. (An earlier sandbox test, 3 Nov 2026, accepted only SYP.)
      if (Number(b.cod_amount || 0) > 0 && b.currency && String(b.currency).toUpperCase() !== 'USD') {
        return fail(res, 422, 'Currency is not supported for this merchant account');
      }
      const type = b.fulfillment_type || 'merchant_prepared';
      if (type === 'sena_stock') {
        const sku = b.items[0]?.sku || 'UNKNOWN';
        return fail(res, 422, `Product not found in your SENA stock: ${sku}`);
      }
      const at = nowIso();
      const s = {
        key,
        id: nextId++,
        shipment_number: `2600${randomDigits(8)}`,
        reference: b.reference,
        shipment_reference: `SE${uuid().slice(0, 7)}`,
        fulfillment_type: type,
        receiver: { name: b.customer_name, phone: b.customer_phone, city: b.city, address: b.address },
        zone,
        pickup_address: b.pickup_address ? { id: 9, label: `${b.pickup_address.contact_name || ''} - ${b.pickup_address.city || ''}` } : { id: 3, label: 'Emdad Warehouse - دمشق' },
        cod: { expected_amount: Number(b.cod_amount || 0), collected_amount: 0, status: 'pending', currency: b.currency || 'USD' },
        items: b.items,
        status: 'pending',
        created_at: at,
        updated_at: at,
        timeline: [{ status: 'pending', public_status: SENA_STATUS.pending, occurred_at: at, location: null, note: null }],
        request: b,
      };
      shipments[s.shipment_number] = s;
      store.save();
      fire(s, 'shipment.created');
      return send(res, 200, { status: 'success', data: { shipment: { ...view(s, false), idempotent: false } } });
    }
    return fail(res, 404, 'Not Found');
  }

  return { handle, pushEvent, shipments, cfg };
}
