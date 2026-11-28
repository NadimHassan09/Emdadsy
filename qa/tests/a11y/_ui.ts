import fs from 'node:fs';
import { test, type Page, type TestInfo } from '@playwright/test';
import { blocked } from '../../lib/tags';

/** Shared UI helpers for a11y / visual / perf-UI specs (they sit in an `e2e/` sub-folder so playwright.config testMatch picks them up). */
export const hasLogin = (app: string) => {
  try { const j = JSON.parse(fs.readFileSync(`.auth/${app}.json`, 'utf8')); return (j.cookies?.length ?? 0) + (j.origins?.length ?? 0) > 0; } catch { return false; }
};

/** Run only on the given project(s); BLOCKED when there is no UI login state. */
export function gate(info: TestInfo, app: 'admin' | 'client', projects: string[] = [`${app}-desktop`]) {
  if (info.project.metadata.app !== app || !projects.includes(info.project.name)) test.skip(true, `runs on ${projects.join(',')} only`);
  if (!hasLogin(app)) blocked('no UI login state (QA_SUPERADMIN/QA_CLIENTADMIN creds missing)');
}

export async function open(page: Page, route: string) {
  await page.goto(route, { waitUntil: 'networkidle' }).catch(() => page.goto(route));
  await page.waitForTimeout(400);
}

/** Dynamic content that must never be part of a visual baseline. */
export const maskOf = (page: Page) => [
  page.locator('time, [data-testid*="date"], [class*="timestamp"], [class*="skeleton"], canvas, svg.recharts-surface, [aria-live], .toast, img'),
];

export const ADMIN_PAGES = { list: '/products', oms: '/orders/oms', dashboard: '/dashboard/overview', form: '/orders/outbound/new', report: '/reports/inventory', settings: '/finance/policies', finance: '/finance/overview', outbound: '/orders/outbound' };
export const CLIENT_PAGES = { list: '/products', dashboard: '/dashboard', form: '/outbound-orders/new', orders: '/ecommerce-orders' };
