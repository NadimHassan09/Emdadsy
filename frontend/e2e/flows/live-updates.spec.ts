import { test, expect, type Page } from '@playwright/test';

import { ACME_ID, api, createWaitingOrder, ensureAcmePlan } from './helpers/setup';
import { ADMIN_URL, CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Owner 2026-12-12: "when we do any change in the system we need to refresh the page to see it".
 * Every change made elsewhere (another user, the other portal, a carrier, the API) must show on the
 * open page, and on a page opened again, WITHOUT a reload. Each test marks the window and checks the
 * mark survives, so a full page reload can never make it pass.
 *
 * L1 admin order page open: the shipping fee changes elsewhere -> the page shows it.
 * L2 admin order page, go to the list, the fee changes, come back -> the new fee (was the old one).
 * L3 admin order list open: a new order is created elsewhere -> it appears in the list.
 * L4 admin order page open: the order is cancelled elsewhere -> the status changes.
 * L5 client order page open: staff change the fee -> the client sees it.
 * L6 client order page, go to the list, staff change the fee, come back -> the new fee.
 * L7 admin settlement page open: a line is added elsewhere -> it appears (finance pages are live).
 */

async function markWindow(page: Page) {
  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
}

async function expectNoReload(page: Page) {
  expect(
    await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload),
    'the page was not reloaded',
  ).toBe(1);
}

async function setFee(request: Parameters<typeof api>[0], orderId: string, fee: number) {
  await api(request, 'POST', `/oms/orders/${orderId}/adjust-shipping-fee`, { shippingFee: fee, reason: 'e2e live update' });
}

/** In-app navigation (a link click), never page.goto, so the app keeps its memory. */
async function clickNav(page: Page, href: string) {
  await page.locator(`a[href="${href}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`${href.replace(/\//g, '\\/')}$`));
}

test.describe('pages show changes without a refresh', () => {
  test.beforeAll(async ({ request }) => {
    await ensureAcmePlan(request);
  });

  test('L1 + L2 admin order page: open, and opened again', async ({ page, request }) => {
    const order = await createWaitingOrder(request);
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/oms/orders/${order.orderId}`);
    const rate = page.getByText(/Client shipping rate/).locator('..');
    await expect(rate).toBeVisible();
    await markWindow(page);

    await setFee(request, order.orderId, 11);
    await expect(rate).toContainText('11 USD', { timeout: 15_000 });

    await clickNav(page, '/orders/oms');
    await setFee(request, order.orderId, 12);
    await page.waitForTimeout(1500); // the change is announced while the order page is closed
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(order.orderId));
    await expect(page.getByText(/Client shipping rate/).locator('..')).toContainText('12 USD', { timeout: 15_000 });
    await expectNoReload(page);
  });

  test('L3 admin order list: a new order appears', async ({ page, request }) => {
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/orders/oms`);
    await expect(page.getByText(/All statuses/).first()).toBeVisible();
    await markWindow(page);
    const order = await createWaitingOrder(request);
    await expect(page.getByText(order.orderNumber).first()).toBeVisible({ timeout: 15_000 });
    await expectNoReload(page);
  });

  test('L4 admin order page: cancelled elsewhere', async ({ page, request }) => {
    const order = await createWaitingOrder(request);
    await api(request, 'POST', `/oms/orders/${order.orderId}/confirm`);
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/oms/orders/${order.orderId}`);
    await expect(page.getByText(order.orderNumber).first()).toBeVisible();
    await markWindow(page);
    await api(request, 'POST', `/oms/orders/${order.orderId}/cancel`, { reason: 'e2e: live update' });
    await expect(page.getByText(/^Cancelled$/).first()).toBeVisible({ timeout: 15_000 });
    await expectNoReload(page);
  });

  test('L5 + L6 client order page: open, and opened again', async ({ page, request }) => {
    const order = await createWaitingOrder(request);
    await loginClient(page);
    await page.goto(`${CLIENT_URL}/ecommerce-orders/${order.orderId}`);
    const fee = page.getByText(/^Shipping fee$/).first().locator('..');
    await expect(fee).toBeVisible();
    await markWindow(page);

    await setFee(request, order.orderId, 13);
    await expect(fee).toContainText('13 USD', { timeout: 15_000 });

    await clickNav(page, '/ecommerce-orders');
    await setFee(request, order.orderId, 14);
    await page.waitForTimeout(1500);
    await page.goBack();
    await expect(page.getByText(/^Shipping fee$/).first().locator('..')).toContainText('14 USD', { timeout: 15_000 });
    await expectNoReload(page);
  });

  test('L7 admin settlement page: a line added elsewhere appears', async ({ page, request }) => {
    const settlement = await api<{ id: string }>(request, 'POST', '/finance/settlements', { companyId: ACME_ID });
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/finance/settlements/${settlement.id}`);
    await expect(page.getByTestId('settlement-status')).toBeVisible();
    await markWindow(page);
    const description = `Live line ${Date.now().toString(36)}`;
    await api(request, 'POST', `/finance/settlements/${settlement.id}/custom-lines`, {
      description,
      amount: '25.00',
      reason: 'e2e live update',
    });
    await expect(page.getByText(description, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expectNoReload(page);
  });
});
