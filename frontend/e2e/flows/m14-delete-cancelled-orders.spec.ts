import { test, expect, type Page } from '@playwright/test';

import { api, createCancelledOrder, createWaitingOrder } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 14 owner checklist (permanent deletion of cancelled orders), clicked in the real admin
 * and client portals. Orders are prepared and cancelled through the API (the same endpoints as the
 * buttons); every checked step is a button a user clicks.
 */

async function openDeleteDialog(page: Page) {
  await page.getByTestId('delete-permanently').click();
  const dialog = page.getByTestId('delete-permanently-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('M14 permanent deletion of cancelled orders (browser)', () => {
  test('FIN-0190 FIN-0191 a cancelled order is deleted permanently from its page with a reason and "Are you sure?"', async ({ page, request }) => {
    const order = await createCancelledOrder(request);
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);

    const dialog = await openDeleteDialog(page);
    const reason = page.getByTestId('delete-permanently-reason');
    await expect(reason).toBeVisible();
    const next = page.getByTestId('delete-permanently-continue');
    await expect(next).toBeDisabled();
    await reason.fill('ab');
    await expect(next).toBeDisabled();
    await reason.fill('created twice by mistake');
    await next.click();

    await expect(dialog).toContainText(`Are you sure? ${order.orderNumber} will be deleted permanently`);
    await page.getByTestId('delete-permanently-confirm').click();

    await expect(page.getByText(`${order.orderNumber} was deleted permanently.`)).toBeVisible();
    await expect(page).toHaveURL(/\/orders\/oms(\?|$)/);
    await page.goto(`/orders/oms?search=${order.orderNumber}`);
    await expect(page.getByRole('row').filter({ hasText: order.orderNumber })).toHaveCount(0);
  });

  test('FIN-0189 a cancelled order whose stock left the warehouse cannot be deleted; the dialog names why', async ({ page, request }) => {
    const order = await createCancelledOrder(request, { dispatched: true, delivered: true });
    const check = await api<any>(request, 'GET', `/oms/orders/${order.orderId}/delete-check`);
    expect(check.deletable).toBe(false);

    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await openDeleteDialog(page);
    const blockers = page.getByTestId('delete-permanently-blockers');
    await expect(blockers).toContainText('This order cannot be deleted');
    for (const b of check.blockers as Array<{ message: string }>) await expect(blockers).toContainText(b.message);
    await expect(blockers).toContainText(/Stock was taken from the warehouse/);
    await expect(page.getByTestId('delete-permanently-reason')).toHaveCount(0);
    await expect(page.getByTestId('delete-permanently-continue')).toBeDisabled();
  });

  test('FIN-0191 the orders list offers "Delete permanently" on a cancelled order only', async ({ page, request }) => {
    const cancelled = await createCancelledOrder(request);
    const open = await createWaitingOrder(request);
    await loginAdmin(page);

    await page.goto(`/orders/oms?search=${open.orderNumber}`);
    await page.getByRole('row').filter({ hasText: open.orderNumber }).getByRole('button', { name: 'Open actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Delete permanently' }).or(page.getByRole('button', { name: 'Delete permanently' }))).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.goto(`/orders/oms?search=${cancelled.orderNumber}`);
    await page.getByRole('row').filter({ hasText: cancelled.orderNumber }).getByRole('button', { name: 'Open actions' }).click();
    await page.getByText('Delete permanently', { exact: true }).click();
    await expect(page.getByTestId('delete-permanently-dialog')).toBeVisible();
    await expect(page.getByTestId('delete-permanently-reason')).toBeVisible();
  });

  test('FIN-0191 the client portal offers no delete: a saved order can only be cancelled', async ({ browser, request }) => {
    const order = await createWaitingOrder(request);
    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto('/sheets');
    const row = client.getByRole('row').filter({ hasText: order.orderNumber });
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: 'Cancel order' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);

    client.once('dialog', (d) => {
      expect(d.message()).toContain('Are you sure you want to cancel this order?');
      void d.accept();
    });
    await row.getByRole('button', { name: 'Cancel order' }).click();
    await expect(client.getByRole('row').filter({ hasText: order.orderNumber })).toHaveCount(0);
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(detail.status, 'the client cancelled, nothing was deleted').toBe('cancelled');
    await ctx.close();
  });
});
