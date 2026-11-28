import { test, expect } from '@playwright/test';
import { note, blocked } from '../../../lib/tags';
import { creds } from '../../../lib/env';
import { ctxFor, qaLayout, qaProduct, createInbound, ok, post, RUN } from '../_fx';
import { uiGate, watch, open, LISTS, quickSearch, resetButton } from './_ui';

/**
 * List-page battery (LB-*) — UI part. Runs on admin-desktop (identical flow on other devices; layout/RTL checks are in the page batteries).
 * Oracle S: 04-e2e-testing.md §A LB table; owner rules (colour semantics, search cleared after pick).
 */
test.beforeEach(({}, info) => uiGate(info));

test('[LB-02] empty search result shows an empty-state message, keeps the table header and offers a reset @blocking @P2', async ({ page }) => {
  note('S 04 LB-02', 'search "zzzzzzzz" → empty-state text, table header still rendered, reset control available');
  const w = watch(page);
  await open(page, '/orders/oms');
  await quickSearch(page).fill('zzzzzzzz');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/no .*(match|found|data|results)/i).first(), 'empty-state message').toBeVisible({ timeout: 10_000 });
  expect(await page.locator('thead th').count(), 'table header kept').toBeGreaterThan(0);
  await expect(resetButton(page), 'a way to reset').toBeVisible();
  expect(w.api5xx).toEqual([]);
});

test('[LB-04] sortable column headers: asc → desc → none with an indicator @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-04; C components/DataTable.tsx renders plain <th> (no onClick / aria-sort)', 'at least one header per main list is a sortable control with aria-sort', ['A-38 owner expects sortable headers on list pages']);
  const sortable: Record<string, number> = {};
  for (const r of LISTS) { await open(page, r); sortable[r] = await page.locator('thead th[aria-sort], thead th button, thead th [role="button"], thead th a').count(); }
  const none = Object.entries(sortable).filter(([, n]) => n === 0).map(([r]) => r);
  if (none.length === LISTS.length) blocked('feature missing: list tables have no sortable headers (DataTable has no sort support)');
  expect(none, 'lists without sortable headers').toEqual([]);
  await open(page, '/products');
  const th = page.locator('thead th button, thead th [role="button"], thead th[aria-sort]').first();
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) { seen.push((await page.locator('thead th[aria-sort]').first().getAttribute('aria-sort').catch(() => null)) ?? 'none'); await th.click(); await page.waitForLoadState('networkidle'); }
  expect(new Set(seen).size, `aria-sort cycle ${seen.join('>')}`).toBeGreaterThan(1);
});

test('[LB-06] searchable dropdown: after picking an option the typed search text is cleared; selection shown; reopen works @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-06 (owner-reported UX defect)', 'type "a" in the Client filter, pick option, reopen: the search box is empty (not "a"), selected value is displayed');
  await open(page, '/orders/oms');
  const adv = page.getByRole('button', { name: /advanced filtering/i }).first();
  if (await adv.count()) await adv.click();
  const box = page.locator('input[placeholder*="client" i]').first();
  if (!(await box.count())) blocked('Client searchable filter not found on /orders/oms (selector)');
  await box.click(); await box.fill('a');
  const opt = page.locator('[role="option"], [role="listbox"] li, ul li[role], [data-combobox-option]').first();
  if (!(await opt.count())) blocked('no option rendered for client filter (no clients or selector)');
  const label = (await opt.innerText()).trim();
  await opt.click();
  await box.click();
  const v = await box.inputValue();
  expect(v, 'search text must be cleared after selection (not the typed "a")').not.toBe('a');
  await expect(page.getByText(label).first(), 'selected value displayed').toBeVisible();
});

test('[LB-10] bulk selection: header checkbox selects all rows, count badge shows, selection handled on page change @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-10', 'header checkbox → every row checkbox ticked and a count > 0 shown; unticking clears; no console errors');
  const w = watch(page);
  await open(page, '/orders/oms');
  const head = page.locator('thead input[type="checkbox"]').first();
  if (!(await head.count())) blocked('no selection checkbox column on /orders/oms (no rows or feature)');
  const rows = page.locator('tbody tr input[type="checkbox"]');
  if (!(await rows.count())) blocked('no rows to select');
  await head.check();
  const n = await rows.count();
  expect(await page.locator('tbody tr input[type="checkbox"]:checked').count(), 'all rows ticked').toBe(n);
  await expect(page.getByText(new RegExp(`\\b${n}\\b.*(selected|محدد)|(selected|محدد).*\\b${n}\\b`, 'i')).first(), 'selected-count badge').toBeVisible();
  await head.uncheck();
  expect(await page.locator('tbody tr input[type="checkbox"]:checked').count(), 'cleared').toBe(0);
  expect(w.pageErrors).toEqual([]);
});

test('[LB-13] copy buttons copy the exact value and show a toast @nonblocking @P2', async ({ page, context }) => {
  note('S 04 LB-13', 'a copy button on OMS detail puts non-empty text in the clipboard and a toast/feedback appears');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/orders/oms');
  const first = page.locator('tbody tr').first();
  if (!(await first.count())) blocked('no OMS orders to open');
  await first.click(); await page.waitForLoadState('networkidle');
  const copy = page.locator('button[aria-label*="opy" i], button[title*="opy" i], [aria-label*="نسخ"]').first();
  if (!(await copy.count())) blocked('no copy button found on OMS detail (selector or feature)');
  await copy.click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip.trim().length, 'clipboard content').toBeGreaterThan(0);
  await expect(page.getByText(/copied|تم النسخ/i).first(), 'toast').toBeVisible({ timeout: 4000 });
});

test('[LB-14] colour semantics: red is only for delete/cancel — filter Reset buttons must not be red @nonblocking @P2', async ({ page }) => {
  note('S owner rule (04 LB-14); C components/FilterActions.tsx uses variant="danger" for Reset', 'Reset/Apply filter buttons: Reset neutral (grey/white), Apply green; no red Reset on any main list');
  const red: string[] = [];
  for (const r of LISTS) {
    await open(page, r);
    const adv = page.getByRole('button', { name: /advanced filtering/i }).first(); if (await adv.count()) await adv.click().catch(() => {});
    const b = resetButton(page); if (!(await b.count())) continue;
    const css = await b.evaluate((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.color, s.borderColor].join('|'); });
    const isRed = css.split('|').some((c) => { const m = c.match(/\d+/g)?.map(Number); return m ? m[0] > 170 && m[1] < 90 && m[2] < 90 : false; });
    if (isRed) red.push(`${r}: ${css}`);
  }
  expect(red, 'red Reset buttons').toEqual([]);
});

test('[LB-15] consistency: same control → same wording across list pages (Reset label, Apply label) @nonblocking @P3', async ({ page }) => {
  note('S 04 LB-15; C FilterPanel default "Reset filters" vs FilterActions default "Reset"', 'one Reset wording and one Apply wording across the five main lists');
  const reset = new Set<string>(); const apply = new Set<string>();
  for (const r of LISTS) {
    await open(page, r);
    const adv = page.getByRole('button', { name: /advanced filtering/i }).first(); if (await adv.count()) await adv.click().catch(() => {});
    const rb = page.getByRole('button', { name: /reset|clear all/i }).first(); if (await rb.count()) reset.add((await rb.innerText()).trim());
    const ab = page.getByRole('button', { name: /apply/i }).first(); if (await ab.count()) apply.add((await ab.innerText()).trim());
  }
  expect([...reset], 'Reset wordings').toHaveLength(1);
  expect([...apply], 'Apply wordings').toHaveLength(1);
});

test('[LB-17] Arabic/RTL: dir=rtl, sidebar mirrored to the right, no horizontal overflow on the main lists @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-17', 'with wms-ui-language=AR: <html dir=rtl>, table header text right-aligned, no page overflow, app shell navigation on the right half');
  await page.addInitScript(() => { try { localStorage.setItem('wms-ui-language', 'AR'); } catch { /* ignore */ } });
  const bad: string[] = [];
  for (const r of ['/orders/oms', '/products', '/inventory/stock']) {
    await open(page, r);
    const x = await page.evaluate(() => {
      const nav = document.querySelector('aside, nav[aria-label], [class*="sidebar" i]') as HTMLElement | null;
      const th = document.querySelector('thead th') as HTMLElement | null;
      return { dir: document.documentElement.dir || getComputedStyle(document.body).direction, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        navLeft: nav ? nav.getBoundingClientRect().left : -1, vw: document.documentElement.clientWidth, align: th ? getComputedStyle(th).textAlign : '' };
    });
    if (x.dir !== 'rtl') bad.push(`${r}: dir=${x.dir}`);
    if (x.overflow > 1) bad.push(`${r}: overflow ${x.overflow}px`);
    if (x.navLeft >= 0 && x.navLeft < x.vw / 2) bad.push(`${r}: navigation not mirrored (left=${Math.round(x.navLeft)})`);
    if (x.align && !/right|start/.test(x.align)) bad.push(`${r}: th align ${x.align}`);
  }
  expect(bad).toEqual([]);
});

test('[LB-20] keyboard: Tab reaches controls with a visible focus ring; Esc closes the QR modal @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-20', 'after 8 Tabs each focused element has outline or box-shadow; Esc closes an opened modal');
  await open(page, '/orders/oms');
  const bad: string[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => { const e = document.activeElement as HTMLElement | null; if (!e || e === document.body) return null; const s = getComputedStyle(e); return { n: e.tagName + (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 20), ring: (parseFloat(s.outlineWidth) > 0 && s.outlineStyle !== 'none') || s.boxShadow !== 'none' }; });
    if (f && !f.ring) bad.push(f.n);
  }
  const qr = page.getByRole('button', { name: /scan qr|مسح/i }).first();
  if (await qr.count()) { await qr.click(); await expect(page.getByRole('dialog').first()).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog').first(), 'Esc closes modal').toBeHidden({ timeout: 3000 }); }
  expect(bad, 'focused controls without a visible focus indicator').toEqual([]);
});

test('[LB-21] filters survive reload and back/forward; deep link keeps state or resets explicitly @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-21 + owner note: persistence is intentional (wms.listUi.* in localStorage) and must be visible', 'search "QA-IN" → reload → same value; detail → Back → same value; no console errors', ['A-39 persisted filters are expected']);
  const w = watch(page);
  await open(page, '/orders/inbound');
  const s = quickSearch(page); await s.fill('QA-IN'); await page.waitForLoadState('networkidle');
  await page.reload({ waitUntil: 'networkidle' });
  expect(await quickSearch(page).inputValue(), 'search restored after reload (or explicitly reset)').toBe('QA-IN');
  const row = page.locator('tbody tr').first();
  if (await row.count()) { await row.click(); await page.waitForLoadState('networkidle'); await page.goBack({ waitUntil: 'networkidle' }); expect(await quickSearch(page).inputValue(), 'state after Back').toBe('QA-IN'); }
  expect(w.pageErrors).toEqual([]);
});

test('[LB-22] realtime: an order created from a second session (API) appears in the open inbound list without reload @nonblocking @P2', async ({ page }) => {
  note('S 04 LB-22 (module advertises realtime)', 'create QA inbound via API while /orders/inbound is open → its order number shows within 12 s', ['A-40 inbound list subscribes to inbound.order.created']);
  const c = await ctxFor('SUPERADMIN'); const L = await qaLayout(c); const P = await qaProduct(c, L.companyId, 'QA-FLOW-IN');
  await open(page, '/orders/inbound');
  const o = ok(await createInbound(c, L, [{ productId: P.id, qty: 1 }], { clientReference: `QA-RT-${RUN}` }), 'create via API');
  try {
    await expect(page.getByText(o.orderNumber).first(), `order ${o.orderNumber} appears without reload`).toBeVisible({ timeout: 12_000 });
  } finally { await post(c, `inbound-orders/${o.id}/cancel`); }
});

test('[LB-23] error states: API 500 shows a friendly message (no raw JSON/stack), offline does not crash, no endless skeleton @blocking @P1', async ({ page, context }) => {
  note('S 04 LB-23', 'oms list API → 500: readable message or retry, body free of {"statusCode"/stack; offline: shell still rendered; skeleton gone within 10 s');
  await open(page, '/orders/oms');
  await page.route('**/api/oms/orders?*', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }) }));
  await page.reload({ waitUntil: 'networkidle' });
  const text = await page.locator('body').innerText();
  expect(text, 'raw JSON/stack shown to user').not.toMatch(/"statusCode"|"success"\s*:|INTERNAL_ERROR|\bat \w+\.\w+ \(/);
  await expect(page.getByText(/error|failed|try again|retry|something went wrong|خطأ|فشل/i).first(), 'friendly error or retry').toBeVisible({ timeout: 10_000 });
  expect(await page.locator('[class*="skeleton" i], [class*="animate-pulse"]').count(), 'endless skeleton after 10 s').toBe(0);
  await page.unroute('**/api/oms/orders?*');
  await context.setOffline(true);
  await quickSearch(page).fill('offline-try').catch(() => {});
  await page.waitForTimeout(1500);
  await expect(page.locator('h1, h2, [role="heading"], main').first(), 'page shell survives offline').toBeVisible();
  await context.setOffline(false);
});

test('[LB-24] session expiry mid-use: redirected to login, and after login returns to the same page @blocking @P1', async ({ page, context }) => {
  note('S 04 LB-24', 'tokens + cookies removed → next navigation lands on /login; logging in again returns to /orders/inbound', ['A-41 redirect-back is expected']);
  const c = creds('SUPERADMIN'); if (!c) blocked('QA_SUPERADMIN_* not set');
  await open(page, '/orders/inbound');
  await context.clearCookies();
  await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch { /* ignore */ } });
  await page.goto('/orders/inbound', { waitUntil: 'networkidle' });
  expect(page.url(), 'expired session must go to login').toMatch(/\/login/);
  await page.locator('input[type="email"]').first().fill(c!.email);
  await page.locator('input[type="password"]').first().fill(c!.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
  expect(page.url(), 'returns to the originally requested page').toMatch(/\/orders\/inbound/);
});
