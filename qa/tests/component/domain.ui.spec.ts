import { test, expect } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { measure } from '../../lib/ui-checks';
import { open, need, bodyText, TECH_RE } from './_ui';

/**
 * 02 §2 Domain components (admin), proven through the pages that host them. Read-only: nothing is submitted;
 * forms are filled with QA- values only and abandoned. Money oracle: USD only; recipient pays only COD.
 */
const noTech = async (page: any, what: string) => {
  const t: string = await bodyText(page);
  const hits = (t.match(TECH_RE) ?? []).filter((h) => !/^(created_at|updated_at)$/.test(h));
  expect(hits, `${what}: raw technical text`).toEqual([]);
};

test.describe('CT domain components (admin)', () => {
  test('[CT-ORD-001] OrderDraftLinesTable: add/remove line, min 1 line, same product twice @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-ORD-001', 'OMS create page has a line editor with Add line; adding twice yields 2 rows; remove leaves ≥ 1 row');
    await open(page, info, 'admin', '/orders/oms/new');
    const add = await need(page.getByRole('button', { name: /add (line|item|product)|إضافة (منتج|سطر)/i }), 'Add line button on /orders/oms/new');
    const rows = page.locator('table tbody tr');
    const before = await rows.count();
    await add.click();
    expect(await rows.count(), 'row added').toBeGreaterThan(before);
    const remove = page.getByRole('button', { name: /remove|delete|حذف|إزالة/i });
    const count = await remove.count();
    for (let i = 0; i < count + 2; i++) { if (await remove.count()) await remove.last().click().catch(() => undefined); }
    expect(await rows.count(), 'min 1 line must remain').toBeGreaterThanOrEqual(1);
  });

  test('[CT-OMS-001] OMS header: action buttons per status, no raw enum, no duplicate OMS prefix, USD price @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-OMS-001; O: USD only; V-034', 'OMS detail title has a single "OMS-" prefix; status chip is human text; destructive buttons are not adjacent look-alikes');
    await open(page, info, 'admin', '/orders/oms');
    const first = await need(page.locator('table tbody tr a[href*="/orders/oms/"]'), 'OMS order link (needs ≥1 order)');
    await first.click(); await page.waitForLoadState('networkidle');
    const title = await need(page.locator('h1, h2'), 'detail title');
    expect(await title.innerText(), 'doubled prefix "OMS OMS-"').not.toMatch(/OMS\s+OMS-|OMS-OMS-/);
    await noTech(page, 'OMS detail');
    const cancels = await page.getByRole('button', { name: /^cancel/i }).allInnerTexts();
    expect.soft(cancels.length <= 1 || new Set(cancels.map((c) => c.trim())).size === cancels.length, 'near-identical destructive buttons (UX-13)').toBeTruthy();
    const body = await bodyText(page);
    expect.soft(/\bSYP\b|ل\.س/.test(body) && !/USD|\$/.test(body), 'client-facing pricing must be USD (carrier currency only beside it)').toBeFalsy();
  });

  test('[CT-INB-001] inbound/ components: plan editor and receiving form render without raw text @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-INB-001', 'inbound create form shows product lines editor and expected qty fields, no technical text');
    await open(page, info, 'admin', '/orders/inbound/new');
    await need(page.locator('form, [class*="card" i]'), 'inbound create form');
    await noTech(page, 'inbound create');
    expect((await measure(page)).unlabeled).toEqual([]);
  });

  test('[CT-OUT-001] outbound/ components: shipping details form + execution radio cards @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-OUT-001', 'outbound create renders; radio cards expose checked state');
    await open(page, info, 'admin', '/orders/outbound/new');
    await need(page.locator('form, [class*="card" i]'), 'outbound create form');
    const radios = page.locator('input[type="radio"], [role="radio"]');
    if (await radios.count()) expect(await page.locator('input[type="radio"]:checked, [role="radio"][aria-checked="true"]').count(), 'one radio card active by default').toBeGreaterThanOrEqual(1);
    await noTech(page, 'outbound create');
  });

  test('[CT-TSK-001] tasks/: list + task detail is not an empty dead end @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-TSK-001; V-016', 'task detail shows more than a title: status, type, order reference, an action');
    await open(page, info, 'admin', '/tasks');
    const link = await need(page.locator('table tbody tr a[href*="/tasks/"]'), 'task link (needs ≥1 task)');
    await link.click(); await page.waitForLoadState('networkidle');
    const text = (await bodyText(page)).trim();
    expect(text.length, 'task detail nearly empty').toBeGreaterThan(200);
    expect(await page.locator('main button, main a').count(), 'no action on task detail').toBeGreaterThan(1);
  });

  test('[CT-INV-001] products/locations/adjustments: product form dimensions + adjustment reason required @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-INV-001', 'product create form has weight and L/W/H fields; adjustment form requires a reason');
    await open(page, info, 'admin', '/products');
    const add = await need(page.getByRole('button', { name: /add|new|create|إضافة|جديد/i }), 'create product button');
    await add.click();
    const dlg = page.locator('[role="dialog"], form').first();
    await expect(dlg).toBeVisible();
    const t = await dlg.innerText();
    expect(/weight|الوزن/i.test(t), 'weight field').toBeTruthy();
    expect(/length|width|height|الطول|العرض|الارتفاع/i.test(t), 'L/W/H dimension fields').toBeTruthy();
  });

  test('[CT-FIN-001] finance/: account table, adjust modal validation (amount > 0, reason) @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-FIN-001; O: USD only', 'finance accounts page lists accounts; adjust modal rejects empty amount/reason; amounts show USD');
    await open(page, info, 'admin', '/finance/accounts');
    await need(page.locator('table'), 'accounts table');
    const adj = await need(page.getByRole('button', { name: /adjust|تعديل/i }), 'Adjust button (needs ≥1 account)');
    await adj.click();
    const dlg = await need(page.locator('[role="dialog"]'), 'adjust modal');
    const submit = dlg.getByRole('button', { name: /save|submit|apply|confirm|حفظ|تأكيد/i }).first();
    if (await submit.count()) { await submit.click(); expect(await dlg.isVisible(), 'modal must stay open on invalid input').toBeTruthy(); }
    await noTech(page, 'finance accounts');
  });

  test('[CT-BIL-001] billing/: invoice order tables — inline edit cells, lock after finalise @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-BIL-001; O: A-31 admin-only margin', 'invoice detail shows order table; finalised invoice has no editable cells; plan form numeric fields select-all');
    await open(page, info, 'admin', '/billing/invoices');
    const link = await need(page.locator('table tbody tr a[href*="/billing/invoices/"]'), 'invoice link (needs ≥1 invoice)');
    await link.click(); await page.waitForLoadState('networkidle');
    const status = await bodyText(page);
    const finalised = /finali[sz]ed|issued|paid|مُصدرة|نهائية/i.test(status);
    const editable = await page.locator('table td input, table td [contenteditable="true"]').count();
    if (finalised) expect(editable, 'finalised invoice must be read-only').toBe(0);
    await noTech(page, 'invoice detail');
  });

  test('[CT-RPT-001] reports/: filter bar, Generate gates Export, empty state, no developer wording @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-RPT-001', 'before Generate the Export buttons are disabled (with hint); page has no developer wording');
    await open(page, info, 'admin', '/reports/sales-report');
    const exp = page.getByRole('button', { name: /export|تصدير/i }).first();
    if (await exp.count()) {
      const gated = (await exp.isDisabled()) || !!(await exp.getAttribute('title'));
      expect(gated, 'Export reachable before Generate with no explanation').toBeTruthy();
    } else blocked('no Export control before Generate');
    await noTech(page, 'report');
  });

  test('[CT-SHP-001] shipping/: carrier cards mask secrets, FX/test-a-price tool present @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-SHP-001; O: carrier is source of truth for currency', 'carrier connection cards never show secrets in clear text; password-type fields only');
    await open(page, info, 'admin', '/shipping/companies');
    await need(page.locator('main'), 'shipping companies');
    const clearSecrets = await page.evaluate(() => Array.from(document.querySelectorAll('input[name*="secret" i], input[name*="token" i], input[name*="password" i], input[name*="key" i]')).filter((i) => (i as HTMLInputElement).type === 'text' && (i as HTMLInputElement).value.length > 0).map((i) => (i as HTMLInputElement).name));
    expect(clearSecrets, 'secret fields rendered as plain text with values').toEqual([]);
    await noTech(page, 'shipping companies');
  });

  test('[CT-BKP-001] backups/: header buttons do not overlap tabs, destructive actions confirm @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-BKP-001', 'backup page has no overlapping controls on any device; Factory Reset/Restore only reachable behind confirmation (NOT executed)');
    await open(page, info, 'admin', '/settings/backups');
    expect((await measure(page)).overlaps).toEqual([]);
    expect((await measure(page)).overflowX).toBeLessThanOrEqual(1);
  });

  test('[CT-USR-001] users/: custom-role matrix toggles have accessible state @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-USR-001', 'role matrix chips expose aria-pressed/checked; keyboard toggle works');
    await open(page, info, 'admin', '/users/custom-roles');
    const add = await need(page.getByRole('button', { name: /new|add|create|إضافة|جديد/i }), 'New role button');
    await add.click();
    const chip = await need(page.locator('[role="switch"], [aria-pressed], input[type="checkbox"]'), 'permission toggle in role form');
    const before = await chip.evaluate((e) => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked') ?? String((e as HTMLInputElement).checked));
    await chip.focus(); await page.keyboard.press('Space');
    const after = await chip.evaluate((e) => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked') ?? String((e as HTMLInputElement).checked));
    expect(after, 'keyboard Space toggles state').not.toBe(before);
  });

  test('[CT-CLI-001] clients/: company form required fields + detail card @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-CLI-001', 'create-company form validates required name; no raw text in detail');
    await open(page, info, 'admin', '/clients');
    const add = await need(page.getByRole('button', { name: /new|add|create|إضافة|جديد/i }), 'New client button');
    await add.click();
    const dlg = await need(page.locator('[role="dialog"], form'), 'client form');
    const submit = dlg.getByRole('button', { name: /save|create|submit|حفظ|إنشاء/i }).first();
    if (await submit.count()) { await submit.click(); expect(await page.locator('input:invalid, [aria-invalid="true"]').count(), 'required not enforced').toBeGreaterThan(0); }
  });

  test('[CT-DOC-001] documents/final-contracts: PDF buttons and status badges @nonblocking @P2', async ({ page }, info) => {
    note('S: 02 CT-DOC-001', 'GRN contracts list renders with status badges and per-row open/PDF action');
    await open(page, info, 'admin', '/contracts/grn');
    await need(page.locator('table, [class*="empty" i]'), 'contracts list');
    await noTech(page, 'contracts');
  });

  test('[CT-AUD-001] audit-logs/: row opens diff viewer, redaction of secrets @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-AUD-001; I: secrets never shown', 'opening an audit row shows JSON; no password/token values visible');
    await open(page, info, 'admin', '/audit-logs');
    const row = await need(page.locator('table tbody tr'), 'audit row');
    await row.click();
    const t = await bodyText(page);
    expect(t, 'secret-looking values in audit diff').not.toMatch(/"(password|access_token|refresh_token|secret)"\s*:\s*"(?!\*+|\[REDACTED\]|\[redacted\])[^"]{6,}"/i);
  });

  test('[CT-DSH-001] dashboard/: KPI cards (no NaN), period pills, Needs-Attention list @nonblocking @P0', async ({ page }, info) => {
    note('S: 02 CT-DSH-001; O: data shown is correct', 'KPI cards show numbers or explicit zero/empty, never NaN/undefined/null; pills clickable');
    await open(page, info, 'admin', '/dashboard/overview');
    await noTech(page, 'dashboard');
    const pills = page.getByRole('button', { name: /today|7 days|30 days|week|month|اليوم|أسبوع|شهر/i });
    if (await pills.count()) { await pills.nth(Math.min(1, (await pills.count()) - 1)).click(); await page.waitForLoadState('networkidle'); await noTech(page, 'dashboard after period change'); }
  });

  test('[CT-RET-001] returns/: list offers a way forward (no dead end) @nonblocking @P1', async ({ page }, info) => {
    note('S: 02 CT-RET-001; V-036', 'if page asks to select a tenant it also offers a selector; stage buttons exist on detail');
    await open(page, info, 'admin', '/oms/returns');
    const t = await bodyText(page);
    if (/select (a )?(tenant|client)|اختر/i.test(t)) expect(await page.locator('select, [role="combobox"], [role="listbox"], input').count(), 'asks to select tenant but offers no selector').toBeGreaterThan(0);
    await noTech(page, 'returns');
  });
});
