// Fake Delivery Joud (Olivery / Odoo JSON-RPC). Olivery publishes no public API docs; this follows our
// adapter and the live shapes it notes (get_areas list under `response`, create_order returns PascalCase
// `Sequence` as the portal barcode next to a short internal id). Joud sends no webhooks: status only
// changes on their portal and is read back with the `order` call.
import { nowIso, randomDigits, send } from '../lib/common.mjs';

const AREAS = [
  { id: 101, name: 'دمشق - المزة', delivery_fee: 15000 },
  { id: 102, name: 'دمشق - المالكي', delivery_fee: 15000 },
  { id: 103, name: 'دمشق - باب توما', delivery_fee: 15000 },
  { id: 104, name: 'دمشق - ركن الدين', delivery_fee: 15000 },
  { id: 120, name: 'جرمانا', delivery_fee: 20000 },
  { id: 121, name: 'صحنايا', delivery_fee: 20000 },
  { id: 130, name: 'حلب', delivery_fee: 30000 },
  { id: 140, name: 'حمص', delivery_fee: 28000 },
];
export const JOUD_STATUSES = ['بانتظار الاستلام', 'تم الاستلام من التاجر', 'قيد التوصيل', 'مع المندوب', 'تم التسليم', 'مؤجل', 'رفض الاستلام', 'مرتجع', 'تم تسليم المرتجع للتاجر', 'ملغي'];

export function createJoud(store) {
  const orders = store.bucket('joud_orders');
  const accounts = (process.env.JOUD_ACCOUNTS || 'emdad.wh@joud:Joud-Fake-2026').split(',').map((s) => {
    const [u, ...p] = s.split(':');
    return { login: u, password: p.join(':') };
  });
  let nextId = 24300 + Object.keys(orders).length;

  const rpc = (res, result) => send(res, 200, { jsonrpc: '2.0', id: null, result });
  const rpcError = (res, message, code = 200) => send(res, 200, { jsonrpc: '2.0', id: null, error: { code, message: 'Odoo Server Error', data: { name: 'odoo.exceptions.UserError', message } } });

  function find(p) {
    const keys = [p.order_id, p.id, p.name, p.barcode, p.reference_id].map((v) => String(v ?? '').trim()).filter(Boolean);
    return Object.values(orders).find((o) => keys.some((k) => k === String(o.id) || k === o.Sequence || k === o.reference_id));
  }

  function pushEvent(key, input) {
    const o = orders[key] || find({ barcode: key, reference_id: key });
    if (!o) return { error: 'Order not found' };
    o.state = input.status;
    o.status_name = input.status;
    o.write_date = nowIso();
    store.save();
    return { ok: true, status: o.state, webhook: 'none (Delivery Joud has no webhooks)' };
  }

  async function handle(req, res, route, body) {
    if (req.method !== 'POST') return send(res, 405, 'Method Not Allowed');
    const p = body?.params || {};
    const acc = accounts.find((a) => a.login === p.login && a.password === p.password);
    if (!acc || (p.db && p.db !== 'deliveroojoud')) return rpcError(res, 'Access Denied');
    switch (route) {
      case '/get_areas':
        return rpc(res, { code: 200, response: AREAS });
      case '/order_types':
        return rpc(res, { code: 200, response: [{ id: 1, name: 'توصيل عادي' }] });
      case '/create_order': {
        for (const f of ['customer_name', 'customer_mobile', 'customer_address', 'customer_area']) {
          if (!String(p[f] || '').trim()) return rpcError(res, `Field ${f} is required`);
        }
        if (!AREAS.some((a) => a.name === p.customer_area)) return rpcError(res, `Area ${p.customer_area} not found`);
        const id = nextId++;
        const o = {
          id, Sequence: `39600${randomDigits(5)}`, name: `SO${id}`, reference_id: p.reference_id || '', customer_name: p.customer_name,
          customer_mobile: p.customer_mobile, customer_area: p.customer_area, customer_address: p.customer_address, cost: Number(p.cost || 0),
          state: 'بانتظار الاستلام', status_name: 'بانتظار الاستلام', create_date: nowIso(), write_date: nowIso(), request: p,
        };
        orders[String(id)] = o;
        store.save();
        const { request, ...out } = o;
        return rpc(res, { code: 200, message: 'Order created successfully', response: out });
      }
      case '/order': {
        const o = find(p);
        if (!o) return rpcError(res, 'Order not found');
        const { request, ...out } = o;
        return rpc(res, { code: 200, response: [out] });
      }
      default:
        return send(res, 404, '<html><body>404 Not Found</body></html>');
    }
  }

  return { handle, pushEvent, orders };
}
