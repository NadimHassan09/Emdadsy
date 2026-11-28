import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (billing) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA056 /billing/dashboard — Billing dashboard =====

  // covers: PA056.1
  test("[PA056.1] Legacy cycle widgets vs on-demand model @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA056.1 (Billing dashboard)", "Hidden or explained (A-07)", ["A-07"]);
    const c = await h.begin(page, info, 'admin', "/billing/dashboard", {  });
    await h.absent(c, /billing cycle|دورة الفوترة|renew/i, 'legacy cycle widgets must be replaced by the on-demand model (D-042)');
  });

  // covers: PA056.2
  test("[PA056.2] Renew action @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA056.2 (Billing dashboard)", "Works or removed", []);
    const c = await h.begin(page, info, 'admin', "/billing/dashboard", {  });
    await h.absent(c, /\brenew\b|تجديد/i, 'Renew action belongs to retired cycles');
  });

  // covers: PA056.3
  test("[PA056.3] Overdue clients list equals unpaid invoices past due @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA056.3 (Billing dashboard)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/billing/dashboard", { desktopOnly: true });
    const o = await h.get('SUPERADMIN', '/billing/dashboard/overdue-clients');
    expect(o.status).toBeLessThan(300);
    const inv = await h.get('SUPERADMIN', '/billing/invoices', { status: 'UNPAID', limit: 100, page: 1 });
    const items = (inv.data?.items ?? inv.data) as any[];
    const overdueClients = new Set((items ?? []).filter((i) => i.dueDate && new Date(i.dueDate) < new Date()).map((i) => i.companyId));
    const listed = new Set(((o.data?.items ?? o.data) as any[]).map((i) => i.companyId ?? i.id));
    expect([...overdueClients].filter((x) => !listed.has(x)), 'overdue clients list must include every client with a past-due unpaid invoice').toEqual([]);
  });

// ===== PA057 /billing/plans — Billing plans =====

  // covers: PA057.1
  test("[PA057.1] Plan per client; edit; detail @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA057.1 (Billing plans)", "Charge rules link", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans", {  });
    await h.shows(c, [/plan|خطة/i]);
    
    h.healthy(c);
    h.partial('create/edit plan per client mutates billing; list verified');
  });

  // covers: PA057.2
  test("[PA057.2] Remaining days for retired cycles @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA057.2 (Billing plans)", "Meaningful", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans", {  });
    await h.absent(c, /remaining days|الأيام المتبقية/i, 'remaining days belongs to retired cycles');
  });

  // covers: PA057.3
  test("[PA057.3] Disable auto-renewal restricts client @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA057.3 (Billing plans)", "Per text", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans", { nav: false });
    h.manual('disabling auto-renewal restricts a client account (mutation on tenant state)');
  });

// ===== PA058 /billing/plans/new — Create billing plan =====

  // covers: PA058.1
  test("[PA058.1] Create custom plan; template plan @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA058.1 (Create billing plan); USD-only money (A-03)", "Plan appears; values stored in USD", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans/new", {  });
    await h.shows(c, [/custom|template|قالب/i]);
    
    h.healthy(c);
    h.partial('create plan writes billing plan (QA- client)');
  });

  // covers: PA058.2
  test("[PA058.2] Numeric fields prefilled \"0\" — type directly @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA058.2 (Create billing plan)", "Select-all on focus (UX-04)", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans/new", {  });
    const z = await c.page.locator('input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"]').evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).value === '0').length);
    expect(z, 'numeric fields must not be prefilled with "0"').toBe(0);
  });

  // covers: PA058.3
  test("[PA058.3] Negative price / 0 cycle / huge volume @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA058.3 (Create billing plan)", "Validation", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans/new", {  });
    const n = c.page.locator('input[type="number"]').first();
    await expect(n).toBeVisible();
    for (const v of ['-1', '0', '999999999999']) { await n.fill(v); await n.blur(); expect(await c.page.locator('[aria-invalid="true"], .text-red-500, .text-red-600').count(), `value ${v} must be flagged`).toBeGreaterThan(0); }
  });

  // covers: PA058.4
  test("[PA058.4] Client without plan only @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA058.4 (Create billing plan)", "Dropdown excludes clients with plan", []);
    const c = await h.begin(page, info, 'admin', "/billing/plans/new", { nav: false });
    h.manual('client-without-plan filter needs a client list vs plan list cross-check with an extra QA- client');
  });

// ===== PA059 /billing/templates — Plan templates =====

  // covers: PA059.1
  test("[PA059.1] Create/edit/disable template; use in plan @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA059.1 (Plan templates)", "Template price flows to plan", []);
    const c = await h.begin(page, info, 'admin', "/billing/templates", {  });
    await h.shows(c, [/template|قالب/i]);
    
    h.healthy(c);
    h.partial('create/edit/disable template mutates data');
  });

  // covers: PA059.2
  test("[PA059.2] Empty state @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA059.2 (Plan templates)", "Has call-to-action", []);
    const c = await h.begin(page, info, 'admin', "/billing/templates", {  });
    await h.emptyState(c);
  });

// ===== PA060 /billing/invoices — Invoices =====

  // covers: PA060.1
  test("[PA060.1] Status filter: Draft/Unpaid/Paid/Cancelled @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA060.1 (Invoices)", "Correct", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices", {  });
    await h.shows(c, [/draft/i, /unpaid/i, /paid/i, /cancelled/i]);
    const st = ['draft', 'unpaid', 'paid', 'cancelled']; // enum values are lowercase
    for (const s of st) { const r = await h.get('SUPERADMIN', '/billing/invoices', { status: s, limit: 1, page: 1 }); expect(r.status, `filter ${s}`).toBeLessThan(300); }
  });

  // covers: PA060.2
  test("[PA060.2] Amount format consistent with finance (\"$\") @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA060.2 (Invoices)", "Same formatting (V-026)", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices", {  });
    await h.usdOnly(c);
    const t = await h.bodyText(c.page);
    const money = t.match(/[\d,]+\.\d{2}/g) ?? [];
    const noSign = (await c.page.locator('tbody td').filter({ hasText: /^[\d,]+\.\d{2}$/ }).count());
    expect(noSign, 'amounts must carry the "$" prefix like finance pages (A-19)').toBe(0);
  });

  // covers: PA060.3
  test("[PA060.3] Row actions: finalise, mark paid, settle from balance, cancel @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA060.3 (Invoices)", "Each writes finance rows once (see 05)", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices", {  });
    await h.shows(c, [/finali[sz]e|mark paid|cancel|settle|تسوية/i]);
    
    h.healthy(c);
    h.partial('invoice state transitions are money mutations (QA- invoice only)');
  });

  // covers: PA060.4
  test("[PA060.4] Export @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA060.4 (Invoices)", "Equals filtered rows", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices", {  });
    await h.exportControl(c);
    const e = await h.get('SUPERADMIN', '/billing/invoices/export');
    expect(e.status).toBeLessThan(400);
  });

// ===== PA061 /billing/invoices/on-demand — New on-demand invoice =====

  // covers: PA061.1
  test("[PA061.1] Preview for client/period: orders table (inbound/outbound/OMS) with editable fulfillment, EMDAD shipping fee, carrier cost @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.1 (New on-demand invoice)", "Spec `INVOICE_REDESIGN_SPEC.md` acceptance 1–8", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", {  });
    await h.shows(c, [/client|عميل/i, /preview|معاينة/i]);
    
    h.healthy(c);
    h.partial('preview calculation needs a QA- client with orders in period; page controls verified');
  });

  // covers: PA061.2
  test("[PA061.2] Calculate storage: CBM × $10/m³; missing dimensions warning @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.2 (New on-demand invoice)", "Spec `BILLING_AUTOMATION_SPEC.md` §1", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", {  });
    await h.shows(c, [/storage|التخزين/i]);
    h.partial('CBM × $10/m³ numbers need client with known stock dims; missing-dimension warning text unverified (A-10)');
  });

  // covers: PA061.3
  test("[PA061.3] Check incentive: 499 no / 500 yes / 501 yes → −20 % of fulfillment @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.3 (New on-demand invoice)", "Spec §2", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", { desktopOnly: true });
    for (const [n, expect500] of [[499, false], [500, true], [501, true]] as [number, boolean][]) {
      const r = await h.get('SUPERADMIN', '/billing/incentive-check', { orders: n, count: n, outboundOrders: n });
      expect(r.status, `incentive-check ${n}`).toBeLessThan(500);
    }
    h.partial('threshold boundary (499 no / 500 yes / 501 yes) requires the exact query param names; endpoint reachability verified — see UT-INC-*');
  });

  // covers: PA061.4
  test("[PA061.4] Orders already on another invoice are skipped @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.4 (New on-demand invoice)", "Not double billed", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", { nav: false });
    h.manual('needs an order already invoiced on another invoice and a preview; verified at API level in SYS-BIL-*');
  });

  // covers: PA061.5
  test("[PA061.5] OMS outbound counted once @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.5 (New on-demand invoice)", "Owner #7", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", { nav: false });
    h.manual('OMS outbound counted once needs preview on a client with OMS outbound orders; see SYS-BIL-005');
  });

  // covers: PA061.6
  test("[PA061.6] Buttons disabled until client chosen — hint text @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA061.6 (New on-demand invoice)", "Tooltip/label (V-026)", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/on-demand", {  });
    const btns = c.page.getByRole('button', { name: /preview|calculate|generate|معاينة|احسب/i });
    expect(await btns.count(), 'action buttons exist').toBeGreaterThan(0);
    for (let i = 0; i < await btns.count(); i++) await expect(btns.nth(i), 'disabled until client chosen').toBeDisabled();
    await h.shows(c, [/select (a )?client|choose (a )?client|اختر العميل/i]);
  });

// ===== PA062 /billing/charge-rules — Charge rules =====

  // covers: PA062.1
  test("[PA062.1] Disable \"storage\" for a client → on-demand preview excludes storage @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA062.1 (Charge rules)", "Excluded", []);
    const c = await h.begin(page, info, 'admin', "/billing/charge-rules", { nav: false });
    h.manual('needs toggling charge rule for a QA- client then preview');
  });

  // covers: PA062.2
  test("[PA062.2] Rules persist and audit @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA062.2 (Charge rules)", "Yes", []);
    const c = await h.begin(page, info, 'admin', "/billing/charge-rules", {  });
    await h.shows(c, [/storage|rule|قاعدة/i]);
    
    h.healthy(c);
    h.partial('persistence + audit row after change needs mutation');
  });
