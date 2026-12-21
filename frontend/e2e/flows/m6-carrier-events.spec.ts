import { test, expect, type Page } from '@playwright/test';

import { createDispatchedCodOrder, sendFatihWebhook } from './helpers/carrier';
import { api, createCancelledOrder, createDeliveredCodOrder } from './helpers/setup';
import { loginAdmin } from './helpers/ui';

/**
 * Milestone 6 owner checklist (carrier events), in the real admin portal. Carrier events are sent
 * to the same webhook endpoint Fatih Cargo calls, signed with the e2e test secret; every checked
 * step is what staff see or click on the order page.
 */

async function openOrder(page: Page, orderId: string) {
  await page.goto(`/orders/oms/${orderId}`);
  const panel = page.getByTestId('carrier-events-panel');
  await expect(panel).toBeVisible();
  await showEvents(page);
  return panel;
}

/** Owner 2026-12-12: the event list starts collapsed; open it with its Show button. */
async function showEvents(page: Page) {
  const toggle = page.getByTestId('carrier-events-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

test.describe('M6 carrier events (browser)', () => {
  // P-010: a plain cancel after dispatch now starts the return (database suite); one that reports the
  // parcel lost still needs a staff decision, which is what this page flow checks.
  test('FIN-0201 FIN-0199 a carrier cancel reporting a lost parcel is shown as unclear and flagged; the order is not cancelled', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'canceled', label: 'Cancelled: parcel lost' });

    const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(detail.status).not.toBe('cancelled');

    await loginAdmin(page);
    const panel = await openOrder(page, order.orderId);
    await expect(page.getByTestId('carrier-flags-banner')).toContainText('1 carrier event(s) need a decision');
    const row = panel.getByTestId('carrier-event-row').filter({ hasText: 'canceled' });
    await expect(row).toHaveAttribute('data-classification', 'ambiguous');
    await expect(row).toContainText('Unclear');
    await expect(row).toContainText('The carrier cancelled after it received the parcel.');
    await expect(row.getByTestId('carrier-event-flag')).toBeVisible();

    await row.getByTestId('carrier-event-review').click();
    await expect(page.getByTestId('carrier-flags-banner')).toHaveCount(0);
    await expect(row).toContainText('Reviewed');
  });

  test('FIN-0199 an in-transit event after dispatch is shown "With the carrier" and applied', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'in_transit', label: 'In transit' });
    await loginAdmin(page);
    const panel = await openOrder(page, order.orderId);
    const row = panel.getByTestId('carrier-event-row').filter({ hasText: 'in_transit' });
    await expect(row).toContainText('With the carrier');
    await expect(row.getByTestId('carrier-event-outcome')).toContainText('Applied.');
    await expect(page.getByTestId('carrier-flags-banner')).toHaveCount(0);
  });

  test('FIN-0209 "Stop carrier updates" with a reason: a later Delivered is recorded, not applied; restarting does not replay it', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    await loginAdmin(page);
    await openOrder(page, order.orderId);
    await expect(page.getByTestId('carrier-updates-state')).toContainText('Carrier updates: on');

    await page.getByTestId('carrier-updates-toggle').click();
    const next = page.getByTestId('carrier-updates-continue');
    await expect(next).toBeDisabled();
    await page.getByTestId('carrier-updates-reason').fill('carrier sends wrong statuses');
    await next.click();
    await expect(page.getByTestId('carrier-updates-dialog')).toContainText('Are you sure? Carrier updates will stop for this order.');
    await page.getByTestId('carrier-updates-confirm').click();
    await expect(page.getByTestId('carrier-updates-state')).toContainText('Carrier updates: stopped');
    await expect(page.getByTestId('carrier-updates-stopped')).toContainText('carrier sends wrong statuses');

    await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'delivered', label: 'Delivered' });
    await page.reload();
    await showEvents(page);
    const row = page.getByTestId('carrier-event-row').filter({ hasText: 'delivered' });
    await expect(row.getByTestId('carrier-event-outcome')).toContainText('Received while carrier updates were stopped. Not applied.');
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).not.toBe('delivered');

    await page.getByTestId('carrier-updates-toggle').click();
    await page.getByTestId('carrier-updates-reason').fill('carrier fixed its feed');
    await page.getByTestId('carrier-updates-continue').click();
    await page.getByTestId('carrier-updates-confirm').click();
    await expect(page.getByTestId('carrier-updates-state')).toContainText('Carrier updates: on');
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).not.toBe('delivered');
  });

  test('FIN-0200 a carrier event on a cancelled order is recorded only', async ({ page, request }) => {
    const order = await createCancelledOrder(request);
    await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'delivered', label: 'Delivered' });
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('cancelled');
    await loginAdmin(page);
    const panel = await openOrder(page, order.orderId);
    const row = panel.getByTestId('carrier-event-row').filter({ hasText: 'delivered' });
    await expect(row.getByTestId('carrier-event-outcome')).toContainText('The order is cancelled. Recorded only.');
  });

  test('FIN-0208 a later carrier event corrects Delivered and invalidates the COD; an Available COD stops carrier updates', async ({ page, request }) => {
    const corrected = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 6 });
    await sendFatihWebhook(request, {
      orderNumber: corrected.orderNumber,
      status: 'in_transit',
      label: 'Back in transit',
      at: new Date(Date.now() + 5_000),
    });
    const after = await api<any>(request, 'GET', `/oms/orders/${corrected.orderId}`);
    // M1-01 (D-127): was 'shipped'; a corrected delivery goes back to Out for delivery.
    expect(after.status).toBe('out_for_delivery');
    const cod = await api<any>(request, 'GET', `/cod/by-order/${corrected.orderId}`);
    expect(cod.status).toBe('invalidated');

    // D-023: once the COD is Available, carrier updates stop and cannot be restarted.
    const other = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 5 });
    await api(request, 'PATCH', `/cod/records/${other.codRecordId}/status`, { status: 'available' });
    await loginAdmin(page);
    await openOrder(page, other.orderId);
    await expect(page.getByTestId('carrier-updates-state')).toContainText('Carrier updates: stopped');
    await expect(page.getByTestId('carrier-updates-stopped')).toContainText('stopped automatically');
    await expect(page.getByTestId('carrier-updates-blocked')).toContainText('The COD is available');
    await expect(page.getByTestId('carrier-updates-toggle')).toBeDisabled();
  });
});
