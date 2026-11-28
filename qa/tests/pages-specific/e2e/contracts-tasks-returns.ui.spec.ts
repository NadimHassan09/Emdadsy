import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (contracts-tasks-returns) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA018 /contracts/grn — Goods receipt notes =====

  // covers: PA018.1
  test("[PA018.1] Create PDF for completed inbound; open EN + AR @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA018.1 (Goods receipt notes)", "Both render, numbers match order", []);
    const c = await h.begin(page, info, 'admin', "/contracts/grn", {  });
    await h.shows(c, [/grn/i]);
    
    h.healthy(c);
    h.partial('PDF generation for completed inbound writes a document; list verified');
  });

  // covers: PA018.2
  test("[PA018.2] Status Partial/Pending/Not generated meaning @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA018.2 (Goods receipt notes)", "Documented (A-13)", ["A-13"]);
    const c = await h.begin(page, info, 'admin', "/contracts/grn", {  });
    const t = await h.bodyText(c.page);
    const labels = t.match(/Partial|Pending|Not generated/g) ?? [];
    test.skip(labels.length === 0, 'no status labels visible');
    await expect(c.page.locator('[title], [aria-describedby]').first(), 'status labels need an explanation (A-13)').toBeVisible();
    h.partial('meaning text of Partial/Pending/Not generated undecided (A-13)');
  });

// ===== PA019 /contracts/dn — Delivery notes =====

  // covers: PA019.1
  test("[PA019.1] Create/open DN PDFs EN+AR @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA019.1 (Delivery notes)", "Match shipped quantities", []);
    const c = await h.begin(page, info, 'admin', "/contracts/dn", {  });
    await h.shows(c, [/dn|delivery note|إشعار/i]);
    
    h.healthy(c);
    h.partial('DN PDF EN/AR generation per order; list verified');
  });

// ===== PA020 /contracts/final-contract — Final contracts =====

  // covers: PA020.1
  test("[PA020.1] Create final contract for client; edit; PDF EN+AR @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA020.1 (Final contracts)", "Issue date and client company shown", []);
    const c = await h.begin(page, info, 'admin', "/contracts/final-contract", {  });
    await h.shows(c, [/final contract|contract|عقد/i]);
    
    h.healthy(c);
    h.partial('create/edit/PDF writes contracts; list verified');
  });

  // covers: PA020.2
  test("[PA020.2] Duplicate/overlap @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA020.2 (Final contracts)", "Rule (A-14)", ["A-14"]);
    const c = await h.begin(page, info, 'admin', "/contracts/final-contract", { nav: false });
    h.manual('overlap rule undecided (A-14); needs two contracts for same client (QA-)');
  });

// ===== PA021 /tasks — Warehouse tasks =====

  // covers: PA021.1
  test("[PA021.1] Tasks created after Execute-by-Workers approval @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA021.1 (Warehouse tasks)", "Pick/Pack/Receive/Putaway rows", []);
    const c = await h.begin(page, info, 'admin', "/tasks", { nav: false });
    h.manual('tasks appear only after an Execute-by-Workers order is approved (mutation + approvals)');
  });

  // covers: PA021.2
  test("[PA021.2] Assigned worker / start / end / duration columns @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA021.2 (Warehouse tasks)", "Duration = end − start", []);
    const c = await h.begin(page, info, 'admin', "/tasks", {  });
    await h.shows(c, [/assigned|worker|عامل/i, /start|بدء/i, /duration|المدة/i]);
  });

// ===== PA022 /cycle-count — Cycle count =====

  // covers: PA022.1
  test("[PA022.1] Create session, assign, count, approve variance @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA022.1 (Cycle count)", "Ledger adjustments only on approval", []);
    const c = await h.begin(page, info, 'admin', "/cycle-count", { nav: false });
    h.manual('cycle count session lifecycle mutates stock variances; run only on QA- products');
  });

// ===== PA023 /cycle-count/my-tasks — My cycle counts =====

  // covers: PA023.1
  test("[PA023.1] Admin without worker profile sees instruction text @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA023.1 (My cycle counts)", "No developer wording (\"/auth/me includes workerId\") (V-015)", []);
    const c = await h.begin(page, info, 'admin', "/cycle-count/my-tasks", {  });
    await h.shows(c, [/worker profile|my tasks|مهامي/i]);
    h.partial('instruction text for admin without worker profile; text presence verified');
  });

  // covers: PA023.2
  test("[PA023.2] Worker sees own tasks only @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA023.2 (My cycle counts)", "Tenant/user scope", []);
    const c = await h.begin(page, info, 'admin', "/cycle-count/my-tasks", { desktopOnly: true });
    const r = await h.get('OPERATOR', '/cycle-count/execution/tasks');
    expect(r.status).toBeLessThan(300);
    const items = (r.data?.items ?? r.data) as any[];
    test.skip(!Array.isArray(items) || items.length === 0, 'operator has no tasks');
    const me = await h.get('OPERATOR', '/auth/me');
    const mine = me.data?.worker?.id ?? me.data?.workerId ?? me.data?.id;
    expect(items.every((t) => !t.workerId || t.workerId === mine || t.assignedToUserId === me.data?.id), 'worker must see own tasks only').toBeTruthy();
  });

// ===== PA024 /returns — WMS returns =====

  // covers: PA024.1
  test("[PA024.1] Banner \"Select a tenant company…\" yet no selector → how does a super admin pick the tenant? @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA024.1 (WMS returns)", "Selector present or list loads all (defect candidate V-016)", []);
    const c = await h.begin(page, info, 'admin', "/returns", {  });
    const t = await h.bodyText(c.page);
    if (/select a tenant company/i.test(t)) await expect(c.page.getByRole('combobox').first(), 'banner says select tenant but no selector exists (observed defect)').toBeVisible();
    else h.partial('banner not shown');
  });

  // covers: PA024.2
  test("[PA024.2] Create return from outbound @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA024.2 (WMS returns)", "Return lines ≤ shipped qty", []);
    const c = await h.begin(page, info, 'admin', "/returns", { nav: false });
    h.manual('create return from an outbound order mutates data; needs QA- shipped order');
  });

// ===== PA025 /internal — Internal transfer =====

  // covers: PA025.1
  test("[PA025.1] Transfer qty between two locations @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA025.1 (Internal transfer)", "Two ledger rows (out/in) same ref", []);
    const c = await h.begin(page, info, 'admin', "/internal", { nav: false });
    h.manual('internal transfer moves stock; needs two QA- locations');
  });

  // covers: PA025.2
  test("[PA025.2] Same source/destination @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA025.2 (Internal transfer)", "Rejected", []);
    const c = await h.begin(page, info, 'admin', "/internal", {  });
    await h.shows(c, [/from|source|من/i, /to|destination|إلى/i]);
    h.partial('same-source/destination rejection needs form fill + submit');
  });

  // covers: PA025.3
  test("[PA025.3] FROM→TO shows location codes @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA025.3 (Internal transfer)", "Not \"— → —\" (V-017)", []);
    const c = await h.begin(page, info, 'admin', "/internal", {  });
    await h.noTechText(c);
    await h.absent(c, /FROM\s*→\s*TO\s*$/m, 'FROM→TO must show location codes');
  });
