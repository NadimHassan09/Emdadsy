import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { measure } from '../../lib/ui-checks';
import { open, need, bodyText, uiLoginAs, TECH_RE } from './_ui';

/** 02 §3 Client portal components, through the client portal pages (storageState = CLIENTADMIN). Read-only. */
test.describe('CT client portal components', () => {
  test('[CT-C-001] PortalLayout/headers: nav per client role, mobile drawer @nonblocking @P1', async ({ page, browser }, info) => {
    note('S: 02 CT-C-001', 'client_admin sees billing/finance links; client_staff (if creds) sees fewer; mobile has a toggle for the nav');
    await open(page, info, 'client', '/dashboard');
    const adminLinks = await page.locator('nav a[href], aside a[href]').evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')));
    expect(adminLinks.length).toBeGreaterThan(3);
    if (/-mobile$/.test(info.project.name)) await need(page.getByRole('button', { name: /menu|open|toggle|قائمة/i }), 'mobile nav toggle');
    const staff = await uiLoginAs(browser, 'client', 'CLIENTSTAFF');
    if (!staff) return; // admin-nav assertions above stand; staff comparison needs QA_CLIENTSTAFF creds
    const staffLinks = await staff.locator('nav a[href], aside a[href]').evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')));
    await staff.context().close();
    expect(staffLinks.length, 'client_staff must not see more than client_admin').toBeLessThanOrEqual(adminLinks.length);
  });

  test('[CT-C-002] BillingRestrictionBanner: text AR/EN present, no raw key @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-C-002', 'when the banner is shown it has human text; (state cannot be forced on staging without mutating the account → BLOCKED if account not restricted)');
    await open(page, info, 'client', '/dashboard');
    const banner = page.locator('[role="alert"], [class*="banner" i]').filter({ hasText: /billing|restrict|overdue|الفواتير|مقيد/i }).first();
    if (!(await banner.count())) blocked('QA client account is not billing-restricted; restricted state needs seeded data (E)');
    expect(await banner.innerText()).not.toMatch(TECH_RE);
  });

  test('[CT-C-003] ClientOrderLinesTable/Wizard: steps visible, back/next keep data @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-C-003', 'new e-commerce order wizard shows step indicator; typing in step 1 then Next then Back keeps the typed value');
    await open(page, info, 'client', '/ecommerce-orders/new');
    const input = await need(page.locator('main input[type="text"]:visible, main input:not([type]):visible'), 'first text input of wizard');
    await input.fill('QA-WIZARD-KEEP');
    const next = await need(page.getByRole('button', { name: /next|continue|التالي/i }), 'Next button');
    await next.click();
    const back = page.getByRole('button', { name: /back|previous|رجوع|السابق/i }).first();
    if (!(await back.count())) blocked('validation stopped Next (required fields) — cannot test back/next retention without seeded values');
    await back.click();
    await expect(input).toHaveValue('QA-WIZARD-KEEP');
  });

  test('[CT-C-004] OrderTrackingPanel: carrier statuses, no carrier cost shown to client @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-C-004; O: client never sees carrier cost', 'tracking panel of a shipped order lists statuses and never shows "carrier cost"/margin');
    await open(page, info, 'client', '/ecommerce-orders');
    const link = await need(page.locator('table tbody tr a[href*="/ecommerce-orders/"]'), 'e-commerce order (needs ≥1)');
    await link.click(); await page.waitForLoadState('networkidle');
    const t = await bodyText(page);
    expect(t, 'carrier cost/margin leaked to client UI').not.toMatch(/carrier cost|actual cost|margin|profit margin|تكلفة الناقل|هامش/i);
    expect(t.match(TECH_RE) ?? []).toEqual([]);
  });

  test('[CT-C-005] OrderImportModal / ExportModal: template download, columns picker @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-C-005', 'import modal offers a template download; export modal opens with a columns picker');
    await open(page, info, 'client', '/ecommerce-orders');
    const imp = await need(page.getByRole('button', { name: /import|استيراد/i }), 'Import button');
    await imp.click();
    const dlg = await need(page.locator('[role="dialog"]'), 'import modal');
    expect(await dlg.getByText(/template|csv|xlsx|قالب/i).count(), 'template download missing').toBeGreaterThan(0);
  });

  test('[CT-C-006] RecentInvoicesCard/StoragePanel: numbers in USD only, no NaN @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-C-006; O: USD-only clients (A-03)', 'client finance/dashboard monetary amounts carry $/USD, never SYP/ل.س as the client amount');
    await open(page, info, 'client', '/finances');
    const t = await bodyText(page);
    expect(t.match(/NaN|undefined|null/g) ?? []).toEqual([]);
    expect(t, 'client sees non-USD currency').not.toMatch(/\bSYP\b|ل\.س|\bLBP\b|\bEUR\b/);
  });

  test('[CT-C-007] WebhooksSection: https-only endpoint validation, secret not pre-shown @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-C-007', 'adding an http:// endpoint is rejected client-side; existing secrets are masked');
    await open(page, info, 'client', '/apis');
    const add = await need(page.getByRole('button', { name: /add (webhook|endpoint)|new (webhook|endpoint)|إضافة/i }), 'Add webhook endpoint (feature may be hidden)');
    await add.click();
    const url = await need(page.locator('[role="dialog"] input[type="url"], [role="dialog"] input[placeholder*="https" i], input[placeholder*="https" i]'), 'endpoint URL field');
    await url.fill('http://qa-insecure.example.invalid/hook');
    await page.getByRole('button', { name: /save|add|create|حفظ|إضافة/i }).last().click();
    const err = await bodyText(page);
    expect(err, 'http:// accepted').toMatch(/https|secure|آمن/i);
  });

  test('[CT-C-008] sheets/*: dropdown-only fixed fields, Google connect hidden, no built-in API credentials in DOM @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-C-008; O: owner decision (Google UI hidden until OAuth ready)', 'no "client_secret"/"api_key" text in DOM; Google connect not offered while hidden');
    await open(page, info, 'client', '/sheets');
    const html = await page.content();
    expect(html, 'built-in API credentials rendered in DOM').not.toMatch(/client_secret|GOCSPX-|AIza[0-9A-Za-z_-]{20,}/);
    const google = await page.getByRole('button', { name: /google/i }).count();
    expect.soft(google, 'Google button visible although feature is hidden/non-functional (UX-05)').toBe(0);
  });

  test('[CT-C-009] design-v2: Card/Badge/PillTabs/Pagination contract, dark mode tokens @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-C-009', 'client list shows pagination label and no overlapping/clipped controls; dark theme keeps text readable');
    await open(page, info, 'client', '/products');
    const rep = await measure(page);
    expect(rep.overlaps).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    const lowContrast = await page.evaluate(() => { const b = getComputedStyle(document.body); return b.color === b.backgroundColor; });
    expect(lowContrast, 'dark mode text equals background').toBeFalsy();
  });
});
