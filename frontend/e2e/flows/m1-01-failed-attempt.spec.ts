import { test, expect, type Page } from '@playwright/test';

import { createDispatchedCodOrder } from './helpers/carrier';
import { api } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * M1-01 (D-127): Shipped and Failed delivery are one status, Out for delivery. A failed attempt is
 * recorded on an Out for delivery order; the status does not change. "With a failed attempt" is a
 * sub-filter of the Out for delivery tab, in the admin and client portals. The staff comment is
 * internal: the client never sees it. Orders are dispatched through the same endpoints as the
 * buttons (manual shipping, no live carrier).
 */

const COMMENT = 'Recipient phone off, left a note at the door (M1-01 internal)';

function listRow(page: Page, orderNumber: string) {
  return page.getByRole('row').filter({ hasText: orderNumber });
}

test.describe('M1-01 failed attempt (browser)', () => {
  test('P1 admin: record a failed attempt with a comment; the order stays Out for delivery and shows under "With a failed attempt"', async ({ page, request }) => {
    const failed = await createDispatchedCodOrder(request);
    const plain = await createDispatchedCodOrder(request);
    expect((await api<any>(request, 'GET', `/oms/orders/${failed.orderId}`)).status).toBe('out_for_delivery');

    await loginAdmin(page);
    await page.goto(`/orders/oms/${failed.orderId}`);
    await page.getByRole('button', { name: 'Record failed attempt' }).click();
    const dialog = page.getByTestId('record-failed-attempt-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('record-failed-attempt-comment')).toHaveAttribute('maxlength', '500');
    await page.getByTestId('record-failed-attempt-comment').fill(COMMENT);
    await page.getByTestId('record-failed-attempt-confirm').click();
    // The toast; the order timeline shows the same words once the entry is saved.
    await expect(page.getByText('Failed attempt recorded').first()).toBeVisible();

    // The status did not change.
    expect((await api<any>(request, 'GET', `/oms/orders/${failed.orderId}`)).status).toBe('out_for_delivery');

    // Out for delivery tab: both orders, no Failed delivery tab, the sub-filters are there.
    await page.goto('/orders/oms?status=shipped');
    await expect(listRow(page, failed.orderNumber)).toContainText('Out for Delivery');
    await expect(listRow(page, plain.orderNumber)).toBeVisible();
    await expect(page.getByRole('button', { name: /Failed delivery/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /All out for delivery/ })).toBeVisible();

    // "With a failed attempt": the recorded order is there, the plain one is not.
    await page.getByRole('button', { name: /With a failed attempt/ }).click();
    await expect(listRow(page, failed.orderNumber)).toBeVisible();
    await expect(listRow(page, plain.orderNumber)).toHaveCount(0);
    await expect(listRow(page, failed.orderNumber)).toContainText('Out for Delivery');

    // The sub-filter survives a reload.
    await page.reload();
    await expect(page.getByRole('button', { name: /With a failed attempt/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(listRow(page, plain.orderNumber)).toHaveCount(0);

    // "All out for delivery" brings the plain order back.
    await page.getByRole('button', { name: /All out for delivery/ }).click();
    await expect(listRow(page, plain.orderNumber)).toBeVisible();
  });

  test('P2 client: the same order is Out for delivery and under "With a failed attempt"; the comment is not on the page', async ({ browser, request }) => {
    const failed = await createDispatchedCodOrder(request);
    const plain = await createDispatchedCodOrder(request);
    await api(request, 'POST', `/oms/orders/${failed.orderId}/failed-delivery`, { comment: COMMENT });

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto('/ecommerce-orders');
    await client.getByRole('button', { name: /Out for delivery/ }).first().click();
    await expect(listRow(client, failed.orderNumber)).toContainText('Out for Delivery');
    await expect(listRow(client, plain.orderNumber)).toBeVisible();
    await expect(client.getByRole('button', { name: /Failed delivery|Field Delivery/i })).toHaveCount(0);

    await client.getByRole('button', { name: /With a failed attempt/ }).click();
    await expect(listRow(client, failed.orderNumber)).toBeVisible();
    await expect(listRow(client, plain.orderNumber)).toHaveCount(0);
    await expect(client.getByText(COMMENT)).toHaveCount(0);

    // The order page does not show the comment either (timeline or movement).
    await listRow(client, failed.orderNumber).getByText(failed.orderNumber).first().click();
    await expect(client.getByText(failed.orderNumber).first()).toBeVisible();
    await expect(client.getByText(COMMENT)).toHaveCount(0);
    await ctx.close();
  });
});
