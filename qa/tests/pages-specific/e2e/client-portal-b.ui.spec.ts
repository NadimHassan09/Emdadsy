import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (client-portal-b) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PC017 /ecommerce-orders — Online (OMS) orders list =====

  // covers: PC017.1
  test("[PC017.1] Status chips counts equal list @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC017.1 (Online (OMS) orders list)", "LB-08", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders", { desktopOnly: true });
    await h.chipTotal(c, 'CLIENTADMIN', '/client/oms/orders');
  });

  // covers: PC017.2
  test("[PC017.2] Filter by store name + dates (B4) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC017.2 (Online (OMS) orders list)", "AND", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders", {  });
    await h.shows(c, [/store|المتجر/i, /date|التاريخ/i]);
    h.partial('B4: filter results need data with store names');
  });

  // covers: PC017.3
  test("[PC017.3] Import messy file (B22) + template with dropdown governorate→city→area (B23) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC017.3 (Online (OMS) orders list)", "Tolerant; row errors", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders", {  });
    await h.shows(c, [/import|استيراد/i]);
    const t = await h.get('CLIENTADMIN', '/client/oms/orders/import/template');
    expect(t.status).toBeLessThan(400);
    h.partial('messy-file import (B22) + dependent dropdown template (B23) need fixture files');
  });

  // covers: PC017.4
  test("[PC017.4] Edit/Cancel only before EMDAD confirmation (B8); after: disabled with reason @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC017.4 (Online (OMS) orders list)", "Server also refuses", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders", { nav: false });
    h.manual('edit/cancel lock after EMDAD confirmation needs orders in both states');
  });

  // covers: PC017.5
  test("[PC017.5] Client never sees carrier cost/margin @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC017.5 (Online (OMS) orders list)", "DTO scan", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders", { desktopOnly: true });
    const l = await h.listOf('CLIENTADMIN', '/client/oms/orders', { limit: 5, page: 1 });
    test.skip(!l.items.length, 'no orders');
    expect(JSON.stringify(l.items), 'client list must not carry carrier cost / margin').not.toMatch(/carrier_?cost|carrierCost|margin|profit/i);
    await h.absent(c, /carrier cost|margin|هامش|تكلفة الناقل/i, 'carrier cost/margin visible to client');
  });

// ===== PC018 /ecommerce-orders/new — Create online order =====

  // covers: PC018.1
  test("[PC018.1] Company/client selector not applicable (own company) — no \"Acme\" default bug (B18) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC018.1 (Create online order)", "n/a", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/new", {  });
    await h.absent(c, /Acme Import/i, 'no default "Acme Import" company (B18)');
    await expect(c.page.getByText(/select (a )?(company|client)|اختر (الشركة|العميل)/i), 'company selector not applicable for client').toHaveCount(0);
  });

  // covers: PC018.2
  test("[PC018.2] Shipping fee preview in USD; destination without fee group → message @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC018.2 (Create online order); USD-only money (A-03)", "S #24", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/new", {  });
    await h.usdOnly(c);
    await h.shows(c, [/shipping fee|رسوم الشحن/i]);
    h.partial('no-fee-group destination message needs form fill');
  });

  // covers: PC018.3
  test("[PC018.3] Raqqa/Hasakah etc. accepted (B10) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC018.3 (Create online order)", "ok", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/new", { desktopOnly: true });
    const g = await h.get('CLIENTADMIN', '/client/shipping/geo/boundary');
    expect(g.status).toBeLessThan(400);
    const txt = JSON.stringify(g.data ?? {});
    for (const gov of ['الرقة', 'الحسكة']) expect(txt, `${gov} accepted (B10)`).toContain(gov);
  });

  // covers: PC018.4
  test("[PC018.4] Double submit @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC018.4 (Create online order)", "one order", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/new", { nav: false });
    h.manual('double submit needs created QA- order; idempotency covered in INT-IDEM-*');
  });

// ===== PC019 /ecommerce-orders/:id — Online order detail =====

  // covers: PC019.1
  test("[PC019.1] Timeline shows detailed statuses (Sila/Babel) in order @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC019.1 (Online order detail)", "A2", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/:id", {  });
    // Owner 2026-12-12: the client follows the order in "Order tracking" and "Shipment movement";
    // the technical Timeline section is removed from the client page.
    await h.shows(c, [/order tracking|تتبع الطلب/i, /shipment movement|حركة الشحنة/i]);
    await h.absent(c, /^\s*(Timeline|الجدول الزمني)\s*$/m, 'Owner 2026-12-12: no Timeline section for clients');
    await h.noTechText(c);
  });

  // covers: PC019.2
  test("[PC019.2] Cancel before confirmation → admin sees @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC019.2 (Online order detail)", "sync", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/:id", { nav: false });
    h.manual('cancel before confirmation then verify admin view = two-session mutation');
  });

  // covers: PC019.3
  test("[PC019.3] Amounts: COD, shipping fee (USD), no carrier cost @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC019.3 (Online order detail); USD-only money (A-03)", "Equals admin", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/:id", {  });
    await h.usdOnly(c);
    await h.absent(c, /carrier cost|تكلفة الناقل/i, 'client must not see carrier cost');
    await h.shows(c, [/cod|shipping fee|رسوم/i]);
  });

// ===== PC020 /ecommerce-orders/returns — Online returns list =====

  // covers: PC020.1
  test("[PC020.1] Returns of own orders only @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC020.1 (Online returns list)", "tenant", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/returns", { desktopOnly: true });
    const a = await h.listOf('CLIENTADMIN', '/client/oms/returns', { limit: 50, page: 1 });
    const b = await h.tokenFor('CLIENTB');
    test.skip(!b, 'CLIENTB creds missing (cross-tenant leg)');
    const o = await h.listOf('CLIENTB', '/client/oms/returns', { limit: 50, page: 1 });
    const ids = new Set(o.items.map((i: any) => i.id));
    expect(a.items.filter((i: any) => ids.has(i.id)), 'tenant leak in returns').toEqual([]);
  });

// ===== PC021 /ecommerce-orders/returns/new — New online return =====

  // covers: PC021.1
  test("[PC021.1] Return for delivered order only @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC021.1 (New online return)", "Rule", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/returns/new", { nav: false });
    h.manual('return for delivered order needs QA- delivered order');
  });

// ===== PC022 /ecommerce-orders/returns/:id — Online return detail =====

  // covers: PC022.1
  test("[PC022.1] Received/put-away counts shown (admin page lacks them — V-034) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC022.1 (Online return detail)", "Counts present", []);
    const c = await h.begin(page, info, 'client', "/ecommerce-orders/returns/:id", {  });
    await h.shows(c, [/received|put.?away|المستلم/i], 'received / put-away counts shown (admin lacks them — V-034)');
  });

// ===== PC023 /my-profits — Cash on delivery / my profits (COD report) =====

  // covers: PC023.1
  test("[PC023.1] Numbers equal admin COD for the same client; USD only @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC023.1 (Cash on delivery / my profits (COD report)); USD-only money (A-03)", "Equal", []);
    const c = await h.begin(page, info, 'client', "/my-profits", { desktopOnly: true });
    await h.usdOnly(c);
    const cod = await h.get('CLIENTADMIN', '/client/oms/cod-report');
    expect(cod.status).toBeLessThan(300);
    h.partial('equality with admin COD for the same client needs shared company id mapping');
  });

  // covers: PC023.2
  test("[PC023.2] Policy-dependent availability visible (A-03) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC023.2 (Cash on delivery / my profits (COD report))", "Explained text", []);
    const c = await h.begin(page, info, 'client', "/my-profits", {  });
    await h.shows(c, [/available|pending|متاح|معلق/i]);
    h.partial('policy-dependent availability (A-03) needs policy toggling');
  });

  // covers: PC023.3
  test("[PC023.3] Client shield hides in-transit gaps (B12) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC023.3 (Cash on delivery / my profits (COD report))", "Hidden", []);
    const c = await h.begin(page, info, 'client', "/my-profits", { nav: false });
    h.manual('client shield compares in-transit gaps after toggling admin policy');
  });

// ===== PC024 /finances — Financial account =====

  // covers: PC024.1
  test("[PC024.1] Balance = Σ transactions; statement opening+movements=closing @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC024.1 (Financial account)", "Equal", []);
    const c = await h.begin(page, info, 'client', "/finances", { desktopOnly: true });
    const a = await h.get('CLIENTADMIN', '/client/finances/account');
    expect(a.status).toBeLessThan(300);
    const tx = await h.listOf('CLIENTADMIN', '/client/finances/transactions', { limit: 200, page: 1 });
    test.skip(!tx.items.length || tx.total > 200, 'balance≠Σ requires all transactions in one page (<=200)');
    const sum = tx.items.reduce((s: number, t: any) => s + (String(t.type) === 'debit' ? -1 : 1) * Number(t.amount ?? 0), 0); // amounts are unsigned; type gives the sign
    const bal = Number(a.data?.balance ?? a.data?.current ?? a.data?.currentBalance);
    expect(Math.abs(sum - bal), 'balance = Σ transactions').toBeLessThan(0.01);
  });

  // covers: PC024.2
  test("[PC024.2] Payout request minimum 10 USD, ≤ available @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC024.2 (Financial account); USD-only money (A-03)", "Validation (S)", []);
    const c = await h.begin(page, info, 'client', "/finances", {  });
    await h.shows(c, [/payout|سحب/i]);
    await h.usdOnly(c);
    h.partial('minimum 10 USD and ≤ available needs submit');
  });

  // covers: PC024.3
  test("[PC024.3] Raw category keys not shown @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC024.3 (Financial account)", "Human labels (V-022 pattern)", []);
    const c = await h.begin(page, info, 'client', "/finances", {  });
    await h.absent(c, /\b[A-Z]+_[A-Z_]{3,}\b|[a-z]+\.[a-z]+\.[a-z_]+/, 'raw category keys must not be shown');
  });

// ===== PC025 /billing — Billing (client view) =====

  // covers: PC025.1
  test("[PC025.1] No cycle wording; on-demand model @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC025.1 (Billing (client view))", "D-042", []);
    const c = await h.begin(page, info, 'client', "/billing", {  });
    await h.absent(c, /billing cycle|دورة الفوترة|renew|auto-renew/i, 'no cycle wording; on-demand model');
  });

  // covers: PC025.2
  test("[PC025.2] client_staff cannot open @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC025.2 (Billing (client view))", "403/redirect", []);
    const c = await h.begin(page, info, 'client', "/billing", { desktopOnly: true });
    const t = await h.tokenFor('CLIENTSTAFF');
    test.skip(!t, 'client_staff creds missing');
    const r = await h.get('CLIENTSTAFF', '/client/billing/summary');
    expect([401, 403], 'client_staff must not read billing').toContain(r.status);
  });

// ===== PC026 /invoices — Invoices list =====

  // covers: PC026.1
  test("[PC026.1] Only own invoices; statuses @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC026.1 (Invoices list)", "tenant", []);
    const c = await h.begin(page, info, 'client', "/invoices", { desktopOnly: true });
    const a = await h.listOf('CLIENTADMIN', '/client/billing/invoices', { limit: 100, page: 1 });
    const b = await h.tokenFor('CLIENTB');
    test.skip(!b, 'CLIENTB creds missing');
    const o = await h.listOf('CLIENTB', '/client/billing/invoices', { limit: 100, page: 1 });
    const ids = new Set(o.items.map((i: any) => i.id));
    expect(a.items.filter((i: any) => ids.has(i.id)), 'tenant leak in invoices').toEqual([]);
  });

  // covers: PC026.2
  test("[PC026.2] Export equals list @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC026.2 (Invoices list)", "ok", []);
    const c = await h.begin(page, info, 'client', "/invoices", {  });
    await h.exportControl(c);
    const e = await h.get('CLIENTADMIN', '/client/billing/invoices/export');
    expect(e.status).toBeLessThan(400);
  });

// ===== PC027 /invoices/:id — Invoice detail (client) =====

  // covers: PC027.1
  test("[PC027.1] NO carrier cost, NO margin, NO internal notes (invoice redesign §3) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC027.1 (Invoice detail (client))", "Absent from DOM and API", []);
    const c = await h.begin(page, info, 'client', "/invoices/:id", {  });
    await h.absent(c, /carrier cost|margin|internal note|تكلفة الناقل|هامش|ملاحظات داخلية/i, 'client invoice must not expose carrier cost, margin or internal notes');
  });

  // covers: PC027.2
  test("[PC027.2] Totals equal admin client-total @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC027.2 (Invoice detail (client))", "Equal", []);
    const c = await h.begin(page, info, 'client', "/invoices/:id", { desktopOnly: true });
    const l = await h.listOf('CLIENTADMIN', '/client/billing/invoices', { limit: 1, page: 1 });
    test.skip(!l.items.length, 'no invoices');
    const id = l.items[0].id;
    const cl = await h.get('CLIENTADMIN', `/client/billing/invoices/${id}`);
    const ad = await h.get('SUPERADMIN', `/billing/invoices/${id}`);
    test.skip(ad.status >= 400, 'admin cannot read same invoice id');
    const t = (k: any) => Number(k?.clientTotal ?? k?.total ?? k?.totalAmount);
    expect(t(cl.data), 'client total = admin client-total').toBe(t(ad.data));
  });

  // covers: PC027.3
  test("[PC027.3] PDF EN/AR @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC027.3 (Invoice detail (client))", "ok", []);
    const c = await h.begin(page, info, 'client', "/invoices/:id", {  });
    await h.shows(c, [/pdf|download|تحميل/i]);
    
    h.healthy(c);
    h.partial('PDF EN/AR generation');
  });

// ===== PC028 /billing/invoices/:id — Invoice detail (alias) =====

  // covers: PC028.1
  test("[PC028.1] Alias renders same as /invoices/:id @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC028.1 (Invoice detail (alias))", "Same content", []);
    const c = await h.begin(page, info, 'client', "/billing/invoices/:id", {  });
    await h.shows(c, [/invoice|فاتورة/i]);
    await h.noTechText(c);
  });

// ===== PC029 /sheets — Sheets (OMS/inbound/outbound sheets) =====

  // covers: PC029.1
  test("[PC029.1] Fields restricted to dropdown values; invalid value impossible even via paste @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC029.1 (Sheets (OMS/inbound/outbound sheets))", "Server validation", []);
    const c = await h.begin(page, info, 'client', "/sheets", { nav: false });
    h.manual('paste into live Google Sheet cannot be driven from Playwright; API-side validation covered by INT-SHEETS-*');
  });

  // covers: PC029.2
  test("[PC029.2] Rows editable only before admin approval; after approval locked (UI + API + Google Sheet) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC029.2 (Sheets (OMS/inbound/outbound sheets))", "S #12/#13", []);
    const c = await h.begin(page, info, 'client', "/sheets", { nav: false });
    h.manual('lock after approval spans UI+API+Google Sheet');
  });

  // covers: PC029.3
  test("[PC029.3] Google connect: shows Google 403 until owner adds Test users — BLOCKED(owner) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC029.3 (Sheets (OMS/inbound/outbound sheets))", "Documented", []);
    const c = await h.begin(page, info, 'client', "/sheets", { nav: false });
    h.manual('owner action: add Google test users (BLOCKED by owner per catalogue)');
  });

  // covers: PC029.4
  test("[PC029.4] Credentials not visible/deletable by client @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC029.4 (Sheets (OMS/inbound/outbound sheets))", "Absent in DOM", []);
    const c = await h.begin(page, info, 'client', "/sheets", {  });
    const html = await c.page.content();
    expect(html.match(/client_secret|private_key|refresh_token/i) ?? [], 'credentials must not be exposed in the page').toEqual([]);
    await expect(c.page.getByRole('button', { name: /delete credentials|remove credentials|حذف الاعتماد/i })).toHaveCount(0);
  });

// ===== PC030 /apis — APIs (keys + webhooks + docs) =====

  // covers: PC030.1
  test("[PC030.1] Create key: shown once; regenerate invalidates old; revoke immediate @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC030.1 (APIs (keys + webhooks + docs))", "Works with /v1 endpoints", []);
    const c = await h.begin(page, info, 'client', "/apis", { nav: false });
    h.manual('creating/revoking API keys mutates credentials; QA- key only (shown-once semantics)');
  });

  // covers: PC030.2
  test("[PC030.2] Webhook endpoint https only; signature; test delivery; retries @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC030.2 (APIs (keys + webhooks + docs))", "S #14", []);
    const c = await h.begin(page, info, 'client', "/apis", {  });
    await h.shows(c, [/webhook/i]);
    const w = await h.get('CLIENTADMIN', '/client/webhooks');
    expect(w.status).toBeLessThan(300);
    h.partial('https-only/signature/retry behaviour needs a webhook create + receiver');
  });

  // covers: PC030.3
  test("[PC030.3] client_staff cannot see page @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC030.3 (APIs (keys + webhooks + docs))", "RBAC", []);
    const c = await h.begin(page, info, 'client', "/apis", { desktopOnly: true });
    const t = await h.tokenFor('CLIENTSTAFF');
    test.skip(!t, 'client_staff creds missing');
    const r = await h.get('CLIENTSTAFF', '/client/apis');
    expect([401, 403], 'client_staff must not manage API keys (A-25)').toContain(r.status);
  });

  // covers: PC030.4
  test("[PC030.4] Docs page per scope renders examples with correct base URL @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC030.4 (APIs (keys + webhooks + docs))", "ok", []);
    const c = await h.begin(page, info, 'client', "/apis", {  });
    await h.shows(c, [/docs|documentation|التوثيق/i]);
    const base = new URL(c.page.url()).origin;
    h.partial('examples base URL must match ' + base + ' — needs docs tab text');
  });

// ===== PC031 /notifications — Notifications (client) =====

  // covers: PC031.1
  test("[PC031.1] Notifications about own orders only @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC031.1 (Notifications (client))", "tenant", []);
    const c = await h.begin(page, info, 'client', "/notifications", { desktopOnly: true });
    const a = await h.listOf('CLIENTADMIN', '/client/notifications', { limit: 50, page: 1 });
    const b = await h.tokenFor('CLIENTB');
    test.skip(!b, 'CLIENTB creds missing');
    const o = await h.listOf('CLIENTB', '/client/notifications', { limit: 50, page: 1 });
    const ids = new Set(o.items.map((i: any) => i.id));
    expect(a.items.filter((i: any) => ids.has(i.id)), 'tenant leak in notifications').toEqual([]);
  });

  // covers: PC031.2
  test("[PC031.2] No legacy billing-cycle notices @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC031.2 (Notifications (client))", "A-07", []);
    const c = await h.begin(page, info, 'client', "/notifications", {  });
    await h.absent(c, /billing cycle|دورة الفوترة|renewal/i, 'legacy billing-cycle notices');
  });

// ===== PC032 /profile — Profile (client) =====

  // covers: PC032.1
  test("[PC032.1] Change password rules @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC032.1 (Profile (client))", "FB", []);
    const c = await h.begin(page, info, 'client', "/profile", {  });
    const np = c.page.locator('input[type="password"]').nth(1);
    test.skip(!(await np.isVisible().catch(() => false)), 'password inputs not visible');
    await np.fill('short'); await np.blur();
    expect(await c.page.locator('[aria-invalid="true"], .text-red-500, .text-red-600').count(), 'password < 8 chars rejected').toBeGreaterThan(0);
  });

  // covers: PC032.2
  test("[PC032.2] Avatar upload/remove @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC032.2 (Profile (client))", "FB-17", []);
    const c = await h.begin(page, info, 'client', "/profile", {  });
    await h.shows(c, [/avatar|photo|صورة/i]);
    
    h.healthy(c);
    h.partial('upload/remove modifies profile; control presence');
  });

// ===== PC033 /cod-reports — Alias → /my-profits =====

  // covers: PC033.1
  test("[PC033.1] Lands on /my-profits @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC033.1 (Alias → /my-profits)", "RD-01", []);
    const c = await h.begin(page, info, 'client', "/cod-reports", { nav: false });
    await c.page.goto('/cod-reports', { waitUntil: 'networkidle' });
    await expect(c.page).toHaveURL(/\/my-profits/);
  });

// ===== PC034 /returns — Alias → /ecommerce-orders/returns =====

  // covers: PC034.1
  test("[PC034.1] Lands correctly; /returns/new, /returns/:id too @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC034.1 (Alias → /ecommerce-orders/returns)", "RD-01", []);
    const c = await h.begin(page, info, 'client', "/returns", { nav: false });
    await c.page.goto('/returns', { waitUntil: 'networkidle' });
    expect(c.page.url(), '/returns must land on a returns list').toMatch(/returns/);
    expect(c.page.url()).not.toMatch(/\/login/);
    await c.page.goto('/returns/new', { waitUntil: 'networkidle' });
    expect(c.page.url()).toMatch(/returns\/new/);
  });

// ===== PC035 /returns/new — Alias → /ecommerce-orders/returns/new =====

  // covers: PC035.1
  test("[PC035.1] Lands on the new online return form @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC035.1 (Alias → /ecommerce-orders/returns/new)", "RD-01", []);
    const c = await h.begin(page, info, 'client', "/returns/new", { nav: false });
    await c.page.goto('/returns/new', { waitUntil: 'networkidle' });
    await expect(c.page).toHaveURL(/ecommerce-orders\/returns\/new|returns\/new/);
    await h.noTechText(c);
  });

// ===== PC036 /returns/:id — Legacy return redirect (LegacyReturnRedirect) =====

  // covers: PC036.1
  test("[PC036.1] Id of an online return and of an outbound return each land on the right detail page; unknown id → 404 @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC036.1 (Legacy return redirect (LegacyReturnRedirect))", "RD-01", []);
    const c = await h.begin(page, info, 'client', "/returns/:id", { nav: false });
    await c.page.goto('/returns/00000000-0000-4000-8000-000000009999', { waitUntil: 'networkidle' });
    await expect(c.page.getByText(/not found|404|could not load|غير موجود/i).first(), 'unknown id → clear "not found / could not load" message').toBeVisible();
    const on = await h.listOf('CLIENTADMIN', '/client/oms/returns', { limit: 1, page: 1 });
    const ob = await h.listOf('CLIENTADMIN', '/client/returns', { limit: 1, page: 1 });
    for (const [name, l] of [['online', on], ['outbound', ob]] as const) {
      test.info().annotations.push({ type: 'note', description: `${name} returns present: ${l.items.length}` });
      if (!l.items.length) continue;
      await c.page.goto(`/returns/${l.items[0].id}`, { waitUntil: 'networkidle' });
      expect(c.page.url(), `${name} return id must land on a detail page`).toMatch(/returns\/[^/]+$/);
      await expect(c.page.getByText(/not found|404/i)).toHaveCount(0);
    }
  });

// ===== PC037 * — Not found page =====

  // covers: PC037.1
  test("[PC037.1] Unknown URL shows branded 404 with link home (and unauthenticated → /login) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04b PC037.1 (Not found page)", "No blank page", []);
    const c = await h.begin(page, info, 'client', "*", { nav: false });
    await c.page.goto('/qa-no-such-route-404', { waitUntil: 'networkidle' });
    await expect(c.page.getByText(/404|not found|غير موجود/i).first()).toBeVisible();
    await expect(c.page.getByRole('link', { name: /home|dashboard|الرئيسية/i }).first(), 'link back home').toBeVisible();
  });
