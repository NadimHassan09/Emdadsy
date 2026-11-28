import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (client-portal-a) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PC001 /login — Client login =====

  // covers: PC001.1
  test("[PC001.1] Login valid → dashboard; wrong password; unknown email; inactive account → /account-inactive @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.1 (Client login)", "Same generic error for wrong/unknown; inactive page with explanation", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false, desktopOnly: true });
    const a = await h.api();
    const bad1 = await a.post('client/auth/login', { data: { email: 'qa-nobody@example.invalid', password: 'wrong-pass-123' } });
    const bad2 = await a.post('client/auth/login', { data: { email: 'qa-nobody2@example.invalid', password: 'wrong-pass-124' } });
    const b1 = await bad1.json().catch(() => ({})), b2 = await bad2.json().catch(() => ({}));
    expect(bad1.status(), 'unknown email must be refused').toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(b1?.error?.message ?? b1?.message ?? ''), 'same generic error for wrong/unknown credentials').toBe(JSON.stringify(b2?.error?.message ?? b2?.message ?? ''));
    const t = await h.tokenFor('CLIENTADMIN');
    test.skip(!t, 'client creds missing (valid-login leg)');
    h.partial('inactive-account → /account-inactive leg needs a suspended QA- tenant');
  });

  // covers: PC001.2
  test("[PC001.2] Remember-me OFF: closing browser ends session; ON: persists 30 days; logout clears both @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.2 (Client login)", "Back button after logout shows login only", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false });
    h.manual('closing the browser / 30-day persistence cannot be driven in a single Playwright context reliably; verify manually');
  });

  // covers: PC001.3
  test("[PC001.3] Forgot password: emailed code → set new password; old password rejected; code single-use @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.3 (Client login)", "AUTH-10/11", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false });
    h.manual('needs an inbox to receive the emailed code; single-use semantics covered by API INT-AUTH-*');
  });

  // covers: PC001.4
  test("[PC001.4] Mobile 390: login card must fit the viewport (currently clipped on the right, language chip clipped — V-048) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.4 (Client login)", "Card within 16 px gutters", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false, only: 'mobile' });
    await h.anon(c);
    await c.page.goto('/login', { waitUntil: 'networkidle' });
    const r = await c.page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const card = (document.querySelector('form') ?? document.querySelector('main'))!.getBoundingClientRect();
      const chip = Array.from(document.querySelectorAll('button,a')).find((e) => /العربية|english/i.test(e.textContent ?? ''))?.getBoundingClientRect();
      return { vw, left: card.left, right: card.right, chipRight: chip?.right ?? 0 };
    });
    expect(r.right, 'login card must fit within a 16px gutter (V-048)').toBeLessThanOrEqual(r.vw - 8);
    expect(r.left).toBeGreaterThanOrEqual(8);
    expect(r.chipRight, 'language chip clipped').toBeLessThanOrEqual(r.vw);
  });

  // covers: PC001.5
  test("[PC001.5] Browser autofill prefilled credentials do not break layout/validation @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.5 (Client login)", "ok", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false });
    await h.anon(c);
    await c.page.goto('/login');
    await c.page.locator('input[type="email"]').first().fill('qa.autofill@example.invalid');
    await c.page.locator('input[type="password"]').first().fill('x');
    const o = await c.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(1);
  });

  // covers: PC001.6
  test("[PC001.6] Enter key submits; double submit once @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.6 (Client login)", "one request", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false, desktopOnly: true });
    await h.anon(c);
    await c.page.goto('/login');
    let n = 0;
    await c.page.route('**/client/auth/login', async (r) => { n++; await r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Invalid' } }) }); });
    await c.page.locator('input[type="email"]').first().fill('qa-enter@example.invalid');
    const pw = c.page.locator('input[type="password"]').first();
    await pw.fill('wrong-pass-1');
    await pw.press('Enter'); await pw.press('Enter');
    await c.page.waitForTimeout(800);
    expect(n, 'Enter must submit exactly once (double submit guard)').toBe(1);
  });

  // covers: PC001.7
  test("[PC001.7] Arabic UI + RTL @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC001.7 (Client login)", "mirrored", []);
    const c = await h.begin(page, info, 'client', "/login", { nav: false });
    await h.anon(c);
    await c.page.addInitScript(() => localStorage.setItem('wms-ui-language', 'ar'));
    await c.page.goto('/login', { waitUntil: 'networkidle' });
    expect(await c.page.evaluate(() => document.documentElement.dir)).toBe('rtl');
  });

// ===== PC002 /account-inactive — Account inactive / restricted =====

  // covers: PC002.1
  test("[PC002.1] Suspended client tries every route @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC002.1 (Account inactive / restricted)", "Always redirected here; API 403", []);
    const c = await h.begin(page, info, 'client', "/account-inactive", { nav: false });
    h.manual('needs a suspended QA- tenant (CLIENTB must be created/suspended by owner); API 403 for all routes');
  });

  // covers: PC002.2
  test("[PC002.2] Reactivated by admin @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC002.2 (Account inactive / restricted)", "Next login works", []);
    const c = await h.begin(page, info, 'client', "/account-inactive", { nav: false });
    h.manual('needs admin reactivation of a QA- tenant');
  });

// ===== PC003 /dashboard — Client dashboard =====

  // covers: PC003.1
  test("[PC003.1] Every KPI equals own data (SQL on own company) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC003.1 (Client dashboard)", "Equal; no other tenant data", []);
    const c = await h.begin(page, info, 'client', "/dashboard", { desktopOnly: true });
    await h.apiNumbersOnPage(c, 'CLIENTADMIN', '/client/dashboard/overview', 0.2); // the page is fed by the OMS dashboard endpoints too; only part of the overview numbers are shown
  });

  // covers: PC003.2
  test("[PC003.2] client_staff view hides admin-only cards @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC003.2 (Client dashboard)", "Per A-25", []);
    const c = await h.begin(page, info, 'client', "/dashboard", { desktopOnly: true });
    const t = await h.tokenFor('CLIENTSTAFF');
    test.skip(!t, 'client_staff creds missing');
    const r = await h.get('CLIENTSTAFF', '/client/dashboard/overview');
    expect(r.status).toBeLessThan(300);
    expect(JSON.stringify(r.data), 'admin-only cards (billing/finance) must not be in staff payload').not.toMatch(/invoice|balance|payout/i);
  });

  // covers: PC003.3
  test("[PC003.3] Billing restriction banner appears only when restricted; no \"billing cycle\" wording (D-042) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC003.3 (Client dashboard)", "ok", []);
    const c = await h.begin(page, info, 'client', "/dashboard", {  });
    await h.absent(c, /billing cycle|دورة الفوترة/i, 'no "billing cycle" wording (D-042)');
  });

  // covers: PC003.4
  test("[PC003.4] Currency shown USD only @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC003.4 (Client dashboard); USD-only money (A-03)", "No SYP (S owner)", []);
    const c = await h.begin(page, info, 'client', "/dashboard", {  });
    await h.usdOnly(c);
  });

// ===== PC004 /products — Inventory (products) list =====

  // covers: PC004.1
  test("[PC004.1] Create product with image (types/size), edit, archive @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC004.1 (Inventory (products) list)", "Own company only; SKU unique per company", []);
    const c = await h.begin(page, info, 'client', "/products", {  });
    await h.shows(c, [/new product|add product|منتج جديد/i]);
    
    h.healthy(c);
    h.partial('create with image/edit/archive writes data (QA- prefix)');
  });

  // covers: PC004.2
  test("[PC004.2] Stock numbers equal admin view for same product @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC004.2 (Inventory (products) list)", "Equal", []);
    const c = await h.begin(page, info, 'client', "/products", { desktopOnly: true });
    const mine = await h.listOf('CLIENTADMIN', '/client/products', { limit: 1, page: 1 });
    test.skip(!mine.items.length, 'client has no products');
    const sku = mine.items[0].sku;
    const st = await h.get('CLIENTADMIN', '/client/stock', { search: sku, limit: 5, page: 1 });
    const adm = await h.get('SUPERADMIN', '/inventory/stock/by-product', { search: sku, limit: 5, page: 1 });
    const pick = (d: any) => ((d?.items ?? d) as any[]).find((i) => i.sku === sku || i.product?.sku === sku);
    const a = pick(st.data), b = pick(adm.data);
    test.skip(!a || !b, 'sku not in both stock views');
    expect(Number(a.available ?? a.onHand), 'client stock number equals admin view').toBe(Number(b.available ?? b.onHand));
  });

  // covers: PC004.3
  test("[PC004.3] Barcode image modal @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC004.3 (Inventory (products) list)", "Prints/zooms", []);
    const c = await h.begin(page, info, 'client', "/products", {  });
    await h.shows(c, [/barcode|باركود/i]);
    
    h.healthy(c);
    h.partial('barcode image modal rendering');
  });

// ===== PC005 /products/new — Create product =====

  // covers: PC005.1
  test("[PC005.1] Dimensions optional but explained (needed for storage fee) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC005.1 (Create product)", "Hint visible (A-10)", []);
    const c = await h.begin(page, info, 'client', "/products/new", {  });
    await h.shows(c, [/dimensions|length|width|height|الأبعاد/i]);
    await h.shows(c, [/storage fee|رسوم التخزين|optional|اختياري/i], 'explanation that dimensions are needed for the storage fee (A-10)');
  });

  // covers: PC005.2
  test("[PC005.2] Duplicate SKU @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC005.2 (Create product)", "Field error", []);
    const c = await h.begin(page, info, 'client', "/products/new", { nav: false });
    h.manual('duplicate SKU needs submit of a QA- product');
  });

  // covers: PC005.3
  test("[PC005.3] Image upload edge cases @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC005.3 (Create product)", "FB-17", []);
    const c = await h.begin(page, info, 'client', "/products/new", {  });
    const f = c.page.locator('input[type="file"]').first();
    await expect(f, 'image input').toBeAttached();
    expect(await f.getAttribute('accept'), 'image input must restrict file types').toMatch(/image/);
    h.partial('size/corrupt-file upload cases need fixtures');
  });

// ===== PC006 /products/:id — Product detail =====

  // covers: PC006.1
  test("[PC006.1] Client sees own stock only; no internal location codes beyond what is allowed @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC006.1 (Product detail)", "A-xx", []);
    const c = await h.begin(page, info, 'client', "/products/:id", {  });
    await h.noTechText(c);
    await h.absent(c, /\b[A-Z]\d{1,2}-[A-Z]\d{1,2}-\d{1,2}\b/, 'internal location codes must not be exposed to clients');
  });

  // covers: PC006.2
  test("[PC006.2] Edit/Archive buttons per role @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC006.2 (Product detail)", "client_staff allowed? (A-25)", []);
    const c = await h.begin(page, info, 'client', "/products/:id", {  });
    await h.shows(c, [/edit|تعديل/i, /archive|أرشفة/i]);
    
    h.healthy(c);
    h.partial('edit/archive buttons per role needs staff UI session');
  });

// ===== PC007 /products/:id/edit — Edit product =====

  // covers: PC007.1
  test("[PC007.1] Changing SKU after stock exists @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC007.1 (Edit product)", "Blocked/warned", []);
    const c = await h.begin(page, info, 'client', "/products/:id/edit", { nav: false });
    h.manual('changing SKU after stock exists mutates product; QA- product only');
  });

  // covers: PC007.2
  test("[PC007.2] Edit while an order uses it @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC007.2 (Edit product)", "Allowed fields only", []);
    const c = await h.begin(page, info, 'client', "/products/:id/edit", { nav: false });
    h.manual('edit while an order uses the product; needs QA- order + product');
  });

// ===== PC008 /inbound-orders — Inbound requests list =====

  // covers: PC008.1
  test("[PC008.1] Status = admin status; locked after EMDAD approval (B8) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC008.1 (Inbound requests list)", "Edit/Delete hidden after lock", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders", {  });
    await h.shows(c, [/status|الحالة/i]);
    h.partial('lock after EMDAD approval (B8) needs an approved order');
  });

  // covers: PC008.2
  test("[PC008.2] Import template (CSV/xlsx) with instructions @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC008.2 (Inbound requests list)", "S B16", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders", {  });
    await h.shows(c, [/import|استيراد/i]);
    const t = await h.get('CLIENTADMIN', '/client/inbound-orders/import/template');
    expect(t.status, 'import template').toBeLessThan(400);
  });

  // covers: PC008.3
  test("[PC008.3] Export columns picker @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC008.3 (Inbound requests list)", "Matches", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders", {  });
    const e = await h.get('CLIENTADMIN', '/client/inbound-orders/export/columns');
    expect(e.status, 'export columns picker endpoint').toBeLessThan(400);
    await h.exportControl(c);
  });

// ===== PC009 /inbound-orders/new — New inbound request =====

  // covers: PC009.1
  test("[PC009.1] Far-future/past dates, notes limits (D-031) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC009.1 (New inbound request)", "Validation", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders/new", {  });
    const d = c.page.locator('input[type="date"]').first();
    test.skip(!(await d.isVisible().catch(() => false)), 'no date input');
    await d.fill('2999-01-01'); await d.blur();
    expect(await c.page.locator('[aria-invalid="true"], .text-red-500, .text-red-600').count(), 'far-future date must be rejected').toBeGreaterThan(0);
  });

  // covers: PC009.2
  test("[PC009.2] Submit → admin notification \"Inbound order needs approval\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC009.2 (New inbound request)", "Delivered", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders/new", { nav: false });
    h.manual('submitting creates an inbound request + admin notification; QA- order, verify admin notification via API');
  });

// ===== PC010 /inbound-orders/:id — Inbound request detail =====

  // covers: PC010.1
  test("[PC010.1] Cancel pending request @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC010.1 (Inbound request detail)", "Status cancelled; admin sees", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders/:id", { nav: false });
    h.manual('cancelling a pending request mutates state (QA- order)');
  });

  // covers: PC010.2
  test("[PC010.2] GRN PDF opens EN+AR @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC010.2 (Inbound request detail)", "Numbers equal admin", []);
    const c = await h.begin(page, info, 'client', "/inbound-orders/:id", {  });
    await h.shows(c, [/grn/i]);
    
    h.healthy(c);
    h.partial('GRN PDF EN/AR (document generation)');
  });

// ===== PC011 /outbound-orders — Outbound requests list =====

  // covers: PC011.1
  test("[PC011.1] Own orders only; columns @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC011.1 (Outbound requests list)", "tenant", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders", { desktopOnly: true });
    const mine = await h.listOf('CLIENTADMIN', '/client/outbound-orders', { limit: 50, page: 1 });
    const b = await h.tokenFor('CLIENTB');
    test.skip(!mine.items.length, 'no own outbound orders');
    const companyIds = new Set(mine.items.map((i: any) => i.companyId ?? i.company_id));
    expect(companyIds.size, 'client must see exactly one company').toBe(1);
    if (b) { const other = await h.listOf('CLIENTB', '/client/outbound-orders', { limit: 50, page: 1 }); const ids = new Set(other.items.map((i: any) => i.id)); expect(mine.items.filter((i: any) => ids.has(i.id)), 'tenant leak').toEqual([]); }
  });

  // covers: PC011.2
  test("[PC011.2] Create → admin approval flow @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC011.2 (Outbound requests list)", "status moves", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders", { nav: false });
    h.manual('create → admin approval flow spans two roles with writes');
  });

// ===== PC012 /outbound-orders/new — New outbound request =====

  // covers: PC012.1
  test("[PC012.1] Qty > available @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC012.1 (New outbound request)", "Blocked with available qty", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/new", { nav: false });
    h.manual('qty > available needs seeded product with known availability');
  });

  // covers: PC012.2
  test("[PC012.2] Destination address cascade (governorate → city → town) tolerant matching (B11) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC012.2 (New outbound request)", "ok", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/new", {  });
    await h.shows(c, [/governorate|المحافظة/i]);
    h.partial('tolerant matching (B11) needs typed variants of city names');
  });

// ===== PC013 /outbound-orders/:id — Outbound request detail =====

  // covers: PC013.1
  test("[PC013.1] Tracking panel shows carrier statuses (Arabic detail like Babel; Sila detailed — A2) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC013.1 (Outbound request detail)", "No carrier cost/price breakdown", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/:id", {  });
    await h.shows(c, [/tracking|التتبع|status/i]);
    h.partial('carrier status wording per carrier (Babel/Sila, A2) needs shipped QA order');
  });

  // covers: PC013.2
  test("[PC013.2] DN EN/AR @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC013.2 (Outbound request detail)", "ok", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/:id", {  });
    await h.shows(c, [/dn|delivery note|إشعار/i]);
    
    h.healthy(c);
    h.partial('DN PDF EN/AR');
  });

// ===== PC014 /outbound-orders/returns — Outbound returns list =====

  // covers: PC014.1
  test("[PC014.1] Return only for shipped/delivered quantities @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC014.1 (Outbound returns list)", "Validation", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/returns", { nav: false });
    h.manual('return eligibility needs shipped/delivered outbound with known quantities');
  });

// ===== PC015 /outbound-orders/returns/new — New outbound return =====

  // covers: PC015.1
  test("[PC015.1] Qty ≤ delivered − returned @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC015.1 (New outbound return)", "Rule D-… return-quantity.validation", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/returns/new", { nav: false });
    h.manual('quantity guard needs a delivered order with prior returns');
  });

// ===== PC016 /outbound-orders/returns/:id — Outbound return detail =====

  // covers: PC016.1
  test("[PC016.1] Stage progression visible @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC016.1 (Outbound return detail)", "Matches admin", []);
    const c = await h.begin(page, info, 'client', "/outbound-orders/returns/:id", {  });
    await h.shows(c, [/stage|progress|status|المرحلة/i]);
  });
