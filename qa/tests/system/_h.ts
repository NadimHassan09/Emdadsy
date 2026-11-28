import { expect, type APIRequestContext } from '@playwright/test';
import { newApi, login, auth, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { blocked } from '../../lib/tags';
import { addr } from '../flows-b/_h';
import type { Role } from '../../lib/env';

export { ZERO_UUID, itemsOf, unwrap, auth };

/** Shared helpers for tests/system + tests/sanity2. Not a spec file (no *.api.spec.ts suffix). */
const tokens: Record<string, string | null> = {};
export async function ctx(role: Role = 'SUPERADMIN'): Promise<{ api: APIRequestContext; h: Record<string, string> }> {
  const api = await newApi();
  if (!(role in tokens)) tokens[role] = await login(api, role);
  if (!tokens[role]) blocked(`QA_${role}_EMAIL/PASSWORD not set`);
  return { api, h: auth(tokens[role]!) };
}

export const num = (v: unknown) => Number(String(v ?? '0'));

/** Depth-first search of a JSON value for the first property named `key`. */
export function deepFind(o: any, key: string, depth = 0): any {
  if (o == null || typeof o !== 'object' || depth > 6) return undefined;
  if (key in o) return o[key];
  for (const v of Object.values(o)) {
    const r = deepFind(v, key, depth + 1);
    if (r !== undefined) return r;
  }
  return undefined;
}

export async function getJson(api: APIRequestContext, h: any, path: string) {
  const r = await api.get(path, { headers: h });
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status(), body, data: body ? unwrap(body) : null, text };
}

/** Illegal / nonsensical mutation: must be a client error (4xx) — never 5xx and never 2xx. */
export async function expectRejected(api: APIRequestContext, h: any, method: 'post' | 'patch' | 'put' | 'delete', path: string, data: any = {}) {
  const r = await api[method](path, { headers: h, data });
  const s = r.status();
  expect(s, `${method.toUpperCase()} ${path} → ${s} (want 4xx, never 5xx)`).toBeGreaterThanOrEqual(400);
  expect(s, `${method.toUpperCase()} ${path} → ${s} (want 4xx, never 5xx)`).toBeLessThan(500);
  return s;
}

/** Probe a list of action paths on a non-existent entity: every one must be 4xx. Returns offenders. */
export async function probeActions(api: APIRequestContext, h: any, actions: Array<[('post' | 'patch' | 'put' | 'delete'), string, any?]>) {
  const bad: string[] = [];
  for (const [m, p, body] of actions) {
    const r = await api[m](p, { headers: h, data: body ?? {} });
    const s = r.status();
    if (s < 400 || s >= 500) bad.push(`${m.toUpperCase()} ${p} → ${s}`);
  }
  return bad;
}

/** Statuses seen in live list rows must be inside the documented/legal state set. */
export async function statusDomain(api: APIRequestContext, h: any, path: string, legal: string[], field = 'status') {
  const r = await getJson(api, h, path);
  expect(r.status, `${path}`).toBeLessThan(500);
  if (r.status >= 400) blocked(`${path} → ${r.status} for this role`);
  const seen = new Set(itemsOf(r.data).map((x) => x?.[field]).filter(Boolean));
  const unknown = [...seen].filter((s) => !legal.includes(String(s)));
  expect(unknown, `statuses in ${path} outside the legal set ${legal.join('|')}`).toEqual([]);
  return [...seen];
}

/** Find the dedicated QA fixture (company + stocked product). Env: QA_TEST_COMPANY_ID, QA_TEST_PRODUCT_ID optional. */
export async function qaFixture(api: APIRequestContext, h: any): Promise<{ companyId: string; productId: string }> {
  let companyId = process.env.QA_TEST_COMPANY_ID;
  if (!companyId) {
    const c = await getJson(api, h, 'companies');
    const co = itemsOf(c.data).find((x) => /test/i.test(String(x.name ?? '')) && (x.status ?? 'active') === 'active');
    companyId = co?.id;
  }
  if (!companyId) blocked('no Test company (set QA_TEST_COMPANY_ID)');
  let productId = process.env.QA_TEST_PRODUCT_ID;
  if (!productId) {
    const s = await getJson(api, h, `inventory/stock/by-product?companyId=${companyId}&limit=100`);
    const row = itemsOf(s.data).find((x) => num(x.available ?? x.availableQuantity ?? x.totalAvailable) > 0 && (x.productId ?? x.id));
    productId = row?.productId ?? row?.id;
  }
  if (!productId) blocked('Test company has no stocked product (set QA_TEST_PRODUCT_ID)');
  return { companyId: companyId!, productId: productId! };
}

/** Create a QA- OMS order as admin. Caller MUST cancel it (see cancelQaOrder). */
export async function createQaOrder(api: APIRequestContext, h: any, fx: { companyId: string; productId: string }, qty = 1, extra: any = {}) {
  const tag = `QA-${Date.now().toString(36)}`;
  const ad = addr();
  const r = await api.post('oms/orders', {
    headers: h,
    data: {
      companyId: fx.companyId,
      requiredShipDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      recipientName: 'TEST ORDER', recipientPhone: '0999999999',
      city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street,
      clientReference: tag, notes: tag,
      paymentMethod: 'PREPAID',
      lines: [{ productId: fx.productId, requestedQuantity: qty }],
      ...extra,
    },
  });
  const body = await r.json().catch(() => ({}));
  expect(r.status(), `create QA order: ${JSON.stringify(body).slice(0, 300)}`).toBeLessThan(300);
  const d: any = unwrap(body);
  return { id: (d.id ?? d.order?.id) as string, status: (d.status ?? d.order?.status) as string, tag, data: d };
}

export async function cancelQaOrder(api: APIRequestContext, h: any, id: string) {
  const r = await api.post(`oms/orders/${id}/cancel`, { headers: h, data: { reason: 'QA cleanup' } });
  return r.status();
}

export async function orderStatus(api: APIRequestContext, h: any, id: string) {
  const d = (await getJson(api, h, `oms/orders/${id}`)).data;
  return String(d?.status ?? d?.order?.status);
}
