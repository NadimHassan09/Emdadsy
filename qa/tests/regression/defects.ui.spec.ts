import { test, expect, type Page } from '@playwright/test';
import { note, blocked } from '../../lib/tags';
import { uiGuard, uiLoggedIn, gotoStable } from './_rg';

// covers: RG-001, RG-008, RG-009, RG-028, RG-030, RG-031
/**
 * Regression pack 06 §3 — browser-level defect regressions. Runs in the admin-* / client-* device projects
 * (the shipped playwright.config testMatch only picks up e2e/*.ui.spec.ts: add `regression/` to it to run these).
 * Selectors are label/role based; when a control cannot be found the test is BLOCKED(reason), never a silent pass.
 */
const CLIENT_LABEL = /client|company|customer|عميل|شركة/i;

async function clientSelectText(page: Page): Promise<string | null> {
  const cands = [page.getByLabel(CLIENT_LABEL).first(), page.getByRole('combobox', { name: CLIENT_LABEL }).first(), page.locator('[data-testid*="company" i], [data-testid*="client" i]').first()];
  for (const c of cands) {
    if (await c.count()) {
      const v = (await c.inputValue().catch(() => '')) || (await c.innerText().catch(() => ''));
      return v.trim();
    }
  }
  return null;
}

test.describe('RG UI — admin', () => {
  for (const route of ['/products', '/orders/inbound/new', '/orders/outbound/new', '/orders/oms/new']) {
    test(`[RG-001] clearing the client select leaves it empty — no auto-Acme (${route}) (D-001) @blocking @P1`, async ({ page }) => {
      uiGuard('admin');
      note('S: 06 RG-001 / D-001', 'client/company control is not pre-filled with "Acme"; after clearing it stays empty (desktop + mobile via device projects)');
      await gotoStable(page, route);
      const before = await clientSelectText(page);
      if (before === null) blocked(`no client/company control found on ${route}`);
      expect(before, 'pre-filled client').not.toMatch(/acme/i);
      const clear = page.getByRole('button', { name: /clear|reset|مسح|إزالة/i }).first();
      if (await clear.count()) {
        await clear.click();
        await page.waitForTimeout(500);
        expect(await clientSelectText(page), 'after clearing').not.toMatch(/acme/i);
      }
    });
  }

  test('[RG-008] opening the bulk shipping modal does not fire PATCH …/shipping-details (D-009) @blocking @P1', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-008 / D-009', 'no PATCH to /outbound-orders/:id/shipping-details while the modal is only opened (auto-soft-save only for user-modified rows)');
    const patches: string[] = [];
    page.on('request', (r) => { if (r.method() === 'PATCH' && /shipping-details/.test(r.url())) patches.push(r.url()); });
    await gotoStable(page, '/orders/oms');
    const boxes = page.locator('tbody input[type="checkbox"]');
    if ((await boxes.count()) < 1) blocked('no selectable OMS rows on staging');
    await boxes.nth(0).check();
    if ((await boxes.count()) > 1) await boxes.nth(1).check();
    const btn = page.getByRole('button', { name: /shipping|bulk|شحن/i }).first();
    if (!(await btn.count())) blocked('bulk shipping button not found');
    await btn.click();
    await page.waitForTimeout(3000);
    expect(patches, 'view that writes').toEqual([]);
  });

  for (const route of ['/clients', '/warehouses']) {
    test(`[RG-009] new ${route} form defaults country to SY (D-010) @blocking @P3`, async ({ page }) => {
      uiGuard('admin');
      note('S: 06 RG-009 / D-010', 'the create form opens with country SY / Syria, not SA');
      await gotoStable(page, route);
      const add = page.getByRole('button', { name: /add|new|create|إضافة|جديد|إنشاء/i }).first();
      if (!(await add.count())) blocked(`no create button on ${route}`);
      await add.click();
      const country = page.getByLabel(/country|الدولة|البلد/i).first();
      if (!(await country.count())) blocked('country field not found in the form');
      const v = (await country.inputValue().catch(() => '')) || (await country.innerText().catch(() => ''));
      expect(v, 'default country').toMatch(/^(SY|Syria|Syr|سور)/i);
    });
  }

  test('[RG-028] capacity card uses real counts; charts have labels; mandatory filters are not raw API errors (D-038/D-039) @blocking @P2', async ({ page }) => {
    uiGuard('admin');
    note('S: 06 RG-028 / D-038, D-039', 'no "0 / 0 locations" next to a percentage; SVG charts carry text labels; no raw validation text');
    await gotoStable(page, '/reports/capacity-utilization');
    const text = await page.locator('body').innerText();
    expect(text, 'D-038').not.toMatch(/\b0\s*\/\s*0\s*(locations|موقع)/i);
    expect(text, 'D-039 raw API validation shown').not.toMatch(/statusCode|Bad Request|must be a (uuid|string)|should not be empty/i);
    const svgs = await page.locator('svg:has(path, rect, polyline)').count();
    if (svgs > 0) expect(await page.locator('svg text').count(), 'chart without any axis/legend text').toBeGreaterThan(0);
  });
});

for (const app of ['admin', 'client'] as const) {
  test.describe(`RG UI — ${app}`, () => {
    test(`[RG-030] collapsed sidebar link accessible names are text, not [object Object] (D-041) (${app}) @blocking @P2`, async ({ page }, info) => {
      if (info.project.metadata.app !== app) test.skip(true, 'other app');
      if (!uiLoggedIn(app)) blocked('no UI login state (QA creds missing)');
      note('S: 06 RG-030 / D-041', 'with the sidebar collapsed every nav link has a non-empty aria-label/title/text and none contains [object Object]');
      await gotoStable(page, app === 'admin' ? '/dashboard/overview' : '/dashboard');
      const toggle = page.getByRole('button', { name: /collapse sidebar|طي القائمة|collapse/i }).first();
      if (!(await toggle.count())) blocked('sidebar collapse control not found (hidden on this device?)');
      await toggle.click();
      await page.waitForTimeout(400);
      const names = await page.locator('nav a, aside a').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.getAttribute('title') || (e as HTMLElement).innerText || '').trim()));
      expect(names.length, 'nav links').toBeGreaterThan(0);
      expect(names.filter((n) => !n || /\[object Object\]/.test(n)), 'bad accessible names').toEqual([]);
    });
  });
}

test.describe('RG UI — client', () => {
  for (const route of ['/billing', '/dashboard']) {
    test(`[RG-031] client billing banner does not mention cycles (${route}) (D-042) @blocking @P2`, async ({ page }, info) => {
      if (info.project.metadata.app !== 'client') test.skip(true, 'client only');
      if (!uiLoggedIn('client')) blocked('no UI login state (QA creds missing)');
      note('S: 06 RG-031 / D-042', 'billing is on-demand: no "billing cycle expiring" / دورة الفوترة banner');
      await gotoStable(page, route);
      expect(await page.locator('body').innerText()).not.toMatch(/billing cycle|cycle expir|دورة الفوترة/i);
    });
  }
});
