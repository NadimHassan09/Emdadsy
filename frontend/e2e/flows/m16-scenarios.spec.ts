import { test, expect, type Page } from '@playwright/test';

import { sendFatihWebhook } from './helpers/carrier';
import {
  buildSettlement,
  call,
  codOf,
  createWorld,
  deliveredOrder,
  dispatchedOrder,
  expectBothPortals,
  issueAndSettle,
  setAvailableOnCodPage,
  test16Screenshot,
} from './helpers/m16';
import { loginAdmin } from './helpers/ui';

/**
 * Milestone 16 end-to-end scenarios (FIN-0161..FIN-0169): each one clicked in the real admin portal,
 * settled there, and read back in both portals with opposite signs. Each runs on its own new client.
 */

async function openOrder(page: Page, orderId: string) {
  await page.goto(`/orders/oms/${orderId}`);
  await expect(page.getByText('Back to OMS orders')).toBeVisible();
}

/** "Create return" on the Delivered order, then "Confirm return receipt". */
async function returnFromOrderPage(page: Page, orderId: string) {
  await openOrder(page, orderId);
  await page.getByRole('button', { name: 'Create return' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Create OMS return' })).toBeVisible();
  await dialog.locator('input[type="number"]').first().fill('1');
  await dialog.getByRole('button', { name: /Confirm \(1 lines?\)/ }).click();
  await expect(page.getByText(/Created 1 return/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm return receipt' }).click();
  // M1-05 (D-134): the button opens the receipt form; it starts at the full quantity.
  await page.getByTestId('return-receipt-confirm').click();
  await expect(page.getByText(/Return receipt confirmed/)).toBeVisible();
}

async function markDelivered(page: Page, orderId: string) {
  await openOrder(page, orderId);
  await page.getByRole('button', { name: 'Mark delivered' }).click();
  await expect(page.getByRole('button', { name: 'Revert delivery' })).toBeVisible();
}

async function shot(page: Page, name: string) {
  await test16Screenshot(page, name);
}

test.describe('M16 end-to-end scenarios (browser)', () => {
  test.describe.configure({ timeout: 360_000 });

  test('FIN-0161 FIN-0040 return after delivery: the COD is cancelled, fees once, no COD fee; client owes 14 in both portals', async ({ page, request }) => {
    const w = await createWorld(request);
    const o = await deliveredOrder(request, w);
    await loginAdmin(page);
    await setAvailableOnCodPage(page, o.codId);
    await returnFromOrderPage(page, o.id);
    expect((await codOf(request, w, o.id)).status).toBe('returned');
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '0.00', charges: '14.00', clientNet: '-14.00' });
    await shot(page, '0161-admin');
  });

  test('FIN-0162 reverted return: "Rollback to Out for Delivery", delivered again, one COD, no double fee', async ({ page, request }) => {
    const w = await createWorld(request);
    const o = await deliveredOrder(request, w);
    await loginAdmin(page);
    await returnFromOrderPage(page, o.id);
    await page.getByRole('button', { name: 'Rollback to Out for Delivery' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reship & Out for Delivery' }).click();
    await expect(page.getByRole('button', { name: 'Mark delivered' })).toBeVisible();
    await markDelivered(page, o.id);
    const cod = await codOf(request, w, o.id);
    expect(cod.id).toBe(o.codId);
    await setAvailableOnCodPage(page, o.codId);
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '10.00', charges: '15.00', clientNet: '-5.00' });
    await shot(page, '0162-admin');
  });

  test('FIN-0163 "Revert delivery": the invalid COD is not offered; delivered again it settles once', async ({ page, request }) => {
    const w = await createWorld(request);
    const o = await deliveredOrder(request, w, 20);
    await loginAdmin(page);
    await setAvailableOnCodPage(page, o.codId);
    // D-126: while the COD is Available the delivery cannot be reverted; staff move it back to Pending.
    await page.getByLabel('COD status').selectOption('pending');
    await expect(page.getByLabel('COD status')).toHaveValue('pending');
    await openOrder(page, o.id);
    await page.getByRole('button', { name: 'Revert delivery' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason (required)').fill('delivered by mistake');
    await dialog.getByRole('button', { name: 'Revert to shipped' }).click();
    await expect(page.getByRole('button', { name: 'Mark delivered' })).toBeVisible();
    await page.goto(`/oms/cod/${o.codId}`);
    await expect(page.getByTestId('cod-status-readonly')).toContainText(/invalid/i);
    await markDelivered(page, o.id);
    await setAvailableOnCodPage(page, o.codId);
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '20.00', charges: '16.00', clientNet: '4.00' });
    await shot(page, '0163-admin');
  });

  test('FIN-0164 a repeated and a late carrier webhook: one COD, the order stays Delivered', async ({ page, request }) => {
    const w = await createWorld(request);
    const o = await dispatchedOrder(request, w);
    const t1 = new Date(Date.now() - 60_000);
    await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'delivered', at: t1 });
    await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'delivered', at: t1 });
    await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'in_transit', at: new Date(Date.now() - 3_600_000) });
    await loginAdmin(page);
    await openOrder(page, o.id);
    await expect(page.getByRole('button', { name: 'Revert delivery' })).toBeVisible();
    await expect(page.getByTestId('carrier-events-panel')).toBeVisible();
    await shot(page, '0164-order');
    const cod = await codOf(request, w, o.id);
    await setAvailableOnCodPage(page, cod.id);
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '10.00', charges: '15.00', clientNet: '-5.00' });
    await shot(page, '0164-admin');
  });

  test('FIN-0165 FIN-0077 "Cancel order" after dispatch: nothing reaches the settlement; "Revert cancellation" brings the order back', async ({ page, request }) => {
    const w = await createWorld(request);
    const o = await dispatchedOrder(request, w);
    await loginAdmin(page);
    await openOrder(page, o.id);
    await page.getByTestId('cancel-order').click();
    await page.getByTestId('cancel-order-reason').fill('customer cancelled by phone');
    await page.getByTestId('cancel-order-continue').click();
    await page.getByTestId('cancel-order-confirm').click();
    await expect(page.getByText('Order cancelled.')).toBeVisible();
    // A carrier "delivered" afterwards changes nothing.
    await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'delivered' });
    expect((await call<any>(request, w, 'GET', `/oms/orders/${o.id}`)).status).toBe('cancelled');

    const id = await buildSettlement(page, w);
    await expect(page.getByRole('row').filter({ hasText: o.orderNumber })).toHaveCount(0);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '0.00', charges: '10.00', clientNet: '-10.00' });
    await shot(page, '0165-settlement');

    await openOrder(page, o.id);
    await page.getByTestId('revert-cancel').click();
    await page.getByTestId('revert-cancel-reason').fill('customer called back');
    await page.getByTestId('revert-cancel-continue').click();
    await page.getByTestId('revert-cancel-confirm').click();
    await expect(page.getByText('Cancellation reverted.')).toBeVisible();
    await shot(page, '0165-reverted');
  });

  test('FIN-0166 FIN-0169 a COD that turns Available after the subscription was settled joins the next settlement; the settled COD is locked', async ({ page, request }) => {
    const w = await createWorld(request);
    const first = await deliveredOrder(request, w);
    const late = await deliveredOrder(request, w);
    await loginAdmin(page);
    await setAvailableOnCodPage(page, first.codId);
    const one = await buildSettlement(page, w);
    await issueAndSettle(page, one);
    await expectBothPortals(page, w, one, { cod: '10.00', charges: '15.00', clientNet: '-5.00' });

    // FIN-0169: settled through its settlement, with the link and no way back.
    await page.goto(`/oms/cod/${first.codId}`);
    await expect(page.getByTestId('cod-status-readonly')).toContainText(/settled/i);
    await expect(page.getByRole('button', { name: 'Correct amount' })).toHaveCount(0);
    await shot(page, '0169-cod');

    await setAvailableOnCodPage(page, late.codId);
    const two = await buildSettlement(page, w);
    await expect(page.getByRole('row').filter({ hasText: first.orderNumber })).toHaveCount(0);
    await issueAndSettle(page, two);
    await expectBothPortals(page, w, two, { cod: '10.00', charges: '5.00', clientNet: '5.00' });
    await shot(page, '0166-admin');
  });

  test('FIN-0167 FIN-0160 FIN-0090 FIN-0120 FIN-0122 FIN-0140 positive example: 10 orders of 10 USD COD, charges 60, net 40 for the client and -40 for the admin', async ({ page, request }) => {
    const w = await createWorld(request);
    for (let i = 0; i < 10; i += 1) {
      const o = await deliveredOrder(request, w);
      await call(request, w, 'PATCH', `/cod/records/${o.codId}/status`, { status: 'available' });
    }
    await loginAdmin(page);
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '100.00', charges: '60.00', clientNet: '40.00' });
    await page.goto(`/finance/settlements/${id}`);
    await shot(page, '0167-admin');
    // The admin pages around it agree: the filtered list of this client and the dashboard.
    await page.goto(`/finance/settlements?companyId=${w.companyId}&status=settled`);
    await expect(page.getByTestId('settlement-list-net')).toHaveText('-40.00');
    await shot(page, '0167-list');
    await page.goto('/finance/settlements/dashboard');
    await expect(page.getByTestId('dashboard-amount-emdad-owes')).toContainText('$');
    await shot(page, '0167-dashboard');
  });

  test('FIN-0168 negative example: every order came back; the client owes 22', async ({ page, request }) => {
    const w = await createWorld(request);
    const orders = [];
    for (let i = 0; i < 3; i += 1) orders.push(await dispatchedOrder(request, w));
    await loginAdmin(page);
    for (const o of orders) {
      await openOrder(page, o.id);
      // M1-01 (D-127): "Failed Delivery" is now "Record failed attempt" (the order stays Out for
      // delivery); the return then starts straight from Out for delivery.
      await page.getByRole('button', { name: 'Record failed attempt' }).click();
      await page.getByTestId('record-failed-attempt-confirm').click();
      await expect(page.getByText('Failed attempt recorded').first()).toBeVisible();
      await page.getByRole('button', { name: 'Return pending receipt' }).click();
      await page.getByRole('button', { name: 'Confirm return receipt' }).click();
      // M1-05 (D-134): the button opens the receipt form; it starts at the full quantity.
      await page.getByTestId('return-receipt-confirm').click();
      await expect(page.getByText(/Return receipt confirmed/)).toBeVisible();
    }
    const id = await buildSettlement(page, w);
    await issueAndSettle(page, id);
    await expectBothPortals(page, w, id, { cod: '0.00', charges: '22.00', clientNet: '-22.00' });
    await shot(page, '0168-admin');
  });
});
