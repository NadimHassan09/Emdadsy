import { test, expect } from '@playwright/test';

import { createDispatchedCodOrder, sendFatihWebhook } from './helpers/carrier';
import { api } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * M1-01b (D-127): movement labels, staff entries and the per-carrier webhook switch.
 * P1 staff add an entry with a comment on an Out for delivery order (status unchanged, comment staff-only).
 * P2 the client sees the label, never the comment and never a carrier name.
 * P3 an admin switches a carrier's webhook updates off with a reason: a "delivered" webhook is stored
 *    ("Not applied"), the order does not change; the switch is put back on (cleanup, later flows use Fatih).
 * Orders are dispatched through the same endpoints as the buttons (manual shipping, no live carrier);
 * carrier events go to the real webhook endpoint, signed with the e2e test secret.
 */

const COMMENT = 'Customer asked to call after 5pm (M1-01b internal)';
const LABEL_EN = 'Contacted the customer, no answer';
const LABEL_AR = 'تم التواصل مع العميل ولم يتم الرد';
const FORBIDDEN_CARRIER = /babel|fatih|sila-sy|sena express|deliveroo|BABEL_EXPRESS|FATIH_CARGO|SILA_SY|بابل|الفاتح/i;

test.describe('M1-01b movement labels and the carrier switch (browser)', () => {
  test('P1 admin: add a staff entry with a comment; it shows in the movement log with the comment and the status is unchanged', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('out_for_delivery');

    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    const panel = page.getByRole('region', { name: 'Shipment Movement' });
    await expect(panel).toBeVisible();
    // Owner 2026-12-12: the dispatch already added "Left the main warehouse" automatically (once).
    const auto = panel.getByTestId('movement-entry').filter({ hasText: 'Left the main warehouse for the departure centre' });
    await expect(auto).toHaveCount(1);
    await expect(auto.getByTestId('movement-source')).toHaveText('Automatic');
    await expect(panel.getByTestId('movement-entry')).toHaveCount(1);
    await panel.getByTestId('add-movement-entry-button').click();

    const dialog = page.getByTestId('add-movement-entry-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('add-movement-entry-confirm')).toBeDisabled();
    await expect(page.getByTestId('add-movement-entry-comment')).toHaveAttribute('maxlength', '500');
    await page.getByTestId('add-movement-entry-label').selectOption('contacted_no_answer');
    await page.getByTestId('add-movement-entry-comment').fill(COMMENT);
    await page.getByTestId('add-movement-entry-confirm').click();

    // The entry appears in the log: label, source Staff, and the comment marked Staff only.
    const entry = panel.getByTestId('movement-entry').filter({ hasText: LABEL_EN });
    await expect(entry).toBeVisible();
    // D-141 (owner 2026-12-16): admins see which account added the step.
    await expect(entry.getByTestId('movement-source')).toHaveText(/^By \S/);
    await expect(entry.getByTestId('movement-staff-comment')).toContainText('Staff only');
    await expect(entry.getByTestId('movement-staff-comment')).toContainText(COMMENT);

    // The main status did not change, and the log has the automatic entry plus exactly one staff entry.
    expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('out_for_delivery');
    await expect(panel.getByTestId('movement-entry')).toHaveCount(2);
    await expect(panel.getByTestId('movement-entry').filter({ hasText: LABEL_EN })).toHaveCount(1);
  });

  test('P2 client: sees the label, not the staff comment and no carrier name', async ({ browser, request }) => {
    const order = await createDispatchedCodOrder(request);
    await api(request, 'POST', `/oms/orders/${order.orderId}/movement-entries`, {
      labelKey: 'contacted_no_answer',
      comment: COMMENT,
    });
    // A carrier event the client may see (applied) so the page also has a carrier-made entry.
    await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'out_for_delivery', label: 'Out for delivery with Fatih Cargo courier' });

    const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1600, height: 1000 } });
    const client = await ctx.newPage();
    await loginClient(client);
    await client.goto(`/ecommerce-orders/${order.orderId}`);
    const labels = client.getByTestId('client-movement-label');
    await expect(labels.filter({ hasText: new RegExp(`${LABEL_EN}|${LABEL_AR}`) })).toBeVisible();
    await expect(labels.filter({ hasText: /Out for delivery with the courier|خرجت للتسليم مع المندوب/ })).toBeVisible();

    // No staff comment, no carrier name or code, and none of the carrier's own words.
    await expect(client.getByText(COMMENT)).toHaveCount(0);
    const body = await client.locator('body').innerText();
    expect(body).not.toMatch(FORBIDDEN_CARRIER);
    expect(body).not.toContain('Out for delivery with Fatih Cargo courier');
    await ctx.close();
  });

  test('P3 admin: switch a carrier\'s webhook updates off with a reason; a delivered webhook is stored and not applied; switch back on', async ({ page, request }) => {
    const order = await createDispatchedCodOrder(request);
    await loginAdmin(page);
    try {
      await page.goto('/shipping/companies');
      const switchBox = page.locator('[data-testid="carrier-webhook-switch"][data-provider-code="FATIH_CARGO"]');
      await expect(switchBox).toBeVisible();
      await switchBox.getByTestId('carrier-webhook-toggle').click();
      const confirm = page.getByTestId('carrier-webhook-confirm');
      await expect(confirm).toBeDisabled();
      await page.getByTestId('carrier-webhook-reason').fill('carrier sends wrong delivered events (M1-01b flow)');
      await confirm.click();
      await expect(switchBox.getByTestId('carrier-webhook-off-badge')).toBeVisible();

      // A "delivered" webhook while the switch is off: stored, not applied.
      await sendFatihWebhook(request, { orderNumber: order.orderNumber, status: 'delivered', label: 'Delivered' });
      expect((await api<any>(request, 'GET', `/oms/orders/${order.orderId}`)).status).toBe('out_for_delivery');

      await page.goto(`/orders/oms/${order.orderId}`);
      const panel = page.getByRole('region', { name: 'Shipment Movement' });
      const entry = panel.getByTestId('movement-entry').first();
      await expect(entry.getByTestId('movement-not-applied')).toHaveText('Not applied');
      await expect(entry.getByTestId('movement-label')).toContainText('Delivered successfully');
    } finally {
      // Cleanup: later flows send Fatih webhooks and need them applied.
      const providers = await api<any[]>(request, 'GET', '/shipping/providers');
      if (providers.find((p) => p.code === 'FATIH_CARGO')?.webhooksEnabled === false) {
        await api(request, 'PATCH', '/shipping/providers/FATIH_CARGO/webhooks', { enabled: true, reason: 'M1-01b flow cleanup' });
      }
    }
    const after = await api<any[]>(request, 'GET', '/shipping/providers');
    expect(after.find((p) => p.code === 'FATIH_CARGO')?.webhooksEnabled).toBe(true);
  });
});
