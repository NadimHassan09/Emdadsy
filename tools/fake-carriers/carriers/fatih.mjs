// Fake Fatih Cargo API v2. Fatih's docs (fatihcargo.com/docs/api) sit behind a login and are not public,
// so this follows our adapter's types (fatih-cargo.types.ts) and the Standard Webhooks signing our
// verifier expects: headers webhook-id / webhook-timestamp / webhook-signature "v1,<base64 HMAC(id.ts.body)>".
// Treat its shapes as "what we coded against", not as Fatih's confirmed contract.
import crypto from 'node:crypto';
import { nowIso, postWebhook, randomDigits, send, uuid } from '../lib/common.mjs';

const CITIES = [
  { id: 1, name: 'دمشق', governorate: { id: 1, name: 'دمشق' }, pickup_at_branch_available: true },
  { id: 2, name: 'جرمانا', governorate: { id: 2, name: 'ريف دمشق' }, pickup_at_branch_available: false },
  { id: 3, name: 'حلب', governorate: { id: 3, name: 'حلب' }, pickup_at_branch_available: true },
  { id: 4, name: 'حمص', governorate: { id: 4, name: 'حمص' }, pickup_at_branch_available: true },
  { id: 5, name: 'حماة', governorate: { id: 5, name: 'حماة' }, pickup_at_branch_available: false },
  { id: 6, name: 'اللاذقية', governorate: { id: 6, name: 'اللاذقية' }, pickup_at_branch_available: true },
  { id: 7, name: 'طرطوس', governorate: { id: 7, name: 'طرطوس' }, pickup_at_branch_available: false },
];
const TYPES = [{ id: 1, name: 'طرد' }, { id: 2, name: 'مغلف' }];
const WEIGHTS = [
  { id: 1, name: 'حتى 1 كغ', max_weight_kg: 1, fee_effect: 'none', surcharge_percentage: null },
  { id: 2, name: 'حتى 3 كغ', max_weight_kg: 3, fee_effect: 'surcharge', surcharge_percentage: 15 },
  { id: 3, name: 'حتى 10 كغ', max_weight_kg: 10, fee_effect: 'surcharge', surcharge_percentage: 40 },
  { id: 4, name: 'أكثر من 10 كغ', max_weight_kg: null, fee_effect: 'manual', surcharge_percentage: null },
];
const SIZES = [{ id: 1, name: 'عادي', fee_effect: 'none', surcharge_percentage: null }, { id: 2, name: 'كبير', fee_effect: 'surcharge', surcharge_percentage: 25 }];
const LABEL = {
  pending: 'قيد الانتظار', picked_up: 'تم الاستلام', in_transit: 'قيد النقل', out_for_delivery: 'خرجت للتوصيل',
  delivered: 'تم التسليم', delivery_failed: 'فشل التسليم', returning: 'قيد الإرجاع', returned: 'تم الإرجاع', canceled: 'ملغاة',
};

export function createFatih(store) {
  const shipments = store.bucket('fatih_shipments');
  const cfg = store.bucket('fatih_config'); // { url, secret } set from Fatih's dashboard → /_control/fatih/webhook
  const keys = (process.env.FATIH_API_KEYS || 'fck_live_Hn3Wq8Zr5Tb2Ym7Kp4Vd').split(',');
  let nextId = 51000 + Object.keys(shipments).length;
  const fail = (res, status, message, errors) => send(res, status, { message, ...(errors ? { errors } : {}) });

  function quote(b) {
    const city = CITIES.find((c) => c.id === Number(b?.recipient?.city_id ?? b?.city_id));
    if (!city) return { error: 'The selected city is invalid.' };
    const w = WEIGHTS.find((x) => x.id === Number(b?.package?.weight_category_id ?? b?.weight_category_id)) || WEIGHTS[0];
    const s = SIZES.find((x) => x.id === Number(b?.package?.size_category_id ?? b?.size_category_id)) || SIZES[0];
    if (w.fee_effect === 'manual') {
      return { shipping_fee: { amount: null, currency: 'SYP' }, pending_manual_pricing: true, manual_pricing_reasons: ['weight_over_limit'], breakdown: { currency: 'SYP' }, expected_delivery: { available: false, label: null, average_days: null } };
    }
    const base = city.id === 1 ? 12000 : 20000;
    const total = Math.round(base * (1 + (w.surcharge_percentage || 0) / 100) * (1 + (s.surcharge_percentage || 0) / 100) / 100); // D-160: SYP is the new lira
    return { shipping_fee: { amount: total, currency: 'SYP' }, pending_manual_pricing: false, manual_pricing_reasons: [], breakdown: { currency: 'SYP', base_fee: base, total }, expected_delivery: { available: true, label: city.id === 1 ? 'خلال يوم' : '2-3 أيام', average_days: city.id === 1 ? 1 : 2.5 } };
  }

  const view = (s) => {
    const { key, request, idem, ...rest } = s;
    return rest;
  };

  async function fire(s) {
    if (!cfg.url || !cfg.secret) return null;
    const id = `msg_${uuid().replace(/-/g, '')}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      id, type: 'shipment.status_changed', created_at: nowIso(),
      data: { shipment: { id: s.id, tracking_number: s.tracking_number, reference: s.reference, status: s.status, status_label: s.status_label, status_changed_at: s.status_changed_at, account: { id: 812, name: 'Emdad Logistics', store_reference: null } } },
    });
    const secret = cfg.secret.startsWith('whsec_') ? Buffer.from(cfg.secret.slice(6), 'base64') : Buffer.from(cfg.secret, 'utf8');
    const sig = crypto.createHmac('sha256', secret).update(`${id}.${ts}.${body}`).digest('base64');
    return postWebhook('fatih', cfg.url, body, { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` });
  }

  async function pushEvent(idOrTracking, input) {
    const s = shipments[idOrTracking] || Object.values(shipments).find((x) => x.tracking_number === idOrTracking || x.reference === idOrTracking);
    if (!s) return { error: 'Shipment not found' };
    s.status = input.status;
    s.status_label = LABEL[input.status] || input.status;
    s.status_changed_at = input.at || nowIso();
    s.updated_at = s.status_changed_at;
    if (input.status === 'delivered') s.delivered_at = s.status_changed_at;
    store.save();
    const r = input.webhook === false ? null : await fire(s);
    return { ok: true, status: s.status, webhook: r && { status: r.status, response: r.response } };
  }

  async function handle(req, res, route, body, query) {
    const h = String(req.headers.authorization || '');
    const key = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!keys.includes(key)) return fail(res, 401, 'Unauthenticated.');
    const m = req.method;
    if (m === 'GET' && route === '/me') return send(res, 200, { data: { id: 812, name: 'Emdad Logistics', email: null } });
    if (m === 'GET' && route === '/cities') return send(res, 200, { data: CITIES });
    if (m === 'GET' && route === '/package-types') return send(res, 200, { data: TYPES });
    if (m === 'GET' && route === '/weight-categories') return send(res, 200, { data: WEIGHTS });
    if (m === 'GET' && route === '/size-categories') return send(res, 200, { data: SIZES });
    if (m === 'POST' && route === '/shipments/quote') {
      const q = quote(body);
      if (q.error) return fail(res, 422, q.error, { 'recipient.city_id': [q.error] });
      return send(res, 200, { data: q });
    }
    if (m === 'POST' && route === '/shipments') {
      const b = body || {};
      const idem = String(req.headers['idempotency-key'] || '');
      if (idem) {
        const prev = Object.values(shipments).find((s) => s.key === key && s.idem === idem);
        if (prev) return send(res, 200, { data: view(prev) });
      }
      const errors = {};
      for (const f of ['name', 'phone', 'city_id', 'address']) if (!b.recipient?.[f]) errors[`recipient.${f}`] = [`The recipient.${f} field is required.`];
      for (const f of ['type_id', 'weight_category_id', 'size_category_id']) if (!b.package?.[f]) errors[`package.${f}`] = [`The package.${f} field is required.`];
      if (!['sender', 'recipient'].includes(b.shipping_fee_paid_by)) errors.shipping_fee_paid_by = ['The selected shipping fee paid by is invalid.'];
      if (Object.keys(errors).length) return fail(res, 422, Object.values(errors)[0][0], errors);
      const q = quote(b);
      if (q.error) return fail(res, 422, q.error, { 'recipient.city_id': [q.error] });
      const at = nowIso();
      const s = {
        key, idem, request: b, id: nextId++, tracking_number: `FT${randomDigits(9)}`, reference: b.reference || null, status: 'pending', status_label: LABEL.pending,
        status_changed_at: at, created_at: at, updated_at: at, shipping_date: null, delivered_at: null,
        shipping_fee: { ...q.shipping_fee, pending_manual_pricing: q.pending_manual_pricing }, cod: b.cod || null, notes: b.notes || null,
      };
      shipments[String(s.id)] = s;
      store.save();
      return send(res, 201, { data: view(s) });
    }
    if (m === 'GET' && route === '/shipments') {
      let list = Object.values(shipments).filter((s) => s.key === key);
      if (query.get('reference')) list = list.filter((s) => s.reference === query.get('reference'));
      return send(res, 200, { data: list.map(view), meta: { total: list.length } });
    }
    const one = route.match(/^\/shipments\/([^/]+)(\/cancel)?$/);
    if (one) {
      const id = decodeURIComponent(one[1]);
      const s = shipments[id] || Object.values(shipments).find((x) => x.tracking_number === id);
      if (!s || s.key !== key) return fail(res, 404, 'Shipment not found.');
      if (m === 'GET' && !one[2]) return send(res, 200, { data: view(s) });
      if (m === 'POST' && one[2]) {
        if (s.status !== 'pending') return fail(res, 422, 'Only pending shipments can be cancelled.');
        await pushEvent(String(s.id), { status: 'canceled' });
        return send(res, 200, { data: view(s) });
      }
    }
    return fail(res, 404, 'Not Found.');
  }

  return { handle, pushEvent, shipments, cfg };
}
