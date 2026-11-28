import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (clients-finance) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA045 /clients — Clients =====

  // covers: PA045.1
  test("[PA045.1] Create company → billing plan prompt @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA045.1 (Clients)", "Validation of required fields (name, email, phone, country)", []);
    const c = await h.begin(page, info, 'admin', "/clients", {  });
    await h.shows(c, [/new company|add company|new client|شركة جديدة/i]);
    
    h.healthy(c);
    h.partial('create company → billing-plan prompt writes a company (QA-); entry verified');
  });

  // covers: PA045.2
  test("[PA045.2] Suspend client → client login refused @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA045.2 (Clients)", "Client portal returns account-inactive page", []);
    const c = await h.begin(page, info, 'admin', "/clients", { nav: false });
    h.manual('suspending a client then logging in as client mutates a real tenant; use QA- tenant only (CLIENTB)');
  });

  // covers: PA045.3
  test("[PA045.3] Row opens detail @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA045.3 (Clients)", "Detail has edit shortcuts (V-019)", []);
    const c = await h.begin(page, info, 'admin', "/clients", {  });
    await h.clickFirstRow(c, /clients\/[^/]+$/);
  });

// ===== PA046 /forms — Contact forms =====

  // covers: PA046.1
  test("[PA046.1] Public form submission (`POST /forms/submit`) appears here @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA046.1 (Contact forms)", "Fields saved; HTML escaped", []);
    const c = await h.begin(page, info, 'admin', "/forms", { desktopOnly: true });
    const r = await h.get('SUPERADMIN', '/forms', { limit: 5, page: 1 });
    expect(r.status).toBeLessThan(300);
    h.partial('POST /forms/submit is public and creates a row; list endpoint verified');
  });

  // covers: PA046.2
  test("[PA046.2] Delete with confirm @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA046.2 (Contact forms)", "Row removed, audit row", []);
    const c = await h.begin(page, info, 'admin', "/forms", {  });
    await h.shows(c, [/delete|حذف/i]);
    
    h.healthy(c);
    h.partial('delete would remove real data - never executed');
  });

  // covers: PA046.3
  test("[PA046.3] Long Arabic message truncation (RTL ellipsis) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA046.3 (Contact forms)", "Ellipsis on correct side (V-020)", []);
    const c = await h.begin(page, info, 'admin', "/forms", {  });
    await h.arabicRtl(c);
    const clipped = await c.page.locator('td').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).textOverflow !== 'ellipsis' && getComputedStyle(e).overflow === 'hidden').length);
    expect(clipped, 'long text must truncate with ellipsis, not clip').toBe(0);
  });

// ===== PA047 /finance/overview — Finance — overview =====

  // covers: PA047.1
  test("[PA047.1] Totals = sum of account balances / pending COD @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA047.1 (Finance — overview)", "Equal; currency label correct (A-03)", []);
    const c = await h.begin(page, info, 'admin', "/finance/overview", { desktopOnly: true });
    await h.apiNumbersOnPage(c, 'SUPERADMIN', '/finance/overview', 0.5);
    await h.usdOnly(c);
  });

  // covers: PA047.2
  test("[PA047.2] Legacy Billing tab wording @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA047.2 (Finance — overview)", "Understandable to users (V-021)", []);
    const c = await h.begin(page, info, 'admin', "/finance/overview", {  });
    await h.absent(c, /legacy billing|billing cycle|دورة الفوترة/i, 'legacy Billing tab wording must be gone (D-042)');
  });

  // covers: PA047.3
  test("[PA047.3] Finance title icon present @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA047.3 (Finance — overview)", "Icon rendered (V-021)", []);
    const c = await h.begin(page, info, 'admin', "/finance/overview", {  });
    const hd = c.page.locator('h1').first();
    await expect(hd, 'finance page title').toBeVisible();
    expect(await hd.locator('svg, img').count() + await hd.locator('xpath=preceding-sibling::*[1]//svg').count(), 'title icon present').toBeGreaterThan(0);
  });

// ===== PA048 /finance/accounts — Client current accounts =====

  // covers: PA048.1
  test("[PA048.1] Manual adjustment credit then debit with reason @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA048.1 (Client current accounts)", "Append-only: two transactions, balance correct", []);
    const c = await h.begin(page, info, 'admin', "/finance/accounts", { nav: false });
    h.manual('manual adjustment credit/debit moves money; staging amounts are fake but only on QA- account');
  });

  // covers: PA048.2
  test("[PA048.2] Statement opens/exports @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA048.2 (Client current accounts)", "Opening + movements = closing", []);
    const c = await h.begin(page, info, 'admin', "/finance/accounts", {  });
    await h.shows(c, [/statement|كشف/i, /export|تصدير/i]);
    
    h.healthy(c);
    h.partial('statement content needs account with transactions');
  });

  // covers: PA048.3
  test("[PA048.3] Available = Current − Pending COD − Payout locked @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA048.3 (Client current accounts)", "Formula holds (SYS-FIN)", []);
    const c = await h.begin(page, info, 'admin', "/finance/accounts", { desktopOnly: true });
    const a = await h.get('SUPERADMIN', '/finance/accounts', { limit: 50, page: 1 });
    expect(a.status).toBeLessThan(300);
    const items = (a.data?.items ?? a.data) as any[];
    test.skip(!Array.isArray(items) || !items.length, 'no accounts');
    const bad = items.filter((i) => i.available != null && i.current != null && Math.abs(Number(i.current) - Number(i.pendingCod ?? 0) - Number(i.payoutLocked ?? 0) - Number(i.available)) > 0.005).map((i) => i.companyId ?? i.id);
    expect(bad, 'Available ≠ Current − Pending COD − Payout locked').toEqual([]);
  });

  // covers: PA048.4
  test("[PA048.4] \"$\" prefix on SYP-origin amounts @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA048.4 (Client current accounts)", "Currency label correct (V-021)", []);
    const c = await h.begin(page, info, 'admin', "/finance/accounts", {  });
    await h.usdOnly(c);
    const t = await h.bodyText(c.page);
    expect(t.match(/\$\s?[\d,]{7,}/g) ?? [], 'implausibly large "$" amounts suggest SYP shown with $ prefix (A-03)').toEqual([]);
  });

// ===== PA049 /finance/transactions — Financial transactions =====

  // covers: PA049.1
  test("[PA049.1] No edit/delete @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA049.1 (Financial transactions)", "Append-only", []);
    const c = await h.begin(page, info, 'admin', "/finance/transactions", {  });
    await h.noRowMutations(c);
  });

  // covers: PA049.2
  test("[PA049.2] Filters combine @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA049.2 (Financial transactions)", "AND", []);
    const c = await h.begin(page, info, 'admin', "/finance/transactions", {  });
    const sels = c.page.locator('select, [role="combobox"]');
    expect(await sels.count(), 'multiple filters expected').toBeGreaterThan(1);
    h.partial('AND semantics of combined filters needs data-dependent assertions');
  });

  // covers: PA049.3
  test("[PA049.3] Raw category/reference keys displayed @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA049.3 (Financial transactions)", "Human labels (V-022)", []);
    const c = await h.begin(page, info, 'admin', "/finance/transactions", {  });
    await h.absent(c, /\b[A-Z]+_[A-Z_]{3,}\b|[a-z]+\.[a-z]+\.[a-z_]+/, 'raw category/reference keys must be translated to labels');
  });

  // covers: PA049.4
  test("[PA049.4] Export equals filtered rows @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA049.4 (Financial transactions)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/finance/transactions", {  });
    await h.exportControl(c);
    const e = await h.get('SUPERADMIN', '/finance/transactions/export');
    expect(e.status).toBeLessThan(400);
    h.partial('row-count equality needs file parse');
  });

// ===== PA050 /finance/cod — COD financial management =====

  // covers: PA050.1
  test("[PA050.1] Confirm Collect then Confirm Remit on test order (Sena/Madino-Acme only, owner approved) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA050.1 (COD financial management)", "Client available balance increases per COD policy", []);
    const c = await h.begin(page, info, 'admin', "/finance/cod", { nav: false });
    h.manual('Confirm Collect/Remit changes COD state; owner allows only Sena/Madino-Acme test order and manual approval');
  });

  // covers: PA050.2
  test("[PA050.2] Remit twice @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA050.2 (COD financial management)", "Idempotent, second rejected", []);
    const c = await h.begin(page, info, 'admin', "/finance/cod", { nav: false });
    h.manual('double remit needs a COD record in collected state; server idempotency to verify on Sena test order only');
  });

// ===== PA051 /finance/payouts — Payout management =====

  // covers: PA051.1
  test("[PA051.1] Client requests payout (client portal) → appears → approve/reject/disburse @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA051.1 (Payout management); USD-only money (A-03)", "Ledger debit on disburse only; minimum payout 10 USD enforced", []);
    const c = await h.begin(page, info, 'admin', "/finance/payouts", { nav: false });
    h.manual('payout request is a client→admin multi-role money flow; run in UAT on QA- account');
  });

  // covers: PA051.2
  test("[PA051.2] Bank details masked @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA051.2 (Payout management)", "Not shown fully in logs", []);
    const c = await h.begin(page, info, 'admin', "/finance/payouts", {  });
    await h.absent(c, /\b\d{10,}\b/, 'bank account numbers must be masked in lists');
  });

// ===== PA052 /finance/carrier-costs — Carrier internal costs =====

  // covers: PA052.1
  test("[PA052.1] Carrier cost column shows quote vs actual and \"Pending Quote\" meaning @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA052.1 (Carrier internal costs)", "Defined (A-04)", ["A-04"]);
    const c = await h.begin(page, info, 'admin', "/finance/carrier-costs", {  });
    await h.shows(c, [/quote|actual|pending quote|التكلفة/i]);
    h.partial('meaning of Pending Quote needs owner definition');
  });

  // covers: PA052.2
  test("[PA052.2] Mark Paid changes status once @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA052.2 (Carrier internal costs)", "Idempotent", []);
    const c = await h.begin(page, info, 'admin', "/finance/carrier-costs", { nav: false });
    h.manual('Mark Paid changes finance state of real carrier costs');
  });

  // covers: PA052.3
  test("[PA052.3] Never reachable by client roles @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA052.3 (Carrier internal costs)", "RBAC 403", []);
    const c = await h.begin(page, info, 'admin', "/finance/carrier-costs", { desktopOnly: true });
    const t = await h.tokenFor('CLIENTADMIN');
    test.skip(!t, 'client creds missing');
    for (const p of ['/finance/carrier-costs', '/shipping/orders/00000000-0000-4000-8000-000000009999/carrier-costs']) {
      const r = await (await h.api()).get(p.replace(/^\//, ''), { headers: { Authorization: `Bearer ${t}` } });
      expect([401, 403], `client token must be refused on ${p}`).toContain(r.status());
    }
  });

// ===== PA053 /finance/float — Float & carrier reconciliation (B12) =====

  // covers: PA053.1
  test("[PA053.1] Module disabled by default → banner; enable in Policies → float shows in-transit cost @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA053.1 (Float & carrier reconciliation (B12))", "Equals Σ carrier cost of shipments not final", []);
    const c = await h.begin(page, info, 'admin', "/finance/float", {  });
    await h.shows(c, [/float|فلوت/i, /disabled|enable|policies|معطل/i]);
    
    h.healthy(c);
    h.partial('enabling the module changes policy; banner/entry verified');
  });

  // covers: PA053.2
  test("[PA053.2] Reconciliation: paste statement with match/mismatch/missing/duplicate AWB @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA053.2 (Float & carrier reconciliation (B12))", "Four categories reported", []);
    const c = await h.begin(page, info, 'admin', "/finance/float", { nav: false });
    h.manual('reconciliation paste with match/mismatch/missing/duplicate AWB needs prepared statement + Sena AWBs');
  });

  // covers: PA053.3
  test("[PA053.3] Provider free text → dropdown @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA053.3 (Float & carrier reconciliation (B12))", "Only valid providers (V-024)", []);
    const c = await h.begin(page, info, 'admin', "/finance/float", {  });
    const prov = c.page.locator('select, [role="combobox"]');
    await expect(c.page.locator('input[type="text"][name*="provider" i], input[placeholder*="provider" i]'), 'provider must be a dropdown, not free text').toHaveCount(0);
    expect(await prov.count()).toBeGreaterThan(0);
  });

// ===== PA054 /finance/policies — Financial policies & settings =====

  // covers: PA054.1
  test("[PA054.1] Each policy persists after reload and writes an audit row @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA054.1 (Financial policies & settings)", "Yes", []);
    const c = await h.begin(page, info, 'admin', "/finance/policies", { nav: false });
    h.manual('policy change persists + audit row; modifies finance policy (restore needed) — owner approval');
  });

  // covers: PA054.2
  test("[PA054.2] Change COD policy affects only future events @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA054.2 (Financial policies & settings)", "Posted history unchanged (page banner)", []);
    const c = await h.begin(page, info, 'admin', "/finance/policies", { nav: false });
    h.manual('needs policy change + future events; modifies finance policy');
  });

  // covers: PA054.3
  test("[PA054.3] Deactivate Cutover asks confirmation @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA054.3 (Financial policies & settings)", "Confirm dialog (danger)", []);
    const c = await h.begin(page, info, 'admin', "/finance/policies", { nav: false });
    h.manual('Cutover deactivation changes finance mode — never on staging shared state without owner approval');
  });

  // covers: PA054.4
  test("[PA054.4] Prep fee mode debits client when COD outstanding @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA054.4 (Financial policies & settings)", "Matches % × order value (A-05)", []);
    const c = await h.begin(page, info, 'admin', "/finance/policies", { nav: false });
    h.manual('needs COD outstanding + prep-fee mode change');
  });

  // covers: PA054.5
  test("[PA054.5] Client shield ON hides gaps from client portal @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA054.5 (Financial policies & settings)", "Verify in client portal", []);
    const c = await h.begin(page, info, 'admin', "/finance/policies", { nav: false });
    h.manual('client shield compares admin vs client views after policy change');
  });

// ===== PA055 /users/custom-roles — Custom roles (O-11) =====

  // covers: PA055.1
  test("[PA055.1] Create role with some permissions → assign to a user → login → only allowed routes/actions @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA055.1 (Custom roles (O-11))", "RBAC follows role", []);
    const c = await h.begin(page, info, 'admin', "/users/custom-roles", { nav: false });
    h.manual('creates custom role + user + login (QA- data); full flow = SEC-RBAC-CUSTOM');
  });

  // covers: PA055.2
  test("[PA055.2] Edit/delete role in use @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA055.2 (Custom roles (O-11))", "Warn / block", []);
    const c = await h.begin(page, info, 'admin', "/users/custom-roles", { nav: false });
    h.manual('editing/deleting a role in use is destructive; QA- role only');
  });

  // covers: PA055.3
  test("[PA055.3] Duplicate name @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA055.3 (Custom roles (O-11))", "Error", []);
    const c = await h.begin(page, info, 'admin', "/users/custom-roles", {  });
    await h.shows(c, [/create role|new role|إنشاء دور/i]);
    
    h.healthy(c);
    h.partial('duplicate-name validation needs submit; entry verified');
  });

  // covers: PA055.4
  test("[PA055.4] Modules missing (billing, reports, shipping, returns, cycle count, settings) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA055.4 (Custom roles (O-11))", "Intentional? (A-06)", ["A-06"]);
    const c = await h.begin(page, info, 'admin', "/users/custom-roles", {  });
    const need = [/billing|الفوترة/i, /reports|التقارير/i, /shipping|الشحن/i, /returns|المرتجعات/i, /cycle count|الجرد/i, /settings|الإعدادات/i];
    await h.find(c.page, /create role|new role|إنشاء دور/i).click();
    await h.shows(c, need, 'permission modules for custom roles (client complaint)');
  });
