import { test, expect } from '@playwright/test';

import { ACME_ID, api, createStockedProduct } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 15 owner checklist (resource volume, informational only), clicked in the real admin and
 * client portals. Stock comes from a real inbound order. Labels come from VolumeAllocationPanel,
 * InvoiceBreakdownPanel (lib/storage-volume.ts) and the client BillingPage (lib/storage-volume.ts).
 */

test.describe('M15 resource volume (browser)', () => {
  test('FIN-0151 the admin plan page shows consumption from stock and flags a product without dimensions', async ({ page, request }) => {
    await createStockedProduct(request, 5);
    const unmeasured = await createStockedProduct(request, 4, { measured: false });

    // Same endpoint as the plan page's storage panel.
    const storage = await api<any>(request, 'GET', `/billing/companies/${ACME_ID}/storage`);
    expect(Number(storage.usedStorageCbm)).toBeGreaterThan(0);
    expect(storage.informational).toBe(true);
    const missing: any[] = storage.missingDimensionProducts ?? [];
    expect(missing.some((p) => p.productId === unmeasured.productId), 'the unmeasured product is flagged').toBe(true);

    await loginAdmin(page);
    await page.goto(`/billing/plans/${ACME_ID}`);
    await expect(page.getByText('Used Storage', { exact: true })).toBeVisible();
    await expect(page.getByText(/Volume is shown for information only and is never charged/)).toBeVisible();
    const flag = page.getByRole('status').filter({ hasText: /in stock (has|have) no dimensions/ });
    await expect(flag).toBeVisible();
    await expect(flag).toContainText(missing.length === 1 ? '1 product in stock' : `${missing.length} products in stock`);
  });

  test('FIN-0151 the invoice storage view is information only and offers no invoice line', async ({ page, request }) => {
    await createStockedProduct(request, 3, { measured: false });
    const preview = await api<any>(request, 'GET', `/billing/storage-usage?clientId=${ACME_ID}`);
    expect(preview.informational).toBe(true);
    expect(preview.amount).toBeUndefined();
    expect(preview.rateUsd).toBeUndefined();
    expect(preview.missingDimensionCount).toBeGreaterThan(0);

    await loginAdmin(page);
    // Milestone 13 (D-124): the flows stack runs with settlements on, so the invoice page is hidden.
    await page.goto('/billing/invoices/on-demand');
    await expect(page).toHaveURL(/\/finance\/settlements$/);
    await expect(page.getByRole('button', { name: 'Calculate storage' })).toHaveCount(0);
  });

  test('FIN-0151 the client billing page shows used volume and flags products without dimensions', async ({ browser, request }) => {
    await createStockedProduct(request, 2, { measured: false });
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto('/billing');
    await expect(client.getByText('Warehouse capacity')).toBeVisible();
    await expect(client.getByText(/Used: [\d.,]+/)).toBeVisible();
    await expect(
      client.getByRole('status').filter({ hasText: /in stock (has|have) no dimensions, so (its|their) volume is not counted/ }),
    ).toBeVisible();
    await ctx.close();
  });
});
