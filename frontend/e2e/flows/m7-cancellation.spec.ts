import { test, expect, type Page } from '@playwright/test';

import { createDispatchedCodOrder } from './helpers/carrier';
import { api, createDeliveredCodOrder, createWaitingOrder } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 7 owner checklist (cancellation and revert), clicked in the real admin and client
 * portals. Orders are prepared through the same endpoints as the buttons; every checked step is a
 * button a user clicks.
 */

async function cancelFromOrderPage(page: Page, reason: string) {
  await page.getByTestId('cancel-order').click();
  const dialog = page.getByTestId('cancel-order-dialog');
  await expect(dialog).toBeVisible();
  const next = page.getByTestId('cancel-order-continue');
  await expect(next).toBeDisabled();
  await page.getByTestId('cancel-order-reason').fill('ab');
  await expect(next).toBeDisabled();
  await page.getByTestId('cancel-order-reason').fill(reason);
  await next.click();
  await expect(page.getByTestId('cancel-order-sure')).toContainText('Are you sure?');
  await page.getByTestId('cancel-order-confirm').click();
  await expect(page.getByText('Order cancelled.')).toBeVisible();
}

test.describe('M7 cancellation and revert (browser)', () => {
  test('FIN-0181 FIN-0183 staff cancel with a reason and "Are you sure?"; the reason shows on the order and in the cancelled list', async ({ page, request }) => {
    const order = await createWaitingOrder(request);
    await api(request, 'POST', `/oms/orders/${order.orderId}/confirm`);
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await cancelFromOrderPage(page, 'customer changed the address');

    await expect(page.getByTestId('cancellation-reason')).toHaveText('customer changed the address');
    await expect(page.getByTestId('cancellation-actor')).toContainText('Warehouse team');
    await expect(page.getByTestId('cancellation-stock')).toContainText('No stock had left the shelf.');

    await page.goto(`/orders/oms?search=${order.orderNumber}`);
    const row = page.getByRole('row').filter({ hasText: order.orderNumber });
    await expect(row.getByTestId('cancellation-reason-cell')).toHaveText('customer changed the address');
  });

  test('FIN-0193 FIN-0185 a dispatched order without a live shipment gets its stock back at cancel; the revert shows what comes back and takes it again', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await cancelFromOrderPage(page, 'customer refused on the phone');
    await expect(page.getByTestId('cancellation-stock')).toContainText('The stock was put back.');

    await page.getByTestId('revert-cancel').click();
    await expect(page.getByTestId('revert-cancel-summary')).toContainText('taken again from the same locations');
    const next = page.getByTestId('revert-cancel-continue');
    await expect(next).toBeDisabled();
    await page.getByTestId('revert-cancel-reason').fill('customer called back');
    await next.click();
    await expect(page.getByTestId('revert-cancel-sure')).toContainText(`Are you sure? ${order.orderNumber} goes back to`);
    await page.getByTestId('revert-cancel-confirm').click();
    await expect(page.getByText('Cancellation reverted.')).toBeVisible();

    const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(detail.status).not.toBe('cancelled');
  });

  test('FIN-0216 FIN-0204 a Delivered order is cancelled with a COD warning; its stock waits until "Goods are back"', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 11 });
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await page.getByTestId('cancel-order').click();
    await expect(page.getByTestId('cancel-order-delivered-warning')).toContainText('COD will be invalidated');
    await page.getByTestId('cancel-order-reason').fill('customer paid twice');
    await page.getByTestId('cancel-order-continue').click();
    await expect(page.getByTestId('cancel-order-sure')).toContainText('The COD will be invalidated.');
    await page.getByTestId('cancel-order-confirm').click();
    await expect(page.getByText('Order cancelled.')).toBeVisible();

    const cod = await api<any>(request, 'GET', `/cod/by-order/${order.orderId}`);
    expect(cod.status).toBe('invalidated');
    await expect(page.getByTestId('cancellation-stock')).toContainText('The goods are with the customer.');
    await expect(page.getByTestId('revert-cancel')).toHaveCount(0);

    await page.getByTestId('goods-are-back').click();
    await page.getByTestId('goods-are-back-continue').click();
    await page.getByTestId('goods-are-back-confirm').click();
    await expect(page.getByTestId('cancellation-stock')).toContainText('The stock was put back.');
  });

  test('FIN-0187 FIN-0192 a client cancels its own order with "Are you sure?" and may undo it; a warehouse cancel has no Undo', async ({ browser, request }) => {
    const own = await createWaitingOrder(request);
    const theirs = await createWaitingOrder(request);
    await api(request, 'POST', `/oms/orders/${theirs.orderId}/cancel`, { reason: 'out of stock' });

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);

    // Row 11: Confirm asks "Are you sure?" first, and accepting confirms.
    const confirmMe = await createWaitingOrder(request);
    await client.goto(`/ecommerce-orders/${confirmMe.orderId}`);
    let asked = '';
    client.once('dialog', (d) => {
      asked = d.message();
      void d.accept();
    });
    await client.getByRole('button', { name: 'Confirm order' }).click();
    await expect.poll(async () => (await api<any>(request, 'GET', `/oms/orders/${confirmMe.orderId}`)).status).toBe('confirmed_waiting_for_admin_approval');
    expect(asked).toContain('Are you sure you want to confirm this order?');

    await client.goto(`/ecommerce-orders/${own.orderId}`);
    await client.getByTestId('client-cancel-order').click();
    await expect(client.getByTestId('client-cancel-confirm-panel')).toContainText('Are you sure you want to cancel this order?');
    await client.getByTestId('client-cancel-reason').fill('ordered the wrong size');
    await client.getByTestId('client-cancel-yes').click();
    await expect.poll(async () => (await api<any>(request, 'GET', `/oms/orders/${own.orderId}`)).status).toBe('cancelled');

    await client.reload();
    client.once('dialog', (d) => void d.accept());
    await client.getByRole('button', { name: 'Undo Cancel' }).click();
    await expect.poll(async () => (await api<any>(request, 'GET', `/oms/orders/${own.orderId}`)).status).toBe('waiting_for_confirmation');

    await client.goto(`/ecommerce-orders/${theirs.orderId}`);
    await expect(client.getByText(theirs.orderNumber).first()).toBeVisible();
    await expect(client.getByRole('button', { name: 'Undo Cancel' })).toHaveCount(0);
    await ctx.close();
  });
});
