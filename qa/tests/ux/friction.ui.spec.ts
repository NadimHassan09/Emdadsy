import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { measure } from '../../lib/ui-checks';
import { open, need, bodyText, findCombobox, eachRoute, TECH_RE, ADMIN_LISTS, CLIENT_LISTS } from '../component/_ui';

/**
 * 12 §3 friction catalogue UX-01..25: each friction becomes an assertion that FAILS while the defect exists
 * (their job is to show it). UX-03/04/05 live in login.ui.spec.ts (anonymous). layout.ui.spec.ts covers the
 * per-route loops UX-EL-ZERO / VIS-L-*; referenced below where it overlaps.
 * covers: UX-03, UX-04, UX-05 (see ux/login.ui.spec.ts)
 */
const A = (info: any) => info.project.metadata.app as 'admin' | 'client';
const adminOnly = (info: any) => { if (A(info) !== 'admin') test.skip(true, 'admin-only friction'); };
const SEARCH = 'input[type="search"]:visible, input[placeholder*="earch" i]:visible, input[placeholder*="بحث"]:visible';

test.describe('UX friction catalogue', () => {
  test('[UX-01] searchable dropdown keeps the selected text in the search box @nonblocking @P0', async ({ page }, info) => {
    note('O: owner example; S: 12 UX-01', 'after selecting an option, clicking the field and typing replaces the text (field is select-all or search is cleared)');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/orders/oms/new' : '/ecommerce-orders/new');
    const cb = await findCombobox(page);
    if (!cb) blocked('no Combobox found on create page (T)');
    const opt = page.locator('[role="option"]').first();
    if (!(await opt.count())) blocked('combobox has no options (data)');
    await opt.click(); await cb!.click();
    await page.keyboard.type('x');
    expect(await cb!.inputValue(), 'old text still present — user must delete it first').toBe('x');
  });

  test('[UX-02] numeric fields prefilled with "0" @nonblocking @P1', async ({ page }, info) => {
    note('O: screenshot 058; S: 12 UX-02 (loop over all routes: e2e/layout.ui.spec.ts UX-EL-ZERO)', 'billing plan create form (and client product form) has no number input with value 0');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/billing/plans/new' : '/products/new');
    expect((await measure(page)).zeroPrefilled).toEqual([]);
  });

  test('[UX-06] floating action bar after row selection is attached to the table, not hanging @nonblocking @P2', async ({ page }, info) => {
    note('O: owner example; S: 12 UX-06', 'after selecting a row the selection bar is fully inside the viewport and does not overlap the table header/footer controls');
    adminOnly(info);
    await open(page, info, 'admin', '/orders/oms');
    const box = await need(page.locator('tbody input[type="checkbox"], tbody [role="checkbox"]'), 'row checkbox (needs rows)');
    await box.click();
    const bar = await need(page.locator('[class*="selection" i], [class*="batch" i], [class*="floating" i], [class*="sticky" i]').filter({ hasText: /\d+\s*(selected|محدد)|selected/i }), 'selection bar');
    const r = await bar.boundingBox(); const vp = page.viewportSize()!;
    expect(r!.x).toBeGreaterThanOrEqual(-1);
    expect(r!.x + r!.width, 'bar exceeds viewport').toBeLessThanOrEqual(vp.width + 1);
    expect((await measure(page)).overlaps).toEqual([]);
  });

  test('[UX-07] button rows aligned (headers and filter bars) @nonblocking @P2', async ({ page }, info) => {
    note('O: owner example; S: 12 UX-07 (per-route loop: e2e/layout.ui.spec.ts VIS-L-04)', 'sibling buttons share the same top ±1.5px on list pages');
    const a = A(info);
    await open(page, info, a, (a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS)[0]);
    const bad = await eachRoute(page, a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS, async () => (await measure(page)).rowMisaligned);
    expect(bad).toEqual([]);
  });

  test('[UX-08] filter Reset is not red and the wording is one consistent label @nonblocking @P1', async ({ page }, info) => {
    note('V-003; S: 12 UX-08', 'Reset background not red; label set across lists has ≤ 1 distinct value');
    const a = A(info);
    const routes = a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS;
    await open(page, info, a, routes[0]);
    const seen = new Set<string>(); const red: string[] = [];
    await eachRoute(page, routes, async (r) => {
      const b = page.getByRole('button', { name: /^reset|clear filters|إعادة/i }).first();
      if (await b.count()) {
        seen.add((await b.innerText()).trim().toLowerCase());
        const c = await b.evaluate((e) => getComputedStyle(e).backgroundColor.match(/\d+/g)!.map(Number));
        if (c[0] > 180 && c[1] < 90 && c[2] < 90) red.push(r);
      }
      return [];
    });
    expect(red, 'Reset rendered red on').toEqual([]);
    expect(seen.size, `distinct Reset labels: ${[...seen]}`).toBeLessThanOrEqual(1);
  });

  test('[UX-09] disabled actions give a reason (Bulk Shipping, Export, Preview, Calculate) @nonblocking @P1', async ({ page }, info) => {
    note('V-010/V-018/V-026; S: 12 UX-09', 'every disabled button on the checked pages has title/aria-describedby/hint');
    adminOnly(info);
    await open(page, info, 'admin', '/orders/oms');
    const bad = await eachRoute(page, ['/orders/oms', '/reports/sales-report', '/billing/invoices/on-demand', '/finance/float'], async () => page.evaluate(() =>
      Array.from(document.querySelectorAll('button:disabled')).filter((b) => b.getBoundingClientRect().width > 0 && !(b.getAttribute('title') || b.getAttribute('aria-describedby') || b.closest('[title]') || (b.parentElement?.textContent || '').length > (b.textContent || '').length + 15))
        .map((b) => `"${(b.textContent || '').trim()}" has no reason`)));
    expect(bad).toEqual([]);
  });

  test('[UX-10] no raw technical text on OMS detail, adjustments, transactions, cycle-count, reports @nonblocking @P0', async ({ page }, info) => {
    note('V-007/V-015/V-018/V-022/V-024/V-034; S: 12 UX-10', 'visible text has no snake_case enums, UUIDs, [object Object], undefined, NaN, internal ticket ids ("B12 —", "O-11 —")');
    adminOnly(info);
    await open(page, info, 'admin', '/inventory/adjustments');
    const bad = await eachRoute(page, ['/orders/oms', '/inventory/adjustments', '/finance/transactions', '/cycle-count', '/reports/inventory', '/finance/policies'], async () => {
      const t = await bodyText(page);
      return [...(t.match(TECH_RE) ?? []), ...(t.match(/\b[A-Z]\d{1,2}\s+[—-]\s/g) ?? [])];
    });
    expect(bad).toEqual([]);
  });

  test('[UX-11] no dead-end pages: task detail has content; returns offers a selector @nonblocking @P1', async ({ page }, info) => {
    note('V-016/V-036; S: 12 UX-11', '/returns shows rows, an empty state with action, or a tenant selector; task detail > 200 chars (see CT-TSK-001)');
    adminOnly(info);
    await open(page, info, 'admin', '/returns');
    const t = await bodyText(page);
    if (/select (a )?(tenant|client)/i.test(t)) expect(await page.locator('select, [role="combobox"], input[type="text"]').count()).toBeGreaterThan(0);
    expect(t.trim().length).toBeGreaterThan(80);
  });

  test('[UX-12] tablet (820px) does not show a squeezed desktop sidebar @nonblocking @P1', async ({ page }, info) => {
    note('V-044; S: 12 UX-12', 'at tablet width main content ≥ 75% of viewport (sidebar collapsed or drawer)');
    if (!info.project.name.endsWith('-tablet')) test.skip(true, 'tablet only');
    const a = A(info);
    await open(page, info, a, (a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS)[0]);
    const w = (await page.locator('main').first().boundingBox())!.width;
    expect(w / page.viewportSize()!.width, 'content share at 820px').toBeGreaterThan(0.75);
  });

  test('[UX-13] no two near-identical destructive buttons side by side @nonblocking @P2', async ({ page }, info) => {
    note('V-034; S: 12 UX-13', 'on OMS detail/batch page, buttons starting with "Cancel" are ≥ 24px apart or have clearly different labels');
    adminOnly(info);
    await open(page, info, 'admin', '/orders/oms');
    const link = await need(page.locator('table tbody tr a[href*="/orders/oms/"]'), 'OMS order link (needs ≥1 order)');
    await link.click(); await page.waitForLoadState('networkidle');
    const cancels = page.getByRole('button', { name: /^cancel/i });
    const n = await cancels.count();
    if (n < 2) return;
    const boxes = await Promise.all(Array.from({ length: n }, (_, i) => cancels.nth(i).boundingBox()));
    for (let i = 1; i < n; i++) {
      const a = boxes[i - 1]!, b = boxes[i]!;
      const gap = Math.abs(b.x - (a.x + a.width));
      expect(gap > 24 || Math.abs(a.y - b.y) > a.height, `destructive buttons adjacent (${await cancels.nth(i - 1).innerText()} / ${await cancels.nth(i).innerText()})`).toBeTruthy();
    }
  });

  test('[UX-14] counts consistent: header count equals rows, no "—" counts @nonblocking @P1', async ({ page }, info) => {
    note('V-013/V-037; S: 12 UX-14', 'on the first page "a–b of N": b equals rendered row count when N ≤ page size; no bare "—" in count chips');
    const a = A(info);
    await open(page, info, a, (a === 'admin' ? ADMIN_LISTS : CLIENT_LISTS)[0]);
    const lbl = (await page.getByText(/\d+\s*[–-]\s*\d+\s*(of|من)\s*\d+/i).first().innerText().catch(() => ''));
    const m = lbl.match(/(\d+)\s*[–-]\s*(\d+)\s*(?:of|من)\s*(\d+)/i);
    if (!m) blocked('no "a–b of N" label found (T/F)');
    const rows = await page.locator('table tbody tr').count();
    expect(rows, 'rendered rows vs reported range').toBe(Number(m![2]) - Number(m![1]) + (Number(m![1]) === 0 ? 0 : 1));
    expect(await page.locator('[class*="chip" i], [class*="badge" i]').filter({ hasText: /^\s*—\s*$/ }).count(), 'count chips showing "—"').toBe(0);
  });

  test('[UX-15] every page has a title; no internal ticket ids in titles @nonblocking @P2', async ({ page }, info) => {
    note('V-031/V-047/V-024; S: 12 UX-15', 'each checked route has a visible h1/h2 and document.title; heading has no pattern like "B12 —"');
    const a = A(info);
    const routes = a === 'admin' ? ['/shipping/companies', '/finance/overview', '/finance/policies', '/billing/dashboard', '/reports/sales-report'] : ['/dashboard', '/finances', '/invoices', '/sheets'];
    await open(page, info, a, routes[0]);
    const bad = await eachRoute(page, routes, async () => {
      const h = (await page.locator('h1, h2').first().innerText().catch(() => '')).trim();
      const out: string[] = [];
      if (!h) out.push('no heading');
      if (/^[A-Z]\d{1,2}\s*[—-]/.test(h)) out.push(`ticket id in title "${h}"`);
      if (!(await page.title()).trim()) out.push('empty document.title');
      return out;
    });
    expect(bad).toEqual([]);
  });

  test('[UX-16] wording problems absent: Field Delivery, Auth group, Cutover, Legacy Billing, Architectural Rule, "OMS OMS-" @nonblocking @P2', async ({ page }, info) => {
    note('V-011/V-021/V-029/V-034; S: 12 UX-16', 'none of the flagged phrases appear on visible pages');
    adminOnly(info);
    await open(page, info, 'admin', '/dashboard/overview');
    const bad = await eachRoute(page, ['/dashboard/overview', '/orders/oms', '/billing/dashboard', '/billing/plans', '/finance/policies', '/shipping/companies'], async () =>
      ((await bodyText(page)).match(/Field Delivery|Auth group|Cutover|Legacy Billing|Architectural Rule|OMS OMS-/gi) ?? []));
    expect(bad).toEqual([]);
  });

  test('[UX-17] formats consistent: one date format and one money format per page @nonblocking @P2', async ({ page }, info) => {
    note('V-046/V-026; S: 12 UX-17; O: USD', 'a page does not mix ISO (2026-11-15) and slash (15/11/2026) or ($1,234.50 vs 1234.5 USD) styles');
    const a = A(info);
    const routes = a === 'admin' ? ['/orders/oms', '/finance/transactions', '/billing/invoices'] : ['/ecommerce-orders', '/finances', '/invoices'];
    await open(page, info, a, routes[0]);
    const bad = await eachRoute(page, routes, async () => {
      const t = await bodyText(page);
      const d = [/\b\d{4}-\d{2}-\d{2}\b/, /\b\d{1,2}\/\d{1,2}\/\d{4}\b/, /\b\d{1,2} [A-Z][a-z]{2} \d{4}\b/].filter((r) => r.test(t)).length;
      const m = [/\$\s?\d[\d,]*\.\d{2}/, /\b\d[\d,]*\.\d{2}\s?USD\b/, /\bUSD\s?\d/].filter((r) => r.test(t)).length;
      return [...(d > 1 ? [`${d} date formats`] : []), ...(m > 1 ? [`${m} money formats`] : [])];
    });
    expect(bad).toEqual([]);
  });

  test('[UX-18] notification/audit noise: duplicate rows do not flood the first page @nonblocking @P3', async ({ page }, info) => {
    note('V-028/V-043; S: 12 UX-18; I: 3+ identical rows = noise', 'in notifications and audit-logs the most common identical row text appears ≤ 2 times in the first page');
    adminOnly(info);
    await open(page, info, 'admin', '/notifications');
    const bad = await eachRoute(page, ['/notifications', '/audit-logs'], async () => {
      const rows = (await page.locator('table tbody tr, [role="listitem"], li').allInnerTexts()).map((t) => t.replace(/\d+/g, '#').trim()).filter(Boolean);
      const cnt = new Map<string, number>(); rows.forEach((r) => cnt.set(r, (cnt.get(r) ?? 0) + 1));
      const top = [...cnt.entries()].sort((x, y) => y[1] - x[1])[0];
      return top && top[1] > 2 ? [`"${top[0].slice(0, 40)}" ×${top[1]}`] : [];
    });
    expect(bad).toEqual([]);
  });

  test('[UX-19] density: list rows not taller than 110px on mobile @nonblocking @P3', async ({ page }, info) => {
    note('V-010; S: 12 UX-19', 'on mobile the first outbound/OMS list row height ≤ 110px (or a density control exists)');
    if (!info.project.name.endsWith('-mobile')) test.skip(true, 'mobile only');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/orders/outbound' : '/outbound-orders');
    const row = await need(page.locator('table tbody tr, [role="row"], li').filter({ hasText: /\w/ }), 'list row (needs data)');
    const h = (await row.boundingBox())!.height;
    expect(h, 'row height px').toBeLessThanOrEqual(110);
  });

  test('[UX-20] required marker rendered once; consistent hints @nonblocking @P2', async ({ page }, info) => {
    note('V-012; S: 12 UX-20', 'no "**" or "* *" in create forms; required hint style is one of: asterisk, "(required)"');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/orders/oms/new' : '/ecommerce-orders/new');
    const t = await bodyText(page);
    expect(t.match(/\*\s*\*/g) ?? []).toEqual([]);
    const styles = [/\*/.test(t), /\(required\)|\(مطلوب\)/i.test(t)].filter(Boolean).length;
    expect(styles, 'mixed required hint styles').toBeLessThanOrEqual(1);
  });

  test('[UX-21] navigation: billing sub-nav complete, breadcrumb/back on deep pages, consistent back wording @nonblocking @P2', async ({ page }, info) => {
    note('V-025; S: 12 UX-21', 'billing nav links Templates and Charge rules; detail pages show a back link or breadcrumb');
    adminOnly(info);
    await open(page, info, 'admin', '/billing/dashboard');
    const hrefs = await page.locator('a[href^="/billing"]').evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href')!));
    expect(hrefs.some((h) => /templates/.test(h)), 'billing nav lacks Templates').toBeTruthy();
    expect(hrefs.some((h) => /charge-rules/.test(h)), 'billing nav lacks Charge rules').toBeTruthy();
    await page.goto('/clients', { waitUntil: 'networkidle' });
    const link = await need(page.locator('table tbody tr a'), 'client row link');
    await link.click(); await page.waitForLoadState('networkidle');
    expect(await page.locator('nav[aria-label*="bread" i], [class*="breadcrumb" i], a:has-text("Back"), a:has-text("رجوع"), button:has-text("Back")').count(), 'no breadcrumb/back on detail page').toBeGreaterThan(0);
  });

  test('[UX-22] first-time/empty states offer a call to action (templates, custom roles, returns) @nonblocking @P2', async ({ page }, info) => {
    note('S: 12 UX-22', 'if a page has no rows its empty state contains a button/link (create/import) — or has rows');
    adminOnly(info);
    await open(page, info, 'admin', '/billing/templates');
    const bad = await eachRoute(page, ['/billing/templates', '/users/custom-roles', '/oms/returns'], async () => {
      if (await page.locator('table tbody tr').count()) return [];
      const cta = await page.locator('main button:visible, main a[href]:visible').filter({ hasText: /new|add|create|import|إضافة|جديد|إنشاء/i }).count();
      return cta ? [] : ['empty state without call to action'];
    });
    expect(bad).toEqual([]);
  });

  test('[UX-23] error messages are actionable: failing request shows human text, not JSON/stack @nonblocking @P1', async ({ page }, info) => {
    note('D-006; S: 12 UX-23', 'opening a non-existent record shows a human message (no "statusCode", stack, SQL, JSON braces)');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/dashboard/overview' : '/dashboard');
    await page.goto(a === 'admin' ? '/orders/oms/00000000-0000-4000-8000-000000009999' : '/ecommerce-orders/00000000-0000-4000-8000-000000009999', { waitUntil: 'networkidle' });
    const t = await bodyText(page);
    expect(t, 'technical error shown').not.toMatch(/statusCode|stack|prisma|SQL|ECONN|Internal Server Error|\{"|undefined/i);
    expect(t.trim().length, 'blank page on error').toBeGreaterThan(20);
  });

  test('[UX-24] accidental data loss: leaving a dirty create form warns @nonblocking @P1', async ({ page }, info) => {
    note('FB-15; S: 12 UX-24; I: warning via beforeunload or in-app dialog expected', 'after typing into a create form and clicking a sidebar link the app asks for confirmation or preserves the draft');
    const a = A(info);
    await open(page, info, a, a === 'admin' ? '/orders/oms/new' : '/ecommerce-orders/new');
    const input = await need(page.locator('main input[type="text"]:visible, main input:not([type]):visible'), 'text input');
    await input.fill('QA-DIRTY-FORM');
    let warned = false;
    page.on('dialog', async (d) => { warned = true; await d.dismiss(); });
    const nav = page.locator('nav a[href^="/"], aside a[href^="/"]').first();
    await nav.click().catch(() => undefined);
    await page.waitForTimeout(800);
    const inApp = await page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: /unsaved|discard|leave|changes|تغييرات|مغادرة/i }).count();
    const kept = /\/new/.test(page.url()) ? false : !!(await page.evaluate(() => Object.values(localStorage).join('').includes('QA-DIRTY-FORM')));
    expect(warned || inApp > 0 || kept, 'dirty form silently discarded').toBeTruthy();
  });

  test('[UX-25] search placeholder/semantics clear (adjustment search must not demand a UUID) @nonblocking @P2', async ({ page }, info) => {
    note('V-007; S: 12 UX-25', 'adjustments search placeholder does not mention UUID/id only; mentions a human field (product, reason, number)');
    adminOnly(info);
    await open(page, info, 'admin', '/inventory/adjustments');
    const s = await need(page.locator('input[type="search"], input[placeholder]'), 'search input on adjustments');
    const ph = (await s.getAttribute('placeholder')) ?? '';
    expect(ph, 'placeholder asks for a UUID/internal id').not.toMatch(/uuid|\bid\b|معرف/i);
    expect(ph.length, 'no placeholder text').toBeGreaterThan(3);
  });
});
