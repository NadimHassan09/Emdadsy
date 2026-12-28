import { test, expect } from '@playwright/test';

import { createDeliveredCodOrder } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 4 owner checklist (COD lifecycle), clicked in the real admin and client portals.
 * The delivered COD order is prepared through the API (warehouse flow); every checked step is a
 * button a user clicks.
 */

test.describe('M4 COD lifecycle (browser)', () => {
  // D-146 (owner 2026-12-18): staff may now set the COD to 0 (an item broken after delivery); below 0 is
  // still refused and a reason is still required. This replaces the old "0 is refused" check.
  test('FIN-0049 D-146 staff change the COD amount on the COD page; below 0 is refused, 0 is accepted', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 5 });
    await loginAdmin(page);
    await page.goto(`/oms/cod/${order.codRecordId}`);

    await expect(page.getByText('Current amount')).toBeVisible();
    await page.getByRole('button', { name: 'Change COD' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/^Change COD/)).toBeVisible();

    const amount = dialog.getByLabel(/New COD \(USD\), 0 allowed/);
    const reason = dialog.getByLabel('Reason (required)');
    const save = dialog.getByRole('button', { name: 'Save COD' });

    await amount.fill('-1');
    await reason.fill('e2e check');
    await expect(dialog.getByText('The COD cannot be below 0.')).toBeVisible();
    await expect(save).toBeDisabled();

    await amount.fill('8');
    await expect(dialog.getByText(/new COD: \$8\.00/)).toBeVisible();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(fieldValue(page, 'Current amount')).toContainText('8');
    await expect(fieldValue(page, 'Original amount')).toContainText('10');
    await expect(page.getByRole('cell', { name: 'e2e check' })).toBeVisible();

    await page.getByRole('button', { name: 'Change COD' }).click();
    await amount.fill('0');
    await reason.fill('e2e broken after delivery');
    await expect(save).toBeEnabled();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(fieldValue(page, 'Current amount')).toContainText('0');
    await expect(fieldValue(page, 'Original amount')).toContainText('10');
    await expect(page.getByRole('cell', { name: 'e2e broken after delivery' })).toBeVisible();
  });

  test('FIN-0050 FIN-0222 a partial return lowers the COD, keeps Delivered and shows the badge in both portals; the rest marks it returned', async ({ page, request, browser }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 2, unitPrice: 5 });
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await expect(fieldValue(page, 'Current amount')).toContainText('10');

    await returnUnits(page, 1);
    await expect(statusBadge(page)).toContainText('Delivered');
    await expect(page.getByText('Partially delivered').first()).toBeVisible();
    await expect(fieldValue(page, 'Current amount')).toContainText('5');
    await expect(fieldValue(page, 'Original amount')).toContainText('10');

    // Admin orders list.
    await page.goto(`/orders/oms?search=${order.orderNumber}`);
    const row = page.getByRole('row').filter({ hasText: order.orderNumber });
    await expect(row).toContainText('Delivered');
    await expect(row).toContainText('Partially delivered');

    // Client portal: list and order page.
    const clientCtx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await clientCtx.newPage();
    await loginClient(client);
    await client.goto('/ecommerce-orders');
    const clientRow = client.locator('tr, li, a').filter({ hasText: order.orderNumber }).last();
    await expect(clientRow).toContainText('Partially delivered');
    await client.goto(`/ecommerce-orders/${order.orderId}`);
    await expect(client.getByText('Partially delivered').first()).toBeVisible();
    // The client's Cash on delivery page shows the lowered COD for this order.
    await client.goto('/my-profits');
    const codRow = client.getByRole('row').filter({ hasText: order.orderNumber });
    await expect(codRow).toBeVisible();
    // D-165: amounts read "$5.00", so a lira amount can never be mistaken for one.
    await expect(codRow).toContainText('$5.00');
    await expect(codRow).not.toContainText('$10.00');
    await clientCtx.close();

    // Return the last unit: the order is returned and the COD becomes returned.
    await page.goto(`/orders/oms/${order.orderId}`);
    await returnUnits(page, 1);
    await expect(statusBadge(page)).toContainText(/Return(ed| Received)/);
    await expect(page.getByText('Partially delivered')).toHaveCount(0);
    await page.goto(`/oms/cod/${order.codRecordId}`);
    await expect(page.getByTestId('cod-status-readonly')).toContainText(/returned/i);
    await expect(page.getByRole('button', { name: 'Correct amount' })).toHaveCount(0);
  });

  test('FIN-0044 reverting a delivery invalidates the COD; delivering again brings the same record back', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 7 });
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);

    await page.getByRole('button', { name: 'Revert delivery' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Revert to shipped' })).toBeDisabled();
    await dialog.getByLabel('Reason (required)').fill('e2e wrong scan');
    await dialog.getByRole('button', { name: 'Revert to shipped' }).click();
    await expect(dialog).toBeHidden();

    await page.goto(`/oms/cod/${order.codRecordId}`);
    await expect(page.getByTestId('cod-status-readonly')).toContainText(/Invalidated/i);
    await expect(page.getByText('e2e wrong scan')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Correct amount' })).toHaveCount(0);
  });

  test('M1-02 D-126 an Available COD blocks Revert delivery until it is moved back to Pending', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 6 });
    await loginAdmin(page);

    // Staff confirm the cash was received: the COD is Available.
    await page.goto(`/oms/cod/${order.codRecordId}`);
    page.once('dialog', (d) => void d.accept());
    await page.getByLabel('COD status').selectOption('available');
    await expect(page.getByText(/status updated/i).first()).toBeVisible();

    await page.goto(`/orders/oms/${order.orderId}`);
    await page.getByRole('button', { name: 'Revert delivery' }).click();
    let dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Move the COD back to Pending first, then revert the delivery.', { exact: false })).toBeVisible();
    await dialog.getByLabel('Reason (required)').fill('e2e wrong scan');
    await expect(dialog.getByRole('button', { name: 'Revert to shipped' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Back to Pending, the revert goes through (D-126: it still lands on Shipped until M1-01).
    await page.goto(`/oms/cod/${order.codRecordId}`);
    await page.getByLabel('COD status').selectOption('pending');
    await expect(page.getByText(/status updated/i).first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('COD status')).toHaveValue('pending');
    await page.goto(`/orders/oms/${order.orderId}`);
    await page.getByRole('button', { name: 'Revert delivery' }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Move the COD back to Pending first, then revert the delivery.', { exact: false })).toHaveCount(0);
    await dialog.getByLabel('Reason (required)').fill('e2e wrong scan');
    await dialog.getByRole('button', { name: 'Revert to shipped' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('Delivery reverted to shipped.')).toBeVisible();
  });
});

/** Create a return for `qty` units of the order's only product and confirm its warehouse receipt. */
async function returnUnits(page: import('@playwright/test').Page, qty: number) {
  await page.getByRole('button', { name: 'Create return' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Create OMS return' })).toBeVisible();
  await dialog.locator('input[type="number"]').first().fill(String(qty));
  await dialog.getByRole('button', { name: /Confirm \(1 lines?\)/ }).click();
  await expect(page.getByText(/Created 1 return/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm return receipt' }).click();
  // M1-05 (D-134): the button opens the receipt form; it starts at the full quantity.
  await page.getByTestId('return-receipt-confirm').click();
  await expect(page.getByText(/Return receipt confirmed/)).toBeVisible();
}

function statusBadge(page: import('@playwright/test').Page) {
  return page.locator('main').getByText(/^(Delivered|Return Received|Returned|Return Pending Receipt|Shipped)$/).first();
}

/** The value shown next to a field label ("Label" then value, in the same block). */
function fieldValue(
  page: import('@playwright/test').Page,
  label: string,
  scope: import('@playwright/test').Locator = page.locator('main'),
) {
  return scope.getByText(label, { exact: true }).first().locator('xpath=following-sibling::*[1]');
}
