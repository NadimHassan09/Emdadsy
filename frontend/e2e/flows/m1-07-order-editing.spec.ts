import { test, expect, type APIRequestContext } from '@playwright/test';

import { createDispatchedCodOrder } from './helpers/carrier';
import { ACME_ID, api, createStockedProduct } from './helpers/setup';
import { ADMIN_URL, CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * M1-07 (D-131; REMAINING-WORK-AGREED.md section 8): order editing.
 * P1 the client edits an order that is waiting for the admin's approval: the status is unchanged and
 *    the admin sees "Edited by client".
 * P2 the admin changes a quantity before picking: the COD amount follows the products.
 * P3 after dispatch the products are locked with the reason (page and API); before dispatch, once
 *    picking has started, the form locks the lines and says why.
 * Orders are made through the same endpoints as the buttons; no live carrier is called.
 */

const LEFT_REASON =
  'Products and quantities can no longer be changed: the order left the warehouse. Use the audited COD correction.';
/** Option A (owner 2026-12-11): staff may edit a picked order, but never while the pick is running. */
const PICKING_REASON = 'Products and quantities cannot be changed while picking is in progress. Finish the pick, then edit the order.';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** A COD order for Acme confirmed by the client and waiting for the admin's approval. */
async function createConfirmedWaitingOrder(request: APIRequestContext) {
  const { productId } = await createStockedProduct(request, 10);
  const order = await api<any>(request, 'POST', '/oms/orders', {
    companyId: ACME_ID,
    requiredShipDate: today(),
    recipientName: 'Browser Flow',
    recipientPhone: '+963944123456',
    shippingPhoneCountry: 'SY',
    city: 'إدلب',
    district: 'أبو الظهور',
    addressLine1: 'أبو الظهور',
    paymentMethod: 'COD',
    currency: 'USD',
    lines: [{ productId, requestedQuantity: 1, unitPrice: 7 }],
  });
  await api(request, 'POST', `/oms/orders/${order.id}/confirm`);
  return { orderId: order.id as string, orderNumber: order.orderNumber as string, productId };
}

/** The same order, approved by the admin (reserved, nothing picked yet). */
async function createApprovedOrder(request: APIRequestContext) {
  const order = await createConfirmedWaitingOrder(request);
  const approved = await api<any>(request, 'POST', `/oms/orders/${order.orderId}/approve`, {});
  let outboundId: string | undefined = approved?.outboundOrderId;
  if (!outboundId) {
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    outboundId = detail.outboundOrderId ?? detail.outboundOrder?.id;
  }
  expect(outboundId, 'approving the OMS order creates its outbound order').toBeTruthy();
  return { ...order, outboundId: outboundId as string };
}

test.describe('M1-07 order editing (browser)', () => {
  test('P1 client edits a confirmed order waiting for approval: the status is unchanged and the admin sees "Edited by client"', async ({
    browser,
    page,
    request,
  }) => {
    const order = await createConfirmedWaitingOrder(request);
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe(
      'confirmed_waiting_for_admin_approval',
    );

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto(`/ecommerce-orders/${order.orderId}`);
    await client.getByTestId('client-edit-order').click();
    await expect(client.getByTestId('edit-keeps-status')).toBeVisible();
    await client.getByLabel('Qty').first().fill('2');
    await client.locator('textarea').first().fill('M1-07 edited by the client');
    await client.getByRole('button', { name: 'Save changes' }).click();
    await expect(client).toHaveURL(new RegExp(`/ecommerce-orders/${order.orderId}$`));
    await ctx.close();

    // Same status, new quantity, COD follows the products (2 x 7).
    const after = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(after.status).toBe('confirmed_waiting_for_admin_approval');
    expect(Number(after.lines[0].requestedQuantity)).toBe(2);
    expect(Number(after.codAmount)).toBe(14);
    expect(after.editedByClient).toBe(true);

    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/orders/oms/${order.orderId}`);
    await expect(page.getByTestId('edited-by-client')).toHaveText('Edited by client');
  });

  test('P2 admin changes a quantity before picking: the COD amount follows the products', async ({ page, request }) => {
    const order = await createApprovedOrder(request);
    const before = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(Number(before.codAmount)).toBe(7);
    expect(before.editRules.lines.editable).toBe(true);

    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/orders/oms/${order.orderId}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); // the order's Edit (sections have their own)
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('lines-locked-reason')).toHaveCount(0);
    await dialog.getByLabel('Qty').first().fill('3');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('OMS order updated.').first()).toBeVisible();

    const after = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
    expect(Number(after.lines[0].requestedQuantity)).toBe(3);
    expect(Number(after.codAmount)).toBe(21);
    expect(after.codAmountManual).toBe(false);
    // The reservation follows the new quantity. The e2e backend runs with ALLOCATE_ON_ORDER_CREATE off,
    // so there may be no reservation here; then none may appear. The DB case M1-07 D1 proves the re-made one.
    const activeReserved = (o: any) =>
      (o.reservations ?? [])
        .filter((r: { status: string }) => r.status === 'active')
        .reduce((sum: number, r: { quantity: string }) => sum + Number(r.quantity), 0);
    expect(activeReserved(after)).toBe(activeReserved(before) > 0 ? 3 : 0);
  });

  test('P3 after dispatch the products are locked with the reason (page and API); once picking started the form locks them too', async ({
    page,
    request,
  }) => {
    // Picking started: the form opens, the lines are locked and the reason is shown.
    const picking = await createApprovedOrder(request);
    await api(request, 'POST', `/outbound-orders/${picking.outboundId}/approve`, {});
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/orders/oms/${picking.orderId}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); // the order's Edit (sections have their own)
    await expect(page.getByRole('dialog').getByTestId('lines-locked-reason')).toContainText(PICKING_REASON);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click(); // the form's own Cancel (footer)

    // After dispatch: the page says why, and the API refuses with the same reason (409).
    const sent = await createDispatchedCodOrder(request);
    await page.goto(`${ADMIN_URL}/orders/oms/${sent.orderId}`);
    await expect(page.getByTestId('order-lines-locked')).toHaveText(LEFT_REASON);
    const detail = await api<any>(request, 'GET', `/oms/orders/${sent.orderId}`);
    const res = await request.fetch(`${ADMIN_URL}/api/oms/orders/${sent.orderId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${await adminToken(request)}`, 'X-Company-Id': ACME_ID },
      data: { lines: [{ productId: detail.lines[0].productId, requestedQuantity: 5 }] },
    });
    expect(res.status()).toBe(409);
    expect(await res.text()).toContain(LEFT_REASON);
    const unchanged = await api<any>(request, 'GET', `/oms/orders/${sent.orderId}`);
    expect(Number(unchanged.lines[0].requestedQuantity)).toBe(1);
    expect(Number(unchanged.codAmount)).toBe(9);
  });
});

async function adminToken(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${ADMIN_URL}/api/auth/login`, {
    data: { email: 'superadmin@emdad.example', password: 'demo123' },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).data.access_token as string;
}
