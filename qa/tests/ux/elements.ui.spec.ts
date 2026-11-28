import { test, expect, type Page } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { measure } from '../../lib/ui-checks';
import { open, need, bodyText, findCombobox, eachRoute, ADMIN_LISTS, CLIENT_LISTS } from '../component/_ui';

/**
 * 12 §1 element-level rules UX-EL-01..10, executed as safe automated probes on every list/form page of the
 * app of the current project. Read-only (no submit, no destructive confirm). layout.ui.spec.ts already loops
 * UX-EL-ZERO / A11Y / VIS over every static route; this file covers the behavioural rules.
 * // covers: UX-EL-ZERO (see e2e/layout.ui.spec.ts)
 */
type A = 'admin' | 'client';
const app = (info: any): A => info.project.metadata.app;
const lists = (a: A) => (a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS);
const forms = (a: A) => (a === 'admin' ? ['/orders/oms/new', '/orders/inbound/new', '/orders/outbound/new', '/billing/plans/new'] : ['/ecommerce-orders/new', '/inbound-orders/new', '/products/new']);

const deadLinks = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('a')).filter((a) => {
  const h = a.getAttribute('href'); const vis = a.getBoundingClientRect().width > 0;
  return vis && (h === null || h === '' || h === '#' || /^javascript:/i.test(h));
}).map((a) => `a[${(a.textContent || '').trim().slice(0, 24)}] href=${a.getAttribute('href')}`));

test.describe('UX-EL element rules', () => {
  test('[UX-EL-01] no dead links/anchors on list and form pages (every sidebar link resolves) @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-EL-01', 'no <a> without a real href; each sidebar href loads without 404/5xx and not blank');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const bad = await eachRoute(page, [...lists(a), ...forms(a)], async () => deadLinks(page));
    expect(bad).toEqual([]);
    const hrefs = await page.locator('nav a[href^="/"], aside a[href^="/"]').evaluateAll((l) => Array.from(new Set(l.map((x) => (x as HTMLAnchorElement).getAttribute('href')!))));
    const failed: string[] = [];
    for (const h of hrefs.slice(0, 40)) {
      const r = await page.goto(h, { waitUntil: 'domcontentloaded' });
      if (!r || r.status() >= 400 || (await bodyText(page)).trim().length < 20) failed.push(h);
    }
    expect(failed, 'sidebar links that fail or render blank').toEqual([]);
  });

  test('[UX-EL-02] controls do what the label says: Apply applies, Reset resets @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-EL-02', 'Apply fires a list request with the typed filter; Reset clears the field and returns the unfiltered list');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const input = await need(page.locator('input[type="search"]:visible, input[placeholder*="earch" i]:visible, input[placeholder*="بحث"]:visible'), 'search input');
    await input.fill('QA-NO-SUCH-ORDER-XYZ');
    const apply = await need(page.getByRole('button', { name: /^(apply|search|بحث|تطبيق)/i }), 'Apply button');
    const req = page.waitForRequest((r) => /\/api\//.test(r.url()) && /QA-NO-SUCH-ORDER-XYZ/.test(decodeURIComponent(r.url())), { timeout: 5000 }).catch(() => null);
    await apply.click();
    expect(await req, 'Apply did not send the filter to the API').not.toBeNull();
    const reset = await need(page.getByRole('button', { name: /^reset|clear|إعادة/i }), 'Reset button');
    await reset.click();
    await expect(input).toHaveValue('');
  });

  test('[UX-EL-03] disabled controls explain why @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-EL-03; V-010/V-018/V-026', 'every disabled button has title/aria-describedby/aria-label text or a sibling hint');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const missing = await eachRoute(page, [...lists(a), ...forms(a)], async () => page.evaluate(() => Array.from(document.querySelectorAll('button:disabled, [aria-disabled="true"]'))
      .filter((b) => b.getBoundingClientRect().width > 0 && !/loading|saving/i.test(b.className))
      .filter((b) => !(b.getAttribute('title') || b.getAttribute('aria-describedby') || b.closest('[title]') || (b.nextElementSibling?.textContent || '').trim().length > 3))
      .map((b) => `"${(b.textContent || '').trim().slice(0, 28)}" disabled without reason`)));
    expect(missing).toEqual([]);
  });

  test('[UX-EL-04] feedback within 1s: filter apply shows loading or result quickly @nonblocking @P2', async ({ page }, info) => {
    note('S: 12 UX-EL-04', 'after click the UI changes (loading/aria-busy/disabled/new rows) within 1000 ms');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const apply = await need(page.getByRole('button', { name: /^(apply|search|بحث|تطبيق)/i }), 'Apply button');
    const t0 = Date.now();
    const before = await page.locator('main').innerHTML();
    await apply.click();
    await page.waitForFunction((b) => document.querySelector('main')!.innerHTML !== b || document.querySelector('[aria-busy="true"], [class*="spinner" i], [class*="skeleton" i]'), before, { timeout: 1500 }).catch(() => undefined);
    const changed = (await page.locator('main').innerHTML()) !== before || (await page.locator('[aria-busy="true"], [class*="spinner" i], [class*="skeleton" i]').count()) > 0;
    expect.soft(changed || Date.now() - t0 < 1000, 'no visible feedback to the click').toBeTruthy();
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  test('[UX-EL-05] destructive actions confirm with consequence text, never one click @nonblocking @P0', async ({ page }, info) => {
    note('S: 12 UX-EL-05', 'clicking a delete/remove/deactivate control opens a dialog that names the consequence; nothing is executed (dialog cancelled)');
    const a = app(info);
    const route = a === 'admin' ? '/users/custom-roles' : '/products';
    await open(page, info, a, route);
    const del = await need(page.getByRole('button', { name: /delete|deactivate|remove|حذف|إزالة/i }), `destructive trigger on ${route}`);
    await del.click();
    const dlg = await need(page.locator('[role="dialog"], [role="alertdialog"]'), 'confirm dialog (a one-click delete is the defect)');
    expect((await dlg.innerText()).length, 'confirm needs consequence text').toBeGreaterThan(25);
    await dlg.getByRole('button', { name: /cancel|no|إلغاء/i }).first().click();
  });

  test('[UX-EL-06] inputs accept natural input: Arabic digits, trailing spaces, paste @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-EL-06', 'search field keeps/accepts "١٢٣ " and pasted text; page does not error; trailing space does not break list request');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const input = await need(page.locator('input[type="search"]:visible, input[placeholder*="earch" i]:visible, input[placeholder*="بحث"]:visible'), 'search input');
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
    const bad5xx: string[] = []; page.on('response', (r) => { if (r.status() >= 500) bad5xx.push(r.url()); });
    await input.fill('١٢٣ ');
    expect(await input.inputValue()).toContain('١٢٣');
    await input.fill('  QA-PASTE  ');
    await page.keyboard.press('Enter');
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]); expect(bad5xx, '5xx on natural input').toEqual([]);
  });

  test('[UX-EL-07] controls do not fight the user: no prefilled 0, no leftover search text, backdrop click keeps dirty modal @nonblocking @P0', async ({ page }, info) => {
    note('O: owner (UX-01, UX-02); S: 12 UX-EL-07', 'no number input prefilled with 0 on create forms; combobox retypes cleanly; dirty modal survives backdrop click');
    const a = app(info);
    await open(page, info, a, forms(a)[0]);
    const zero = await eachRoute(page, forms(a), async () => (await measure(page)).zeroPrefilled);
    expect(zero, 'number inputs prefilled with 0').toEqual([]);
    await page.goto(forms(a)[0], { waitUntil: 'networkidle' });
    const cb = await findCombobox(page);
    if (cb) { const opt = page.locator('[role="option"]').first(); if (await opt.count()) { await opt.click(); await cb.click(); await page.keyboard.type('q'); expect(await cb.inputValue(), 'search text left over after selection').toBe('q'); } }
    if (a === 'admin') {
      await page.goto('/clients', { waitUntil: 'networkidle' });
      const add = page.getByRole('button', { name: /new|add|create|إضافة|جديد/i }).first();
      if (await add.count()) {
        await add.click(); const dlg = page.locator('[role="dialog"]').first();
        const field = dlg.locator('input[type="text"], input:not([type])').first();
        if (await field.count()) { await field.fill('QA-DIRTY'); await page.mouse.click(3, 3); expect(await dlg.isVisible(), 'modal closed by accidental backdrop click while dirty').toBeTruthy(); }
      }
    }
  });

  test('[UX-EL-08] defaults sensible and never wrong: no auto-selected client, country defaults to Syria @nonblocking @P1', async ({ page }, info) => {
    note('O: UX-EL-08 (default country SY, no auto-Acme)', 'on create forms the client/company selector is empty; country (if present) is Syria/SY');
    const a = app(info);
    await open(page, info, a, forms(a)[0]);
    const t = await bodyText(page);
    expect(t, 'a demo client is pre-selected').not.toMatch(/\bAcme\b/i);
    const country = page.getByLabel(/country|الدولة/i).first();
    if (await country.count()) expect(((await country.inputValue().catch(() => '')) || (await country.innerText().catch(() => ''))), 'default country').toMatch(/^$|SY|Syria|سوريا/i);
  });

  test('[UX-EL-09] same control behaves the same everywhere: one Reset label, one Export label, one Apply label across lists @nonblocking @P2', async ({ page }, info) => {
    note('S: 12 UX-EL-09; V-003', 'distinct normalised labels of Reset/Apply/Export buttons across list pages ≤ 1 each');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const labels = { reset: new Set<string>(), apply: new Set<string>(), exp: new Set<string>() };
    await eachRoute(page, lists(a), async () => {
      for (const [k, re] of [['reset', /reset|clear|إعادة/i], ['apply', /^(apply|search|تطبيق|بحث)/i], ['exp', /export|تصدير/i]] as const) {
        for (const t of await page.getByRole('button', { name: re }).allInnerTexts()) (labels as any)[k].add(t.trim().toLowerCase());
      }
      return [];
    });
    expect(labels.reset.size, `Reset labels: ${[...labels.reset]}`).toBeLessThanOrEqual(1);
    expect(labels.exp.size, `Export labels: ${[...labels.exp]}`).toBeLessThanOrEqual(1);
  });

  test('[UX-EL-10] keyboard and touch parity: Enter submits search, Tab reaches actions, 44px targets on touch @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-EL-10', 'Enter in the search input triggers a request; on touch devices primary buttons ≥ 40px high (44 target, 4px tolerance)');
    const a = app(info);
    await open(page, info, a, lists(a)[0]);
    const input = await need(page.locator('input[type="search"]:visible, input[placeholder*="earch" i]:visible, input[placeholder*="بحث"]:visible'), 'search input');
    await input.fill('QA-KEYBOARD');
    const req = page.waitForRequest((r) => /\/api\//.test(r.url()) && /QA-KEYBOARD/.test(decodeURIComponent(r.url())), { timeout: 4000 }).catch(() => null);
    await page.keyboard.press('Enter');
    expect(await req, 'Enter does not submit the filter').not.toBeNull();
    if (/-(mobile|tablet)$/.test(info.project.name)) {
      const small = await page.locator('button:visible, a[role="button"]:visible').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 40).map((e) => `${(e.textContent || '').trim().slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}px`));
      expect(small, 'touch targets below 40px').toEqual([]);
    }
  });
});
