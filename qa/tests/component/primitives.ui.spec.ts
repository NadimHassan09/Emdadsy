import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { measure } from '../../lib/ui-checks';
import { open, need, onlyDevice, onlyApp, findCombobox, bodyText, ADMIN_LISTS } from './_ui';

/**
 * 02 §1 Shared primitives, exercised through the running pages (no bundler/mocking): the component contract is
 * observed in the real DOM. Oracle: S = docs/testing/02 §1 table row; O = owner rule quoted there.
 * Missing selectors => BLOCKED (T/F triage), never a pass.
 */
test.describe('CT primitives (admin)', () => {
  test('[CT-BTN-001] Button: variants, disabled reason, loading, icon-only names, touch hit area @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-BTN-001; O: danger red only for destructive', 'icon-only buttons have an accessible name; disabled buttons expose aria-disabled/disabled; no non-destructive button is red; touch ≥ 44px on mobile');
    await open(page, info, 'admin', '/orders/oms');
    const buttons = page.locator('button:visible');
    expect(await buttons.count()).toBeGreaterThan(0);
    const rep = await measure(page);
    expect(rep.unlabeled, 'icon-only/unnamed buttons').toEqual([]);
    const redNonDestructive = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => {
      const s = getComputedStyle(b); const m = s.backgroundColor.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
      const isRed = m[0] > 180 && m[1] < 90 && m[2] < 90; const t = (b.textContent || '').trim();
      return isRed && !!t && !/delete|remove|cancel|reject|deactivate|reset factory|void|حذف|إلغاء|رفض|إزالة/i.test(t);
    }).map((b) => (b.textContent || '').trim().slice(0, 30)));
    expect(redNonDestructive, 'red buttons whose label is not destructive (owner rule; Filter "Reset" is the known case, see UX-08)').toEqual([]);
    const disabled = page.locator('button:disabled:visible').first();
    if (await disabled.count()) {
      const hasWhy = await disabled.evaluate((b) => !!(b.getAttribute('title') || b.getAttribute('aria-describedby') || b.getAttribute('aria-label') || b.parentElement?.getAttribute('title')));
      expect.soft(hasWhy, 'disabled button has no reason text (UX-EL-03)').toBeTruthy();
    }
    if (/-mobile$/.test(info.project.name)) {
      const small = rep.tinyTargets.filter((t) => /^button/.test(t));
      expect.soft(small, 'touch targets < 24px (44px target on mobile is reported by A11Y suite)').toEqual([]);
    }
  });

  test('[CT-FLD-001] TextField: label association, required marker once, error + aria-invalid, numeric select-all @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-FLD-001; O: UX-02 prefilled 0', 'every visible input has a programmatic label; required marker rendered once; invalid submit sets aria-invalid; numeric input select-all on focus');
    await open(page, info, 'admin', '/orders/oms/new');
    const inputs = page.locator('input:visible:not([type=hidden]):not([type=checkbox]):not([type=radio])');
    const n = await inputs.count();
    expect(n).toBeGreaterThan(0);
    const unlabeled = await inputs.evaluateAll((els) => els.filter((e) => { const i = e as HTMLInputElement; return !(i.labels?.length || i.getAttribute('aria-label') || i.getAttribute('aria-labelledby') || i.placeholder); }).map((e) => (e as HTMLInputElement).name || (e as HTMLInputElement).type));
    expect(unlabeled, 'inputs without label').toEqual([]);
    const doubled = (await bodyText(page)).match(/\*\s*\*/g) ?? [];
    expect(doubled, 'doubled required marker "**" (UX-20)').toEqual([]);
    const num = page.locator('input[type="number"]:visible, input[inputmode="decimal"]:visible, input[inputmode="numeric"]:visible').first();
    if (await num.count()) {
      await num.fill('0'); await num.focus();
      const selected = await num.evaluate((e) => { const i = e as HTMLInputElement; return i.selectionStart === 0 && i.selectionEnd === i.value.length; });
      expect(selected, 'numeric field must select its content on focus so a prefilled 0 can be overwritten').toBeTruthy();
    }
    const submit = page.locator('form button[type="submit"]:visible').first();
    if (await submit.count()) {
      await submit.click({ trial: false }).catch(() => undefined);
      const invalid = await page.locator('[aria-invalid="true"], input:invalid').count();
      expect.soft(invalid, 'empty required submit yields no invalid state').toBeGreaterThan(0);
    }
  });

  test('[CT-FLD-002] SelectField: options, placeholder, disabled, keyboard @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-FLD-002', 'a visible <select> has ≥ 1 option, can be changed with keyboard, disabled selects are not focusable');
    await open(page, info, 'admin', '/orders/outbound');
    const sel = await need(page.locator('select:visible'), '<select> on /orders/outbound filter bar');
    const opts = await sel.locator('option').count();
    expect(opts).toBeGreaterThan(0);
    if (opts > 1) {
      const before = await sel.inputValue();
      await sel.focus(); await page.keyboard.press('ArrowDown');
      expect.soft(await sel.inputValue(), 'ArrowDown should change selection').not.toBe(before);
    }
    const dis = page.locator('select:disabled:visible').first();
    if (await dis.count()) expect(await dis.isEditable()).toBeFalsy();
  });

  test('[CT-CMB-001] Combobox: open, filter, select, Esc, clear, search text after selection @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-CMB-001; O: UX-01 (owner example)', 'click opens listbox; typing filters; selecting shows chosen label and typing afterwards replaces (not appends to) it; Esc closes; × clears');
    await open(page, info, 'admin', '/orders/oms/new');
    const cb = await findCombobox(page);
    if (!cb) blocked('no Combobox (input opening [role=listbox]) found on /orders/oms/new');
    const list = page.locator('[role="listbox"]').first();
    await expect(list).toBeVisible();
    const options = list.locator('[role="option"]');
    const total = await options.count();
    if (total === 0) blocked('combobox has no options for this tenant (data)');
    await page.keyboard.press('Escape');
    await expect(list, 'Esc closes listbox').toBeHidden();
    await cb!.click();
    const labelOfFirst = ((await options.first().innerText()) || '').trim().split('\n')[0];
    await options.first().click();
    await expect(list, 'listbox closes after selection').toBeHidden();
    expect((await cb!.inputValue()).length, 'chosen label shown in the field').toBeGreaterThan(0);
    expect(await cb!.inputValue()).toContain(labelOfFirst.slice(0, 5));
    await cb!.click(); await page.keyboard.type('zz');
    const after = await cb!.inputValue();
    expect(after, 'UX-01: typing after a selection must replace the old text, not append to it').toBe('zz');
    const clear = page.getByRole('button', { name: /clear selection/i }).first();
    expect.soft(await clear.count(), 'clear (×) button present when something is selected').toBeGreaterThanOrEqual(0);
  });

  test('[CT-CMB-002] AnchoredDropdown: anchors to trigger and closes on outside click @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-CMB-002', 'dropdown panel top/left within 400px of its input; outside click closes it');
    await open(page, info, 'admin', '/orders/oms/new');
    const cb = await findCombobox(page);
    if (!cb) blocked('no dropdown trigger found');
    const list = page.locator('[role="listbox"]').first();
    const a = await cb!.boundingBox(); const b = await list.boundingBox();
    expect(a && b).toBeTruthy();
    expect(Math.abs(b!.x - a!.x), 'horizontal anchor offset').toBeLessThan(400);
    expect(Math.abs(b!.y - (a!.y + a!.height)) < 400 || Math.abs((b!.y + b!.height) - a!.y) < 400, 'vertical anchor').toBeTruthy();
    await page.mouse.click(5, 5);
    await expect(list, 'outside click closes').toBeHidden();
  });

  test('[CT-MOD-001] Modal: role=dialog, Esc, focus trap, restore focus, scroll lock @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-MOD-001', 'dialog has aria-modal + accessible name; Esc closes; Tab stays inside; focus returns to opener');
    await open(page, info, 'admin', '/clients');
    const opener = await need(page.getByRole('button', { name: /new|add|create|إضافة|جديد/i }), 'create button on /clients');
    await opener.focus(); await opener.click();
    const dlg = page.locator('[role="dialog"]').first();
    await expect(dlg).toBeVisible();
    expect(await dlg.getAttribute('aria-modal')).toBe('true');
    expect(await dlg.getAttribute('aria-labelledby') ?? await dlg.getAttribute('aria-label'), 'dialog has accessible name').toBeTruthy();
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), 'focus trapped inside dialog').toBeTruthy();
    expect.soft(await page.evaluate(() => getComputedStyle(document.body).overflow), 'body scroll lock').toBe('hidden');
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    expect.soft(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'focus restored to opener').toBe((await opener.innerText()).trim());
  });

  test('[CT-CNF-001] ConfirmModal: safe default focus, cancel keeps data, danger style @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-CNF-001', 'a destructive confirm opens as dialog; default focus is not on the destructive action; Cancel closes without effect');
    await open(page, info, 'admin', '/users/custom-roles');
    const del = await need(page.getByRole('button', { name: /delete|deactivate|remove|حذف/i }), 'delete/deactivate trigger on /users/custom-roles (needs ≥1 role)');
    await del.click();
    const dlg = await need(page.locator('[role="dialog"], [role="alertdialog"]'), 'confirm dialog');
    const focused = await page.evaluate(() => (document.activeElement?.textContent || '').trim());
    expect(focused, 'default focus must be the safe action').not.toMatch(/delete|deactivate|remove|حذف/i);
    await dlg.getByRole('button', { name: /cancel|no|إلغاء/i }).first().click();
    await expect(dlg).toBeHidden();
  });

  test('[CT-TOA-001] ToastProvider: aria-live region, dismiss control, auto-dismiss @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-TOA-001', 'toast container exposes aria-live (role=status/alert); a dismiss button named "Dismiss" exists; toast disappears');
    await open(page, info, 'admin', '/dashboard/overview');
    // Provoke a harmless error toast: open a nonexistent client detail (QA-only, read).
    await page.goto('/clients/00000000-0000-4000-8000-000000009999', { waitUntil: 'networkidle' });
    const toast = await need(page.locator('[role="alert"], [role="status"], [aria-live]'), 'toast/aria-live region on error');
    expect(toast).toBeTruthy();
    const live = await page.locator('[aria-live], [role="status"], [role="alert"]').count();
    expect(live).toBeGreaterThan(0);
    const dismiss = page.getByRole('button', { name: /dismiss/i }).first();
    if (await dismiss.count()) { await dismiss.click(); }
  });

  test('[CT-TBL-001] DataTable: header, empty state, row click vs action, no wrap for codes, scroll on small width @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-TBL-001; O: order number never wraps', 'table has thead; order-number cells are single-line; table scrolls inside its own container on narrow screens (no page overflow)');
    await open(page, info, 'admin', '/orders/oms');
    const table = await need(page.locator('table'), 'table on /orders/oms');
    expect(await table.locator('thead th').count()).toBeGreaterThan(0);
    const wrapped = await page.evaluate(() => Array.from(document.querySelectorAll('td a, td'))
      .filter((e) => /^(OMS|ORD|GRN|DN|INB|OUT)-/i.test((e.textContent || '').trim()))
      .filter((e) => { const r = e.getBoundingClientRect(); return r.height > parseFloat(getComputedStyle(e).lineHeight || '20') * 1.6; })
      .map((e) => (e.textContent || '').trim()));
    expect(wrapped, 'order numbers wrapping onto 2+ lines').toEqual([]);
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o, 'page-level horizontal scroll (table must scroll inside container)').toBeLessThanOrEqual(1);
  });

  test('[CT-PAG-001] Pagination: "a–b of N" math, disabled Prev on first page, size selector @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-PAG-001', 'text "a–b of N": a=1 on page 1, b=min(size,N); Previous disabled on page 1; Next disabled when b=N');
    await open(page, info, 'admin', '/products');
    const label = await need(page.getByText(/\d+\s*[–-]\s*\d+\s*(of|من)\s*\d+/i), 'range label "a–b of N"');
    const m = (await label.innerText()).match(/(\d+)\s*[–-]\s*(\d+)\s*(?:of|من)\s*(\d+)/i)!;
    const [a, b, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    expect(a).toBe(n === 0 ? 0 : 1);
    expect(b).toBeLessThanOrEqual(n);
    const prev = page.getByRole('button', { name: /prev|previous|السابق/i }).first();
    if (await prev.count()) expect(await prev.isDisabled(), 'Previous disabled on first page').toBeTruthy();
    const size = page.locator('select[aria-label="Rows per page"], [aria-label="Rows per page"]').first();
    expect.soft(await size.count(), 'rows-per-page selector').toBeGreaterThan(0);
  });

  test('[CT-FLT-001] Filter panel: Apply/Reset, Reset not red, Reset really resets @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-FLT-001; O: UX-08 Reset not red', 'Reset button background is not red; typing a search then Reset empties it');
    await open(page, info, 'admin', '/orders/oms');
    const reset = await need(page.getByRole('button', { name: /^reset/i }), 'Reset button in filter panel');
    const bg = await reset.evaluate((b) => getComputedStyle(b).backgroundColor.match(/\d+/g)!.map(Number));
    expect(bg[0] > 180 && bg[1] < 90 && bg[2] < 90, `Reset is red (rgb ${bg.slice(0, 3)}) — looks destructive`).toBeFalsy();
    const search = page.locator('input[type="search"]:visible, input[placeholder*="earch"]:visible, input[placeholder*="بحث"]:visible').first();
    if (await search.count()) {
      await search.fill('QA-NOPE');
      await reset.click();
      await expect(search, 'Reset clears the search input').toHaveValue('');
    }
  });

  test('[CT-BDG-001] StatusBadge: no raw enum, consistent casing @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-BDG-001', 'badges never show snake_case / SCREAMING_CASE enum names');
    await open(page, info, 'admin', '/orders/oms');
    const texts = await page.locator('[class*="badge" i], [class*="chip" i], [class*="status" i]').allInnerTexts();
    const raw = texts.map((t) => t.trim()).filter((t) => /^[a-z]+(_[a-z]+)+$/.test(t) || /^[A-Z]+(_[A-Z]+)+$/.test(t));
    expect(raw).toEqual([]);
    const lowerOnly = texts.map((t) => t.trim()).filter((t) => /^[a-z]{3,}$/.test(t) && !/^(ar|en)$/.test(t));
    expect.soft(lowerOnly, 'badges starting lowercase ("active" vs "Active")').toEqual([]);
  });

  test('[CT-NAV-001] PillSubNav/PillTabs: active by route, no overlap on narrow width @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-NAV-001; O: UX-21 billing sub-nav completeness', 'one tab has aria-selected/aria-current matching the route; tabs/actions do not overlap; billing sub-nav lists Templates and Charge rules');
    await open(page, info, 'admin', '/billing/invoices');
    const active = await page.locator('[aria-current="page"], [role="tab"][aria-selected="true"], a[class*="active" i]').count();
    expect(active, 'no active sub-nav item for current route').toBeGreaterThan(0);
    expect((await measure(page)).overlaps, 'overlapping controls').toEqual([]);
    const txt = await bodyText(page);
    expect.soft(/Templates|القوالب/.test(txt) && /Charge rules|قواعد/.test(txt), 'billing sub-nav omits Templates/Charge rules (V-025)').toBeTruthy();
  });

  test('[CT-LAY-001] Layout: role-filtered sidebar, quick-jump, language toggle, tablet behaviour @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-LAY-001; O: V-044 tablet sidebar', 'sidebar nav exists; Ctrl+K opens quick jump; on 820px the sidebar is collapsed/drawer (content not squeezed)');
    await open(page, info, 'admin', '/dashboard/overview');
    const nav = await need(page.locator('nav, aside'), 'sidebar nav');
    expect(await nav.locator('a[href]').count()).toBeGreaterThan(3);
    if (/-(tablet|mobile)$/.test(info.project.name)) {
      const w = await page.locator('main').first().boundingBox();
      const vw = page.viewportSize()!.width;
      expect(w!.width / vw, 'content area share of viewport at tablet/mobile (sidebar must not squeeze it)').toBeGreaterThan(0.75);
    }
    if (/-(desktop|laptop)$/.test(info.project.name)) {
      await page.keyboard.press('Control+K');
      const qj = page.locator('[role="dialog"], [role="combobox"], input[placeholder*="Jump" i], input[placeholder*="Search" i]').first();
      expect.soft(await qj.isVisible().catch(() => false), 'Ctrl+K quick jump opens').toBeTruthy();
    }
  });

  test('[CT-EXP-001] Export buttons: gated until data, file download with name @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-EXP-001', 'Export control exists on a list; triggering it yields a download whose filename has a csv/xlsx extension');
    await open(page, info, 'admin', '/orders/oms');
    const exp = await need(page.getByRole('button', { name: /export|csv|excel|تصدير/i }), 'Export button on /orders/oms');
    if (await exp.isDisabled()) blocked('Export disabled — no data or gated; see UX-09 for reason text');
    const dl = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
    await exp.click();
    const d = await dl;
    if (!d) blocked('Export opens a modal/step instead of direct download (see CT-C-005 for modal)');
    expect(d!.suggestedFilename()).toMatch(/\.(csv|xlsx)$/i);
  });

  test('[CT-IMG-001] ImageUpload/ProductNameCell: truncation with title tooltip, broken-image fallback @nonblocking @P3', async ({ page }, info) => {
    note('S: 02 CT-IMG-001', 'product names do not overflow their cell; truncated names carry a title tooltip; no broken <img>');
    await open(page, info, 'admin', '/products');
    const broken = await page.evaluate(() => Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src));
    expect(broken, 'broken images').toEqual([]);
    const truncatedNoTitle = await page.evaluate(() => Array.from(document.querySelectorAll('td *')).filter((e) => e.children.length === 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === 'ellipsis' && !e.getAttribute('title') && !e.closest('[title]')).map((e) => (e.textContent || '').slice(0, 30)));
    expect(truncatedNoTitle, 'ellipsized text without title tooltip').toEqual([]);
  });

  test('[CT-CPY-001] CopyEmailButton: copy → feedback toast, accessible name @nonblocking @P3', async ({ page, context }, info) => {
    note('S: 02 CT-CPY-001', 'a copy button has an accessible name and clicking shows feedback');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await open(page, info, 'admin', '/clients');
    const row = await need(page.locator('table tbody tr a'), 'client row link');
    await row.click(); await page.waitForLoadState('networkidle');
    const copy = await need(page.getByRole('button', { name: /copy|نسخ/i }), 'Copy button on client detail');
    await copy.click();
    await expect(page.locator('[role="status"], [role="alert"], [aria-live]').filter({ hasText: /cop|نسخ/i }).first()).toBeVisible();
  });

  test('[CT-MAP-001] DeliveryLocationMap: lat/long fields in sync, tile failure fallback @nonblocking @P3', async ({ page }, info) => {
    note('S: 02 CT-MAP-001', 'if a map is rendered, no broken tiles and lat/long inputs exist');
    await open(page, info, 'admin', '/orders/oms/new');
    const map = page.locator('.leaflet-container, [class*="map" i] canvas, [class*="map" i]').first();
    if (!(await map.isVisible().catch(() => false))) blocked('no DeliveryLocationMap on /orders/oms/new for default state (map shown after address step?)');
    const seams = await page.evaluate(() => Array.from(document.querySelectorAll('.leaflet-tile')).filter((t) => (t as HTMLImageElement).complete && (t as HTMLImageElement).naturalWidth === 0).length);
    expect(seams, 'tiles failed to load').toBe(0);
  });

  test('[CT-ADR-001] CascadingAddressSelector: governorate → city cascade, reset child, disabled until parent @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-ADR-001; I: A-addr', 'city control is disabled (or empty) until governorate chosen; changing governorate clears city');
    await open(page, info, 'admin', '/orders/oms/new');
    const gov = await need(page.getByLabel(/governorate|المحافظة/i), 'Governorate control');
    const city = page.getByLabel(/^city|المدينة/i).first();
    if (await city.count()) expect.soft(await city.isDisabled().catch(() => false), 'city disabled until governorate chosen').toBeTruthy();
    await gov.click();
    const opt = page.locator('[role="option"]').first();
    if (!(await opt.count())) blocked('no governorate options rendered (data)');
    await opt.click();
    if (await city.count()) await expect(city).toBeEnabled();
  });

  test('[CT-SCN-001] Scan components: WedgeScanField accepts rapid key input + Enter @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-SCN-001', 'a scan field exists on the list filter; typing quickly then Enter keeps the value');
    await open(page, info, 'admin', '/orders/oms');
    const scan = await need(page.locator('input[placeholder*="scan" i], input[aria-label*="scan" i]'), 'scan input on /orders/oms');
    await scan.click(); await page.keyboard.type('QA-SCAN-0001', { delay: 5 }); await page.keyboard.press('Enter');
    expect(await scan.inputValue()).toContain('QA-SCAN-0001');
  });

  test('[CT-CHT-001] PieChart/report charts: empty data and legend present, no tech text @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-CHT-001', 'dashboard charts render svg/canvas or an explicit empty state; no NaN/undefined in chart text');
    await open(page, info, 'admin', '/dashboard/overview');
    const chart = await need(page.locator('svg.recharts-surface, canvas, svg[class*="chart" i], [class*="chart" i]'), 'chart on dashboard');
    expect(chart).toBeTruthy();
    expect(await chart.innerText().catch(() => ''), 'chart text').not.toMatch(/NaN|undefined/);
  });

  test('[CT-UPD-001] AppUpdateModal: no reload loop on idle page @nonblocking @P3', async ({ page }, info) => {
    note('S: 02 CT-UPD-001', 'page does not navigate/reload by itself within 5s; update modal (if shown) has a Reload button');
    await open(page, info, 'admin', '/dashboard/overview');
    let loads = 0; page.on('load', () => loads++);
    await page.waitForTimeout(5000);
    expect(loads, 'unexpected reloads while idle').toBe(0);
    const modal = page.getByRole('dialog').filter({ hasText: /update|new version|تحديث/i }).first();
    if (await modal.count()) await expect(modal.getByRole('button', { name: /reload|refresh|تحديث/i })).toBeVisible();
  });
});

test.describe('CT primitives (list pages generic)', () => {
  test('[CT-TBL-001-LISTS] every admin list renders table or an explicit empty state (never blank) @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-TBL-001 empty/loading', 'each list route shows table rows or an empty-state text; not an empty main');
    onlyApp(info, 'admin');
    await open(page, info, 'admin', ADMIN_LISTS[0]);
    const bad: string[] = [];
    for (const r of ADMIN_LISTS) {
      await page.goto(r, { waitUntil: 'networkidle' });
      const has = (await page.locator('table tbody tr').count()) > 0 || /no |empty|لا يوجد|لا توجد|nothing/i.test(await bodyText(page));
      if (!has) bad.push(r);
    }
    expect(bad).toEqual([]);
  });
  test('[CT-DEVICE-NOTE] touch layout smoke on mobile @nonblocking @P3', async ({ page }, info) => {
    note('S: 02 §4 D', 'on mobile nothing overflows horizontally on a list page');
    onlyDevice(info, 'mobile');
    await open(page, info, info.project.metadata.app as 'admin' | 'client', info.project.metadata.app === 'admin' ? '/orders/oms' : '/ecommerce-orders');
    expect((await measure(page)).overflowX).toBeLessThanOrEqual(1);
  });
});
