import { test, expect, type Page } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { uiGuard, gotoStable, isMobile } from './_rg';

// covers: RG-116, RG-117, RG-118, RG-128, RG-130
/**
 * Regression pack 06 §4 — browser-level requirement regressions (admin-* device projects).
 * Not matched by the shipped playwright.config testMatch (only e2e/*.ui.spec.ts): add `regression/` to it to execute.
 */
const COMPANY = /client|company|customer|عميل|شركة/i;
const companySelect = (page: Page) => page.getByRole('combobox', { name: COMPANY }).first();

test.describe('RG requirements — UI (admin)', () => {
  test('[RG-116] company selector keeps the chosen company and never resets to Acme, also on phone (B18) @blocking @P1', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-116 (E2E-OMS-001 mobile)', 'pick a non-Acme company, navigate away and back: the selector still shows it, never Acme');
    await gotoStable(page, '/orders/oms');
    const sel = companySelect(page);
    if (!(await sel.count())) blocked('company selector not found (needs a combobox labelled client/company)');
    await sel.click();
    const options = page.getByRole('option');
    const n = await options.count();
    let chosen = '';
    for (let i = 0; i < n; i++) {
      const t = ((await options.nth(i).innerText()) || '').trim();
      if (t && !/acme/i.test(t) && !/all|الكل/i.test(t)) { chosen = t; await options.nth(i).click(); break; }
    }
    if (!chosen) blocked('no non-Acme company option available to select');
    await page.waitForTimeout(500);
    await gotoStable(page, '/products');
    await gotoStable(page, '/orders/oms');
    const after = ((await companySelect(page).inputValue().catch(() => '')) || (await companySelect(page).innerText())).trim();
    expect(after, 'selector reset to Acme').not.toMatch(/acme/i);
    expect(after, 'selection lost').toContain(chosen.slice(0, 12));
  });

  test('[RG-117] OMS list has a Contents column and copy buttons (B19) @blocking @P2', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-117 (E2E-OMS-014)', 'a "Contents/المحتويات" column header exists; at least one copy button is present when rows exist');
    await gotoStable(page, '/orders/oms');
    await expect(page.locator('th', { hasText: /contents|المحتويات|items|المنتجات/i }).first(), 'Contents column').toBeAttached();
    if ((await page.locator('tbody tr').count()) < 1) blocked('no rows to show copy buttons');
    expect(await page.locator('button[aria-label*="copy" i], button[title*="copy" i], button[aria-label*="نسخ"], button[title*="نسخ"]').count(), 'copy buttons').toBeGreaterThan(0);
  });

  test('[RG-118] OMS list offers group-by (page scoped) (B20) @blocking @P2', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-118 (E2E-OMS-014)', 'a "Group by / تجميع" control exists on the OMS list');
    await gotoStable(page, '/orders/oms');
    await expect(page.getByText(/group by|تجميع حسب|تجميع/i).first()).toBeAttached();
  });

  test('[RG-128] searchable dropdowns; colour-coded buttons — Reset/Clear is not red (owner #18) @blocking @P2', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-128 (LB-06, LB-14); V-003', 'a filter dropdown accepts typing; Reset/Clear buttons are not red (red = destructive only)');
    await gotoStable(page, '/orders/oms');
    const reset = page.getByRole('button', { name: /^(reset|clear|إعادة تعيين|مسح)/i }).first();
    if (!(await reset.count())) blocked('no Reset/Clear button on the OMS list');
    const rgb = await reset.evaluate((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.color, s.borderColor].join(' '); });
    const reds = [...rgb.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)].filter((m) => +m[1] > 170 && +m[2] < 90 && +m[3] < 90);
    expect(reds, `Reset button is red: ${rgb}`).toEqual([]);
    const cb = page.getByRole('combobox').first();
    if (!(await cb.count())) blocked('no dropdown to test searching');
    await cb.click();
    expect(await page.locator('[role="combobox"] input, input[role="combobox"], [role="listbox"] input, input[type="search"]').count(), 'no way to type-to-filter').toBeGreaterThan(0);
  });

  test('[RG-130] sidebar collapses and pages use the full width (owner #21) @blocking @P2', async ({ page }) => {
    uiGuard('admin');
    if (isMobile()) test.skip(true, 'sidebar is a drawer on phones');
    note('S: 06 RG-130 (VIS)', 'collapse → main grows by ≥ 40px; with the sidebar collapsed the main content reaches within 64px of the right edge (no max-width cap)');
    await gotoStable(page, '/orders/oms');
    const main = page.locator('main').first();
    if (!(await main.count())) blocked('no <main> landmark');
    const before = (await main.boundingBox())!;
    const toggle = page.getByRole('button', { name: /collapse sidebar|طي القائمة|collapse/i }).first();
    if (!(await toggle.count())) blocked('sidebar collapse control not found');
    await toggle.click();
    await page.waitForTimeout(500);
    const after = (await main.boundingBox())!;
    const vw = page.viewportSize()!.width;
    expect(after.width - before.width, 'main did not grow after collapse').toBeGreaterThanOrEqual(40);
    expect(vw - (after.x + after.width), 'unused right margin').toBeLessThanOrEqual(64);
  });
});
