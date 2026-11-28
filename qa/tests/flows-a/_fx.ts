import { expect, type APIRequestContext } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import type { Role } from '../../lib/env';
import { blocked } from '../../lib/tags';

/**
 * Shared fixtures for the flows-a specs (API-driven). Rules:
 *  - staging only (lib/env guard), credentials only via QA_<ROLE>_EMAIL/PASSWORD, missing => BLOCKED.
 *  - every mutation creates `QA-` prefixed data for the TEST company only; nothing is deleted or reset.
 *  - re-runnable: warehouse/locations/products are find-or-create by fixed QA- names; orders get a fresh run id.
 */
export const RUN = Date.now().toString(36).toUpperCase();
export const num = (v: unknown) => Number(String(v ?? '0'));
export const today = (plusDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + plusDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export type Ctx = { api: APIRequestContext; h: Record<string, string>; token: string };
const cache = new Map<string, Ctx>();

/** Logged-in API context for a role; BLOCKED when the role's credentials are not provided. */
export async function ctxFor(role: Role, companyId?: string): Promise<Ctx> {
  const key = `${role}:${companyId ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const api = await newApi();
  const token = await login(api, role);
  if (!token) blocked(`QA_${role}_EMAIL/QA_${role}_PASSWORD not set`);
  const c = { api, token: token!, h: auth(token!, companyId) };
  cache.set(key, c);
  return c;
}

export type Res = { status: number; body: any; data: any; text: string };
async function wrap(r: any): Promise<Res> {
  const text = await r.text();
  let body: any = {};
  try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status(), body, data: unwrap(body), text };
}
export const get = async (c: Ctx, path: string, h = c.h) => wrap(await c.api.get(path, { headers: h }));
export const post = async (c: Ctx, path: string, data: unknown = {}, h = c.h) => wrap(await c.api.post(path, { headers: h, data }));
export const patch = async (c: Ctx, path: string, data: unknown = {}, h = c.h) => wrap(await c.api.patch(path, { headers: h, data }));
export const put = async (c: Ctx, path: string, data: unknown = {}, h = c.h) => wrap(await c.api.put(path, { headers: h, data }));
export const del = async (c: Ctx, path: string, h = c.h) => wrap(await c.api.delete(path, { headers: h }));

export const errOf = (r: Res) => `${r.status} ${r.body?.error?.code ?? ''} ${r.body?.error?.message ?? r.text.slice(0, 160)}`.trim();
/** Assert 2xx and return the unwrapped data. The assertion message carries the server error, which is what the triager needs. */
export function ok(r: Res, label: string): any {
  expect(r.status >= 200 && r.status < 300, `${label} -> ${errOf(r)}`).toBeTruthy();
  return r.data;
}

/** The TEST company (Nadim Hassan / TEST ORDER). QA_COMPANY_ID wins; otherwise a company whose name matches /nadim|test/i. */
let companyIdCache: string | undefined;
export async function testCompanyId(c: Ctx): Promise<string> {
  if (companyIdCache) return companyIdCache;
  if (process.env.QA_COMPANY_ID) return (companyIdCache = process.env.QA_COMPANY_ID);
  for (const q of ['Nadim', 'TEST', 'Test']) {
    const rows = itemsOf(ok(await get(c, `companies?search=${encodeURIComponent(q)}`), 'companies lookup'));
    const hit = rows.find((x: any) => /nadim|test/i.test(String(x.name ?? x.companyName ?? '')) && (x.status ?? 'active') === 'active');
    if (hit) return (companyIdCache = hit.id);
  }
  blocked('test company not found (set QA_COMPANY_ID to the Nadim Hassan / TEST company id)');
}

export type Layout = { companyId: string; warehouseId: string; dockId: string; binId: string; bin2Id: string; packId: string; outId: string };
let layoutCache: Layout | undefined;
async function ensureLocation(c: Ctx, warehouseId: string, name: string, type: string): Promise<string> {
  const found = itemsOf(ok(await get(c, `locations?warehouseId=${warehouseId}&search=${encodeURIComponent(name)}&limit=50`), 'locations lookup'))
    .find((l: any) => l.name === name && String(l.status ?? 'active') === 'active');
  if (found) return found.id;
  return ok(await post(c, 'locations', { warehouseId, name, type }), `create location ${name}`).id;
}
/** QA warehouse (find-or-create "QA-WH-A") with dock (input), two storage bins (internal), packing, output. */
export async function qaLayout(c: Ctx): Promise<Layout> {
  if (layoutCache) return layoutCache;
  const companyId = await testCompanyId(c);
  const whs = itemsOf(ok(await get(c, 'warehouses'), 'warehouses list'));
  let wh = whs.find((w: any) => w.name === 'QA-WH-A');
  if (!wh) wh = ok(await post(c, 'warehouses', { name: 'QA-WH-A', code: 'QAWA', city: 'Damascus', country: 'SY' }), 'create QA warehouse');
  const warehouseId = wh.id as string;
  layoutCache = {
    companyId, warehouseId,
    dockId: await ensureLocation(c, warehouseId, 'QA-DOCK', 'input'),
    binId: await ensureLocation(c, warehouseId, 'QA-BIN-1', 'internal'),
    bin2Id: await ensureLocation(c, warehouseId, 'QA-BIN-2', 'internal'),
    packId: await ensureLocation(c, warehouseId, 'QA-PACK', 'packing'),
    outId: await ensureLocation(c, warehouseId, 'QA-OUT', 'output'),
  };
  return layoutCache;
}

/** Find-or-create a QA product by fixed SKU for the test company. */
export async function qaProduct(c: Ctx, companyId: string, sku: string, extra: Record<string, unknown> = {}): Promise<{ id: string; sku: string }> {
  const rows = itemsOf(ok(await get(c, `products?companyId=${companyId}&sku=${encodeURIComponent(sku)}&limit=20`), 'products lookup'));
  const hit = rows.find((p: any) => String(p.sku).toUpperCase() === sku.toUpperCase());
  if (hit) return { id: hit.id, sku: hit.sku };
  const p = ok(await post(c, 'products', { companyId, name: `${sku} (QA flow product)`, sku, uom: 'piece', ...extra }), `create product ${sku}`);
  return { id: p.id, sku: p.sku ?? sku };
}

export const inboundPlan = (L: Layout, lines: { productId: string; qty: number; bin?: string }[]) => ({
  warehouseId: L.warehouseId,
  receivingDockId: L.dockId,
  planUpdatedAt: new Date().toISOString(),
  lines: lines.map((l) => ({ productId: l.productId, expectedQty: l.qty, putaway: [{ locationId: l.bin ?? L.binId, qty: l.qty }] })),
});

export async function createInbound(c: Ctx, L: Layout, lines: { productId: string; qty: number; bin?: string }[], extra: Record<string, unknown> = {}): Promise<Res> {
  return post(c, 'inbound-orders', {
    companyId: L.companyId,
    expectedArrivalDate: today(1),
    clientReference: `QA-IN-${RUN}`,
    notes: 'QA flow (safe to ignore)',
    executionMode: 'admin',
    executionPlan: inboundPlan(L, lines),
    lines: lines.map((l) => ({ productId: l.productId, expectedQuantity: l.qty })),
    ...extra,
  });
}

export async function availability(c: Ctx, productId: string, companyId: string) {
  const a = ok(await get(c, `inventory/availability?productId=${productId}&companyId=${companyId}`), 'availability');
  return { onHand: num(a.onHand), reserved: num(a.reserved), available: num(a.available) };
}

export async function ledgerFor(c: Ctx, productId: string, companyId: string, refId: string): Promise<any[]> {
  const rows = itemsOf(ok(await get(c, `inventory/ledger?companyId=${companyId}&productId=${productId}&limit=200`), 'ledger'));
  return rows.filter((r) => JSON.stringify(r).includes(refId));
}

export async function tasksFor(c: Ctx, refId: string, extraQuery = ''): Promise<any[]> {
  return itemsOf(ok(await get(c, `tasks?referenceId=${refId}&limit=100${extraQuery}`), 'tasks list'));
}
export const isOpen = (t: any) => !['completed', 'cancelled', 'failed', 'skipped'].includes(String(t.status));

/** Poll an order until predicate holds (workflow bootstrap is async-ish). */
export async function waitFor<T>(fn: () => Promise<T>, pred: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms; let v = await fn();
  while (!pred(v) && Date.now() < end) { await new Promise((r) => setTimeout(r, 500)); v = await fn(); }
  return v;
}

export function createOutboundBody(L: Layout, productId: string, qty: number, extra: Record<string, unknown> = {}) {
  return {
    companyId: L.companyId,
    destinationAddress: 'QA-TEST ORDER, Damascus (do not ship)',
    requiredShipDate: today(2),
    clientReference: `QA-OUT-${RUN}`,
    notes: 'QA flow (safe to ignore)',
    requiresPacking: true,
    executionMode: 'admin',
    executionPlan: {
      warehouseId: L.warehouseId, packingLocationId: L.packId, dispatchDockId: L.outId, requiresPacking: true,
      planUpdatedAt: new Date().toISOString(), lines: [{ productId, expectedQty: qty }],
    },
    lines: [{ productId, requestedQuantity: qty }],
    ...extra,
  };
}

/** Stock the QA product via the admin inbound path (used as arrange step by outbound/return flows). */
export async function stockUp(c: Ctx, L: Layout, productId: string, qty: number, bin?: string): Promise<void> {
  const o = ok(await createInbound(c, L, [{ productId, qty, bin }]), 'arrange: create inbound');
  ok(await post(c, `inbound-orders/${o.id}/approve`), 'arrange: approve');
  ok(await post(c, `inbound-orders/${o.id}/complete-receiving`), 'arrange: complete-receiving');
  ok(await post(c, `inbound-orders/${o.id}/complete-putaway`), 'arrange: complete-putaway');
}

/** Complete one worker/admin task using its own payload (so tests do not hard-code line ids). */
export function completeBodyFor(task: any, L: Layout, opts: { receivedQty?: number; shortClose?: string } = {}): any {
  const p = task.payload ?? {};
  switch (String(task.taskType)) {
    case 'receiving':
      return {
        task_type: 'receiving',
        lines: (p.lines ?? []).map((l: any) => ({ inbound_order_line_id: l.inbound_order_line_id, received_qty: String(opts.receivedQty ?? l.expected_qty) })),
        ...(opts.shortClose ? { allow_short_close: true, short_close_reason_code: opts.shortClose } : {}),
      };
    case 'qc':
      return { task_type: 'qc', lines: (p.lines ?? []).map((l: any) => ({ inbound_order_line_id: l.inbound_order_line_id, passed_qty: String(l.eligible_qty), failed_qty: '0' })) };
    case 'putaway':
      return { task_type: 'putaway', lines: (p.lines ?? []).map((l: any) => ({ inbound_order_line_id: l.inbound_order_line_id, putaway_quantity: String(l.quantity), destination_location_id: L.binId })) };
    case 'pick': {
      const res: any[] = task.executionState?.reservations ?? [];
      if (res.length) {
        const by = new Map<string, any[]>();
        for (const r of res) { const k = r.outboundOrderLineId ?? r.outbound_order_line_id; by.set(k, [...(by.get(k) ?? []), { location_id: r.locationId ?? r.location_id, ...((r.lotId ?? r.lot_id) ? { lot_id: r.lotId ?? r.lot_id } : {}), quantity: String(r.quantity) }]); }
        return { task_type: 'pick', picks: [...by.entries()].map(([id, lines]) => ({ outbound_order_line_id: id, lines })) };
      }
      return { task_type: 'pick', picks: (p.lines ?? []).map((l: any) => ({ outbound_order_line_id: l.outbound_order_line_id, lines: [{ location_id: L.binId, quantity: String(l.requested_qty) }] })) };
    }
    case 'pack':
      return { task_type: 'pack', lines: (p.lines ?? []).map((l: any) => ({ outbound_order_line_id: l.outbound_order_line_id, packed_qty: String(l.requested_qty ?? l.qty) })) };
    default:
      return { task_type: String(task.taskType) };
  }
}

/** The task LIST omits `payload`; the detail endpoint carries it (needed to build completion bodies). */
export async function taskWithPayload(c: Ctx, t: any): Promise<any> {
  if (t?.payload) return t;
  const d = ok(await get(c, `tasks/${t.id}`), 'task detail');
  return { ...t, ...d, payload: d.payload ?? d.task?.payload };
}
