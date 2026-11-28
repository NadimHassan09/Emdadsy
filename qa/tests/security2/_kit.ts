/**
 * Shared helpers for qa/tests/security2 and qa/tests/uat (new files only; qa/lib is untouched).
 * Rules: credentials only through qa/lib (env vars); secrets/tokens are never printed; mutations create `QA-` data only
 * and clean it up in `finally`; every request is bounded (<= 1 MB bodies) and retried only on HTTP 429.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { newApi, login, auth, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { note, blocked } from '../../lib/tags';
import { creds, type Role } from '../../lib/env';

export { test, expect, newApi, login, auth, itemsOf, unwrap, ZERO_UUID, note, blocked, creds };
export type { APIRequestContext, Role };

export const REPO = path.resolve(__dirname, '../../..');
export type EP = { id: string; module: string; method: string; path: string; realm: 'admin' | 'client'; public: boolean; guards: string[]; params: string[] };
export const EPS: EP[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/endpoints.json'), 'utf8'));
/** Routes that must never be called with a valid token by a QA test (live carriers / destructive / password flows). */
export const DENY = /(factory-reset|\/restore|webhook|forgot|reset-password|request-reset|\/shipments?\b|bulk-ship|register|disconnect|test-connection|retention\/run|cleanup|\/purge|run-now|sync-drive|upload)/i;
export const url = (p: string) => p.replace(/^\//, '');
export const fillPath = (p: string, id = ZERO_UUID) => p.replace(/:\w+/g, id);
export const qaTag = (p = 'QA-SEC') => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Res = { status: number; text: string; json: any; headers: Record<string, string>; setCookie: string[]; ms: number };

/** One bounded HTTP call; retries only on 429 (the global throttle is 120 req/min per IP). */
export async function hit(
  api: APIRequestContext,
  method: string,
  p: string,
  o: { token?: string; headers?: Record<string, string>; data?: unknown; raw?: string; companyId?: string; timeout?: number; retry429?: boolean } = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...(o.token ? auth(o.token, o.companyId) : {}), ...(o.headers ?? {}) };
  if (o.raw !== undefined) headers['Content-Type'] ??= 'application/json';
  let last: Res | undefined;
  for (let i = 0; i < (o.retry429 === false ? 1 : 4); i++) {
    const t0 = Date.now();
    const r = await api.fetch(url(p), {
      method,
      headers,
      data: o.raw ?? (['GET', 'HEAD'].includes(method) ? undefined : (o.data ?? {})),
      maxRedirects: 0,
      timeout: o.timeout ?? 30_000,
    });
    const text = await r.text().catch(() => '');
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    last = {
      status: r.status(), text, json, ms: Date.now() - t0,
      headers: r.headers(),
      setCookie: r.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value),
    };
    if (last.status !== 429) return last;
    await sleep(2000 * (i + 1));
  }
  return last!;
}
export const data = (r: Res): any => unwrap(r.json);
/** First `name=value` pairs of Set-Cookie lines. */
export function cookiePairs(r: Res): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of r.setCookie) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
  return out;
}
export const cookieHeader = (p: Record<string, string>) => Object.entries(p).map(([k, v]) => `${k}=${v}`).join('; ');

// ---------- tokens (one login per role per worker) ----------
const cache: Partial<Record<Role, Promise<string | null>>> = {};
export function tokenFor(role: Role): Promise<string | null> {
  cache[role] ??= (async () => { const api = await newApi(); return login(api, role); })();
  return cache[role]!;
}
/** Returns tokens for all roles or marks the test BLOCKED naming the missing env vars (never a pass). */
export async function need<R extends Role>(...roles: R[]): Promise<Record<R, string>> {
  const missing = roles.filter((r) => !creds(r));
  if (missing.length) blocked(`QA_${missing.join('_*, QA_')}_* env vars not set`);
  const out: any = {};
  for (const r of roles) out[r] = (await tokenFor(r))!;
  return out;
}
export const isClient = (r: Role) => r.startsWith('CLIENT');

// ---------- identities ----------
export async function clientMe(api: APIRequestContext, token: string) {
  const r = await hit(api, 'GET', 'client/auth/me', { token });
  const d = data(r) ?? {};
  const u = d.user ?? d;
  return { id: (u.id ?? u.userId) as string | undefined, email: u.email as string | undefined, companyId: (u.companyId ?? u.company?.id ?? d.companyId) as string | undefined, role: (u.clientRole ?? u.role) as string | undefined, raw: d };
}
export async function adminMe(api: APIRequestContext, token: string) {
  const r = await hit(api, 'GET', 'auth/me', { token });
  const d = data(r) ?? {};
  const u = d.user ?? d;
  return { id: u.id as string | undefined, email: u.email as string | undefined, role: u.role as string | undefined, raw: d };
}

// ---------- QA admin-user lifecycle (system user created + removed by super admin) ----------
export async function createQaSystemUser(api: APIRequestContext, saToken: string, systemRole: 'viewer' | 'worker' | 'accountant' | 'admin' | 'inventory' = 'viewer') {
  const email = `${qaTag('qa-sec').toLowerCase()}@example.invalid`;
  const password = `Qa!${Math.random().toString(36).slice(2)}Aa9`;
  const r = await hit(api, 'POST', 'users', { token: saToken, data: { kind: 'system', email, fullName: 'QA Security Probe', password, systemRole } });
  const d = data(r) ?? {};
  return { status: r.status, id: (d.id ?? d.user?.id) as string | undefined, email, password, body: r.text.slice(0, 200) };
}
export async function removeQaUser(api: APIRequestContext, saToken: string, id?: string) {
  if (!id) return;
  await hit(api, 'POST', `users/${id}/suspend`, { token: saToken, data: {} }).catch(() => undefined);
  await hit(api, 'DELETE', `users/${id}`, { token: saToken }).catch(() => undefined);
}
export async function loginRaw(api: APIRequestContext, email: string, password: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return hit(api, 'POST', 'auth/login', { data: { email, password, ...extra }, headers });
}

// ---------- QA order fixtures ----------
export function tomorrow() { return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10); }
/** Governorate/district/neighbourhood from the repo's hierarchy JSON (Arabic names), else sane Arabic defaults. */
export function syriaAddress() {
  try {
    const f = path.join(REPO, 'backend/src/data/syria-locations/syria-address-hierarchy.json');
    const h = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, Record<string, string[]>>;
    const gov = Object.keys(h).find((g) => g.includes('دمشق')) ?? Object.keys(h)[0];
    const dist = Object.keys(h[gov])[0];
    return { city: gov, district: dist, addressLine1: h[gov][dist][0] ?? dist };
  } catch { return { city: 'دمشق', district: 'دمشق', addressLine1: 'المزة' }; }
}
export function clientOrderBody(productId: string, extra: Record<string, unknown> = {}, qty = 1) {
  return {
    requiredShipDate: tomorrow(),
    recipientName: 'QA Receiver', recipientPhone: '0999999999',
    ...syriaAddress(), addressLine2: 'QA test street address 12345',
    paymentMethod: 'PREPAID', notes: qaTag('QA-NOTE'),
    lines: [{ productId, requestedQuantity: qty }],
    ...extra,
  };
}
/** Create a QA order as the client; tries up to 10 own products (stock rules differ). Caller cancels via cancelClientOrder. */
export async function createClientQaOrder(api: APIRequestContext, token: string, extra: Record<string, unknown> = {}) {
  const prods = itemsOf(data(await hit(api, 'GET', 'client/products?limit=20', { token })));
  let lastErr = '';
  for (const p of prods.slice(0, 10)) {
    const r = await hit(api, 'POST', 'client/oms/orders', { token, data: clientOrderBody(p.id, extra) });
    if (r.status < 300) { const d = data(r) ?? {}; return { id: (d.id ?? d.order?.id) as string, status: (d.status ?? d.order?.status) as string, productId: p.id as string, body: d }; }
    lastErr = `${r.status}`;
  }
  return { id: undefined as string | undefined, status: undefined as string | undefined, productId: undefined as string | undefined, body: null, lastErr };
}
export async function cancelClientOrder(api: APIRequestContext, token: string, id?: string) {
  if (!id) return;
  await hit(api, 'POST', `client/oms/orders/${id}/cancel`, { token, data: { reason: 'QA cleanup' } }).catch(() => undefined);
}

/** Admin-side QA fixture (same contract as tests/system/_h.ts: QA_TEST_COMPANY_ID / QA_TEST_PRODUCT_ID optional). */
export async function adminFixture(api: APIRequestContext, token: string) {
  let companyId = process.env.QA_TEST_COMPANY_ID;
  if (!companyId) {
    const c = itemsOf(data(await hit(api, 'GET', 'companies', { token })));
    companyId = c.find((x) => /test|qa/i.test(String(x.name ?? '')) && (x.status ?? 'active') === 'active')?.id;
  }
  let productId = process.env.QA_TEST_PRODUCT_ID;
  if (companyId && !productId) {
    const s = itemsOf(data(await hit(api, 'GET', `inventory/stock/by-product?companyId=${companyId}&limit=100`, { token })));
    const row = s.find((x) => Number(x.available ?? x.availableQuantity ?? x.totalAvailable ?? 0) > 0 && (x.productId ?? x.id));
    productId = row?.productId ?? row?.id;
  }
  return { companyId, productId };
}
export async function createAdminQaOrder(api: APIRequestContext, token: string, fx: { companyId: string; productId: string }, extra: Record<string, unknown> = {}, qty = 1) {
  const tag = qaTag('QA-ORD');
  const r = await hit(api, 'POST', 'oms/orders', {
    token, companyId: fx.companyId,
    data: { companyId: fx.companyId, requiredShipDate: tomorrow(), recipientName: 'TEST ORDER', recipientPhone: '0999999999', ...syriaAddress(), addressLine2: 'QA test street address 12345', destinationAddress: 'QA test address', clientReference: tag, notes: tag, paymentMethod: 'PREPAID', lines: [{ productId: fx.productId, requestedQuantity: qty }], ...extra },
  });
  const d = data(r) ?? {};
  return { status: r.status, id: (d.id ?? d.order?.id) as string | undefined, orderStatus: (d.status ?? d.order?.status) as string | undefined, tag, body: r.text.slice(0, 300) };
}
export async function cancelAdminOrder(api: APIRequestContext, token: string, id?: string, companyId?: string) {
  if (!id) return;
  await hit(api, 'POST', `oms/orders/${id}/cancel`, { token, companyId, data: { reason: 'QA cleanup' } }).catch(() => undefined);
}

/** Documented-feature probe: returns true when the route exists (anything but 404/405 for an authenticated probe). */
export async function routeExists(api: APIRequestContext, method: string, p: string, token: string) {
  const r = await hit(api, method, p, { token });
  return ![404, 405].includes(r.status);
}

/** Step log for UAT sign-off: prints a human-readable line and keeps it as an annotation. */
export function say(msg: string) {
  // eslint-disable-next-line no-console
  console.log(`    > ${msg}`);
  test.info().annotations.push({ type: 'step', description: msg.slice(0, 300) });
}

/** socket.io-client is not a qa dependency; borrow the frontend's copy when present. */
export function socketIo(): any | null {
  for (const app of ['frontend', 'client-frontend']) {
    try { return createRequire(path.join(REPO, app, 'package.json'))('socket.io-client'); } catch { /* next */ }
  }
  return null;
}

export const onVps = () => fs.existsSync(path.join(REPO, 'backend/src'));
export function vpsOnly() { if (!onVps()) blocked('not on the VPS checkout (source/host not reachable)'); }
export const allText = (...r: Res[]) => r.map((x) => x.text).join('\n');
/** Any 5xx is a defect everywhere in this suite. */
export const noServerError = (r: Res, what: string) => expect(r.status, `${what} → ${r.status}`).toBeLessThan(500);
