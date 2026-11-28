import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { note, blocked } from '../../lib/tags';

type Page = { app: 'admin' | 'client'; route: string; kind: string };
const PAGES: Page[] = JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/pages.json'), 'utf8'));
const STATIC = PAGES.filter((p) => !p.route.includes(':') && p.kind !== 'redirect' && p.route !== '/login');

/**
 * Standard UI battery for every static route, on every device project (admin-* / client-*):
 *  PG-01 loads without 5xx API calls and without uncaught page errors
 *  PG-02 no horizontal page scroll (layout defect class from capture round)
 *  PG-03 no raw technical text (UUIDs / [object Object] / undefined / NaN) in visible text
 *  PG-04 a visible heading or main landmark exists
 * Detail/form-state/empty/error cases are in the page-specific specs.
 */
for (const p of STATIC) {
  test(`[PG-${p.app.toUpperCase()}-${p.route.replace(/\W+/g, '_')}] standard battery ${p.route} @blocking @P1`, async ({ page }, info) => {
    if (info.project.metadata.app !== p.app) test.skip(true, 'other app');
    if (!fs.existsSync(`.auth/${p.app}.json`) || !(c=>c.cookies?.length||c.origins?.length)(JSON.parse(fs.readFileSync(`.auth/${p.app}.json`, 'utf8')))) blocked('no UI login state (QA creds missing)');
    note('S: 04a/04b page catalogue; 11/12 visual+UX', 'no 5xx, no page error, no horizontal scroll, no raw tech text, heading present');
    const errors: string[] = []; const bad: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 500 && r.url().includes('/api')) bad.push(`${r.status()} ${r.url()}`); });
    await page.goto(p.route, { waitUntil: 'networkidle' });
    expect(page.url(), 'redirected to login → session not valid').not.toMatch(/\/login/);
    expect(bad, 'PG-01 5xx API calls').toEqual([]);
    expect(errors, 'PG-01 uncaught page errors').toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'PG-02 horizontal overflow px').toBeLessThanOrEqual(1);
    const text = await page.locator('body').innerText();
    expect(text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\[object Object\]|\bundefined\b|\bNaN\b/g) ?? [], 'PG-03 raw technical text').toEqual([]);
    await expect(page.locator('h1, h2, [role="heading"], main').first(), 'PG-04 heading/main').toBeVisible();
  });
}
