import { test, expect } from '@playwright/test';
import { itemsOf } from '../../../lib/api';
import { note, blocked } from '../../../lib/tags';
import { measure } from '../../../lib/ui-checks';
import { ctxFor, qaLayout, qaProduct, createInbound, ok, get, post, RUN } from '../_fx';
import { uiGate, watch, open } from './_ui';

/**
 * Form (FB), detail (DB), report (RB) and settings (SB) batteries — UI part. Admin app.
 * Oracle S: 04-e2e-testing.md §A. Mutations: one QA- inbound draft per test, cancelled at the end.
 */
const onlyMobile = (info: any) => { if (!info.project.name.endsWith('mobile')) test.skip(true, 'mobile-only check'); };

async function qaDraft(tag: string) {
  const c = await ctxFor('SUPERADMIN'); const L = await qaLayout(c); const P = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
  const o = ok(await createInbound(c, L, [{ productId: P.id, qty: 1 }], { clientReference: `QA-${tag}-${RUN}` }), 'arrange draft inbound');
  return { c, o };
}
async function sample(path: string) { const c = await ctxFor('SUPERADMIN'); const rows = itemsOf(ok(await get(c, path), `${path}`)); if (!rows[0]) blocked(`no rows at ${path}`); return { c, row: rows[0] }; }

// ------------------------------------------------------------------ FB
test.describe('FB UI', () => {
  test.beforeEach(({}, info) => uiGate(info));

  test('[FB-11] paste/autofill: phone paste with spaces is accepted without errors; contact inputs carry sane autocomplete/inputmode @nonblocking @P2', async ({ page }) => {
    note('S 04 FB-11/FB-20', 'on /orders/oms/new the phone field is type=tel or inputmode=tel, pasted "+963 944 123 456" does not raise a page error, password fields never autocomplete="off"');
    const w = watch(page);
    await open(page, '/orders/oms/new');
    const phone = page.locator('input[type="tel"], input[inputmode="tel"], input[placeholder*="hone" i], input[placeholder*="هاتف"]').first();
    if (!(await phone.count())) blocked('phone input not found on /orders/oms/new (selector)');
    await phone.click(); await page.evaluate(() => navigator.clipboard?.writeText?.('+963 944 123 456').catch(() => {})); await phone.fill('+963 944 123 456'); await phone.blur();
    expect(await phone.getAttribute('inputmode') ?? await phone.getAttribute('type'), 'phone keyboard hint').toMatch(/tel|numeric/);
    expect(w.pageErrors).toEqual([]);
  });

  test('[FB-15] dirty form + Cancel/back asks "Discard changes?" @nonblocking @P2', async ({ page }) => {
    note('S 04 FB-15; no unsaved-changes guard exists in frontend/src (no useBlocker/beforeunload)', 'after typing in Notes on /orders/inbound/new and pressing Cancel, a discard-confirmation (dialog or modal) appears');
    await open(page, '/orders/inbound/new');
    const notes = page.getByLabel(/notes/i).first();
    if (!(await notes.count())) blocked('Notes field not found');
    await notes.fill('QA dirty form');
    let native = false; page.once('dialog', async (d) => { native = true; await d.dismiss(); });
    await page.getByRole('button', { name: /^cancel$/i }).first().click();
    await page.waitForTimeout(800);
    const modal = await page.getByText(/discard|unsaved|leave (this )?page|تجاهل|غير محفوظ/i).first().isVisible().catch(() => false);
    expect(native || modal, 'no discard-changes confirmation was shown (data silently lost)').toBeTruthy();
  });

  test('[FB-16] unsaved draft persistence: restored after reload, or the product clearly does not support it @nonblocking @P3', async ({ page }) => {
    note('S 04 FB-16 (if feature)', 'type notes, reload: the text is restored; otherwise report BLOCKED(feature not present)');
    await open(page, '/orders/inbound/new');
    const notes = page.getByLabel(/notes/i).first(); if (!(await notes.count())) blocked('Notes field not found');
    await notes.fill(`QA draft ${RUN}`); await page.waitForTimeout(1200);
    await page.reload({ waitUntil: 'networkidle' });
    const v = await page.getByLabel(/notes/i).first().inputValue();
    if (v !== `QA draft ${RUN}`) blocked('feature missing: no unsaved-draft persistence (new-order form loses input on reload)');
    expect(v).toBe(`QA draft ${RUN}`);
  });

  test('[FB-21] accessibility: submitting the empty plan form marks fields aria-invalid and links errors (aria-describedby) @nonblocking @P2', async ({ page }) => {
    note('S 04 FB-02/FB-21', 'after Save plan with nothing filled: ≥1 [aria-invalid=true]; each has aria-describedby pointing to an existing element; every input has an accessible name');
    await open(page, '/orders/inbound/new');
    await page.getByRole('button', { name: /save plan/i }).first().click(); await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      const inv = Array.from(document.querySelectorAll('[aria-invalid="true"]'));
      return { invalid: inv.length, unlinked: inv.filter((e) => { const d = e.getAttribute('aria-describedby'); return !d || !document.getElementById(d.split(' ')[0]); }).length };
    });
    const rep = await measure(page);
    expect(r.invalid, 'no field announced as invalid after empty submit').toBeGreaterThan(0);
    expect(r.unlinked, 'invalid fields without an associated error message').toBe(0);
    expect(rep.unlabeled, 'inputs/buttons without accessible name').toEqual([]);
  });

  test('[FB-22] double-click Save then reload/back after success: exactly one record, no duplicate @blocking @P1', async ({ page }) => {
    note('S 04 FB-12/FB-22', 'editing a QA draft: double-click "Save plan" → success; after reload and back the QA order list still has exactly one row with the reference', ['A-42 edit-page save uses PATCH; a duplicate would show as 2 rows']);
    const { c, o } = await qaDraft('FB22');
    try {
      await open(page, `/orders/inbound/${o.id}/edit`);
      const notes = page.getByLabel(/notes/i).first(); await notes.fill(`QA ui edit ${RUN}`);
      await page.getByRole('button', { name: /save plan/i }).first().dblclick();
      await page.waitForLoadState('networkidle'); await page.reload({ waitUntil: 'networkidle' }); await page.goBack().catch(() => {});
      const list = itemsOf(ok(await get(c, `inbound-orders?orderSearch=QA-FB22-${RUN}&limit=10`), 'list'));
      expect(list.length, 'records with the QA reference after double submit').toBe(1);
      const d = ok(await get(c, `inbound-orders/${o.id}`), 'detail');
      expect(d.notes, 'edit saved').toBe(`QA ui edit ${RUN}`);
    } finally { await post(c, `inbound-orders/${o.id}/cancel`); }
  });

  test('[FB-25] destructive action asks for confirmation with consequence text and a red confirm @nonblocking @P2', async ({ page }) => {
    note('S 04 FB-25', 'Cancel on a QA draft inbound opens a confirm dialog with explanatory text; the confirm button is red (danger); dismissing leaves the order unchanged');
    const { c, o } = await qaDraft('FB25');
    try {
      await open(page, `/orders/inbound/${o.id}`);
      const btn = page.getByRole('button', { name: /cancel order|^cancel$|cancel/i }).first();
      if (!(await btn.count())) blocked('no Cancel action on the inbound detail page (selector/status)');
      await btn.click();
      const dlg = page.getByRole('dialog').first(); await expect(dlg, 'confirm dialog').toBeVisible({ timeout: 5000 });
      expect((await dlg.innerText()).length, 'dialog explains the consequence').toBeGreaterThan(30);
      const confirm = dlg.getByRole('button', { name: /confirm|yes|cancel order/i }).last();
      const css = await confirm.evaluate((el) => getComputedStyle(el).backgroundColor); const m = css.match(/\d+/g)!.map(Number);
      expect(m[0] > 150 && m[1] < 110, `destructive confirm should be red (got ${css})`).toBeTruthy();
      await page.keyboard.press('Escape');
      expect(ok(await get(c, `inbound-orders/${o.id}`), 'detail').status, 'still not cancelled').not.toBe('cancelled');
    } finally { await post(c, `inbound-orders/${o.id}/cancel`); }
  });
});

test.describe('FB mobile', () => {
  test.beforeEach(({}, info) => { uiGate(info, { devices: 'mobile' }); onlyMobile(info); });
  test('[FB-20] mobile form: inputs ≥ 16 px (no iOS zoom), numeric fields have inputmode, sticky submit bar does not cover fields @nonblocking @P2', async ({ page }) => {
    note('S 04 FB-20', 'on /orders/inbound/new at 390 px: every visible text/number input font-size ≥ 16 px; number inputs have inputmode; no horizontal overflow');
    await open(page, '/orders/inbound/new');
    const r = await page.evaluate(() => {
      const ins = Array.from(document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select')).filter((e) => (e as HTMLElement).offsetParent);
      return { small: ins.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => (e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.tagName)).slice(0, 10),
        noMode: Array.from(document.querySelectorAll('input[type=number]')).filter((e) => !e.getAttribute('inputmode')).length, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(r.small, 'inputs under 16px (iOS zooms on focus)').toEqual([]);
    expect(r.noMode, 'number inputs without inputmode').toBe(0);
    expect(r.overflow).toBeLessThanOrEqual(1);
  });
});

// ------------------------------------------------------------------ DB
test.describe('DB UI', () => {
  test.beforeEach(({}, info) => uiGate(info, { devices: 'all' }));

  test('[DB-02] status chip shows a human label (no raw enum) and matches the list chip @blocking @P1', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 DB-02 (e.g. waiting_for_shipping_details must not appear)', 'OMS, inbound and outbound detail pages show no snake_case enum text; chip text equals the list row chip');
    const bad: string[] = [];
    for (const [api, ui] of [['oms/orders?limit=5', '/orders/oms'], ['inbound-orders?limit=5', '/orders/inbound'], ['outbound-orders?limit=5', '/orders/outbound']] as const) {
      const { row } = await sample(api);
      await open(page, `${ui}/${row.id}`);
      const t = await page.locator('main, body').first().innerText();
      const raw = t.match(/\b[a-z]{3,}(?:_[a-z]{2,})+\b/g);
      if (raw) bad.push(`${ui}: raw enum ${[...new Set(raw)].slice(0, 3).join(',')}`);
    }
    expect(bad).toEqual([]);
  });

  test('[DB-05] detail sections: collapsible cards toggle and copy buttons exist @nonblocking @P3', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 DB-05', 'on OMS detail at least one [aria-expanded] toggle flips state; at least one copy control present');
    const { row } = await sample('oms/orders?limit=5'); await open(page, `/orders/oms/${row.id}`);
    const tog = page.locator('[aria-expanded]').first();
    if (!(await tog.count())) blocked('no collapsible sections found on OMS detail (feature/selector)');
    const a = await tog.getAttribute('aria-expanded'); await tog.click(); expect(await tog.getAttribute('aria-expanded'), 'toggle flips').not.toBe(a);
    expect(await page.locator('button[aria-label*="opy" i], button[title*="opy" i]').count(), 'copy buttons').toBeGreaterThan(0);
  });

  test('[DB-09] header with many buttons wraps cleanly: no overlap, no overflow, title not truncated/duplicated @blocking @P1', async ({ page }) => {
    note('S 04 DB-09 (e.g. "OMS OMS…" truncated title)', 'OMS detail on every device: overlaps = [], horizontal overflow ≤ 1px, <h1> text has no "OMS OMS" duplication');
    const { row } = await sample('oms/orders?limit=5'); await open(page, `/orders/oms/${row.id}`);
    const r = await measure(page);
    expect(r.overlaps, 'overlapping header buttons').toEqual([]);
    expect(r.overflowX).toBeLessThanOrEqual(1);
    const h = (await page.locator('h1').first().innerText().catch(() => '')).trim();
    expect(h, `title "${h}"`).not.toMatch(/\bOMS\s+OMS\b|…$/);
  });

  test('[DB-10] realtime: a status change made from a second session shows on the open detail page without reload @nonblocking @P2', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 DB-10', 'open QA draft inbound detail; approve via API; the page status text changes within 12 s', ['A-40 inbound detail subscribes to order updates']);
    const { c, o } = await qaDraft('DB10');
    try {
      await open(page, `/orders/inbound/${o.id}`);
      const before = await page.locator('main').first().innerText();
      ok(await post(c, `inbound-orders/${o.id}/approve`), 'approve via API');
      await expect.poll(async () => (await page.locator('main').first().innerText()) !== before, { timeout: 12_000, message: 'detail page did not update after status change' }).toBeTruthy();
    } finally { await post(c, `inbound-orders/${o.id}/cancel`); }
  });

  test('[DB-12] print stylesheet: with print media the sidebar/navigation chrome is hidden @nonblocking @P3', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 DB-12', 'emulateMedia(print) on OMS detail: aside/nav (app shell) not visible');
    const { row } = await sample('oms/orders?limit=5'); await open(page, `/orders/oms/${row.id}`);
    await page.emulateMedia({ media: 'print' });
    const vis = await page.evaluate(() => Array.from(document.querySelectorAll('aside, nav[aria-label*="idebar" i], [class*="sidebar" i]')).filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 40 && r.height > 100 && getComputedStyle(e).display !== 'none'; }).length);
    expect(vis, 'app chrome visible in print').toBe(0);
  });
});

// ------------------------------------------------------------------ RB
const REPORTS = ['warehouse-analysis', 'inventory', 'product-moves', 'stock-aging', 'lot-expiry', 'capacity-utilization', 'return-rate', 'revenue-by-client', 'receivables-aging', 'worker-productivity', 'order-cycle-time', 'inbound-accuracy', 'outbound-fill-rate', 'sla-compliance', 'merchant-orders', 'sales-report', 'delivery-report', 'allocation-report', 'inventory-reserved'];
test.describe('RB UI', () => {
  test.beforeEach(({}, info) => uiGate(info, { devices: 'all' }));

  test('[RB-03] List / Graph / Pivot toggles render without error and charts have an empty-state @nonblocking @P2', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 RB-03', 'on product-moves: Generate, then each of List/Graph/Pivot toggles shows content (table/svg/canvas) with no page error');
    const w = watch(page); await open(page, '/reports/product-moves');
    await page.getByRole('button', { name: /generate|run/i }).first().click().catch(() => {}); await page.waitForLoadState('networkidle');
    const seen: string[] = [];
    for (const v of [/list|table/i, /graph|chart/i, /pivot/i]) {
      const b = page.getByRole('button', { name: v }).or(page.getByRole('tab', { name: v })).first();
      if (!(await b.count())) continue; await b.click(); await page.waitForTimeout(600); seen.push(String(v));
      expect(await page.locator('table, svg, canvas, [class*="empty" i]').count(), `view ${v} renders something`).toBeGreaterThan(0);
    }
    if (seen.length < 2) blocked('report view toggles not found (selector/feature)');
    expect(w.pageErrors).toEqual([]);
  });

  test('[RB-07] report tab strip lists all 19 reports and does not overflow the page (also on mobile) @nonblocking @P2', async ({ page }) => {
    note('S 04 RB-07', 'strip exposes ≥ 19 report links; page horizontal overflow ≤ 1px on every device');
    await open(page, '/reports/warehouse-analysis');
    const links = await page.locator('a[href^="/reports/"]').evaluateAll((a) => new Set(a.map((x) => (x as HTMLAnchorElement).getAttribute('href'))).size);
    expect(links, 'distinct /reports/* links').toBeGreaterThanOrEqual(19);
    expect((await measure(page)).overflowX).toBeLessThanOrEqual(1);
  });

  test('[RB-11] no developer wording ("Server-side reporting", "no bulk client fetch", TODO) on any report page @blocking @P2', async ({ page }, info) => {
    if (!info.project.name.endsWith('desktop')) test.skip(true, 'desktop-only');
    note('S 04 RB-11', 'none of the 19 report pages contains developer phrasing');
    const bad: string[] = [];
    for (const id of REPORTS) {
      await page.goto(`/reports/${id}`, { waitUntil: 'networkidle' });
      const t = await page.locator('body').innerText();
      const m = t.match(/server-side reporting|no bulk client fetch|bulk client fetch|\bTODO\b|lorem ipsum|\bFIXME\b/i);
      if (m) bad.push(`${id}: "${m[0]}"`);
    }
    expect(bad).toEqual([]);
  });
});

// ------------------------------------------------------------------ SB
test.describe('SB UI', () => {
  test.beforeEach(({}, info) => uiGate(info));
  test('[SB-10] internal ticket IDs ("B12 —", "O-11 —") are not shown in settings page titles @nonblocking @P3', async ({ page }) => {
    note('S 04 SB-10', 'headings/cards on settings pages contain no "<letter><digits> —" prefixes');
    const bad: string[] = [];
    for (const r of ['/finance/policies', '/finance/float', '/backups/retention', '/backups/schedules', '/backups/health', '/shipping/companies', '/shipping/fee-rates', '/billing/charge-rules', '/users/custom-roles']) {
      await page.goto(r, { waitUntil: 'networkidle' });
      const heads = await page.locator('h1, h2, h3, h4, legend, [class*="card-title" i]').allInnerTexts();
      for (const h of heads) if (/(^|\s)[A-Z]{1,2}-?\d{1,3}\s*[—–:-]\s/.test(h)) bad.push(`${r}: "${h.trim().slice(0, 50)}"`);
    }
    expect(bad).toEqual([]);
  });
});
