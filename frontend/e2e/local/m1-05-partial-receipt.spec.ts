import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

import { ACME_ID, api, createDeliveredCodOrder } from '../flows/helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from '../flows/helpers/ui';

/**
 * M1-05 browser checklist (local only, owner rule 2026-12-05).
 * Intentionally placed in frontend/e2e/local/ so GitHub Actions CI does not run it; the M1-05 unit,
 * finance DB and existing flow tests are the CI gates.
 * Run locally against emdad-demo:
 *   BASE_URL=http://localhost:8080 ADMIN_URL=http://localhost:8080 CLIENT_URL=http://localhost:8081 npx playwright test e2e/local/m1-05-partial-receipt.spec.ts --workers=1
 */

/**
 * M1-05 (D-129, D-134): one-click return and partial return receipt.
 * P1 order page: "Arrange return" on a Delivered order (one click + "Are you sure?"), then "Confirm return
 *    receipt": 1 good of 2, the remainder goes to quarantine (preselected). Stock: 1 good back, 1 quarantined.
 * P2 client portal: the return shows good 1 / damaged 1, and no internal location.
 * P3 orders list row menu: "Arrange return" on a Delivered order, then "Confirm Return Receipt" with 0 good,
 *    everything to scrap. The order is Returned and nothing went back to sellable stock.
 * Orders are prepared through the same endpoints as the buttons (manual shipping, no live carrier).
 */

type StockRow = { quantityOnHand: string | number; status: string; location?: { name?: string; type?: string } };

async function stockOf(request: APIRequestContext, productId: string): Promise<StockRow[]> {
  const res = await api<any>(request, 'GET', `/inventory/stock?companyId=${ACME_ID}&productId=${productId}&limit=100`);
  return (Array.isArray(res) ? res : (res?.items ?? res?.data ?? [])) as StockRow[];
}
const sum = (rows: StockRow[], pick: (r: StockRow) => boolean = () => true) =>
  rows.filter(pick).reduce((t, r) => t + Number(r.quantityOnHand), 0);

async function arrangeReturnOnOrderPage(page: Page, orderId: string) {
  await page.goto(`/orders/oms/${orderId}`);
  await page.getByTestId('arrange-return').click();
  await expect(page.getByText('Arrange a return for every unit still with the customer?')).toBeVisible();
  await page.getByTestId('arrange-return-confirm').click();
  await expect(page.getByText(/Return arranged/).first()).toBeVisible();
}

test.describe('M1-05 one-click return and partial receipt (browser)', () => {
  test('P1 order page: arrange return in one click, receive 1 of 2, remainder to quarantine; stock correct', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 7 });
    const before = await stockOf(request, order.productId);
    await loginAdmin(page);

    await arrangeReturnOnOrderPage(page, order.orderId);
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('return_pending_receipt');

    await page.getByRole('button', { name: 'Confirm return receipt' }).click();
    const dialog = page.getByTestId('return-receipt-dialog');
    await expect(dialog).toBeVisible();
    // Starts at full quantity with quarantine preselected for any remainder.
    await expect(page.getByTestId('return-receipt-good-0')).toHaveValue('2');
    await expect(page.getByTestId('return-receipt-remainder-0')).toHaveText('0');
    await page.getByTestId('return-receipt-good-0').fill('3');
    await expect(dialog).toContainText('at most 2');
    await expect(page.getByTestId('return-receipt-confirm')).toBeDisabled();
    await page.getByTestId('return-receipt-good-0').fill('1');
    await expect(page.getByTestId('return-receipt-remainder-0')).toHaveText('1');
    await expect(page.getByTestId('return-receipt-disposition-0')).toHaveValue('quarantine');
    await page.getByTestId('return-receipt-confirm').click();
    await expect(page.getByText(/Return receipt confirmed/).first()).toBeVisible();

    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('returned');
    const after = await stockOf(request, order.productId);
    expect(sum(after) - sum(before), 'both returned units are on hand (nothing dropped)').toBe(2);
    expect(
      sum(after, (r) => r.status === 'quarantined') - sum(before, (r) => r.status === 'quarantined'),
      'the damaged unit is quarantined',
    ).toBe(1);
    expect((await api<any>(request, 'GET', `/cod/by-order/${order.orderId}`)).status).toBe('returned');
  });

  test('P2 client portal: the return shows good and damaged quantities, nothing internal', async ({ browser, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 7 });
    await api(request, 'POST', '/oms/returns/express', { omsOrderIds: [order.orderId], reason: 'Arranged return' });
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    const ret = await api<any>(request, 'GET', `/oms/returns/${detail.activeReturn.id}`);
    await api(request, 'POST', `/oms/orders/${order.orderId}/confirm-return-receipt`, {
      lines: [{ lineId: ret.lines[0].id, goodQuantity: 1, remainderDisposition: 'quarantine' }],
    });

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto(`/ecommerce-orders/returns/${ret.id}`);
    await expect(client.getByTestId('client-return-good-0')).toHaveText('1');
    await expect(client.getByTestId('client-return-damaged-0')).toHaveText('1');
    const body = await client.locator('body').innerText();
    expect(body).not.toMatch(/quarantine|scrap|Damaged returns|Returns bin/i);
    await ctx.close();
  });

  test('P3 orders list row menu: arrange return, then receive 0 good with everything to scrap', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 7 });
    const before = await stockOf(request, order.productId);
    await loginAdmin(page);

    await page.goto(`/orders/oms?search=${order.orderNumber}`);
    await page.getByRole('row').filter({ hasText: order.orderNumber }).getByRole('button', { name: 'Open actions' }).click();
    await page.getByText('Arrange return', { exact: true }).click();
    await page.getByTestId('arrange-return-confirm').click();
    await expect(page.getByText(/Return arranged/).first()).toBeVisible();
    await expect.poll(async () => (await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('return_pending_receipt');

    await page.goto(`/orders/oms?search=${order.orderNumber}`);
    await page.getByRole('row').filter({ hasText: order.orderNumber }).getByRole('button', { name: 'Open actions' }).click();
    await page.getByText('Confirm Return Receipt', { exact: true }).click();
    await expect(page.getByTestId('return-receipt-dialog')).toBeVisible();
    await page.getByTestId('return-receipt-good-0').fill('0');
    await page.getByTestId('return-receipt-disposition-0').selectOption('scrap');
    await page.getByTestId('return-receipt-confirm').click();
    await expect(page.getByText(/Return receipt confirmed/).first()).toBeVisible();

    await expect.poll(async () => (await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('returned');
    const after = await stockOf(request, order.productId);
    expect(sum(after, (r) => r.status === 'available') - sum(before, (r) => r.status === 'available'), 'nothing back in sellable stock').toBe(0);
    expect(sum(after) - sum(before), 'the 2 scrapped units are recorded in a scrap bin').toBe(2);
  });
});
