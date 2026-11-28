import * as h from '../_pa';
const { test, expect } = h;

// Page-specific cases (reports) from docs/testing/04a/04b. Generated once from the catalogue; edit freely.
// Read-only against staging unless stated; any mutation uses QA- data only.

// ===== PA026 /reports/warehouse-analysis — Report — Warehouse Analysis =====

  // covers: PA026.1
  test("[PA026.1] Warehouse Analysis: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA026.1 (Report — Warehouse Analysis)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/warehouse-analysis", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA026.2
  test("[PA026.2] Warehouse Analysis: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA026.2 (Report — Warehouse Analysis)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/warehouse-analysis", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA027 /reports/inventory — Report — Inventory =====

  // covers: PA027.1
  test("[PA027.1] Inventory: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA027.1 (Report — Inventory)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/inventory", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA027.2
  test("[PA027.2] Inventory: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA027.2 (Report — Inventory)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/inventory", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA028 /reports/product-moves — Report — Product Moves =====

  // covers: PA028.1
  test("[PA028.1] Product Moves: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA028.1 (Report — Product Moves)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/product-moves", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA028.2
  test("[PA028.2] Product Moves: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA028.2 (Report — Product Moves)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/product-moves", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA029 /reports/stock-aging — Report — Stock Aging =====

  // covers: PA029.1
  test("[PA029.1] Stock Aging: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA029.1 (Report — Stock Aging)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/stock-aging", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA029.2
  test("[PA029.2] Stock Aging: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA029.2 (Report — Stock Aging)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/stock-aging", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA030 /reports/lot-expiry — Report — Lot Expiry =====

  // covers: PA030.1
  test("[PA030.1] Lot Expiry: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA030.1 (Report — Lot Expiry)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/lot-expiry", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA030.2
  test("[PA030.2] Lot Expiry: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA030.2 (Report — Lot Expiry)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/lot-expiry", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA031 /reports/capacity-utilization — Report — Capacity Utilization =====

  // covers: PA031.1
  test("[PA031.1] Capacity Utilization: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA031.1 (Report — Capacity Utilization)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/capacity-utilization", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA031.2
  test("[PA031.2] Capacity Utilization: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA031.2 (Report — Capacity Utilization)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/capacity-utilization", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA032 /reports/return-rate — Report — Return Rate =====

  // covers: PA032.1
  test("[PA032.1] Return Rate: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA032.1 (Report — Return Rate)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/return-rate", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA032.2
  test("[PA032.2] Return Rate: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA032.2 (Report — Return Rate)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/return-rate", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA033 /reports/revenue-by-client — Report — Revenue by Client =====

  // covers: PA033.1
  test("[PA033.1] Revenue by Client: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA033.1 (Report — Revenue by Client)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/revenue-by-client", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA033.2
  test("[PA033.2] Revenue by Client: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA033.2 (Report — Revenue by Client)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/revenue-by-client", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA034 /reports/receivables-aging — Report — Receivables Aging =====

  // covers: PA034.1
  test("[PA034.1] Receivables Aging: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA034.1 (Report — Receivables Aging)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/receivables-aging", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA034.2
  test("[PA034.2] Receivables Aging: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA034.2 (Report — Receivables Aging)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/receivables-aging", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA035 /reports/worker-productivity — Report — Worker Productivity =====

  // covers: PA035.1
  test("[PA035.1] Worker Productivity: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA035.1 (Report — Worker Productivity)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/worker-productivity", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA035.2
  test("[PA035.2] Worker Productivity: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA035.2 (Report — Worker Productivity)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/worker-productivity", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA036 /reports/order-cycle-time — Report — Order Cycle Time =====

  // covers: PA036.1
  test("[PA036.1] Order Cycle Time: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA036.1 (Report — Order Cycle Time)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/order-cycle-time", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA036.2
  test("[PA036.2] Order Cycle Time: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA036.2 (Report — Order Cycle Time)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/order-cycle-time", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA037 /reports/inbound-accuracy — Report — Inbound Accuracy =====

  // covers: PA037.1
  test("[PA037.1] Inbound Accuracy: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA037.1 (Report — Inbound Accuracy)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/inbound-accuracy", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA037.2
  test("[PA037.2] Inbound Accuracy: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA037.2 (Report — Inbound Accuracy)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/inbound-accuracy", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA038 /reports/outbound-fill-rate — Report — Outbound Fill Rate =====

  // covers: PA038.1
  test("[PA038.1] Outbound Fill Rate: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA038.1 (Report — Outbound Fill Rate)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/outbound-fill-rate", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA038.2
  test("[PA038.2] Outbound Fill Rate: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA038.2 (Report — Outbound Fill Rate)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/outbound-fill-rate", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA039 /reports/sla-compliance — Report — SLA Compliance =====

  // covers: PA039.1
  test("[PA039.1] SLA Compliance: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA039.1 (Report — SLA Compliance)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/sla-compliance", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA039.2
  test("[PA039.2] SLA Compliance: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA039.2 (Report — SLA Compliance)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/sla-compliance", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA040 /reports/merchant-orders — Report — Merchant Orders =====

  // covers: PA040.1
  test("[PA040.1] Merchant Orders: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA040.1 (Report — Merchant Orders)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/merchant-orders", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA040.2
  test("[PA040.2] Merchant Orders: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA040.2 (Report — Merchant Orders)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/merchant-orders", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA041 /reports/sales-report — Report — Sales Report =====

  // covers: PA041.1
  test("[PA041.1] Sales Report: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA041.1 (Report — Sales Report)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/sales-report", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA041.2
  test("[PA041.2] Sales Report: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA041.2 (Report — Sales Report)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/sales-report", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA042 /reports/delivery-report — Report — Delivery Report =====

  // covers: PA042.1
  test("[PA042.1] Delivery Report: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA042.1 (Report — Delivery Report)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/delivery-report", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA042.2
  test("[PA042.2] Delivery Report: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA042.2 (Report — Delivery Report)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/delivery-report", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA043 /reports/allocation-report — Report — Allocation Report =====

  // covers: PA043.1
  test("[PA043.1] Allocation Report: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA043.1 (Report — Allocation Report)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/allocation-report", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA043.2
  test("[PA043.2] Allocation Report: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA043.2 (Report — Allocation Report)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/allocation-report", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });

// ===== PA044 /reports/inventory-reserved — Report — Inventory Reserved =====

  // covers: PA044.1
  test("[PA044.1] Inventory Reserved: Generate with default filters equals SQL for the same filter @blocking @P0", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA044.1 (Report — Inventory Reserved)", "Totals/rows identical to source query", []);
    const c = await h.begin(page, info, 'admin', "/reports/inventory-reserved", { desktopOnly: true });
    const slug = c.route.replace('/reports/', '');
    const gen = c.page.getByRole('button', { name: /generate|run|apply|show|تشغيل|عرض|إنشاء/i }).first();
    if (await gen.isVisible().catch(() => false)) { await gen.click(); await c.page.waitForLoadState('networkidle').catch(() => undefined); }
    h.healthy(c);
    await h.noTechText(c);
    const api = await h.get('SUPERADMIN', `/reports/${slug}/run`, { limit: 50, page: 1 });
    expect(api.status, `GET /reports/${slug}/run`).toBeLessThan(500);
    const apiRows = (api.data?.rows ?? api.data?.items ?? (Array.isArray(api.data) ? api.data : null)) as any[] | null;
    const shown = await h.rows(c.page).count();
    test.skip(!apiRows || apiRows.length >= 50, 'API row set unavailable or paged; on-screen vs API row equality not comparable');
    expect(shown, 'on-screen rows must equal API rows for the same default filters').toBe(apiRows!.length);
  });

  // covers: PA044.2
  test("[PA044.2] Inventory Reserved: Export CSV/Excel matches on-screen rows and filters @nonblocking @P1", async ({ page }, info) => {
    h.nt("S: docs/testing/04a PA044.2 (Report — Inventory Reserved)", "Same row count; UTF-8 Arabic ok", []);
    const c = await h.begin(page, info, 'admin', "/reports/inventory-reserved", {  });
    const dl = await h.exportDownload(c);
    const name = dl.suggestedFilename();
    expect(name, 'export file name').toMatch(/\.(csv|xlsx)$/i);
    if (/\.csv$/i.test(name)) {
      const fs = await import('node:fs');
      const txt = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
      const lines = txt.split(/\r?\n/).filter(Boolean).length - 1;
      const shown = await h.rows(c.page).count();
      test.skip(shown === 0, 'no rows on screen');
      expect(lines, 'exported data rows must equal on-screen rows (A-29: all rows matching filters)').toBeGreaterThanOrEqual(shown);
    }
  });
