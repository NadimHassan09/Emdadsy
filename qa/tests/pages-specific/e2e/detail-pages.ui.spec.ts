import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (detail-pages) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA076 /products/:sku — Product detail =====

  // covers: PA076.1
  test("[PA076.1] Edit/archive from detail @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA076.1 (Product detail)", "Controls exist for allowed roles (V-032)", []);
    const c = await h.begin(page, info, 'admin', "/products/:sku", {  });
    await h.shows(c, [/edit|تعديل/i, /archive|أرشفة/i]);
    
    h.healthy(c);
    h.partial('edit/archive writes a product; controls verified');
  });

  // covers: PA076.2
  test("[PA076.2] Dimensions missing → warns that storage fee cannot be computed @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA076.2 (Product detail)", "Visible hint (A-10)", ["A-10"]);
    const c = await h.begin(page, info, 'admin', "/products/:sku", {  });
    const t = await h.bodyText(c.page);
    if (/dimensions?.*(—|not set|missing|غير)/i.test(t) || !/\d+\s*[x×]\s*\d+/.test(t)) await h.shows(c, [/storage fee.*(cannot|can.?t|missing)|dimensions.*(missing|required)|الأبعاد/i], 'warning that storage fee cannot be computed (A-10)');
    else h.partial('this SKU has dimensions; missing-dimension warning needs a product without them');
  });

  // covers: PA076.3
  test("[PA076.3] Unknown SKU @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA076.3 (Product detail)", "404 page", []);
    const c = await h.begin(page, info, 'admin', "/products/:sku", { nav: false });
    await c.page.goto('/products/QA-NO-SUCH-SKU-000');
    await c.page.waitForLoadState('networkidle');
    await h.noTechText(c);
    await expect(c.page.getByText(/not found|لم يتم|غير موجود|404/i).first(), 'unknown SKU must show a not-found state').toBeVisible();
  });

// ===== PA077 /orders/inbound/:id — Inbound order detail =====

  // covers: PA077.1
  test("[PA077.1] Receive/putaway/complete actions per status (draft…completed) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA077.1 (Inbound order detail)", "Matrix in 05", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/:id", {  });
    await h.shows(c, [/receive|putaway|complete|استلام/i]);
    
    h.healthy(c);
    h.partial('status-dependent actions across draft…completed need one order per status');
  });

  // covers: PA077.2
  test("[PA077.2] Link to OMS order that consumed this inbound (B3 traceability) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA077.2 (Inbound order detail)", "Reverse link present (A-15)", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/:id", { desktopOnly: true });
    const l = await h.listOf('SUPERADMIN', '/inbound-orders', { limit: 20, page: 1 });
    test.skip(!l.items.length, 'no inbound orders');
    await h.shows(c, [/oms|traceab|consumed|المرتبط/i], 'reverse link inbound → OMS orders that consumed it (A-15 / B3)');
  });

  // covers: PA077.3
  test("[PA077.3] GRN PDF EN/AR open @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA077.3 (Inbound order detail)", "Numbers = lines", []);
    const c = await h.begin(page, info, 'admin', "/orders/inbound/:id", {  });
    await h.shows(c, [/grn/i]);
    
    h.healthy(c);
    h.partial('GRN PDF EN/AR open (document generation)');
  });

// ===== PA078 /orders/outbound/:id — Outbound order detail =====

  // covers: PA078.1
  test("[PA078.1] Complete stages: approve → allocate → pick → pack → ship (admin execution) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA078.1 (Outbound order detail)", "Stock ledger −qty once", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/:id", { nav: false });
    h.manual('full approve→allocate→pick→pack→ship drives stock + carrier; run via E2E-OUT-* with QA- order');
  });

  // covers: PA078.2
  test("[PA078.2] Mark Shipping Details complete only after carrier shipment @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA078.2 (Outbound order detail)", "Button logic", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/:id", { nav: false });
    h.manual('needs an order awaiting carrier shipment (Sena sandbox)');
  });

  // covers: PA078.3
  test("[PA078.3] Shipping company code shown as name @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA078.3 (Outbound order detail)", "Human name (V-033)", []);
    const c = await h.begin(page, info, 'admin', "/orders/outbound/:id", {  });
    await h.absent(c, /\b(sila|babel)_[a-z]+\b|[a-z]+_[a-z_]+/, 'shipping company code (snake_case) shown instead of its name');
  });

// ===== PA079 /orders/oms/:id — OMS order detail =====

  // covers: PA079.1
  test("[PA079.1] Edit shipping fee (client-facing) writes through to invoice/finance @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.1 (OMS order detail)", "Updated everywhere", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", { nav: false });
    h.manual('editing client-facing shipping fee writes through to invoice/finance (money mutation)');
  });

  // covers: PA079.2
  test("[PA079.2] Carrier cost correction (adjust-carrier-cost, internal) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.2 (OMS order detail)", "Audit event; invoice margin updates", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", { nav: false });
    h.manual('internal carrier-cost correction is a finance mutation');
  });

  // covers: PA079.3
  test("[PA079.3] Cancel Shipment vs Cancel order semantics @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.3 (OMS order detail)", "Distinct, confirmed", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", {  });
    await h.shows(c, [/cancel shipment|cancel order|إلغاء/i, ]);
    
    h.healthy(c);
    h.partial('Cancel Shipment vs Cancel order semantic requires executing both; both controls checked');
  });

  // covers: PA079.4
  test("[PA079.4] Inbound traceability links to INB orders @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.4 (OMS order detail)", "Correct", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", {  });
    await h.shows(c, [/inbound|traceab|INB-/i], 'OMS detail lists source inbound orders (A-15)');
  });

  // covers: PA079.5
  test("[PA079.5] Title \"OMS OMS-…\" and raw \"waiting_for_shipping_details\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.5 (OMS order detail)", "Fixed (V-034)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", {  });
    await h.absent(c, /\bOMS\s+OMS-/i, 'title duplicates "OMS OMS-…"');
    await h.absent(c, /\b[a-z]+_[a-z]+(_[a-z]+)+\b/, 'raw snake_case status such as waiting_for_shipping_details shown');
  });

  // covers: PA079.6
  test("[PA079.6] Super-admin edit after delivery shows local-only warning @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA079.6 (OMS order detail)", "EN+AR warning (B9/B14)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id", { nav: false });
    h.manual('super-admin edit after delivery needs a delivered order and an edit (mutation)');
  });

// ===== PA080 /orders/oms/:id/waybill — OMS waybill (print) =====

  // covers: PA080.1
  test("[PA080.1] Print to PDF at 10×15 cm @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA080.1 (OMS waybill (print))", "One page, QR scannable", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id/waybill", {  });
    await h.shows(c, [/print|طباعة|pdf/i]);
    const m = await c.page.evaluate(() => Array.from(document.styleSheets).some((s) => { try { return Array.from(s.cssRules).some((r) => /@page/.test(r.cssText) && /100mm|10cm/.test(r.cssText)); } catch { return false; } }));
    expect(m, '@page size 10x15 cm (100x150mm) expected for waybill print').toBeTruthy();
  });

  // covers: PA080.2
  test("[PA080.2] English toggle @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA080.2 (OMS waybill (print))", "Label switches language", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id/waybill", {  });
    await h.shows(c, [/english|EN|الإنجليزية/i]);
    
    h.healthy(c);
    h.partial('language toggle content needs text diff between languages');
  });

  // covers: PA080.3
  test("[PA080.3] Batch waybills PDF/Excel from batch page @nonblocking @P1", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA080.3 (OMS waybill (print))", "All orders included", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id/waybill", { nav: false });
    h.partial('batch waybill PDF/Excel is generated from the batch page');
    await h.shows(c, [/waybill|بوليصة/i]);
  });

  // covers: PA080.4
  test("[PA080.4] Sender block source @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA080.4 (OMS waybill (print))", "Warehouse pickup address (A-16)", ["A-16"]);
    const c = await h.begin(page, info, 'admin', "/orders/oms/:id/waybill", {  });
    const t = await h.bodyText(c.page);
    expect(t, 'sender block must show EMDAD warehouse pickup contact, not the client company or "Test" (A-16)').not.toMatch(/sender[^\n]*\n?\s*Test\b/i);
  });

// ===== PA081 /oms/batches/:id — OMS batch detail =====

  // covers: PA081.1
  test("[PA081.1] Bulk actions apply to selection or all eligible; counts in button label correct @blocking @P0", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA081.1 (OMS batch detail)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/oms/batches/:id", {  });
    await h.shows(c, [/selected|all eligible|المحدد/i]);
    
    h.healthy(c);
    h.partial('bulk actions change batch state (carrier calls); label counts verified only');
  });

  // covers: PA081.2
  test("[PA081.2] Cost block: USD inside, SYP only for carrier; exchange-rate unit @nonblocking @P1", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA081.2 (OMS batch detail); USD-only money (A-03)", "Consistent with settings (A-03)", []);
    const c = await h.begin(page, info, 'admin', "/oms/batches/:id", {  });
    await h.usdOnly(c);
    h.partial('SYP only for carrier + FX unit text (A-03): app-wide USD check only');
  });

  // covers: PA081.3
  test("[PA081.3] Picking list vs Packing list PDFs @nonblocking @P1", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA081.3 (OMS batch detail)", "Separate, per order (B17)", []);
    const c = await h.begin(page, info, 'admin', "/oms/batches/:id", {  });
    await h.shows(c, [/picking list|قائمة الالتقاط/i, /packing list|قائمة التعبئة/i]);
  });

  // covers: PA081.4
  test("[PA081.4] Issues counter definition @nonblocking @P1", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA081.4 (OMS batch detail)", "Documented", ["A-11"]);
    const c = await h.begin(page, info, 'admin', "/oms/batches/:id", {  });
    await h.shows(c, [/issues|مشاكل/i]);
    h.partial('Issues definition A-11 (failed/blocked step) undecided');
  });

// ===== PA082 /oms/returns/:id — OMS return detail =====

  // covers: PA082.1
  test("[PA082.1] Approve → receive → putaway stages separately; stock restock to planned location @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA082.1 (OMS return detail)", "Received/Put away numbers filled (V-034)", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns/:id", { nav: false });
    h.manual('approve→receive→putaway stage progression mutates stock');
  });

  // covers: PA082.2
  test("[PA082.2] Rollback buttons @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA082.2 (OMS return detail)", "State returns, finance reversed", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns/:id", {  });
    await h.shows(c, [/rollback|تراجع/i]);
    
    h.healthy(c);
    h.partial('rollback changes return state; control presence only');
  });

// ===== PA083 /clients/:id — Client detail =====

  // covers: PA083.1
  test("[PA083.1] Edit company data from here or list @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA083.1 (Client detail)", "Reachable", []);
    const c = await h.begin(page, info, 'admin', "/clients/:id", {  });
    await h.shows(c, [/edit|تعديل/i]);
    
    h.healthy(c);
    h.partial('editing company data mutates tenant record');
  });

  // covers: PA083.2
  test("[PA083.2] Billing text \"monthly · 30 days\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA083.2 (Client detail)", "Matches on-demand model (V-035)", []);
    const c = await h.begin(page, info, 'admin', "/clients/:id", {  });
    await h.absent(c, /monthly\s*[·.]\s*30\s*days/i, 'legacy "monthly · 30 days" billing text must be removed');
  });

// ===== PA084 /billing/invoices/:id — Invoice detail =====

  // covers: PA084.1
  test("[PA084.1] Draft: all editable cells auto-save on blur; finalise locks @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA084.1 (Invoice detail)", "Spec acceptance 2,3,6", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/:id", { nav: false });
    h.manual('auto-save on blur edits invoice cells; finalise locks (QA- invoice only)');
  });

  // covers: PA084.2
  test("[PA084.2] Edit invoice on finalised: logged in audit @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA084.2 (Invoice detail)", "Spec 7", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/:id", { nav: false });
    h.manual('editing a finalised invoice must be audited; needs mutation on QA- invoice');
  });

  // covers: PA084.3
  test("[PA084.3] Cancelled invoice still offers Edit invoice @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA084.3 (Invoice detail)", "Rule decided (A-17)", ["A-17"]);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/:id", {  });
    const t = await h.bodyText(c.page);
    test.skip(!/cancelled|ملغي/i.test(t), 'opened invoice is not cancelled; run again on a cancelled invoice (INV-…26)');
    await expect(c.page.getByRole('button', { name: /edit invoice|تعديل الفاتورة/i }), 'cancelled invoice must not offer Edit (A-17)').toHaveCount(0);
  });

  // covers: PA084.4
  test("[PA084.4] Client view of same invoice hides carrier cost and margin @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA084.4 (Invoice detail)", "Spec 8", []);
    const c = await h.begin(page, info, 'admin', "/billing/invoices/:id", { desktopOnly: true });
    const t = await h.tokenFor('CLIENTADMIN');
    test.skip(!t, 'client creds missing');
    const l = await h.listOf('CLIENTADMIN', '/client/billing/invoices', { limit: 1, page: 1 });
    test.skip(!l.items.length, 'client has no invoices');
    const d = await h.get('CLIENTADMIN', `/client/billing/invoices/${l.items[0].id}`);
    expect(JSON.stringify(d.data), 'client invoice payload must hide carrier cost/margin').not.toMatch(/carrier_?cost|carrierCost|margin|profit/i);
  });

// ===== PA085 /inventory/adjustments/:id — Adjustment detail =====

  // covers: PA085.1
  test("[PA085.1] Approve/reject pending adjustment @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA085.1 (Adjustment detail)", "Ledger on approve", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments/:id", { nav: false });
    h.manual('approve/reject changes stock ledger; QA- adjustment only');
  });

  // covers: PA085.2
  test("[PA085.2] Lot shown as code not UUID @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA085.2 (Adjustment detail)", "V-035", []);
    const c = await h.begin(page, info, 'admin', "/inventory/adjustments/:id", {  });
    await h.noTechText(c);
  });

// ===== PA086 /tasks/:id — Task detail =====

  // covers: PA086.1
  test("[PA086.1] Task detail shows task type, order, lines, location, status, timestamps @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA086.1 (Task detail)", "Content present — currently page is blank apart from assignment (S2 candidate V-036)", []);
    const c = await h.begin(page, info, 'admin', "/tasks/:id", {  });
    await h.shows(c, [/type|النوع/i, /status|الحالة/i, /location|الموقع/i]);
    await h.noTechText(c);
  });

  // covers: PA086.2
  test("[PA086.2] Assign worker then Start; worker sees task in /tasks/:id/execute @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA086.2 (Task detail)", "State machine", []);
    const c = await h.begin(page, info, 'admin', "/tasks/:id", { nav: false });
    h.manual('assign + start + worker execution view needs a worker user and open task');
  });

// ===== PA087 /locations/:warehouseId — Warehouse locations (hierarchy) =====

  // covers: PA087.1
  test("[PA087.1] Create aisle → rack → shelf → bin; types Storage/Packing/Receiving dock/Shipping dock @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA087.1 (Warehouse locations (hierarchy))", "Path & barcode generated", []);
    const c = await h.begin(page, info, 'admin', "/locations/:warehouseId", { nav: false });
    h.manual('creating aisle→rack→shelf→bin writes locations (QA- codes in a QA- warehouse)');
  });

  // covers: PA087.2
  test("[PA087.2] Deactivate location with stock @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA087.2 (Warehouse locations (hierarchy))", "Blocked", []);
    const c = await h.begin(page, info, 'admin', "/locations/:warehouseId", { nav: false });
    h.manual('deactivating a location with stock is destructive; needs QA- setup');
  });

  // covers: PA087.3
  test("[PA087.3] Header \"10 location(s)\" vs table \"8 locations\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA087.3 (Warehouse locations (hierarchy))", "Counts consistent (V-037)", []);
    const c = await h.begin(page, info, 'admin', "/locations/:warehouseId", {  });
    const t = await h.bodyText(c.page);
    const head = t.match(/(\d+)\s*location\(s\)/i), tbl = t.match(/(\d+)\s*locations?\b/i);
    test.skip(!head || !tbl, 'both counters not present');
    expect(num(head![1]), 'header count vs table count').toBe(num(tbl![1]));
    function num(s: string) { return Number(s); }
  });

  // covers: PA087.4
  test("[PA087.4] Capacity column \"—\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA087.4 (Warehouse locations (hierarchy))", "Editable or hidden", []);
    const c = await h.begin(page, info, 'admin', "/locations/:warehouseId", {  });
    const caps = await c.page.locator('tbody td').filter({ hasText: /^\s*—\s*$/ }).count();
    expect(caps, 'Capacity column should not be all "—" placeholders').toBeLessThan(await h.rows(c.page).count() || 1);
  });

// ===== PA088 /users/warehouse_users/:id — User detail (negative: client user id on warehouse path) =====

  // covers: PA088.1
  test("[PA088.1] Client user id opened under warehouse path @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA088.1 (User detail (negative: client user id on warehouse path))", "Generic error without exposing name/email (V-038)", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users/:id", { nav: false });
    const cu = await h.listOf('SUPERADMIN', '/users', { limit: 50, page: 1 });
    const client = cu.items.find((u: any) => /client/i.test(String(u.role ?? u.userType ?? '')));
    test.skip(!client, 'no client-type user found');
    await c.page.goto(`/users/warehouse_users/${client.id}`, { waitUntil: 'networkidle' });
    await h.noTechText(c);
    await expect(c.page.getByText(/not found|غير موجود|not a warehouse|client user/i).first(), 'client user opened under warehouse path must not render as a warehouse user').toBeVisible();
  });

  // covers: PA088.2
  test("[PA088.2] Valid warehouse user id @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA088.2 (User detail (negative: client user id on warehouse path))", "Detail with role, status, worker profile, activity; edit/deactivate", []);
    const c = await h.begin(page, info, 'admin', "/users/warehouse_users/:id", {  });
    await h.noTechText(c);
    await h.shows(c, [/role|الدور/i, /email|البريد/i]);
    h.healthy(c);
  });
