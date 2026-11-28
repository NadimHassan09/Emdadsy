import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (dashboard-catalog) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA001 /dashboard/overview — Operations Overview (dashboard) =====

  // covers: PA001.1
  test("[PA001.1] Every KPI equals the API/DB value (outbound pipeline per status, task counts, storage %, billing summary) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.1 (Operations Overview (dashboard))", "Numbers match `GET /dashboard/*` and SQL counts; no NaN/undefined", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", { desktopOnly: true });
    await h.apiNumbersOnPage(c, 'SUPERADMIN', '/dashboard/overview');
  });

  // covers: PA001.2
  test("[PA001.2] 7D/30D/90D switch re-queries and updates all widgets @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.2 (Operations Overview (dashboard))", "Network call per switch; values change consistently; selected pill highlighted", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", {  });
    const pill = h.find(c.page, /^\s*30\s*D(ays)?\s*$|30 days|30 يوم/i);
    await expect(pill, '30D period control').toBeVisible();
    const n0 = c.apiCalls.length;
    await pill.click();
    await c.page.waitForLoadState('networkidle');
    expect(c.apiCalls.slice(n0).some((x) => /dashboard/.test(x)), 'switching period must re-query /dashboard/*').toBeTruthy();
    await h.noTechText(c);
  });

  // covers: PA001.3
  test("[PA001.3] Needs-Attention \"Resolve\" opens the right target and the item disappears once resolved @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.3 (Operations Overview (dashboard))", "Deep link goes to filtered list; item count decrements after fix", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", {  });
    await h.shows(c, [/needs attention|يحتاج/i, /resolve|حل/i]);
    
    h.healthy(c);
    h.partial('Resolve deep-link target + item disappearing after fix needs a seeded problem item');
  });

  // covers: PA001.4
  test("[PA001.4] Quick Actions open pre-filled create pages @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.4 (Operations Overview (dashboard))", "Inbound/Outbound new pages load; Orders/Tasks open lists", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", {  });
    await h.find(c.page, /inbound/i).click();
    await expect(c.page).toHaveURL(/orders\/inbound|inbound/);
  });

  // covers: PA001.5
  test("[PA001.5] Realtime refresh: create an order in another session @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.5 (Operations Overview (dashboard))", "Dashboard counters update without reload (realtime module)", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", { nav: false });
    h.manual('needs a second authenticated session creating an order + websocket timing (realtime); run manually / in integration flow E2E-RT');
  });

  // covers: PA001.6
  test("[PA001.6] Per-role content: wh_operator, finance, viewer see only widgets allowed @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.6 (Operations Overview (dashboard))", "Hidden widgets absent, not just empty", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", { desktopOnly: true });
    const op = await h.get('OPERATOR', '/dashboard/overview');
    expect(op.status, 'wh_operator must be allowed on the dashboard').toBeLessThan(300);
    const fin = await h.get('ACCOUNTANT', '/dashboard/overview');
    expect(fin.status, 'finance must be allowed on the dashboard').toBeLessThan(300);
    h.partial('API-level role gate only; widget visibility per role needs per-role UI storageState (only SUPERADMIN UI login is created by global-setup)');
  });

  // covers: PA001.7
  test("[PA001.7] Export button @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.7 (Operations Overview (dashboard))", "File downloads with the displayed numbers", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", {  });
    await h.exportControl(c);
  });

  // covers: PA001.8
  test("[PA001.8] Skeleton/loading and error state (API 500) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA001.8 (Operations Overview (dashboard))", "Friendly message, no raw JSON; retry button works", []);
    const c = await h.begin(page, info, 'admin', "/dashboard/overview", {  });
    await h.errorState(c);
  });

// ===== PA002 /products — Products list =====

  // covers: PA002.1
  test("[PA002.1] Create → edit → archive → restore a product (QA- prefix) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.1 (Products list)", "Status card counts move; ledger untouched", []);
    const c = await h.begin(page, info, 'admin', "/products", {  });
    await h.shows(c, [/new product|add product|منتج جديد/i]);
    
    h.healthy(c);
    h.partial('create→edit→archive→restore creates QA- data; entry point verified only. Full flow = E2E-PRD-*');
  });

  // covers: PA002.2
  test("[PA002.2] Scan barcode control (camera + manual entry) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.2 (Products list)", "Opens scanner modal / accepts manual barcode and jumps to product", []);
    const c = await h.begin(page, info, 'admin', "/products", {  });
    await h.shows(c, [/scan barcode|مسح/i]);
    await h.find(c.page, /scan barcode|مسح/i).click();
    await expect(c.page.getByRole('dialog').or(c.page.locator('[class*="modal"]')).first(), 'scanner modal').toBeVisible();
    await expect(c.page.locator('input').last(), 'manual barcode entry').toBeVisible();
  });

  // covers: PA002.3
  test("[PA002.3] Filter by client then search by SKU (AND semantics) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.3 (Products list)", "Intersection only", []);
    const c = await h.begin(page, info, 'admin', "/products", {  });
    const r = await h.listOf('SUPERADMIN', '/products', { limit: 50, page: 1 });
    test.skip(r.items.length === 0, 'no products');
    const sku = r.items[0].sku, client = r.items[0].companyId ?? r.items[0].company_id;
    test.skip(!client, 'product has no client id');
    const both = await h.get('SUPERADMIN', '/products', { search: sku, companyId: client, limit: 50, page: 1 });
    expect(both.status).toBeLessThan(300);
    const items = (both.data?.items ?? both.data) as any[];
    expect(items.every((i) => String(i.sku).includes(sku) && (i.companyId ?? i.company_id) === client), 'AND semantics: only rows matching client AND sku').toBeTruthy();
  });

  // covers: PA002.4
  test("[PA002.4] Client dropdown search box resets after selection @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.4 (Products list)", "No leftover text (UX-02)", []);
    const c = await h.begin(page, info, 'admin', "/products", {  });
    const dd = c.page.getByRole('combobox').or(c.page.getByText(/filter by client|all clients|كل العملاء/i)).first();
    await expect(dd, 'client filter').toBeVisible();
    await dd.click();
    const inp = c.page.locator('input[placeholder*="earch" i]').last();
    await inp.fill('Acme');
    await c.page.keyboard.press('Enter');
    await dd.click().catch(() => undefined);
    await expect(inp, 'dropdown search text must be cleared after selecting (UX-02)').toHaveValue('');
  });

  // covers: PA002.5
  test("[PA002.5] Product image column: missing image placeholder @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.5 (Products list)", "Placeholder, no broken-image icon", []);
    const c = await h.begin(page, info, 'admin', "/products", {  });
    const broken = await c.page.evaluate(() => Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).length);
    expect(broken, 'broken-image icons in the product list').toBe(0);
  });

  // covers: PA002.6
  test("[PA002.6] Export respects filters and includes Arabic names @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA002.6 (Products list)", "Row count = filtered total", []);
    const c = await h.begin(page, info, 'admin', "/products", { desktopOnly: true });
    const all = await h.get('SUPERADMIN', '/products/export', { format: 'csv' });
    expect(all.status, 'export endpoint').toBeLessThan(400);
    await h.exportControl(c);
    h.partial('Arabic-name + filtered-count check needs a downloaded file parser; control + endpoint verified');
  });

// ===== PA003 /locations — Warehouse Locations (overview) =====

  // covers: PA003.1
  test("[PA003.1] Manage locations opens `/locations/:warehouseId` @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA003.1 (Warehouse Locations (overview))", "Correct warehouse", []);
    const c = await h.begin(page, info, 'admin', "/locations", {  });
    const manage = h.find(c.page, /manage locations|إدارة المواقع/i);
    await expect(manage).toBeVisible();
    await manage.click();
    await expect(c.page).toHaveURL(/\/locations\/[0-9a-f-]{36}/);
  });

  // covers: PA003.2
  test("[PA003.2] Location counts column = locations in warehouse @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA003.2 (Warehouse Locations (overview))", "Equals hierarchy count (see PA087)", []);
    const c = await h.begin(page, info, 'admin', "/locations", { desktopOnly: true });
    const w = await h.listOf('SUPERADMIN', '/warehouses', { limit: 20, page: 1 });
    test.skip(w.items.length === 0, 'no warehouses');
    const first = w.items[0];
    const locs = await h.listOf('SUPERADMIN', '/locations', { warehouseId: first.id, limit: 1, page: 1 });
    const text = await h.bodyText(c.page);
    expect(Number.isFinite(locs.total), 'locations API total').toBeTruthy();
    expect(text, `page should show ${locs.total} locations for ${first.name ?? first.code}`).toMatch(new RegExp(`\\b${locs.total}\\b`));
  });

  // covers: PA003.3
  test("[PA003.3] Reset button colour/semantics @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA003.3 (Warehouse Locations (overview))", "Not red (V-003)", []);
    const c = await h.begin(page, info, 'admin', "/locations", {  });
    const reset = c.page.getByRole('button', { name: /reset|إعادة/i }).first();
    await expect(reset).toBeVisible();
    const col = await reset.evaluate((e) => getComputedStyle(e).backgroundColor + '|' + getComputedStyle(e).color);
    const m = col.match(/\d+/g)!.map(Number);
    const red = (r: number, g: number, b: number) => r > 180 && g < 90 && b < 90;
    expect(red(m[0], m[1], m[2]) || red(m[3], m[4], m[5]), 'Reset must not be styled as a destructive red action (V-003)').toBeFalsy();
  });

// ===== PA004 /warehouses — Warehouses =====

  // covers: PA004.1
  test("[PA004.1] Create warehouse (code unique, name, city, country) → appears → add first location immediately @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA004.1 (Warehouses)", "Matches client request B5: auto-open locations", []);
    const c = await h.begin(page, info, 'admin', "/warehouses", {  });
    await h.shows(c, [/new warehouse|add warehouse|مستودع جديد/i]);
    
    h.healthy(c);
    h.partial('create + auto-open locations (B5) creates QA- warehouse; entry point only');
  });

  // covers: PA004.2
  test("[PA004.2] Edit warehouse; Deactivate with stock inside @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA004.2 (Warehouses)", "Blocked or warns when stock/locations exist", []);
    const c = await h.begin(page, info, 'admin', "/warehouses", { nav: false });
    h.manual('needs a warehouse with stock inside + mutation (QA- data); not safe to automate against real warehouses');
  });

  // covers: PA004.3
  test("[PA004.3] Duplicate code @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA004.3 (Warehouses)", "Field-level error", []);
    const c = await h.begin(page, info, 'admin', "/warehouses", {  });
    await h.find(c.page, /new warehouse|add warehouse|مستودع جديد/i).click();
    const w = await h.get('SUPERADMIN', '/warehouses', { limit: 1, page: 1 });
    test.skip(!(w.data?.items ?? w.data)?.[0]?.code, 'no existing warehouse code to duplicate');
    h.partial('duplicate-code field error needs a submit with the dialog filled; dialog open verified');
    await expect(c.page.getByRole('dialog').or(c.page.locator('form')).first()).toBeVisible();
  });

  // covers: PA004.4
  test("[PA004.4] Country shows full name not \"Syr\"/\"EG\"/\"SA\" codes @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA004.4 (Warehouses)", "Consistent format (V-004)", []);
    const c = await h.begin(page, info, 'admin', "/warehouses", {  });
    await h.absent(c, /\b(Syr|SYR|Sy)\b(?!ia)/, 'country must be a full name, not a code like "Syr" (V-004)');
    await h.absent(c, /(^|\s)(EG|SA|SY)(\s|$)/m, 'ISO code shown instead of country name');
  });

  // covers: PA004.5
  test("[PA004.5] Status badge casing @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA004.5 (Warehouses)", "Same casing as other pages", []);
    const c = await h.begin(page, info, 'admin', "/warehouses", {  });
    const t = await c.page.locator('tbody td').filter({ hasText: /^(active|inactive|ACTIVE|INACTIVE|Active|Inactive)$/ }).allInnerTexts();
    test.skip(t.length === 0, 'no status badges');
    const norm = new Set(t.map((x) => (x === x.toUpperCase() ? 'UPPER' : x[0] === x[0].toUpperCase() ? 'Title' : 'lower')));
    expect(norm.size, `status badge casing must be consistent: ${[...norm]}`).toBe(1);
  });

// ===== PA005 /inventory/stock — Inventory — stock =====

  // covers: PA005.1
  test("[PA005.1] Available stock = on-hand − reserved − allocated for sampled products @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA005.1 (Inventory — stock)", "Matches `GET /inventory/availability`", []);
    const c = await h.begin(page, info, 'admin', "/inventory/stock", { desktopOnly: true });
    const s = await h.get('SUPERADMIN', '/inventory/stock/by-product', { limit: 20, page: 1 });
    expect(s.status).toBeLessThan(300);
    const items = (s.data?.items ?? s.data) as any[];
    test.skip(!items?.length, 'no stock rows');
    const bad = items.filter((i) => i.onHand != null && i.reserved != null && i.available != null && Math.abs(Number(i.onHand) - Number(i.reserved) - Number(i.allocated ?? 0) - Number(i.available)) > 1e-6).map((i) => i.sku ?? i.productId);
    expect(bad, 'available ≠ on-hand − reserved − allocated').toEqual([]);
  });

  // covers: PA005.2
  test("[PA005.2] Low-stock threshold card uses product min threshold @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA005.2 (Inventory — stock)", "Counts equal filter results", []);
    const c = await h.begin(page, info, 'admin', "/inventory/stock", {  });
    await h.shows(c, [/low stock|min.*threshold|الحد الأدنى/i]);
    
    h.healthy(c);
    h.partial('card-vs-filter count equality needs card click flow; card presence verified');
  });

  // covers: PA005.3
  test("[PA005.3] Show barcode toggles column / opens modal @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA005.3 (Inventory — stock)", "Barcode printable", []);
    const c = await h.begin(page, info, 'admin', "/inventory/stock", {  });
    const t = h.find(c.page, /show barcode|barcode|باركود/i);
    await expect(t, 'Show barcode control').toBeVisible();
    await t.click();
    await h.noTechText(c);
  });

  // covers: PA005.4
  test("[PA005.4] Long Arabic product names wrap sensibly on mobile @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA005.4 (Inventory — stock)", "No 5-line cells (V-005)", []);
    const c = await h.begin(page, info, 'admin', "/inventory/stock", { only: 'mobile' });
    const o = await c.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o, 'long Arabic names must wrap, not overflow the mobile viewport').toBeLessThanOrEqual(1);
  });

// ===== PA006 /inventory/ledger — Inventory ledger =====

  // covers: PA006.1
  test("[PA006.1] Append-only: no edit/delete affordance @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA006.1 (Inventory ledger)", "None visible; API PUT/DELETE rejected", []);
    const c = await h.begin(page, info, 'admin', "/inventory/ledger", {  });
    await h.noRowMutations(c);
    await expect(c.page.getByRole('button', { name: /new|create|add|إضافة/i })).toHaveCount(0);
  });

  // covers: PA006.2
  test("[PA006.2] Row click opens `/inventory/ledger/line/:id/:createdAt` and reference page @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA006.2 (Inventory ledger)", "Correct entry; back keeps filters", []);
    const c = await h.begin(page, info, 'admin', "/inventory/ledger", {  });
    await h.clickFirstRow(c, /inventory\/ledger\/line\/|ledger/);
  });

  // covers: PA006.3
  test("[PA006.3] Ledger sum per product equals stock balance @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA006.3 (Inventory ledger)", "Equal (SYS-INV)", []);
    const c = await h.begin(page, info, 'admin', "/inventory/ledger", { desktopOnly: true });
    const st = await h.get('SUPERADMIN', '/inventory/consistency/validate');
    expect(st.status, 'consistency endpoint').toBeLessThan(300);
    const txt = JSON.stringify(st.data ?? {});
    expect(txt, 'ledger vs balance inconsistencies reported by the system').not.toMatch(/"(mismatch|inconsistent|issues|violations)"\s*:\s*(\[\s*\{|[1-9])/i);
  });

// ===== PA007 /inventory/adjustments — Stock adjustments =====

  // covers: PA007.1
  test("[PA007.1] Create adjustment (increase/decrease) with reason, approve, check ledger + stock @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA007.1 (Stock adjustments)", "Ledger row created once; stock changed once", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments", {  });
    await h.shows(c, [/new adjustment|create adjustment|adjustment|تسوية/i]);
    
    h.healthy(c);
    h.partial('create→approve→ledger check mutates stock (QA- product only); entry point verified');
  });

  // covers: PA007.2
  test("[PA007.2] Decrease below zero @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA007.2 (Stock adjustments)", "Rejected (stock never negative)", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments", { nav: false });
    h.manual('decrease-below-zero needs a QA- product + adjustment submission; API guard covered by integration INT-INV-*');
  });

  // covers: PA007.3
  test("[PA007.3] Adjustment id is a human code, not raw UUID @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA007.3 (Stock adjustments)", "Display code (V-007)", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments", {  });
    await h.noTechText(c);
  });

  // covers: PA007.4
  test("[PA007.4] Roles: only allowed roles see New adjustment @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA007.4 (Stock adjustments)", "viewer cannot create", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments", { desktopOnly: true });
    const t = await h.tokenFor('ACCOUNTANT');
    test.skip(!t, 'accountant creds missing');
    const r = await h.get('ACCOUNTANT', '/adjustments', { limit: 1, page: 1 });
    expect(r.status, 'finance can read adjustments').toBeLessThan(300);
    const post = await (await h.api()).post('adjustments', { headers: { Authorization: `Bearer ${t}` }, data: {} });
    expect([400, 401, 403, 422], 'finance must not create adjustments (validation or forbidden; never 2xx)').toContain(post.status());
    expect(post.status(), 'finance role must get 403 (not 400) for create').toBe(403);
  });
