import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

import { sendFatihWebhook } from '../flows/helpers/carrier';
import { CLIENT_PASSWORD, buildSettlement, call, codOf, setAvailableOnCodPage, test16Screenshot, type Order, type World } from '../flows/helpers/m16';
import { ADMIN_URL, CLIENT_URL, loginAdmin } from '../flows/helpers/ui';
import { ADDRESS, approve, createLiraShop, expectFitsPhone, openShop, orderByStaff, sendOut, setRate, switchNewOrders } from './helpers';

/**
 * J4: one shop with lira and dollar orders in every state. After it, e2e-flows.sh runs the daily lira check on the
 * same database. Orders from an Excel file or a sheet: `test:integration:lira-a` (A8).
 */

/** The shop's own program sends an order with its API key. */
async function orderByApi(request: APIRequestContext, w: World): Promise<Order> {
  const login = await request.post(`${CLIENT_URL}/api/client/auth/login`, { data: { email: w.email, password: CLIENT_PASSWORD } });
  expect(login.ok(), `shop login: HTTP ${login.status()}`).toBeTruthy();
  const made = await request.post(`${CLIENT_URL}/api/client/apis`, {
    headers: { Authorization: `Bearer ${(await login.json()).data.access_token}` },
    data: { name: 'Lira flow', scope: 'oms' },
  });
  expect(made.ok(), `API key: HTTP ${made.status()} ${await made.text()}`).toBeTruthy();
  const { apiKey, apiSecret } = (await made.json()).data;
  const send = (currency: string) =>
    request.post(`${ADMIN_URL}/api/v1/oms/orders`, {
      headers: { 'X-API-Key': apiKey, 'X-API-Secret': apiSecret },
      data: {
        externalOrderId: `J4-${w.companyId.slice(0, 8)}`,
        requiredShipDate: new Date().toISOString().slice(0, 10),
        recipientName: 'Browser Flow', countryCode: '963', recipientPhone: '944123456', paymentMethod: 'COD', currency,
        address: { governorate: ADDRESS.city, city: ADDRESS.district, neighborhood: ADDRESS.addressLine1 },
        lines: [{ sku: w.sku, quantity: 1, unitPrice: 1500 }],
      },
    });
  expect((await send('USD')).ok(), 'a dollar order is refused while new orders are in lira').toBe(false);
  const res = await send('SYP');
  const text = await res.text();
  expect(res.ok(), text).toBeTruthy();
  expect(text).not.toMatch(/SYP_NEW|USD/);
  const { orderNumber } = JSON.parse(text).data;
  const list = await call<any>(request, w, 'GET', `/oms/orders?companyId=${w.companyId}&orderSearch=${orderNumber}`);
  const row = (Array.isArray(list) ? list : list.items).find((o: any) => o.orderNumber === orderNumber);
  await call(request, w, 'POST', `/oms/orders/${row.id}/confirm`, {});
  return { id: row.id, orderNumber };
}

/** A failed attempt; the parcel comes back and is received. */
async function comesBack(page: Page, o: Order) {
  await page.goto(`/orders/oms/${o.id}`);
  await page.getByRole('button', { name: 'Record failed attempt' }).click();
  await page.getByTestId('record-failed-attempt-confirm').click();
  await expect(page.getByText('Failed attempt recorded').first()).toBeVisible();
  await page.getByRole('button', { name: 'Return pending receipt' }).click();
  await page.getByRole('button', { name: 'Confirm return receipt' }).click();
  await page.getByTestId('return-receipt-confirm').click();
  await expect(page.getByText(/Return receipt confirmed/)).toBeVisible();
}

test('J4 lira COD, lira prepaid and dollar orders of one shop: edited, failed, sent again, returned, cancelled, paid in two steps, corrected after payment', async ({ browser, page, request }) => {
  test.setTimeout(420_000);
  await loginAdmin(page);
  await setRate(page, '140');
  const w = await createLiraShop(request);

  // A dollar order from before the switch.
  await switchNewOrders(page, 'dollar');
  const dollar = await orderByStaff(request, w, 'USD', 45);
  await switchNewOrders(page, 'lira');

  const cod = await orderByApi(request, w);
  const prepaid = await orderByStaff(request, w, 'SYP', null);
  const cancelled = await orderByStaff(request, w, 'SYP', 700);
  const returned = await orderByStaff(request, w, 'SYP', 900);

  // Edited before approval: two pieces of 1,500 are 3,000.
  await page.goto(`/orders/oms/${cod.id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByTestId('oms-edit-window').getByLabel('Quantity', { exact: true }).first().fill('2');
  await page.getByTestId('oms-edit-save').click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByTestId('oms-edit-window')).toBeHidden();

  for (const o of [dollar, cod, prepaid, returned]) {
    await approve(page, o);
    await sendOut(request, w, o);
  }
  await page.goto(`/orders/oms/${cancelled.id}`);
  await page.getByTestId('cancel-order').click();
  await page.getByTestId('cancel-order-reason').fill('customer changed the address');
  await page.getByTestId('cancel-order-continue').click();
  await page.getByTestId('cancel-order-confirm').click();
  await expect(page.getByText('Order cancelled.')).toBeVisible();

  await comesBack(page, returned);
  await comesBack(page, cod);
  // D-138: shipped again from the warehouse costs one more shipping fee ("Rollback to Out for Delivery" would not).
  await page.getByRole('button', { name: 'Rollback to Ready to Ship' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Rollback to Ready to Ship' }).click();
  await expect(page.getByRole('button', { name: 'Rollback to Ready to Ship' })).toHaveCount(0);
  const { outboundOrderId } = await call<any>(request, w, 'GET', `/oms/orders/${cod.id}`);
  await call(request, w, 'POST', `/outbound-orders/${outboundOrderId}/select-shipping-method`, { shippingMethod: 'manual' });
  for (const step of ['complete-shipping-details', 'complete-dispatch']) await call(request, w, 'POST', `/outbound-orders/${outboundOrderId}/${step}`, {});
  for (const o of [cod, prepaid, dollar]) await sendFatihWebhook(request, { orderNumber: o.orderNumber, status: 'delivered' });
  for (const o of [cod, dollar]) await setAvailableOnCodPage(page, (await codOf(request, w, o.id)).id);

  // At 140. Lira COD: 3,000 - 30 - packing 140 - shipping twice 700 = 2,130; prepaid and returned: -490 each.
  // Dollars: 45 - 0.45 - 1 - 2.50 = 41.05.
  const id = await buildSettlement(page, w);
  const lira = page.getByTestId('settlement-part-SYP');
  const usd = page.getByTestId('settlement-part-USD');
  await expect(lira.getByTestId('settlement-owes')).toHaveText('Emdad owes the client 1,150 SYP');
  await expect(usd.getByTestId('settlement-owes')).toHaveText('Emdad owes the client $41.05');
  await expect(page.getByRole('row').filter({ hasText: cancelled.orderNumber })).toHaveCount(0);
  await page.getByTestId('settlement-issue').click();
  await expect(page.getByTestId('issue-amount')).toHaveText(['Emdad owes the client 1,150 SYP', 'Emdad owes the client $41.05']);
  await page.getByTestId('issue-confirm').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Issued');

  // Paid in two steps: the settlement stays open until the second one.
  await lira.getByLabel('Payment reference').fill('J4-SYP');
  await lira.getByRole('button', { name: 'Mark SYP paid (final)' }).click();
  await expect(lira.getByTestId('settlement-part-payment')).toContainText('J4-SYP');
  await expect(page.getByTestId('settlement-status')).toContainText('Issued');
  await usd.getByLabel('Payment reference').fill('J4-USD');
  await usd.getByRole('button', { name: 'Mark dollars paid (final)' }).click();
  await expect(page.getByTestId('settlement-status')).toContainText('Settled');
  await test16Screenshot(page, 'states-paid');

  const shop = await openShop(browser, w);
  await shop.goto(`/settlements/${id}`);
  await expect(shop.getByTestId('client-settlement-owes')).toHaveText(['Emdad paid you 1,150 SYP', 'Emdad paid you $41.05']);
  await test16Screenshot(shop, 'states-shop');

  // J6: the pages with lira amounts, on the phone of the shop and of the staff.
  await expectFitsPhone(shop, `/settlements/${id}`, 'shop-settlement');
  await expectFitsPhone(shop, `/ecommerce-orders/${cod.id}`, 'shop-order');
  await expectFitsPhone(shop, '/ecommerce-orders', 'shop-orders');
  await expectFitsPhone(page, `/finance/settlements/${id}`, 'staff-settlement');
  await expectFitsPhone(page, `/orders/oms/${cod.id}`, 'staff-order');
  await expectFitsPhone(page, '/shipping/companies?tab=rate', 'staff-rate');
  await expectFitsPhone(page, '/settings/order-currency', 'staff-switch');
  await shop.context().close();

  // Corrected after payment, at another rate: $1.00 more is 140 SYP, the rate it was paid with.
  await setRate(page, '150');
  await call(request, w, 'POST', `/oms/orders/${cod.id}/adjust-shipping-fee`, { shippingFee: 6, reason: 'agreed with the shop' });
  await buildSettlement(page, w);
  await expect(page.getByTestId('settlement-owes')).toHaveText('Client owes Emdad 140 SYP');
  await page.getByTestId('settlement-issue').click();
  await page.getByTestId('issue-confirm').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Issued');
  await page.getByTestId('settlement-payment-reference').fill('J4-NEXT');
  await page.getByTestId('settlement-settle').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Settled');

  const read = async (o: Order) => {
    const r = await call<any>(request, w, 'GET', `/oms/orders/${o.id}`);
    return [r.currency, r.status, r.codAmount === null ? null : Number(r.codAmount)];
  };
  expect(await read(cod)).toEqual(['SYP_NEW', 'delivered', 3000]);
  expect(await read(prepaid)).toEqual(['SYP_NEW', 'delivered', null]);
  expect(await read(dollar)).toEqual(['USD', 'delivered', 45]);
  expect(await read(cancelled)).toEqual(['SYP_NEW', 'cancelled', 700]);
  expect((await read(returned)).slice(0, 2)).toEqual(['SYP_NEW', 'returned']);
});
