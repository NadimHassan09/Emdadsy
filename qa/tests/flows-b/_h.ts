/**
 * Shared helpers for the flows-b suite (E2E-OMS-001 .. E2E-X-006). Staging only, QA- prefixed data only.
 * Credentials come exclusively from QA_<ROLE>_EMAIL/PASSWORD through lib/api (missing => BLOCKED, never pass).
 */
import fs from 'node:fs';
import path from 'node:path';
import { newApi, login, auth, itemsOf, unwrap, ZERO_UUID } from '../../lib/api';
import { blocked } from '../../lib/tags';
import type { Role } from '../../lib/env';
import type { APIRequestContext } from '@playwright/test';

export { itemsOf, unwrap, blocked };
export const ZERO = ZERO_UUID;
export const RUN = Date.now().toString(36);
export const QA = `QA-${RUN}`;
export const RECIPIENT = { name: 'Nadim Hassan', phone: '+963999000111' };
export const num = (v: unknown) => Number(String(v ?? '0'));
export const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

export type Ctx = { api: APIRequestContext; h: Record<string, string>; role: Role };
export type Res = { status: number; ok: boolean; body: any; data: any; text: string; headers: Record<string, string>; buf: Buffer };

const tokens = new Map<Role, Promise<string | null>>();
export async function ctx(role: Role): Promise<Ctx> {
  const api = await newApi();
  if (!tokens.has(role)) tokens.set(role, login(api, role));
  const t = await tokens.get(role)!;
  if (!t) blocked(`QA_${role}_EMAIL/QA_${role}_PASSWORD not set`);
  return { api, h: auth(t!), role };
}

export async function call(c: Ctx, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', p: string, data?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const r = await c.api.fetch(p.replace(/^\//, ''), { method, headers: { ...c.h, ...headers }, data: data as any, failOnStatusCode: false });
  const buf = await r.body();
  const text = buf.toString('utf8');
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* binary or empty */ }
  return { status: r.status(), ok: r.status() < 400, body, data: body ? unwrap(body) : null, text, headers: r.headers(), buf };
}

/** Human-readable failure context without leaking tokens. */
export const why = (r: Res) => `HTTP ${r.status} ${(r.text || '').slice(0, 240)}`;

/** Unauthenticated call (no bearer token). */
export async function anon(method: 'GET' | 'POST', p: string, data?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const api = await newApi();
  return call({ api, h: {}, role: 'SUPERADMIN' }, method, p, data, headers);
}

/** The company all mutating tests use. QA_TEST_COMPANY_ID wins; else the company named "Test company". */
let companyCache: string | undefined;
export async function testCompanyId(a: Ctx): Promise<string> {
  if (companyCache) return companyCache;
  if (process.env.QA_TEST_COMPANY_ID) return (companyCache = process.env.QA_TEST_COMPANY_ID);
  const r = await call(a, 'GET', 'companies?search=test');
  const rows = itemsOf(r.data);
  const hit = rows.find((x) => /^test company$/i.test(String(x.name ?? x.tradeName ?? '').trim())) ?? rows.find((x) => /test/i.test(String(x.name ?? '')));
  if (!hit) blocked('no "Test company" found; set QA_TEST_COMPANY_ID');
  return (companyCache = hit.id);
}

/** Valid Syrian address triple from the shipped hierarchy (governorate → city → neighbourhood). */
export function addr(gov = 'حلب') {
  let h: Record<string, Record<string, string[]>> | undefined;
  for (const p of ['../../../backend/src/data/syria-locations/syria-address-hierarchy.json', '../../../backend/dist/src/data/syria-locations/syria-address-hierarchy.json']) {
    try { h = JSON.parse(fs.readFileSync(path.resolve(__dirname, p), 'utf8')); break; } catch { /* next */ }
  }
  const g = h?.[gov];
  if (!g) blocked('address hierarchy JSON not found next to the backend sources');
  const city = Object.keys(g!).find((c) => g![c].length) as string;
  return { governorate: gov, city, neighborhood: g![city][0], street: `TEST ORDER – ${QA} test street building 5 floor 2` };
}

/** Stock rows of a company with available quantity > 0 (fields tolerated under several names). */
export async function stockRows(a: Ctx, companyId: string, extra = '') {
  const r = await call(a, 'GET', `inventory/stock?companyId=${companyId}&limit=100${extra}`);
  return itemsOf(r.data).map((s) => ({
    raw: s,
    productId: s.productId ?? s.product?.id,
    locationId: s.locationId ?? s.location?.id,
    warehouseId: s.warehouseId ?? s.location?.warehouseId,
    lotId: s.lotId ?? s.lot?.id ?? null,
    onHand: num(s.quantityOnHand ?? s.onHand),
    reserved: num(s.quantityReserved ?? s.reserved),
    available: num(s.quantityAvailable ?? s.available ?? num(s.quantityOnHand ?? s.onHand) - num(s.quantityReserved ?? s.reserved)),
  }));
}
export async function reservedFor(a: Ctx, companyId: string, productId: string) {
  return (await stockRows(a, companyId, `&productId=${productId}`)).reduce((s, x) => s + x.reserved, 0);
}

export function omsBody(companyId: string, productId: string, o: Record<string, unknown> = {}) {
  const ad = addr();
  return {
    companyId, requiredShipDate: tomorrow(),
    recipientName: RECIPIENT.name, recipientPhone: RECIPIENT.phone,
    city: ad.governorate, district: ad.city, addressLine1: ad.neighborhood, addressLine2: ad.street,
    notes: `TEST ORDER ${QA}`, clientReference: `${QA}-${Math.random().toString(36).slice(2, 6)}`,
    paymentMethod: 'COD', shippingFee: 5, currency: 'USD',
    lines: [{ productId, requestedQuantity: 1, unitPrice: 20 }],
    ...o,
  };
}

/** Cleanup registry: each entry is best-effort, runs in afterAll, never throws. */
export function cleaner() {
  const fns: Array<() => Promise<unknown>> = [];
  return { add: (f: () => Promise<unknown>) => fns.push(f), run: async () => { for (const f of fns.reverse()) { try { await f(); } catch { /* best effort */ } } } };
}

/** A test order must carry our markers before we ever cancel/edit it (mirrors qa-scripts/lib/guard.mjs). */
export const isOurs = (o: any) => /QA-/.test(String(o?.clientReference ?? '')) && /TEST ORDER/.test(String(o?.notes ?? ''));

export const pdfMediaBox = (buf: Buffer): number[] | null => {
  const m = /\/MediaBox\s*\[\s*([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s+([\d.\-]+)\s*\]/.exec(buf.toString('latin1'));
  return m ? m.slice(1).map(Number) : null;
};
