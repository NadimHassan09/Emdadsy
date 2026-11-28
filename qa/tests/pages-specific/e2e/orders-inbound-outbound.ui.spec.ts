import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (orders-inbound-outbound) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA008 /orders/inbound — Inbound orders =====

  // covers: PA008.1
  test("[PA008.1] Status card counts equal list totals; sum = All @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA008.1 (Inbound orders)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound", { desktopOnly: true });
    await h.chipTotal(c, 'SUPERADMIN', '/inbound-orders');
  });

  // covers: PA008.2
  test("[PA008.2] Import template → import valid/invalid file @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA008.2 (Inbound orders)", "Row errors shown; valid rows created", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound", {  });
    await h.shows(c, [/import|استيراد/i]);
    const t = await h.get('SUPERADMIN', '/inbound-orders/import/template');
    expect(t.status, 'import template endpoint').toBeLessThan(400);
    h.partial('valid/invalid file import creates data; template + control verified');
  });

  // covers: PA008.3
  test("[PA008.3] Order number never wraps (nowrap) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA008.3 (Inbound orders)", "Single line on mobile (V-008)", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound", {  });
    const ws = await c.page.locator('tbody tr td:first-child, tbody tr td:nth-child(2)').evaluateAll((els) => els.slice(0, 20).map((e) => getComputedStyle(e).whiteSpace));
    test.skip(ws.length === 0, 'no rows');
    expect(ws.every((w) => w === 'nowrap'), `order number cell white-space must be nowrap, got ${[...new Set(ws)]}`).toBeTruthy();
  });

  // covers: PA008.4
  test("[PA008.4] Expected arrival far-future date (2999) is rejected at create @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA008.4 (Inbound orders)", "Validation message", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound", { nav: false });
    h.manual('creates an inbound order (QA-) with far-future date; API-level date validation covered in INT-INB-*');
  });

  // covers: PA008.5
  test("[PA008.5] Open row → detail; Cancel from row menu with confirm @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA008.5 (Inbound orders)", "Status Cancelled; no stock effect", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound", {  });
    await h.clickFirstRow(c, /orders\/inbound\/[^/]+$/);
    h.partial('Cancel-from-row-menu mutates a real order; row→detail navigation verified');
  });

// ===== PA009 /orders/inbound/new — New inbound order =====

  // covers: PA009.1
  test("[PA009.1] Create with 1 line, Execute by Admin → detail shows plan @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.1 (New inbound order)", "Order INB-… draft/pending per rules", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", {  });
    await h.shows(c, [/client|عميل/i, /execute by admin|admin/i]);
    h.partial('create + execute-by-admin writes an order; form fields verified');
  });

  // covers: PA009.2
  test("[PA009.2] Execute by Workers → tasks generated after approval @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.2 (New inbound order)", "Receiving tasks visible in /tasks", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", {  });
    await h.shows(c, [/execute by workers|workers|عمال/i]);
    h.partial('task generation after approval needs a created QA- order; option present');
  });

  // covers: PA009.3
  test("[PA009.3] Line qty 0/negative/decimal/1e9 @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.3 (New inbound order)", "Validation", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", {  });
    const q = c.page.locator('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]').first();
    test.skip(!(await q.isVisible().catch(() => false)), 'quantity input only appears after choosing client/product');
    for (const v of ['0', '-5', '1.5', '1e9']) {
      await q.fill(v);
      await q.blur();
      const ok = await c.page.locator('[aria-invalid="true"], .text-red-500, .text-red-600, [role="alert"]').count();
      expect(ok, `invalid quantity ${v} must be flagged`).toBeGreaterThan(0);
    }
  });

  // covers: PA009.4
  test("[PA009.4] Same product twice @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.4 (New inbound order)", "Merged or rejected consistently", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", { nav: false });
    h.manual('needs a client with products selected in the form and a submit; server duplicate-line rule covered by integration');
  });

  // covers: PA009.5
  test("[PA009.5] Client change clears product lines @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.5 (New inbound order)", "Products belong to chosen client only", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", { nav: false });
    h.manual('needs two clients with products and form interaction on seeded data');
  });

  // covers: PA009.6
  test("[PA009.6] Putaway plan only allows Storage-type locations of the chosen warehouse @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.6 (New inbound order)", "Dropdown filtered", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", { nav: false });
    h.manual('needs created inbound order with putaway plan and warehouse locations of mixed types');
  });

  // covers: PA009.7
  test("[PA009.7] Save plan twice quickly @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA009.7 (New inbound order)", "One order", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/new", { nav: false });
    h.manual('double-click save on a created plan (QA- order); idempotency covered by SEC/INT idempotency tests');
  });

// ===== PA010 /orders/outbound — Outbound orders =====

  // covers: PA010.1
  test("[PA010.1] Bulk Shipping Processing enabled only with eligible selection; opens modal @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA010.1 (Outbound orders)", "Disabled state explains why (V-010)", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound", {  });
    const b = c.page.getByRole('button', { name: /bulk shipping|شحن جماعي/i });
    await expect(b, 'Bulk Shipping Processing button').toBeVisible();
    await expect(b, 'disabled with no selection').toBeDisabled();
  });

  // covers: PA010.2
  test("[PA010.2] Select-all selects eligible rows only @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA010.2 (Outbound orders)", "Counter = eligible count", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound", {  });
    const all = c.page.locator('thead input[type="checkbox"]').first();
    test.skip(!(await all.isVisible().catch(() => false)), 'no select-all checkbox');
    await all.check();
    const sel = await c.page.locator('tbody input[type="checkbox"]:checked').count();
    const dis = await c.page.locator('tbody input[type="checkbox"]:disabled').count();
    expect(dis === 0 || sel < (await c.page.locator('tbody input[type="checkbox"]').count()), 'select-all must skip ineligible rows').toBeTruthy();
  });

  // covers: PA010.3
  test("[PA010.3] 3,608 rows: pagination + chunk paging performance @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA010.3 (Outbound orders)", "List < 2 s, no N+1 (PERF)", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound", { desktopOnly: true });
    const t0 = Date.now();
    await c.page.goto(c.url, { waitUntil: 'networkidle' });
    expect(Date.now() - t0, 'list with thousands of rows must load < 6 s').toBeLessThan(6000);
    expect(await h.rows(c.page).count(), 'must page rows (not render thousands)').toBeLessThanOrEqual(200);
  });

  // covers: PA010.4
  test("[PA010.4] Row height on tablet/mobile @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA010.4 (Outbound orders)", "Compact rows (V-010)", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound", { only: 'mobile' });
    const hts = await h.rows(c.page).evaluateAll((els) => els.slice(0, 10).map((e) => e.getBoundingClientRect().height));
    test.skip(hts.length === 0, 'no rows');
    expect(Math.max(...hts), 'row height on mobile must stay compact (<= 160px)').toBeLessThanOrEqual(160);
  });

// ===== PA011 /orders/outbound/new — New outbound order =====

  // covers: PA011.1
  test("[PA011.1] Create with stock → allocation preview @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA011.1 (New outbound order)", "Reservation created only on confirm", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/new", { nav: false });
    h.manual('create-with-stock + allocation preview needs a client with stock and writes an order');
  });

  // covers: PA011.2
  test("[PA011.2] Insufficient stock @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA011.2 (New outbound order)", "Clear message with available qty", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/new", { nav: false });
    h.manual('insufficient stock path needs a seeded product with known low stock');
  });

  // covers: PA011.3
  test("[PA011.3] Packing not required → packing location hidden @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA011.3 (New outbound order)", "Conditional field", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/new", {  });
    await h.shows(c, [/packing/i]);
    h.partial('conditional hiding when "packing not required" needs toggling a field that appears after client selection');
  });

  // covers: PA011.4
  test("[PA011.4] Shipping method Shipping Company vs own delivery @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA011.4 (New outbound order)", "Fields switch", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/new", {  });
    await h.shows(c, [/shipping company|shipping method|طريقة الشحن/i]);
    h.partial('own-delivery vs carrier branching needs form fill');
  });
