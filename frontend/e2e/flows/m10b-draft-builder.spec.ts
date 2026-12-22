import { test, expect, type Page } from '@playwright/test';

import { ACME_ID, api, createDeliveredCodOrder, ensureAcmePlan } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient, pickClient } from './helpers/ui';

/**
 * Milestone 10 part B owner checklist (draft builder), clicked in the real admin and client portals with
 * the go-live switch on. Orders come through the warehouse flow (API), their COD is confirmed
 * Available like staff do, then the settlement is built and settled in the pages. Labels come from
 * SettlementsPage, SettlementDetailPage (EligibleItemsPanel), OmsCodPage and the client SettlementsPages.
 */

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A delivered COD order of Acme whose COD is Available: ready to settle (COD 10.00). */
async function availableOrder(page: Page) {
  const order = await createDeliveredCodOrder(page.request, { quantity: 2, unitPrice: 5 });
  await api(page.request, 'PATCH', `/cod/records/${order.codRecordId}/status`, { status: 'available' });
  return order;
}

function lineRow(page: Page, text: string) {
  return page.getByRole('row').filter({ hasText: text });
}

test.describe('M10 part B draft builder (browser)', () => {
  test.beforeAll(async ({ request }) => {
    await ensureAcmePlan(request);
    const features = await api<{ settlementsEnabled: boolean }>(request, 'GET', '/finance/features');
    expect(features.settlementsEnabled, 'the e2e stack runs with the settlements switch on').toBe(true);
  });

  test('FIN-0094 FIN-0095 building a draft adds the Available COD order at its fixed price; a removed line is ready to settle again', async ({ page }) => {
    const order = await availableOrder(page);
    await loginAdmin(page);
    await page.goto('/finance/settlements');
    await page.getByTestId('settlement-new-open').click(); // v5: the create form opens in a side sheet
    await pickClient(page, page.getByTestId('settlement-new-company'), ACME_ID);
    await page.getByTestId('settlement-build').click();
    await expect(page).toHaveURL(/\/finance\/settlements\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('settlement-status')).toContainText('Draft');

    // The built draft holds every eligible Acme item of the earlier flows. Owner 2026-12-07: the paged mixed
    // table is gone; the per-type tables list every line (no page size to pick).
    await expect(page.getByTestId('statement-table-oms')).toBeVisible();
    const row = lineRow(page, order.orderNumber).filter({ has: page.getByTestId('settlement-line-remove') });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('10.00');
    await expect(page.getByTestId('statement-overview')).toContainText('OMS orders');
    // The order is on this draft, so it is not offered again.
    await expect(page.getByTestId('settlement-eligible-row').filter({ hasText: order.orderNumber })).toHaveCount(0);

    await row.getByTestId('settlement-line-remove').click();
    await expect(page.getByTestId('settlement-eligible-row').filter({ hasText: order.orderNumber })).toHaveCount(1);

    // Cancelling frees every item of the built draft for the other flows (and is the M10 cancel path).
    await page.getByTestId('settlement-cancel-reason').fill(`flow cleanup ${unique()}`);
    await page.getByTestId('settlement-cancel').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Cancelled');
  });

  test('FIN-0105 FIN-0128 FIN-0141 an item added from the panel is settled: the COD links to the settlement and the client sees the order line', async ({ page, browser }) => {
    const order = await availableOrder(page);
    await loginAdmin(page);
    await page.goto('/finance/settlements');
    await page.getByTestId('settlement-new-open').click(); // v5: the create form opens in a side sheet
    await pickClient(page, page.getByTestId('settlement-new-company'), ACME_ID);
    await page.getByTestId('settlement-create').click();
    await expect(page).toHaveURL(/\/finance\/settlements\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop()!;

    const offered = page.getByTestId('settlement-eligible-row').filter({ hasText: order.orderNumber });
    await expect(offered).toHaveCount(1);
    await offered.getByRole('checkbox').check();
    await page.getByTestId('settlement-eligible-add').click();
    await expect(page.getByTestId('settlement-net')).not.toHaveText('0.00');
    await expect(lineRow(page, order.orderNumber).filter({ has: page.getByTestId('settlement-line-remove') })).toHaveCount(1);

    await page.getByTestId('settlement-issue').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Issued');
    const reference = `TRX-${unique()}`;
    await page.getByTestId('settlement-payment-reference').fill(reference);
    await page.getByTestId('settlement-settle').click();
    await expect(page.getByTestId('settlement-status')).toContainText('Settled');
    const number = (await api<{ number: string }>(page.request, 'GET', `/finance/settlements/${id}`)).number;

    // FIN-0128: the COD page shows the settled COD with a link to its settlement.
    await page.goto('/oms/cod?status=settled');
    const codRow = lineRow(page, order.orderNumber);
    await expect(codRow.getByTestId('cod-settlement-link')).toHaveText(number);
    await codRow.getByTestId('cod-settlement-link').click();
    await expect(page).toHaveURL(new RegExp(`/finance/settlements/${id}$`));

    // FIN-0141: the client sees the order line in its own sign.
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto(`/settlements/${id}`);
    await expect(client.getByTestId('client-settlement-status')).toHaveText('Settled');
    // Owner 2026-12-07: no By type tab; the per-type tables are always on the page.
    await expect(client.getByTestId('client-statement-tab-tables')).toHaveCount(0);
    await expect(client.getByTestId('client-statement-table-oms')).toContainText(order.orderNumber);
    await expect(client.getByText(/carrier cost|margin/i)).toHaveCount(0);
    await ctx.close();
  });
});
