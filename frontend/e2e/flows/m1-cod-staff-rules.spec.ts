import { test, expect } from '@playwright/test';

import { createDeliveredCodOrder } from './helpers/setup';
import { loginAdmin } from './helpers/ui';

/** Milestone 1 owner checklist (COD staff rules, COD cards), clicked in the admin portal. */

test.describe('M1 COD staff rules (browser)', () => {
  test('FIN-0043 the COD page offers only Pending and Available; No keeps the status, Yes sets Available', async ({ page, request }) => {
    const order = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 4 });
    await loginAdmin(page);
    await page.goto(`/oms/cod/${order.codRecordId}`);

    const status = page.getByLabel('COD status');
    await expect(status).toHaveValue('pending');
    await expect(status.locator('option')).toHaveText(['Pending', 'Available']);

    page.once('dialog', (d) => {
      expect(d.message()).toContain('Available means the COD cash was actually received');
      void d.dismiss();
    });
    await status.selectOption('available');
    await expect(status).toHaveValue('pending');

    page.once('dialog', (d) => void d.accept());
    await status.selectOption('available');
    await expect(page.getByText('COD status updated.').or(page.getByText(/status updated/i)).first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('COD status')).toHaveValue('available');
  });

  test('FIN-0210 the COD cards show counts and All statuses is their sum', async ({ page, request }) => {
    await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 3 });
    await loginAdmin(page);
    await page.goto('/oms/cod');

    // D-140 (owner 2026-12-16): the page lists only Delivered orders, so there is no Returned or Invalid card.
    const strip = page.getByRole('group', { name: 'COD status' });
    await expect(strip.getByText('Pending', { exact: true })).toBeVisible();
    await expect(strip.getByText('Returned', { exact: true })).toHaveCount(0);
    await expect(strip.getByText('Invalidated (delivery reverted)', { exact: true })).toHaveCount(0);
    const labels = ['Pending', 'Available', 'Paid out before settlements', 'Settled'];
    const all = await cardCount(page, 'All statuses');
    let sum = 0;
    for (const l of labels) sum += await cardCount(page, l);
    expect(all).toBeGreaterThan(0);
    expect(all).toBe(sum);

    // Clicking the Pending card filters the list to Pending records.
    await statusCard(page, 'Pending').click();
    await expect(page.getByLabel('Status', { exact: true })).toHaveValue('pending');
    const rows = page.getByRole('row').filter({ has: page.getByLabel('Change COD status') });
    await expect(rows.first()).toBeVisible();
    for (const select of await page.getByLabel('Change COD status').all()) {
      await expect(select).toHaveValue('pending');
    }
  });
});

function statusCard(page: import('@playwright/test').Page, label: string) {
  return page.getByRole('button').filter({ has: page.getByText(label, { exact: true }) }).first();
}

async function cardCount(page: import('@playwright/test').Page, label: string): Promise<number> {
  const card = statusCard(page, label);
  await expect(card).toContainText(/\d/);
  const text = (await card.innerText()).replace(label, '');
  const m = text.match(/\d[\d,]*/);
  return m ? Number(m[0].replace(/,/g, '')) : 0;
}
