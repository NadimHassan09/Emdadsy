// Fake Sila (sila-sy.com) public API. Source of truth: Sila's integration guide for Emdad (Arabic PDF,
// 14 pages): base {prefix}/functions/v1/public-api, header X-API-Key, envelope {success, data, request_id}.
// Shapes the guide leaves open (GET /cargos/{id}/tracking rows, cargo detail fields) follow our adapter's types.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hmacHex, nowIso, postWebhook, randomDigits, send, uuid } from '../lib/common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const geo = JSON.parse(
  fs.readFileSync(process.env.BABEL_GEO_FILE || path.resolve(here, '../../../shared/syria-locations/babel-geo-snapshot.json'), 'utf8'),
);

const LABELS = {
  pending: ['قيد الانتظار', 'Pending'],
  new: ['طلب جديد', 'New'],
  awaiting_merchant: ['بانتظار تأكيد التاجر', 'Awaiting merchant'],
  ready_for_pickup: ['جاهزة للاستلام', 'Ready for pickup'],
  received_by_courier: ['استلمتها شركة الشحن', 'Received by courier'],
  picked_up: ['استلمتها شركة الشحن', 'Picked up'],
  processing: ['قيد المعالجة', 'Processing'],
  at_warehouse: ['في مستودع شركة الشحن', 'At warehouse'],
  in_transit_intercity: ['تُشحن بين المحافظات', 'In transit (intercity)'],
  shipped: ['مع شركة الشحن', 'Shipped'],
  with_distributor: ['مع مندوب التوزيع', 'With distributor'],
  out_for_delivery: ['قيد التوصيل', 'Out for delivery'],
  postponed: ['أُجل التسليم', 'Postponed'],
  failed: ['فشل التسليم', 'Failed'],
  delivered: ['سُلمت', 'Delivered'],
  returned: ['أُرجِعت', 'Returned'],
  cancelled: ['أُلغيت', 'Cancelled'],
};
const FINAL = new Set(['delivered', 'returned', 'cancelled']);
const PICKED = new Set(['received_by_courier', 'picked_up', 'processing', 'at_warehouse', 'in_transit_intercity', 'shipped', 'with_distributor', 'out_for_delivery', 'postponed', 'failed']);

const pad = (n) => String(n).padStart(12, '0');
const provId = (c) => `5a1a0000-0000-4000-8000-${pad(c.id)}`;
const cityId = (a) => `5a1b0000-0000-4000-8000-${pad(a.id)}`;
const distId = (n) => `5a1c0000-0000-4000-8000-${pad(n.id)}`;
const AREAS = [];
for (const c of geo.cities) {
  AREAS.push({ id: provId(c), name_ar: c.name, name_en: null, level: 'province', is_leaf: false, parent_id: null, full_path: c.name, province: c.name });
  for (const a of c.areas) {
    AREAS.push({ id: cityId(a), name_ar: a.name, name_en: null, level: 'city', is_leaf: a.neighbourhoods.length === 0, parent_id: provId(c), full_path: `${c.name} / ${a.name}`, province: c.name });
    for (const n of a.neighbourhoods) {
      AREAS.push({ id: distId(n), name_ar: n.name.trim(), name_en: null, level: 'neighborhood', is_leaf: true, parent_id: cityId(a), full_path: `${c.name} / ${a.name} / ${n.name.trim()}`, province: c.name });
    }
  }
}
const areaById = new Map(AREAS.map((a) => [a.id, a]));
const norm = (s) => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^(حي\s+)/, '').replace(/^ال/, '').trim();

const COURIERS = [
  { courier_id: 'c0a10000-0000-4000-8000-000000000001', name: 'سلة إكسبرس', base: 3, perKg: 0.5, estimated_days: 2, supports_home_delivery: true, supports_pickup_at_branch: false, requires_branch: false, branches: [] },
  {
    courier_id: 'c0a10000-0000-4000-8000-000000000002', name: 'الشركة الوطنية للنقل', base: 2, perKg: 0.4, estimated_days: 3, supports_home_delivery: false, supports_pickup_at_branch: true, requires_branch: true,
    branches: [{ id: 'b0000000-0000-4000-8000-000000000011', name: 'فرع دمشق - البرامكة' }, { id: 'b0000000-0000-4000-8000-000000000012', name: 'فرع حلب - الجميلية' }],
  },
];

export function createSila(store) {
  const cargos = store.bucket('sila_cargos');
  const hooks = store.bucket('sila_webhooks');
  const keys = (process.env.SILA_API_KEYS || 'sila_live_4f8K2mQx7RtB9vLc3NpZ6wYd1HsJ0aEu').split(',');
  const hits = new Map(); // key -> timestamps (rate limit 120/min)

  const rid = () => `req_${uuid().replace(/-/g, '').slice(0, 20)}`;
  const ok = (res, status, data, meta) => send(res, status, { success: true, data, ...(meta ? { meta } : {}), request_id: rid() });
  const fail = (res, status, code, message, details) => send(res, status, { success: false, error: { code, message, ...(details ? { details } : {}) }, request_id: rid() });

  // D-160: SYP is the new lira (110 to the dollar here).
  function quoteFor(area, weight, currency) {
    return COURIERS.map((c) => ({
      courier_id: c.courier_id, name: c.name, logo: null,
      delivery_fee: currency === 'SYP' ? Math.round((c.base + c.perKg * Math.max(0, weight - 1)) * 110) : Number((c.base + c.perKg * Math.max(0, weight - 1)).toFixed(2)),
      currency, estimated_days: c.estimated_days, coverage_note: null,
      supports_home_delivery: c.supports_home_delivery, supports_pickup_at_branch: c.supports_pickup_at_branch,
      requires_branch: c.requires_branch, branches: c.branches,
    }));
  }

  function cargoView(c) {
    return {
      id: c.id, barcode: c.barcode, courier_barcode: c.courier_barcode, status: c.status, reference: c.reference,
      recipient: c.recipient, parcel: c.parcel, pay_on_delivery: c.pay_on_delivery, shipping_paid_by: c.shipping_paid_by,
      area_id: c.area_id, courier_id: c.courier_id, delivery_fee: c.delivery_fee, delivery_fee_currency: c.delivery_fee_currency,
      tracking_url: `https://sila-sy.com/track/${c.barcode}`, label_url: `https://sila-sy.com/label/${c.id}`,
      created_at: c.created_at, updated_at: c.updated_at,
      pod_delivered_at: c.pod_delivered_at || null, rejected_at: c.rejected_at || null,
      shipments: c.courier_barcode ? [{ courier_id: c.courier_id, courier_barcode: c.courier_barcode, status: c.status }] : [],
    };
  }

  async function sendEvent(key, event, data, occurredAt) {
    const out = [];
    for (const h of Object.values(hooks).filter((x) => x.key === key && x.active)) {
      if (!(h.events.includes('*') || h.events.includes(event))) continue;
      const body = JSON.stringify({ event, occurred_at: occurredAt || nowIso(), data });
      out.push(await postWebhook('sila', h.url, body, {
        'X-Sila-Event': event,
        'X-Sila-Delivery': `dlv_${uuid()}`,
        'X-Sila-Signature': `sha256=${hmacHex(h.secret, body)}`,
        'User-Agent': 'Sila-Webhooks/1.0',
      }));
    }
    return out;
  }

  /** Control API: change status like Sila does (status_changed, then the terminal event if any). */
  async function pushEvent(idOrBarcode, input) {
    const c = cargos[idOrBarcode] || Object.values(cargos).find((x) => x.barcode === idOrBarcode || x.reference === idOrBarcode);
    if (!c) return { error: 'Cargo not found' };
    if (input.courier_barcode) {
      c.courier_barcode = input.courier_barcode;
      store.save();
      const r = await sendEvent(c.key, 'cargo.courier_barcode_assigned', { cargo_id: c.id, barcode: c.barcode, courier_barcode: c.courier_barcode, reference: c.reference });
      return { ok: true, webhook: r.map((x) => x.status) };
    }
    const status = input.status;
    const old = c.status;
    c.status = status;
    c.updated_at = input.at || nowIso();
    if (status === 'delivered') c.pod_delivered_at = c.updated_at;
    c.timeline.push({ status, label_ar: LABELS[status]?.[0] || status, label_en: LABELS[status]?.[1] || status, timestamp: c.updated_at, note: input.note || null });
    store.save();
    if (input.webhook === false) return { ok: true, status };
    const data = {
      cargo_id: c.id, barcode: c.barcode, courier_barcode: c.courier_barcode, reference: c.reference, old_status: old, new_status: status,
      merchant_id: 'm_emdad', vendor: null, sender_area_id: null, tracking_url: `https://sila-sy.com/track/${c.barcode}`,
    };
    const results = [...(await sendEvent(c.key, 'cargo.status_changed', data, c.updated_at))];
    if (FINAL.has(status)) results.push(...(await sendEvent(c.key, `cargo.${status}`, data, c.updated_at)));
    return { ok: true, status, webhook: results.map((x) => x.status) };
  }

  async function handle(req, res, route, body, query) {
    const key = String(req.headers['x-api-key'] || '').trim();
    if (!keys.includes(key)) return fail(res, 401, 'unauthorized', 'Invalid or missing API key');
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < 60000);
    recent.push(now);
    hits.set(key, recent);
    if (recent.length > 120) {
      return send(res, 429, { success: false, error: { code: 'rate_limit_exceeded', message: 'Too many requests', retry_after_seconds: 30 }, request_id: rid() }, {
        'X-RateLimit-Limit': '120', 'X-RateLimit-Remaining': '0', 'Retry-After': '30',
      });
    }
    const m = req.method;

    if (m === 'GET' && route === '/regions/provinces') return ok(res, 200, AREAS.filter((a) => a.level === 'province').map((a) => ({ id: a.id, name: a.name_ar })));
    if (m === 'GET' && route === '/regions/areas') {
      let list = AREAS;
      if (query.get('parent_id')) list = list.filter((a) => a.parent_id === query.get('parent_id'));
      if (query.get('search')) {
        const t = norm(query.get('search'));
        list = list.filter((a) => norm(a.name_ar).includes(t) || norm(a.full_path).includes(t));
      }
      if (query.get('leaf_only') === 'true') list = list.filter((a) => a.is_leaf);
      const limit = Math.min(Number(query.get('limit') || 100), 200) // default: the guide's own example uses limit=100; not documented;
      return ok(res, 200, list.slice(0, limit));
    }
    const area = route.match(/^\/regions\/areas\/([^/]+)(\/children)?$/);
    if (m === 'GET' && area) {
      const a = areaById.get(decodeURIComponent(area[1]));
      if (!a) return fail(res, 404, 'not_found', 'Area not found');
      if (area[2]) return ok(res, 200, AREAS.filter((x) => x.parent_id === a.id));
      return ok(res, 200, a);
    }
    if (m === 'POST' && route === '/cargos/quote') {
      const b = body || {};
      const weight = Number(b.weight_kg || 1);
      const currency = b.currency === 'SYP' ? 'SYP' : 'USD';
      let a = b.area_id ? areaById.get(b.area_id) : null;
      if (!a && b.district) {
        // The guide: name search knows alternative names. Leaf first, then a city ("مدينة حمص" or "حمص").
        const inProv = (x) => !b.province || norm(x.province) === norm(b.province);
        const d = norm(String(b.district).replace(/^(مدينة|مركز)\s+/, ''));
        a = AREAS.find((x) => x.level === 'neighborhood' && inProv(x) && norm(x.name_ar) === norm(b.district))
          || AREAS.find((x) => x.level === 'city' && inProv(x) && norm(String(x.name_ar).replace(/^(مدينة|مركز|محافظة)\s+/, '')) === d);
      }
      if (!a) return fail(res, 422, 'area_not_found', 'Could not resolve the destination area', { province: b.province, district: b.district });
      return ok(res, 200, { area_id: a.id, currency, weight_kg: weight, couriers: quoteFor(a, weight, currency), unavailable_couriers: [] });
    }
    if (m === 'POST' && route === '/cargos') {
      const b = body || {};
      const r = b.recipient || {};
      const missing = ['full_name', 'phone', 'province', 'district', 'address_line'].filter((f) => !String(r[f] || '').trim());
      if (missing.length) return fail(res, 400, 'validation_error', 'Missing recipient fields', { missing: missing.map((f) => `recipient.${f}`) });
      const p = b.parcel || {};
      const pm = ['weight_kg', 'length_cm', 'width_cm', 'height_cm'].filter((f) => !(Number(p[f]) > 0));
      if (pm.length) return fail(res, 400, 'incomplete_parcel', 'Parcel weight and dimensions must be greater than zero', { missing: pm.map((f) => `parcel.${f}`) });
      const pod = b.pay_on_delivery || {};
      if (pod.amount == null || !['SYP', 'USD'].includes(pod.currency)) return fail(res, 400, 'validation_error', 'pay_on_delivery.amount and currency (SYP or USD) are required');
      let a = r.area_id ? areaById.get(r.area_id) : null;
      if (r.area_id && !a) return fail(res, 422, 'invalid_area', 'area_id not found');
      if (a && !a.is_leaf) return fail(res, 422, 'area_too_broad', 'The area is too broad (whole province)', { children: AREAS.filter((x) => x.parent_id === a.id).slice(0, 20).map((x) => ({ id: x.id, name: x.name_ar })) });
      if (!a) a = AREAS.find((x) => x.level === 'neighborhood' && norm(x.name_ar) === norm(r.district));
      if (!a) return fail(res, 422, 'area_not_found', 'Could not resolve the destination area');
      const courier = COURIERS.find((c) => c.courier_id === b.courier_id) || null;
      if (courier?.requires_branch && !b.branch_id) return fail(res, 422, 'branch_required', 'This courier delivers to branches; send branch_id', { branches: courier.branches });
      if (b.reference) {
        const dup = Object.values(cargos).find((c) => c.key === key && c.reference === b.reference);
        if (dup) return fail(res, 409, 'duplicate_reference', 'A cargo with this reference already exists', { existing_cargo_id: dup.id, existing_barcode: dup.barcode, existing_status: dup.status });
      }
      if (!b.allow_duplicate) {
        const similar = Object.values(cargos).find((c) => c.key === key && c.recipient.phone === r.phone && Number(c.pay_on_delivery.amount) === Number(pod.amount) && c.courier_id === (courier?.courier_id || null) && Date.now() - Date.parse(c.created_at) < 86400000);
        if (similar) return fail(res, 409, 'possible_duplicate', 'A similar cargo was created in the last 24 hours', { existing_cargo_id: similar.id, existing_barcode: similar.barcode });
      }
      const at = nowIso();
      const fee = courier ? quoteFor(a, Number(p.weight_kg), pod.currency).find((q) => q.courier_id === courier.courier_id) : null;
      const c = {
        key, id: uuid(), barcode: `SL${randomDigits(10)}`, courier_barcode: null, status: 'pending', reference: b.reference || null,
        recipient: { ...r, area_id: a.id }, parcel: p, pay_on_delivery: pod, shipping_paid_by: b.shipping_paid_by || 'merchant',
        area_id: a.id, courier_id: courier?.courier_id || null, delivery_fee: fee?.delivery_fee ?? null, delivery_fee_currency: fee?.currency ?? null,
        created_at: at, updated_at: at, timeline: [{ status: 'pending', label_ar: LABELS.pending[0], label_en: 'Pending', timestamp: at, note: null }], request: b,
      };
      cargos[c.id] = c;
      store.save();
      sendEvent(key, 'cargo.created', { cargo_id: c.id, barcode: c.barcode, reference: c.reference, new_status: 'pending' });
      const view = cargoView(c);
      return ok(res, 201, { id: c.id, barcode: c.barcode, status: c.status, created_at: c.created_at, area_id: c.area_id, courier_id: c.courier_id, delivery_fee: c.delivery_fee, delivery_fee_currency: c.delivery_fee_currency, tracking_url: view.tracking_url, label_url: view.label_url, warnings: courier ? [] : ['no_courier_assigned'] });
    }
    if (m === 'GET' && route === '/cargos') {
      let list = Object.values(cargos).filter((c) => c.key === key).sort((x, y) => y.created_at.localeCompare(x.created_at));
      if (query.get('reference')) list = list.filter((c) => c.reference === query.get('reference'));
      if (query.get('status')) list = list.filter((c) => c.status === query.get('status'));
      if (query.get('updated_since')) list = list.filter((c) => c.updated_at >= query.get('updated_since'));
      const page = Number(query.get('page') || 1);
      const size = Math.min(Number(query.get('page_size') || query.get('limit') || 50), 200);
      const slice = list.slice((page - 1) * size, page * size);
      return ok(res, 200, slice.map(cargoView), { total: list.length, page, page_size: size, has_more: page * size < list.length });
    }
    const one = route.match(/^\/cargos\/([^/]+)(\/tracking|\/label|\/cancel)?$/);
    if (one) {
      const id = decodeURIComponent(one[1]);
      const c = cargos[id] || Object.values(cargos).find((x) => x.barcode === id);
      if (!c || c.key !== key) return fail(res, 404, 'not_found', 'Cargo not found');
      if (m === 'GET' && !one[2]) return ok(res, 200, cargoView(c));
      if (m === 'GET' && one[2] === '/tracking') {
        return ok(res, 200, { cargo_id: c.id, barcode: c.barcode, status: c.status, courier: c.courier_id ? { id: c.courier_id, name: COURIERS.find((x) => x.courier_id === c.courier_id)?.name } : null, courier_barcode: c.courier_barcode, timeline: c.timeline });
      }
      if (m === 'GET' && one[2] === '/label') return ok(res, 200, { label_url: `https://sila-sy.com/label/${c.id}` });
      if (m === 'PUT' && one[2] === '/cancel') {
        if (c.status === 'cancelled') return ok(res, 200, { id: c.id, status: 'cancelled', courier_cancel: 'already' });
        if (c.status === 'delivered' || c.status === 'returned') return fail(res, 409, 'cargo_locked', 'Cargo is final');
        if (PICKED.has(c.status)) return fail(res, 409, 'cancel_window_closed', 'The courier already received the cargo');
        await pushEvent(c.id, { status: 'cancelled' });
        return ok(res, 200, { id: c.id, status: 'cancelled', courier_cancel: c.courier_id ? 'confirmed' : 'not_needed' });
      }
    }
    if (m === 'POST' && route === '/webhooks') {
      const b = body || {};
      if (!/^https:\/\//.test(String(b.url || ''))) return fail(res, 400, 'invalid_url', 'url must start with https://');
      const id = uuid();
      const secret = `whsec_${uuid().replace(/-/g, '')}`;
      hooks[id] = { key, id, url: b.url, events: Array.isArray(b.events) && b.events.length ? b.events : ['*'], description: b.description || null, secret, active: true, created_at: nowIso() };
      store.save();
      return ok(res, 201, { id, url: b.url, events: hooks[id].events, secret, active: true });
    }
    if (m === 'GET' && route === '/webhooks') return ok(res, 200, Object.values(hooks).filter((h) => h.key === key).map(({ secret, key: _k, ...h }) => ({ ...h, consecutive_failures: 0 })));
    const hk = route.match(/^\/webhooks\/([^/]+)(\/test)?$/);
    if (hk) {
      const h = hooks[hk[1]];
      if (!h || h.key !== key) return fail(res, 404, 'not_found', 'Webhook not found');
      if (m === 'DELETE') { h.active = false; store.save(); return ok(res, 200, { id: h.id, active: false }); }
      if (m === 'POST' && hk[2]) {
        const body2 = JSON.stringify({ event: 'webhook.test', occurred_at: nowIso(), data: { message: 'Sila webhook test ping', endpoint_id: h.id } });
        const r = await postWebhook('sila', h.url, body2, { 'X-Sila-Event': 'webhook.test', 'X-Sila-Delivery': `dlv_${uuid()}`, 'X-Sila-Signature': `sha256=${hmacHex(h.secret, body2)}`, 'User-Agent': 'Sila-Webhooks/1.0' });
        return ok(res, 200, { delivered: r.status >= 200 && r.status < 300, status_code: r.status });
      }
    }
    return fail(res, 404, 'not_found', 'Route not found');
  }

  return { handle, pushEvent, cargos, hooks };
}
