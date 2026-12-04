import { test, expect } from '@playwright/test';

import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/** Milestones 2 and 3 owner checklist items that are visible in the portals. */

test.describe('M2 and M3 finance pages (browser)', () => {
  test('FIN-0009 finance writers open Finance > Needs attention from the menu', async ({ page }) => {
    await loginAdmin(page);
    await page.goto('/finance/overview');
    await page.getByRole('link', { name: 'Needs attention' }).first().click();
    await expect(page).toHaveURL(/\/finance\/needs-attention/);
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
  });

  test('FIN-0003 the client invoices page has no Draft card', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const page = await ctx.newPage();
    await loginClient(page);
    await page.goto('/invoices');
    // Milestone 13 (D-124): the flows stack runs with settlements on, so the invoices page is hidden
    // altogether; no Draft (or any invoice) card can show.
    await expect(page).toHaveURL(/\/settlements$/);
    await expect(page.getByText('Draft', { exact: true })).toHaveCount(0);
    await ctx.close();
  });

  test('FIN-0011 the client product form has no weight or dimension fields', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const page = await ctx.newPage();
    await loginClient(page);
    await page.goto('/products/new');
    await expect(page.locator('form').first()).toBeVisible();
    await expect(page.getByLabel(/weight/i)).toHaveCount(0);
    await expect(page.getByLabel(/length|width|height/i)).toHaveCount(0);
    await ctx.close();
  });
});
