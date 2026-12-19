import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (oms) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA012 /orders/oms — OMS orders =====

  // covers: PA012.1
  test("[PA012.1] Each status card filters correctly and totals = 4,320 @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.1 (OMS orders)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", { desktopOnly: true });
    await h.chipTotal(c, 'SUPERADMIN', '/oms/orders');
  });

  // covers: PA012.2
  test("[PA012.2] Card label \"Field Delivery\" is \"Failed Delivery\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.2 (OMS orders)", "Correct wording (V-011)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    await h.absent(c, /Field Delivery/i, 'status card label must be "Failed Delivery", not "Field Delivery" (typo)');
    await h.shows(c, [/failed delivery|فشل التوصيل/i]);
  });

  // covers: PA012.3
  test("[PA012.3] Scan QR accumulates many orders then bulk-transitions @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.3 (OMS orders)", "Only valid transitions applied; invalid listed", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", { nav: false });
    h.manual('QR scanning accumulation + bulk transition mutates real orders (needs camera/hardware wedge)');
  });

  // covers: PA012.4
  test("[PA012.4] Group-by city/client/product/carrier/status (page-scoped) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.4 (OMS orders)", "Groups correct; documented limitation", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    await h.shows(c, [/group by|تجميع/i]);
    h.partial('group-by results per field need data-dependent assertions');
  });

  // covers: PA012.5
  test("[PA012.5] Copy buttons: address, name, phone, order number @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.5 (OMS orders)", "Each copies exactly that value (client B19)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    await h.shows(c, [/copy|نسخ/i]);
  });

  // covers: PA012.6
  test("[PA012.6] Contents column shows items @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.6 (OMS orders)", "Product × qty", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    await h.shows(c, [/contents|المحتوى|items/i]);
    const cells = await c.page.locator('tbody td').filter({ hasText: /^\s*[—-]\s*$/ }).count();
    expect(cells, 'Contents column must show items, not dashes').toBeLessThan(5);
  });

  // covers: PA012.7
  test("[PA012.7] Import messy file (phones, Arabic letters, dates) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.7 (OMS orders)", "Tolerant parsing; row errors listed (B16/B22)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", { nav: false });
    h.manual('messy-file import creates orders; needs prepared QA import file with Sena sandbox rules');
  });

  // covers: PA012.8
  test("[PA012.8] Export CSV/Excel with analytics block @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.8 (OMS orders)", "Branded Excel (owner #19)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    await h.exportControl(c);
    const e = await h.get('SUPERADMIN', '/oms/orders/export/columns');
    expect(e.status).toBeLessThan(400);
    h.partial('analytics block in export needs file parse');
  });

  // covers: PA012.9
  test("[PA012.9] Row actions per status (confirm, approve, ship, cancel, edit) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA012.9 (OMS orders)", "Matrix in `05`", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms", {  });
    const first = h.rows(c.page).first();
    test.skip(!(await first.isVisible().catch(() => false)), 'no rows');
    const acts = await first.getByRole('button').count();
    expect(acts, 'row must expose actions').toBeGreaterThan(0);
    h.partial('per-status action matrix needs one order per status');
  });

// ===== PA013 /orders/oms/new — New OMS order (admin) =====

  // covers: PA013.1
  test("[PA013.1] Client select starts empty and does not auto-reset to \"Acme Import\" on mobile (B18) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.1 (New OMS order (admin))", "Stays on chosen client", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", { only: 'mobile' });
    const sel = c.page.locator('select, [role="combobox"]').first();
    await expect(sel).toBeVisible();
    const v = await sel.evaluate((e) => (e as HTMLSelectElement).value ?? e.textContent);
    expect(String(v ?? ''), 'client select must start empty, not default to Acme (B18)').not.toMatch(/acme/i);
    await c.page.waitForTimeout(1500);
    await h.absent(c, /Acme Import/i, 'client auto-reset to "Acme Import" (B18)');
  });

  // covers: PA013.2
  test("[PA013.2] Governorate → city → town dependent dropdowns; unknown neighbourhood typed by hand @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.2 (New OMS order (admin))", "Tolerant matching \"Did you mean\" (B11)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", {  });
    await h.shows(c, [/governorate|المحافظة/i, /city|المدينة/i]);
    h.partial('dependent dropdown behaviour needs selecting values');
  });

  // covers: PA013.3
  test("[PA013.3] Raqqa/Deir ez-Zor/Hasakah/Suwayda orders @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.3 (New OMS order (admin))", "Accepted; routed to non-Babel carriers or Manual (B10)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", { desktopOnly: true });
    const g = await h.get('SUPERADMIN', '/shipping/fee-rates/locations');
    expect(g.status).toBeLessThan(400);
    const txt = JSON.stringify(g.data ?? {});
    for (const gov of ['الرقة', 'دير الزور', 'الحسكة', 'السويداء']) expect(txt, `governorate ${gov} must be available (B10)`).toContain(gov);
  });

  // covers: PA013.4
  test("[PA013.4] Phone +963 / 09 / 00963 / Arabic digits @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.4 (New OMS order (admin))", "Normalised", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", {  });
    const ph = c.page.locator('input[type="tel"], input[placeholder*="phone" i], input[name*="phone" i]').first();
    await expect(ph).toBeVisible();
    for (const v of ['+963 944 123 456', '0944123456', '00963944123456', '٠٩٤٤١٢٣٤٥٦']) {
      await ph.fill(v); await ph.blur();
      expect(await c.page.locator('[aria-invalid="true"]').count(), `phone ${v} must be accepted/normalised`).toBe(0);
    }
  });

  // covers: PA013.5
  test("[PA013.5] COD amount vs prepaid @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.5 (New OMS order (admin))", "COD field only when COD", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", {  });
    await h.shows(c, [/cod|cash on delivery|الدفع عند/i]);
    await h.usdOnly(c);
    h.partial('COD vs prepaid totals need form fill');
  });

  // covers: PA013.6
  test("[PA013.6] Map pin @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.6 (New OMS order (admin))", "Lat/long saved; tile seams not visible (V-012)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", {  });
    await h.shows(c, [/map|pin|الخريطة/i]);
    h.partial('pin placement writes coordinates; control presence verified');
  });

  // covers: PA013.7
  test("[PA013.7] Shipping fee group coverage missing for destination @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.7 (New OMS order (admin))", "Warning before confirm (owner #24)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", { nav: false });
    h.manual('needs destination without fee group coverage + submit; fee lookup covered by UT-FEE-*');
  });

  // covers: PA013.8
  test("[PA013.8] Double asterisk in \"Street / Detailed Address **\" @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA013.8 (New OMS order (admin))", "Single required marker (V-012)", []);
    const c = await h.begin(page, info, 'admin', "/orders/oms/new", {  });
    await h.absent(c, /\*\*/, 'label shows a doubled asterisk "**" (required marker duplicated)');
  });

// ===== PA014 /oms/dashboard — OMS dashboard =====

  // covers: PA014.1
  test("[PA014.1] Totals equal `/orders/oms` counts for the same range @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA014.1 (OMS dashboard)", "Equal", []);
    const c = await h.begin(page, info, 'admin', "/oms/dashboard", { desktopOnly: true });
    const d = await h.get('SUPERADMIN', '/oms/dashboard/order-summary');
    expect(d.status).toBeLessThan(300);
    const l = await h.listOf('SUPERADMIN', '/oms/orders', { limit: 1, page: 1 });
    const t = (await h.bodyText(c.page)).replace(/,/g, '');
    expect(t, 'dashboard total orders must equal /orders/oms total').toMatch(new RegExp(`\\b${l.total}\\b`));
  });

  // covers: PA014.2
  test("[PA014.2] Live activity updates via websocket @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA014.2 (OMS dashboard)", "New event appears < 3 s", []);
    const c = await h.begin(page, info, 'admin', "/oms/dashboard", { nav: false });
    h.manual('websocket live activity needs a second session creating events');
  });

  // covers: PA014.3
  test("[PA014.3] Recent order link opens detail @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA014.3 (OMS dashboard)", "Correct id", []);
    const c = await h.begin(page, info, 'admin', "/oms/dashboard", {  });
    const link = c.page.locator('a[href*="/orders/oms/"]').first();
    test.skip(!(await link.isVisible().catch(() => false)), 'no recent order links');
    await link.click();
    await expect(c.page).toHaveURL(/orders\/oms\//);
  });

// ===== PA015 /oms/batches — OMS batches =====

  // covers: PA015.1
  test("[PA015.1] Create batch from OMS list selection; batch appears here @blocking @P0", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA015.1 (OMS batches)", "Batch number BATCH-nnnn", []);
    const c = await h.begin(page, info, 'admin', "/oms/batches", { nav: false });
    h.manual('creating a batch consumes real OMS orders; needs QA- OMS orders (Sena sandbox)');
  });

  // covers: PA015.2
  test("[PA015.2] Issues chip = batches with ≥1 failing order @nonblocking @P1", async ({ page }, info) => {
    test.skip(true, 'Owner 2026-12-19: the batch pages were removed; batches live in /orders/oms');
    h.nt("S: docs/testing/04a PA015.2 (OMS batches)", "Definition documented (A-11)", []);
    const c = await h.begin(page, info, 'admin', "/oms/batches", {  });
    const b = await h.listOf('SUPERADMIN', '/oms/batches', { limit: 50, page: 1 });
    test.skip(b.items.length === 0, 'no batches');
    await h.shows(c, [/issues|مشاكل/i]);
    h.partial('Issues definition (A-11) needs per-batch order failures; chip presence verified');
  });

// ===== PA016 /oms/cod — OMS COD =====

  // covers: PA016.1
  test("[PA016.1] Status chips show counts, not \"—\" @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA016.1 (OMS COD)", "Counts equal list (V-013)", []);
    const c = await h.begin(page, info, 'admin', "/oms/cod", {  });
    const t = await h.bodyText(c.page);
    const chips = await c.page.locator('button, [role="tab"]').filter({ hasText: /available|paid|pending|collected|متاح|مدفوع/i }).allInnerTexts();
    test.skip(chips.length === 0, 'no status chips');
    expect(chips.filter((x) => /[—–-]\s*$/.test(x.trim())), 'status chips must show counts, not "—"').toEqual([]);
  });

  // covers: PA016.2
  test("[PA016.2] Mark Available/Paid out for selection @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA016.2 (OMS COD)", "Only valid transitions; finance rows created", []);
    const c = await h.begin(page, info, 'admin', "/oms/cod", { nav: false });
    h.manual('mark Available/Paid out mutates COD records (real money state); Sena-only per owner rule');
  });

  // covers: PA016.3
  test("[PA016.3] Export PDF @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA016.3 (OMS COD)", "Opens/downloads PDF with filtered rows", []);
    const c = await h.begin(page, info, 'admin', "/oms/cod", {  });
    await h.exportControl(c, /pdf/i);
  });

  // covers: PA016.4
  test("[PA016.4] COD amount currency @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA016.4 (OMS COD)", "Per policy (A-03)", []);
    const c = await h.begin(page, info, 'admin', "/oms/cod", {  });
    await h.usdOnly(c);
  });

// ===== PA017 /oms/returns — OMS returns =====

  // covers: PA017.1
  test("[PA017.1] Create return for delivered order (qty ≤ delivered) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA017.1 (OMS returns)", "OR-… created", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns", { nav: false });
    h.manual('create return for a delivered order mutates data; needs QA- delivered order');
  });

  // covers: PA017.2
  test("[PA017.2] Express return @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA017.2 (OMS returns)", "Skips plan stages per rule (A-12)", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns", { nav: false });
    h.featureMissing('express return rule undecided (A-12): skip plan/approve, receive+putaway directly — verify existence/behaviour after owner answer');
  });

  // covers: PA017.3
  test("[PA017.3] Rollback / Confirm per row @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA017.3 (OMS returns)", "State machine respected", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns", {  });
    await h.shows(c, [/rollback|confirm|تأكيد/i]);
    
    h.healthy(c);
    h.partial('rollback/confirm change return state on real records; control presence only');
  });

  // covers: PA017.4
  test("[PA017.4] Chips show counts @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA017.4 (OMS returns)", "See V-013", []);
    const c = await h.begin(page, info, 'admin', "/oms/returns", {  });
    const chips = await c.page.locator('button, [role="tab"]').filter({ hasText: /pending|approved|received|rejected|all|الكل/i }).allInnerTexts();
    test.skip(chips.length === 0, 'no chips');
    expect(chips.filter((x) => /[—–-]\s*$/.test(x.trim())), 'chips must show counts').toEqual([]);
  });
