import { test, expect, type Page, type Locator, type TestInfo, type Browser } from '@playwright/test';
import fs from 'node:fs';
import { blocked } from '../../lib/tags';
import { ADMIN_URL, CLIENT_URL, IGNORE_TLS, creds, type Role } from '../../lib/env';

/** Shared helpers for component (CT-*) and UX specs. Not a spec file (not matched by any project). */
export type App = 'admin' | 'client';

export const hasLogin = (app: App) => {
  try { const j = JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8')); return (j.cookies?.length ?? 0) + (j.origins?.length ?? 0) > 0; } catch { return false; }
};

/** Skip other app's projects, block when no login state, open route and make sure we are not bounced to /login. */
export async function open(page: Page, info: TestInfo, app: App, route: string): Promise<void> {
  if (info.project.metadata.app !== app) test.skip(true, 'other app');
  if (!hasLogin(app)) blocked('no UI login state (QA creds missing)');
  await page.goto(route, { waitUntil: 'networkidle' });
  expect(page.url(), `redirected to login → session invalid on ${route}`).not.toMatch(/\/login/);
}

/** Only run on given app / device names (project name suffix). */
export function onlyDevice(info: TestInfo, ...devices: string[]) {
  if (!devices.some((d) => info.project.name.endsWith(`-${d}`))) test.skip(true, `device-specific (${devices.join('/')})`);
}
export function onlyApp(info: TestInfo, app: App) {
  if (info.project.metadata.app !== app) test.skip(true, 'other app');
}

/** Locator must have ≥1 visible match, otherwise BLOCKED (selector/feature not found — triage T or F, never a pass). */
export async function need(loc: Locator, what: string): Promise<Locator> {
  const first = loc.first();
  if (!(await first.isVisible().catch(() => false))) {
    await first.waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined);
    if (!(await first.isVisible().catch(() => false))) blocked(`not found on page: ${what} (selector or feature missing)`);
  }
  return first;
}

export const TECH_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\[object Object\]|\bundefined\b|\bNaN\b|\b[a-z]+(?:_[a-z]+){1,}\b(?=\s|$)/g;

export async function bodyText(page: Page): Promise<string> { return page.locator('body').innerText(); }

/** First text input on the page that opens a [role=listbox] when clicked (design-system Combobox). */
export async function findCombobox(page: Page): Promise<Locator | null> {
  const inputs = page.locator('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=number]):not([type=password]):not([type=email]):not([type=file]):not([type=date])');
  const n = Math.min(await inputs.count(), 12);
  for (let i = 0; i < n; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false)) || (await el.isDisabled().catch(() => true))) continue;
    await el.click({ timeout: 2000 }).catch(() => undefined);
    if (await page.locator('[role="listbox"]').first().isVisible().catch(() => false)) return el;
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  return null;
}

/** Real UI login for a non-default role in a fresh context (never persisted to disk). Returns null when creds missing. */
export async function uiLoginAs(browser: Browser, app: App, role: Role): Promise<Page | null> {
  const c = creds(role);
  if (!c) return null;
  const ctx = await browser.newContext({ ignoreHTTPSErrors: IGNORE_TLS, baseURL: app === 'admin' ? ADMIN_URL : CLIENT_URL });
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.locator('input[type="email"]').first().fill(c.email);
  await page.locator('input[type="password"]').first().fill(c.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
  return page;
}

/** Run assertion over every route and collect failures per route (keeps one test per plan ID). */
export async function eachRoute(page: Page, routes: string[], fn: (route: string) => Promise<string[]>): Promise<string[]> {
  const out: string[] = [];
  for (const r of routes) {
    await page.goto(r, { waitUntil: 'networkidle' }).catch(() => undefined);
    if (/\/login/.test(page.url())) { out.push(`${r}: redirected to login`); continue; }
    for (const m of await fn(r)) out.push(`${r}: ${m}`);
  }
  return out;
}

export const ADMIN_LISTS = ['/orders/oms', '/orders/outbound', '/orders/inbound', '/products', '/clients', '/inventory/stock', '/oms/cod', '/oms/batches'];
export const CLIENT_LISTS = ['/ecommerce-orders', '/outbound-orders', '/inbound-orders', '/products', '/invoices'];
