import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import { blocked } from '../../../lib/tags';

/** UI gate: right app project, desktop-only unless told otherwise, and a real saved login (not the empty placeholder). */
export function uiGate(info: TestInfo, opts: { app?: 'admin' | 'client'; devices?: 'desktop' | 'all' | 'mobile' } = {}) {
  const app = opts.app ?? 'admin';
  if (info.project.metadata.app !== app) test.skip(true, 'other app project');
  const dev = opts.devices ?? 'desktop';
  if (dev === 'desktop' && !info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only flow (UI identical on other devices)');
  if (dev === 'mobile' && !info.project.name.endsWith('mobile')) test.skip(true, 'mobile-only check');
  let ok = false;
  try { const s = JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8')); ok = (s.cookies?.length ?? 0) + (s.origins?.length ?? 0) > 0; } catch { /* none */ }
  if (!ok) blocked('no UI login state (QA_SUPERADMIN_*/QA_CLIENTADMIN_* missing)');
}

export type Watch = { pageErrors: string[]; api5xx: string[]; consoleErrors: string[] };
export function watch(page: Page): Watch {
  const w: Watch = { pageErrors: [], api5xx: [], consoleErrors: [] };
  page.on('pageerror', (e) => w.pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') w.consoleErrors.push(m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.status() >= 500 && r.url().includes('/api')) w.api5xx.push(`${r.status()} ${r.url()}`); });
  return w;
}

export async function open(page: Page, route: string) {
  await page.goto(route, { waitUntil: 'networkidle' });
  expect(page.url(), `redirected to login while opening ${route}`).not.toMatch(/\/login/);
}

export const LISTS = ['/orders/oms', '/orders/inbound', '/orders/outbound', '/products', '/inventory/stock'];
export const quickSearch = (page: Page) => page.locator('input[aria-label="Quick search"], input[aria-label="Search"], input[type="search"], input[placeholder*="earch" i]').first();
export const resetButton = (page: Page) => page.getByRole('button', { name: /^(reset|reset filters|clear all)$/i }).first();
