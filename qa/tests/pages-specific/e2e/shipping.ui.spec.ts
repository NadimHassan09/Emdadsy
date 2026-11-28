import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (shipping) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA074 /shipping/companies — Shipping companies & exchange rates =====

  // covers: PA074.1
  test("[PA074.1] Manual rate save → active rate/cache changes; invalid (0, negative, text) @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.1 (Shipping companies & exchange rates)", "Rejected", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", { nav: false });
    h.manual('saving a manual FX/rate changes active rate + cache for all carriers (shared staging state)');
  });

  // covers: PA074.2
  test("[PA074.2] Custom API: http rejected, https test OK @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.2 (Shipping companies & exchange rates)", "As documented (I-12)", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", {  });
    const u = c.page.locator('input[placeholder*="http" i], input[name*="url" i]').first();
    test.skip(!(await u.isVisible().catch(() => false)), 'custom API URL field not visible');
    await u.fill('http://insecure.example.test'); await u.blur();
    expect(await c.page.locator('[aria-invalid="true"], .text-red-500, .text-red-600').count(), 'http:// must be rejected').toBeGreaterThan(0);
  });

  // covers: PA074.3
  test("[PA074.3] Pickup address save → used on waybills/carrier create @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.3 (Shipping companies & exchange rates)", "Reflected", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", {  });
    await h.shows(c, [/pickup address|عنوان الاستلام/i]);
    const o = await h.get('SUPERADMIN', '/shipping/origin-address');
    expect(o.status).toBeLessThan(300);
    h.partial('propagation to waybills needs a saved change');
  });

  // covers: PA074.4
  test("[PA074.4] Test connection per carrier (read-only) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.4 (Shipping companies & exchange rates)", "Pass/fail message; no data created", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", {  });
    await h.shows(c, [/test connection|اختبار الاتصال/i]);
    
    h.healthy(c);
    h.partial('test-connection per carrier is read-only but contacts live carriers; control presence only (no live carrier call without per-shipment approval)');
  });

  // covers: PA074.5
  test("[PA074.5] Register webhook (Sila) idempotent @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.5 (Shipping companies & exchange rates)", "Registered id shown", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", { nav: false });
    h.manual('registering a Sila webhook is an external write; idempotency checked on owner-approved Sena sandbox only');
  });

  // covers: PA074.6
  test("[PA074.6] Secrets never displayed (masked) @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.6 (Shipping companies & exchange rates)", "Masked after save", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", {  });
    const html = await c.page.content();
    expect(html.match(/(api[_-]?key|secret|token|password)["']?\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}["']/i) ?? [], 'secrets must never be rendered').toEqual([]);
    const vals = await c.page.locator('input[type="text"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).filter((v) => /^[A-Za-z0-9_\-]{24,}$/.test(v)));
    expect(vals, 'unmasked secret-looking values in inputs').toEqual([]);
  });

  // covers: PA074.7
  test("[PA074.7] Page has no H1 title; breadcrumb label wrong @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.7 (Shipping companies & exchange rates)", "Title present (V-031)", []);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", {  });
    await expect(c.page.locator('h1').first(), 'page must have an H1 title (V-obs)').toBeVisible();
    const crumb = (await c.page.locator('nav[aria-label*="bread" i], [class*="breadcrumb"]').first().innerText().catch(() => '')) || '';
    expect(crumb, 'breadcrumb label must match the page').toMatch(/shipping|الشحن/i);
  });

  // covers: PA074.8
  test("[PA074.8] Manual rate 120 vs active 130.01 @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA074.8 (Shipping companies & exchange rates)", "UI states which one is used (A-08)", ["A-08"]);
    const c = await h.begin(page, info, 'admin', "/shipping/companies", { desktopOnly: true });
    const fx = await h.get('SUPERADMIN', '/shipping/fx');
    expect(fx.status).toBeLessThan(300);
    const j = JSON.stringify(fx.data);
    const manual = j.match(/manual[^0-9]{0,30}([0-9.]+)/i), active = j.match(/active[^0-9]{0,30}([0-9.]+)/i);
    test.skip(!manual || !active, 'fx payload has no manual/active pair');
    expect(Number(manual![1]), 'manual rate vs active rate must be coherent (120 vs 130.01 observed)').toBe(Number(active![1]));
  });

// ===== PA075 /shipping/fee-rates — Shipping fee rates =====

  // covers: PA075.1
  test("[PA075.1] Create group (governorates/cities), weight policy; most specific location wins @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA075.1 (Shipping fee rates)", "Test price tool returns correct group", []);
    const c = await h.begin(page, info, 'admin', "/shipping/fee-rates", { nav: false });
    h.manual('creating a fee group changes shipping prices for all clients; QA- group name with owner-approved scope');
  });

  // covers: PA075.2
  test("[PA075.2] Empty groups (no destinations) active @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA075.2 (Shipping fee rates)", "Warning or block (A-09)", []);
    const c = await h.begin(page, info, 'admin', "/shipping/fee-rates", {  });
    const rows0 = h.rows(c.page);
    test.skip((await rows0.count()) === 0, 'no groups');
    const txt = await rows0.allInnerTexts();
    const empties = txt.filter((t) => /active/i.test(t) && /(0\s*(destinations|locations|مواقع)|—\s*$)/i.test(t));
    expect(empties, 'groups with no destinations must be flagged, not Active (A-09)').toEqual([]);
  });

  // covers: PA075.3
  test("[PA075.3] Uncovered governorates warning @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA075.3 (Shipping fee rates)", "Listed before confirm", ["A-09"]);
    const c = await h.begin(page, info, 'admin', "/shipping/fee-rates", {  });
    await h.shows(c, [/uncovered|not covered|غير مغطاة|missing coverage/i]);
  });

  // covers: PA075.4
  test("[PA075.4] Icon-only action buttons have tooltips @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA075.4 (Shipping fee rates)", "Yes (a11y)", []);
    const c = await h.begin(page, info, 'admin', "/shipping/fee-rates", {  });
    const icons = await c.page.locator('button:not(:has-text(" "))').evaluateAll((els) => els.filter((e) => !(e.textContent || '').trim()).filter((e) => !e.getAttribute('title') && !e.getAttribute('aria-label')).length);
    expect(icons, 'icon-only buttons without tooltip/aria-label').toBe(0);
  });
