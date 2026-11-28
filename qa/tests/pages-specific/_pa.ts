import { test, expect, type Page, type TestInfo, type Locator } from '@playwright/test';
import fs from 'node:fs';
import { newApi, login, auth, itemsOf, unwrap } from '../../lib/api';
import { creds, type Role } from '../../lib/env';
import { note, blocked } from '../../lib/tags';

/**
 * Shared helpers for the page-specific cases (PAxxx.n / PCxxx.n from docs/testing/04a + 04b).
 * Credentials come only from env via lib/env (QA_*); missing => blocked(), never pass.
 * Everything here is read-only against staging unless a test explicitly says otherwise (QA- data only).
 */
export { note, blocked, expect, test };

export type Ctx = { page: Page; info: TestInfo; app: 'admin' | 'client'; route: string; url: string; errors: string[]; bad5xx: string[]; apiCalls: string[] };

const hasLogin = (app: string) => {
  try { const j = JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8')); return (j.cookies?.length ?? 0) + (j.origins?.length ?? 0) > 0; } catch { return false; }
};

// ---------------------------------------------------------------- API (per worker cache)
let apiP: ReturnType<typeof newApi> | null = null;
const tokens = new Map<string, string | null>();
export async function api() { return (apiP ??= newApi()); }
export async function tokenFor(role: Role): Promise<string | null> {
  if (!tokens.has(role)) {
    if (!creds(role)) tokens.set(role, null);
    else tokens.set(role, await login(await api(), role));
  }
  return tokens.get(role) ?? null;
}
export async function needToken(role: Role): Promise<string> {
  const t = await tokenFor(role);
  if (!t) blocked(`QA_${role}_EMAIL/PASSWORD not provided`);
  return t!;
}
/** GET returning {status, body}. */
export async function get(role: Role, path: string, params?: Record<string, string | number>) {
  const t = await needToken(role);
  // the API paginates with limit/offset only: a `page` param is rejected by the strict DTOs (400 "property page should not exist")
  let q = params; if (q && 'page' in q) { const { page: pg, ...rest } = q; q = { ...rest, ...(Number(pg) > 1 && rest.limit ? { offset: (Number(pg) - 1) * Number(rest.limit) } : {}) }; }
  const res = await (await api()).get(path.replace(/^\//, ''), { headers: auth(t), params: q });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body, data: unwrap(body) };
}
export async function listOf(role: Role, path: string, params: Record<string, string | number> = { limit: 5 }) {
  const r = await get(role, path, params);
  return { ...r, items: itemsOf(r.data), total: Number(r.data?.total ?? r.data?.pagination?.total ?? r.data?.meta?.total ?? NaN) };
}

// ---------------------------------------------------------------- dynamic route resolution
const RESOLVE: Record<string, { role: Role; path: string; pick: (i: any) => string | undefined }> = {
  '/products/:sku': { role: 'SUPERADMIN', path: '/products', pick: (i) => i.sku },
  '/orders/inbound/:id': { role: 'SUPERADMIN', path: '/inbound-orders', pick: (i) => i.id },
  '/orders/outbound/:id': { role: 'SUPERADMIN', path: '/outbound-orders', pick: (i) => i.id },
  '/orders/oms/:id': { role: 'SUPERADMIN', path: '/oms/orders', pick: (i) => i.id },
  '/orders/oms/:id/waybill': { role: 'SUPERADMIN', path: '/oms/orders', pick: (i) => i.id },
  '/oms/batches/:id': { role: 'SUPERADMIN', path: '/oms/batches', pick: (i) => i.id },
  '/oms/returns/:id': { role: 'SUPERADMIN', path: '/oms/returns', pick: (i) => i.id },
  '/clients/:id': { role: 'SUPERADMIN', path: '/companies', pick: (i) => i.id },
  '/billing/invoices/:id': { role: 'SUPERADMIN', path: '/billing/invoices', pick: (i) => i.id },
  '/inventory/adjustments/:id': { role: 'SUPERADMIN', path: '/adjustments', pick: (i) => i.id },
  '/tasks/:id': { role: 'SUPERADMIN', path: '/tasks', pick: (i) => i.id },
  '/locations/:warehouseId': { role: 'SUPERADMIN', path: '/warehouses', pick: (i) => i.id },
  '/users/warehouse_users/:id': { role: 'SUPERADMIN', path: '/users', pick: (i) => i.id },
  '/products/:id': { role: 'CLIENTADMIN', path: '/client/products', pick: (i) => i.id },
  '/products/:id/edit': { role: 'CLIENTADMIN', path: '/client/products', pick: (i) => i.id },
  '/inbound-orders/:id': { role: 'CLIENTADMIN', path: '/client/inbound-orders', pick: (i) => i.id },
  '/outbound-orders/:id': { role: 'CLIENTADMIN', path: '/client/outbound-orders', pick: (i) => i.id },
  '/outbound-orders/returns/:id': { role: 'CLIENTADMIN', path: '/client/returns', pick: (i) => i.id },
  '/ecommerce-orders/:id': { role: 'CLIENTADMIN', path: '/client/oms/orders', pick: (i) => i.id },
  '/ecommerce-orders/returns/:id': { role: 'CLIENTADMIN', path: '/client/oms/returns', pick: (i) => i.id },
  '/invoices/:id': { role: 'CLIENTADMIN', path: '/client/billing/invoices', pick: (i) => i.id },
  '/billing/invoices/:id#client': { role: 'CLIENTADMIN', path: '/client/billing/invoices', pick: (i) => i.id },
  '/returns/:id': { role: 'CLIENTADMIN', path: '/client/returns', pick: (i) => i.id },
};
export async function resolveRoute(app: 'admin' | 'client', route: string): Promise<string> {
  if (!route.includes(':')) return route;
  const key = app === 'client' && route === '/billing/invoices/:id' ? '/billing/invoices/:id#client' : route;
  const r = RESOLVE[key];
  if (!r) blocked(`no resolver for dynamic route ${route}`);
  const l = await listOf(r!.role, r!.path, { limit: 1, page: 1 });
  const v = l.items[0] && r!.pick(l.items[0]);
  if (!v) blocked(`no ${r!.path} record exists on staging to open ${route}`);
  return route.replace(/:\w+/, encodeURIComponent(String(v)));
}

// ---------------------------------------------------------------- page bootstrap
export type BeginOpts = {
  /** do not navigate (API-only / custom navigation) */
  nav?: boolean;
  /** run on the desktop project only (API-heavy / mutating / role checks that do not depend on viewport) */
  desktopOnly?: boolean;
  /** viewport restriction */
  only?: 'mobile' | 'tablet' | 'desktop' | 'laptop';
  /** route to actually open (defaults to the page's route) */
  open?: string;
  waitIdle?: boolean;
};
export async function begin(page: Page, info: TestInfo, app: 'admin' | 'client', route: string, o: BeginOpts = {}): Promise<Ctx> {
  if (info.project.metadata.app !== app) test.skip(true, 'other app');
  const dev = info.project.name.replace(/^(admin|client)-/, '');
  if (o.desktopOnly && dev !== 'desktop') test.skip(true, 'viewport-independent case: desktop project only');
  if (o.only && dev !== o.only) test.skip(true, `case is specific to ${o.only}`);
  if (!hasLogin(app)) blocked('no UI login state (QA creds missing)');
  const ctx: Ctx = { page, info, app, route, url: route, errors: [], bad5xx: [], apiCalls: [] };
  page.on('pageerror', (e) => ctx.errors.push(e.message));
  page.on('response', (r) => { if (r.url().includes('/api')) { ctx.apiCalls.push(`${r.request().method()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`); if (r.status() >= 500) ctx.bad5xx.push(`${r.status()} ${r.url()}`); } });
  if (o.nav !== false) {
    ctx.url = await resolveRoute(app, o.open ?? route);
    await page.goto(ctx.url, { waitUntil: o.waitIdle === false ? 'domcontentloaded' : 'networkidle' }).catch(() => page.goto(ctx.url));
    if (/\/login/.test(page.url()) && !/\/login/.test(route)) blocked('UI session invalid (redirected to /login)');
  }
  return ctx;
}

// ---------------------------------------------------------------- locators / assertions
export const bodyText = (p: Page) => p.locator('body').innerText();
/** any visible element carrying the text/aria-label/placeholder */
export const find = (p: Page, re: RegExp): Locator =>
  p.getByText(re).or(p.getByRole('button', { name: re })).or(p.getByRole('link', { name: re })).or(p.getByLabel(re)).or(p.getByPlaceholder(re)).or(p.getByRole('tab', { name: re })).first();
export const rows = (p: Page) => p.locator('tbody tr, [role="row"]:not(:has(th))');

export async function shows(c: Ctx, res: RegExp[], label = 'expected UI elements') {
  const missing: string[] = [];
  for (const re of res) if (!(await find(c.page, re).isVisible().catch(() => false))) missing.push(String(re));
  expect(missing, `${label} not visible on ${c.url}`).toEqual([]);
}
export async function absent(c: Ctx, re: RegExp, why: string) {
  const t = await bodyText(c.page);
  expect(t.match(re), why).toBeNull();
}
export async function noTechText(c: Ctx) {
  const t = await bodyText(c.page);
  expect(t.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\[object Object\]|\bundefined\b|\bNaN\b/g) ?? [], 'raw technical text visible').toEqual([]);
}
export function healthy(c: Ctx) {
  expect(c.bad5xx, '5xx API calls').toEqual([]);
  expect(c.errors, 'uncaught page errors').toEqual([]);
}
/** money shown must be USD only (owner A-03): no SYP/ل.س/£ markers on the page */
export async function usdOnly(c: Ctx) {
  const t = await bodyText(c.page);
  expect(t.match(/\bSYP\b|ل\.س|ليرة|\bSP\b|£S|S£/g) ?? [], 'non-USD currency marker visible (A-03: USD only)').toEqual([]);
}
export const num = (s: string | null | undefined) => Number(String(s ?? '').replace(/[^0-9.\-]/g, ''));

// ---------------------------------------------------------------- generic behaviours
/** API GET → 500 : page must show a friendly message (no raw JSON / stack), and not crash */
export async function errorState(c: Ctx) {
  const p = c.page;
  await p.route(/\/api\/(?!auth|client\/auth).*/, async (r) => (r.request().method() === 'GET' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'QA injected failure' } }) }) : r.continue()));
  await p.goto(c.url, { waitUntil: 'networkidle' }).catch(() => undefined);
  const t = await bodyText(p);
  expect(t.length, 'blank page on API 500').toBeGreaterThan(20);
  expect(t.match(/"success"\s*:\s*false|QA injected failure|TypeError|Unexpected token|stack|at\s+\w+\s+\(/) ?? [], 'raw error JSON/stack shown to user').toEqual([]);
  await expect(p.getByText(/error|failed|unable|try again|retry|something went wrong|خطأ|فشل|أعد|حاول/i).first(), 'friendly error message expected').toBeVisible();
}
export async function emptyState(c: Ctx) {
  const p = c.page;
  await p.route(/\/api\/(?!auth|client\/auth).*/, async (r) => (r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { items: [], total: 0, page: 1, limit: 20 } }) }) : r.continue()));
  await p.goto(c.url, { waitUntil: 'networkidle' }).catch(() => undefined);
  const t = await bodyText(p);
  expect(t.match(/\bNaN\b|undefined|\[object Object\]/) ?? [], 'garbage text in empty state').toEqual([]);
  await expect(p.getByText(/no .*(found|yet|data|records|results)|empty|nothing|لا (يوجد|توجد)|لا نتائج/i).first(), 'explicit empty state expected').toBeVisible();
}
export async function arabicRtl(c: Ctx) {
  const p = c.page;
  await p.addInitScript(() => { try { localStorage.setItem('wms-ui-language', 'ar'); } catch { /* ignore */ } });
  await p.goto(c.url, { waitUntil: 'networkidle' });
  const dir = await p.evaluate(() => document.documentElement.dir || getComputedStyle(document.body).direction);
  expect(dir, 'Arabic UI must be RTL').toBe('rtl');
  const o = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o, 'horizontal overflow in RTL').toBeLessThanOrEqual(1);
}
export async function searchFilters(c: Ctx) {
  const p = c.page;
  const box = p.locator('input[type="search"], input[placeholder*="earch" i], input[placeholder*="بحث"]').first();
  await expect(box, 'search box').toBeVisible();
  const before = await rows(p).count();
  await box.fill('QA-NO-SUCH-VALUE-9f3a');
  await p.waitForLoadState('networkidle').catch(() => undefined);
  await p.waitForTimeout(600);
  const after = await rows(p).count();
  const txt = await bodyText(p);
  expect(after === 0 || /no .*(found|results|records)|لا نتائج|لا توجد/i.test(txt) || after < before, 'search for nonsense must narrow results / show empty state').toBeTruthy();
}
export async function exportControl(c: Ctx, kinds: RegExp = /export|تصدير|download|csv|excel/i) {
  await expect(c.page.getByRole('button', { name: kinds }).or(c.page.getByRole('link', { name: kinds })).first(), 'export control').toBeVisible();
}
export async function exportDownload(c: Ctx, kinds: RegExp = /export|تصدير|csv|excel/i) {
  const btn = c.page.getByRole('button', { name: kinds }).or(c.page.getByRole('link', { name: kinds })).first();
  await expect(btn, 'export control').toBeVisible();
  const [dl] = await Promise.all([c.page.waitForEvent('download', { timeout: 15_000 }).catch(() => null), btn.click()]);
  if (!dl) {
    const item = c.page.getByRole('menuitem', { name: /csv|excel|xlsx/i }).first();
    if (await item.isVisible().catch(() => false)) {
      const [d2] = await Promise.all([c.page.waitForEvent('download', { timeout: 15_000 }).catch(() => null), item.click()]);
      expect(d2, 'export did not download a file').not.toBeNull();
      return d2!;
    }
  }
  expect(dl, 'export did not download a file').not.toBeNull();
  return dl!;
}
export async function noRowMutations(c: Ctx) {
  const n = await c.page.locator('tbody').getByRole('button', { name: /^(edit|delete|remove|تعديل|حذف)$/i }).count();
  expect(n, 'edit/delete affordance on an append-only list').toBe(0);
}
export async function formValidation(c: Ctx, submit: RegExp = /save|create|submit|add|حفظ|إنشاء|إرسال/i) {
  const p = c.page;
  const posts: string[] = [];
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/api')) posts.push(r.url()); });
  const btn = p.getByRole('button', { name: submit }).last();
  await expect(btn, 'submit button').toBeVisible();
  const url0 = p.url();
  await btn.click({ trial: false }).catch(() => undefined);
  await p.waitForTimeout(700);
  const invalid = await p.locator('[aria-invalid="true"], :invalid, .text-red-500, .text-red-600, [class*="error"], [role="alert"]').count();
  expect(invalid, 'empty submit must show field-level validation').toBeGreaterThan(0);
  expect(posts.filter((u) => !/\/auth\//.test(u)), 'empty form must not POST to the API').toEqual([]);
  expect(p.url()).toBe(url0);
}
/** role-based API gate: allowed => 2xx, denied => 401/403 */
export async function roleApi(role: Role, path: string, allowed: boolean) {
  const r = await get(role, path, { limit: 1, page: 1 });
  if (allowed) expect(r.status, `${role} should read ${path}`).toBeLessThan(300);
  else expect([401, 403], `${role} must be refused on ${path}`).toContain(r.status);
}
/** "All N" chip equals API total */
export async function chipTotalEqualsApi(c: Ctx, role: Role, path: string) {
  const l = await listOf(role, path, { limit: 1, page: 1 });
  expect(Number.isFinite(l.total), `API ${path} returned no total`).toBeTruthy();
  const t = await bodyText(c.page);
  // chips render as "288\nAll statuses" (count first) or "All 288": accept both
  const m = t.match(/\bAll\s*\n?\s*([\d,]+)|الكل\s*\n?\s*([\d,]+)|([\d,]+)\s*\n\s*(?:All\b|الكل)/i);
  expect(m, 'status chip "All N" not found').not.toBeNull();
  expect(num(m![1] ?? m![2] ?? m![3])).toBe(l.total);
}
export async function clickFirstRow(c: Ctx, urlRe: RegExp) {
  const row = rows(c.page).first();
  await expect(row, 'at least one row expected').toBeVisible();
  await row.click();
  await expect(c.page).toHaveURL(urlRe);
}
export const manual = (why: string): never => blocked(why);
/** feature requested by owner but not present in the product yet */
export const featureMissing = (what: string): never => blocked(`feature missing: ${what}`);

export const chipTotal = chipTotalEqualsApi;
/** make the page anonymous (login-page cases run with the shared storageState otherwise) */
export async function anon(c: Ctx) {
  await c.page.context().clearCookies();
  await c.page.addInitScript(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* ignore */ } });
}
/** one-line oracle/note wrapper */
export function nt(oracle: string, expected: string, ass: string[] = []) { note(oracle, expected, ass); }

/** Entry-point verified, remaining steps (multi-step mutation / second session / external system) are not automated yet. */
export function partial(why: string) { test.info().annotations.push({ type: 'coverage', description: `PARTIAL: ${why}` }); }
/** flatten numeric leaves of an API payload */
export function numbersIn(o: any, out: number[] = []): number[] {
  if (typeof o === 'number' && Number.isFinite(o)) out.push(o);
  else if (o && typeof o === 'object') for (const v of Object.values(o)) numbersIn(v, out);
  return out;
}
/** KPI numbers returned by the API must be rendered on the page (>= minRatio of the non-trivial ones) */
export async function apiNumbersOnPage(c: Ctx, role: Role, path: string, minRatio = 0.5) {
  const r = await get(role, path);
  expect(r.status, `${path} must answer 2xx`).toBeLessThan(300);
  const nums = Array.from(new Set(numbersIn(r.data).filter((n) => Number.isInteger(n) && n > 0 && n < 1e7)));
  test.skip(nums.length === 0, 'API returned no positive integer KPIs to compare');
  const t = (await bodyText(c.page)).replace(/,/g, '');
  const hit = nums.filter((n) => new RegExp(`(^|[^0-9.])${n}([^0-9]|$)`).test(t));
  expect(hit.length / nums.length, `API numbers missing on page: ${nums.filter((n) => !hit.includes(n)).slice(0, 15).join(', ')}`).toBeGreaterThanOrEqual(minRatio);
  await noTechText(c);
}
