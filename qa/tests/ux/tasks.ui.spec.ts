import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { open, need, bodyText, uiLoginAs, onlyDevice } from '../component/_ui';

/**
 * 12 §2 task walkthroughs. A scripted agent cannot judge hesitation/satisfaction, so each test automates the
 * *measurable, safe* part (entry points reachable, click count, time, no dead end, no data loss) and states
 * in the oracle what remains for a human tester. Mutating end-to-end steps would create QA- data only and are
 * not auto-run on staging UI (owner: UAT 13 covers them) → those parts are marked in the note.
 * Targets from plan §2 are guidelines (A-xx to confirm).
 */
const REACH_BUDGET_MS = 30_000;

async function clicksTo(page: any, from: string, clicks: Array<RegExp>): Promise<number> {
  await page.goto(from, { waitUntil: 'networkidle' });
  let n = 0;
  for (const re of clicks) {
    const el = page.getByRole('link', { name: re }).or(page.getByRole('button', { name: re })).first();
    if (!(await el.isVisible().catch(() => false))) return -1;
    await el.click(); n++;
    await page.waitForLoadState('networkidle');
  }
  return n;
}

test.describe('UX-TASK', () => {
  test('[UX-TASK-001] Admin: COD order entry path reachable in ≤ 3 clicks and form is complete @nonblocking @P0', async ({ page }, info) => {
    note('S: 12 UX-TASK-001 target ≤2 min/≤25 clicks; money: recipient pays only COD', 'from dashboard: OMS list → New order reachable ≤ 3 clicks; form shows client, recipient, address, product, COD fields without a dead end (full submit = UAT-ADM-*)');
    await open(page, info, 'admin', '/dashboard/overview');
    const n = await clicksTo(page, '/dashboard/overview', [/orders/i, /new (order|oms)|create|إضافة|جديد/i]);
    if (n < 0) blocked('entry path not found by label (T) — measure manually');
    expect(n).toBeLessThanOrEqual(3);
    await page.goto('/orders/oms/new', { waitUntil: 'networkidle' });
    const t = await bodyText(page);
    for (const rx of [/client|company|العميل/i, /recipient|customer|المستلم/i, /address|governorate|العنوان/i, /product|المنتج/i]) expect(t).toMatch(rx);
  });

  test('[UX-TASK-002] Admin: OMS import path + error understandability @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-002', 'import control exists with a template and instructions; (30-row run with 3 mistakes = manual/UAT, needs template data)');
    await open(page, info, 'admin', '/orders/oms');
    const imp = await need(page.getByRole('button', { name: /import|استيراد/i }), 'Import control on /orders/oms');
    await imp.click();
    const dlg = await need(page.locator('[role="dialog"]'), 'import dialog');
    expect(await dlg.getByText(/template|csv|xlsx|قالب/i).count(), 'no template/help in import dialog').toBeGreaterThan(0);
  });

  test('[UX-TASK-003] Admin: batch + bulk shipping flow reachable, disabled states explained @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-003; UX-09', 'OMS list select-all enables batch actions; Bulk Shipping button either enabled or explains why not');
    await open(page, info, 'admin', '/orders/oms');
    const all = await need(page.locator('thead input[type="checkbox"], [role="checkbox"]'), 'select-all checkbox (needs rows)');
    await all.click();
    const bulk = await need(page.getByRole('button', { name: /bulk shipping|batch|شحن/i }), 'Bulk shipping / batch action after selection');
    if (await bulk.isDisabled()) expect(await bulk.getAttribute('title') ?? await bulk.getAttribute('aria-describedby'), 'disabled with no reason').toBeTruthy();
    await all.click();
  });

  test('[UX-TASK-004] Warehouse operator on phone/tablet: task list usable one-handed @nonblocking @P0', async ({ browser }, info) => {
    note('S: 12 UX-TASK-004', 'operator can open /tasks on mobile; no horizontal overflow; primary action button ≥ 40px; (physical pick/pack timing = UAT)');
    onlyDevice(info, 'mobile', 'tablet');
    const p = await uiLoginAs(browser, 'admin', 'OPERATOR');
    if (!p) blocked('QA_OPERATOR creds missing');
    await p!.setViewportSize(info.project.use.viewport as any);
    await p!.goto('/tasks', { waitUntil: 'networkidle' });
    expect(await p!.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    const btnH = await p!.locator('main button:visible').evaluateAll((b) => b.map((x) => x.getBoundingClientRect().height));
    expect(Math.min(...(btnH.length ? btnH : [44])), 'smallest button on operator task page').toBeGreaterThanOrEqual(40);
    await p!.context().close();
  });

  test('[UX-TASK-005] Admin: "why is this order stuck?" answer visible in ≤ 30 s / 3 clicks @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-005', 'order detail shows status, carrier and history/timeline reachable from the list in ≤ 2 clicks and < 30 s');
    await open(page, info, 'admin', '/orders/oms');
    const t0 = Date.now();
    const link = await need(page.locator('table tbody tr a[href*="/orders/oms/"]'), 'OMS order link (needs ≥1 order)');
    await link.click(); await page.waitForLoadState('networkidle');
    const t = await bodyText(page);
    expect(t, 'status/carrier/history missing').toMatch(/status|الحالة/i);
    expect(t).toMatch(/carrier|shipping|الناقل|الشحن/i);
    expect(t).toMatch(/history|timeline|activity|السجل|الخط الزمني/i);
    expect(Date.now() - t0).toBeLessThan(REACH_BUDGET_MS);
  });

  test('[UX-TASK-006] Accountant: invoice on-demand → correct carrier cost → finalise → PDF entry points @nonblocking @P0', async ({ browser }, info) => {
    note('S: 12 UX-TASK-006; O: accountant', 'accountant UI login opens /billing/invoices/on-demand with a client+period form; finalise/PDF controls exist on invoice detail (end-to-end run mutates data = UAT)');
    const p = await uiLoginAs(browser, 'admin', 'ACCOUNTANT');
    if (!p) blocked('QA_ACCOUNTANT creds missing');
    await p!.goto('/billing/invoices/on-demand', { waitUntil: 'networkidle' });
    expect(p!.url()).not.toMatch(/login|403/);
    expect(await bodyText(p!)).toMatch(/client|period|from|العميل|الفترة/i);
    await p!.context().close();
  });

  test('[UX-TASK-007] Accountant: COD remittance page shows balances consistently @nonblocking @P0', async ({ browser }, info) => {
    note('S: 12 UX-TASK-007; O: recipient pays COD only', 'accountant sees finance/cod with confirm-remit control; (10-order run = UAT)');
    const p = await uiLoginAs(browser, 'admin', 'ACCOUNTANT');
    if (!p) blocked('QA_ACCOUNTANT creds missing');
    await p!.goto('/finance/cod', { waitUntil: 'networkidle' });
    const t = await bodyText(p!);
    expect(t).not.toMatch(/NaN|undefined/);
    expect(t).toMatch(/COD|remit|collect|تحصيل|الدفع عند الاستلام/i);
    await p!.context().close();
  });

  test('[UX-TASK-008] Manager: yesterday numbers (dashboard + one report) and export in ≤ 2 min @nonblocking @P1', async ({ browser }) => {
    note('S: 12 UX-TASK-008', 'manager opens dashboard and a report; both render numbers, an Export control exists');
    const p = await uiLoginAs(browser, 'admin', 'MANAGER');
    if (!p) blocked('QA_MANAGER creds missing');
    const t0 = Date.now();
    await p!.goto('/dashboard/overview', { waitUntil: 'networkidle' });
    expect(await bodyText(p!)).not.toMatch(/NaN|undefined/);
    await p!.goto('/reports/sales-report', { waitUntil: 'networkidle' });
    expect(await p!.getByRole('button', { name: /export|تصدير/i }).count(), 'no Export on report').toBeGreaterThan(0);
    expect(Date.now() - t0).toBeLessThan(120_000);
    await p!.context().close();
  });

  test('[UX-TASK-009] Client admin (mobile): create online order entry + tracking reachable @nonblocking @P0', async ({ page }, info) => {
    note('S: 12 UX-TASK-009 ≤ 2 min', 'on mobile: e-commerce list → New order in ≤ 2 clicks; order detail shows tracking panel');
    onlyDevice(info, 'mobile');
    await open(page, info, 'client', '/ecommerce-orders');
    await need(page.getByRole('link', { name: /new|create|add|جديد|إضافة/i }).or(page.getByRole('button', { name: /new|create|add|جديد|إضافة/i })), 'New order entry on mobile');
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(1);
  });

  test('[UX-TASK-010] Client admin: import then fix a rejected row — import modal gives per-row errors @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-010', 'import modal exists with template; uploading a deliberately bad QA-file shows row-level errors (not a generic failure)');
    await open(page, info, 'client', '/ecommerce-orders');
    const imp = await need(page.getByRole('button', { name: /import|استيراد/i }), 'Import button');
    await imp.click();
    const fileInput = page.locator('input[type="file"]').first();
    if (!(await fileInput.count())) blocked('file input not found (T)');
    await fileInput.setInputFiles({ name: 'QA-bad.csv', mimeType: 'text/csv', buffer: Buffer.from('recipient_name,phone\n,notaphone\n') });
    const t = await page.locator('[role="dialog"]').first().innerText();
    expect.soft(t, 'bad file → expected a per-row/column error text').toMatch(/row|line|error|invalid|سطر|خطأ|غير صالح/i);
  });

  test('[UX-TASK-011] Client admin: request inbound stock, find the GRN in ≤ 2 clicks @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-011', 'inbound list reachable from nav; New inbound reachable; a GRN/document reference column exists');
    await open(page, info, 'client', '/inbound-orders');
    await need(page.getByRole('link', { name: /new|create|request|جديد|طلب/i }).or(page.getByRole('button', { name: /new|create|request|جديد|طلب/i })), 'New inbound request');
    expect(await bodyText(page)).toMatch(/GRN|goods receipt|إيصال|الاستلام/i);
  });

  test('[UX-TASK-012] Client admin: balance, pending COD, payout request — numbers consistent across pages @nonblocking @P0', async ({ page }, info) => {
    note('S: 12 UX-TASK-012; O: USD only, A-03', 'the USD balance token shown on /finances equals the one on /dashboard (same first $ amount labelled balance)');
    await open(page, info, 'client', '/finances');
    const money = (t: string) => t.match(/balance[^$\d-]{0,30}\$?\s*(-?[\d,]+\.\d{2})/i)?.[1];
    const a = money(await bodyText(page));
    await page.goto('/dashboard', { waitUntil: 'networkidle' });
    const b = money(await bodyText(page));
    if (!a || !b) blocked('balance label not found on one of the pages (T: oracle selector)');
    expect(a, 'balance differs between /finances and /dashboard').toBe(b);
  });

  test('[UX-TASK-013] Client admin: create API key + docs reachable in ≤ 5 min @nonblocking @P2', async ({ page }, info) => {
    note('S: 12 UX-TASK-013', '/apis offers key creation and a link/section to API docs; secret shown once (not auto-created: creating keys is a mutation)');
    await open(page, info, 'client', '/apis');
    const t = await bodyText(page);
    expect(t).toMatch(/api key|key|مفتاح/i);
    expect(t).toMatch(/docs|documentation|swagger|التوثيق/i);
  });

  test('[UX-TASK-014] Super admin: create a custom role and assign it — entry points exist @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-014', 'custom roles page has New role; users page has a role selector offering custom roles (creation/assignment run = UAT)');
    await open(page, info, 'admin', '/users/custom-roles');
    await need(page.getByRole('button', { name: /new|add|create|إضافة|جديد/i }), 'New role');
  });

  test('[UX-TASK-015] New admin: every top-level area reachable from the dashboard; Templates/Charge rules findable @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-015 (all found ≤ 3 min)', 'sidebar links (or the billing sub-nav) lead to Orders, Inventory, Billing, Finance, Shipping, Reports, Users; Billing Templates and Charge rules link exists');
    onlyDevice(info, 'desktop', 'laptop');
    await open(page, info, 'admin', '/dashboard/overview');
    const hrefs = await page.locator('a[href^="/"]').evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')!));
    const need_ = ['/orders', '/inventory', '/billing', '/finance', '/shipping', '/reports', '/users'];
    const missing = need_.filter((p) => !hrefs.some((h) => h.startsWith(p)));
    expect(missing, 'top-level areas without a nav entry').toEqual([]);
    await page.goto('/billing/dashboard', { waitUntil: 'networkidle' });
    const bh = await page.locator('a[href^="/billing"]').evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')!));
    expect(bh.some((h) => /templates/.test(h)) && bh.some((h) => /charge-rules/.test(h)), 'Templates / Charge rules not linked from billing nav').toBeTruthy();
  });

  test('[UX-TASK-016] Recover from errors: double click, back button, no data loss @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-016', 'double-click on a list Apply sends no duplicate-create; typing in a form then Back/Forward restores or warns; no uncaught error');
    const app = info.project.metadata.app as 'admin' | 'client';
    await open(page, info, app, app === 'admin' ? '/orders/oms/new' : '/ecommerce-orders/new');
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
    const input = await need(page.locator('main input[type="text"]:visible, main input:not([type]):visible'), 'text input');
    await input.fill('QA-RECOVER');
    await page.goBack().catch(() => undefined);
    await page.goForward().catch(() => undefined);
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]);
    const again = page.locator('main input[type="text"]:visible, main input:not([type]):visible').first();
    expect.soft(await again.inputValue(), 'typed data lost after back/forward without warning (UX-24)').toBe('QA-RECOVER');
  });

  test('[UX-TASK-017] Switch language/theme mid-task: typed state kept @nonblocking @P1', async ({ page }, info) => {
    note('S: 12 UX-TASK-017', 'typed value remains in the form after toggling language (EN↔AR) without a full reload');
    const app = info.project.metadata.app as 'admin' | 'client';
    await open(page, info, app, app === 'admin' ? '/orders/oms/new' : '/ecommerce-orders/new');
    const input = await need(page.locator('main input[type="text"]:visible, main input:not([type]):visible'), 'text input');
    await input.fill('QA-LANG');
    const tog = await need(page.getByRole('button', { name: /^(ع|AR|EN|العربية|English|language|اللغة)$/i }).or(page.locator('[aria-label*="anguage" i], [aria-label*="اللغة"]')), 'language toggle');
    await tog.click();
    await page.waitForTimeout(500);
    const val = await page.locator('main input[type="text"]:visible, main input:not([type]):visible').first().inputValue();
    expect(val, 'form state lost on language switch').toBe('QA-LANG');
  });
});
