import { test, expect, type Page } from '@playwright/test';

import { createCancelledOrder, createDeliveredCodOrder } from './helpers/setup';
import { loginAdmin } from './helpers/ui';

/**
 * Milestone 9 owner checklist (Eligibility), clicked in the admin portal: Finance > Eligible items
 * shows what can go on a client's settlement and why other orders cannot. Orders are prepared
 * through the API (warehouse flow); every checked step is a page a user opens or a button a user clicks.
 */

async function openEligibleItems(page: Page) {
  await page.goto('/finance/eligibility');
  await expect(page.getByRole('heading', { name: 'Eligible items' }).first()).toBeVisible();
  await expect(page.getByText('Choose a client to see its eligible items.')).toBeVisible();
  const client = page.getByLabel('Client');
  await expect(client.locator('option', { hasText: 'Acme' }).first()).toBeAttached();
  const value = await client.locator('option', { hasText: 'Acme' }).first().getAttribute('value');
  await client.selectOption(value!);
}

function eligibleRow(page: Page, orderNumber: string) {
  return page.getByRole('row').filter({ hasText: orderNumber });
}

test.describe('M9 eligible items (browser)', () => {
  test('FIN-0080 FIN-0078 a delivered COD order becomes eligible only once its COD is Available; the inbound that stocked it is eligible', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 5 });
    await loginAdmin(page);

    await openEligibleItems(page);
    const pendingRow = eligibleRow(page, order.orderNumber);
    await expect(pendingRow).toHaveCount(1);
    await expect(pendingRow).toContainText('COD is not Available yet');
    await expect(page.getByRole('row').filter({ hasText: 'Inbound completed' }).first()).toBeVisible();

    // COD page: staff confirm the cash arrived (Available).
    await page.goto(`/oms/cod/${order.codRecordId}`);
    page.once('dialog', (d) => void d.accept());
    await page.getByLabel('COD status').selectOption('available');
    await expect(page.getByText('COD status updated.').or(page.getByText(/status updated/i)).first()).toBeVisible();

    await openEligibleItems(page);
    const row = eligibleRow(page, order.orderNumber);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Delivered, COD Available');
    await expect(row).toContainText('10.00 USD');
    await expect(page.getByTestId('eligibility-totals')).toContainText('Available COD');
  });

  test('FIN-0184 a cancelled order that left the warehouse is never eligible', async ({ page, request }) => {
    const cancelled = await createCancelledOrder(request, { dispatched: true });
    await loginAdmin(page);
    await openEligibleItems(page);

    const rows = eligibleRow(page, cancelled.orderNumber);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Cancelled: never eligible');
    await expect(rows).not.toContainText('Delivered');
  });

  test('FIN-0081 a returned order is eligible for fees only after the return is received', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 6 });
    await loginAdmin(page);

    // Order page: create a return for the whole order; before receipt it is not eligible.
    await page.goto(`/orders/oms/${order.orderId}`);
    await page.getByRole('button', { name: 'Create return' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Create OMS return' })).toBeVisible();
    await dialog.locator('input[type="number"]').first().fill('1');
    await dialog.getByRole('button', { name: /Confirm \(1 lines?\)/ }).click();
    await expect(page.getByText(/Created 1 return/)).toBeVisible();

    await openEligibleItems(page);
    await expect(eligibleRow(page, order.orderNumber)).toContainText('Return not received by the warehouse yet');

    await page.goto(`/orders/oms/${order.orderId}`);
    await page.getByRole('button', { name: 'Confirm return receipt' }).click();
    // M1-05 (D-134): the button opens the receipt form; it starts at the full quantity.
    await page.getByTestId('return-receipt-confirm').click();
    await expect(page.getByText(/Return receipt confirmed/)).toBeVisible();

    await openEligibleItems(page);
    const row = eligibleRow(page, order.orderNumber);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Returned: fees only');
  });

  test('FIN-0076 a period that ends before today hides the items of today; an end before the start is refused', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 3 });
    await loginAdmin(page);
    await openEligibleItems(page);
    // The inbound that stocked the product today is eligible today.
    const count = page.getByTestId('eligibility-count');
    await expect(count).toHaveText(/^\d+$/);
    const all = Number(await count.innerText());
    expect(all).toBeGreaterThan(0);

    await page.getByLabel('From', { exact: true }).fill('2020-01-01');
    await page.getByLabel('To', { exact: true }).fill('2020-01-31');
    await expect(count).not.toHaveText(String(all));
    expect(Number(await count.innerText())).toBeLessThan(all);
    // Not-eligible orders are listed whatever the period, with their reason.
    await expect(eligibleRow(page, order.orderNumber)).toContainText('COD is not Available yet');

    await page.getByLabel('From', { exact: true }).fill('2020-02-01');
    await expect(page.getByText('The end date must be on or after the start date.')).toBeVisible();
  });
});
