import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import {
  ACME_ID,
  STORAGE_LOCATION_ID,
  WAREHOUSE_ID,
  api,
  createDeliveredCodOrder,
  createStockedProduct,
} from '../flows/helpers/setup';
import { ADMIN_URL, loginAdmin } from '../flows/helpers/ui';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

async function maybeShot(page: Page, name: string) {
  if (!process.env.CAPTURE_UX_SHOTS) return;
  await page.screenshot({ path: `test-results/ux-${name}.png`, fullPage: true });
}

/** Ensure a second active internal storage shelf exists in WH-001 so we can split a single lot across 2 shelves. */
async function ensureSecondStorageLocation(request: APIRequestContext): Promise<{
  id: string;
  name: string;
  fullPath: string;
}> {
  const existing = await api<any>(
    request,
    'GET',
    `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=internal&status=active&limit=50`,
  );
  const items: any[] = Array.isArray(existing) ? existing : (existing?.items ?? existing?.data ?? []);
  const other = items.find((l) => l.id !== STORAGE_LOCATION_ID);
  if (other) {
    return { id: other.id, name: other.name, fullPath: other.fullPath ?? other.name };
  }
  const code = `A-02-${uid().slice(-4)}`;
  const created = await api<any>(request, 'POST', '/locations', {
    warehouseId: WAREHOUSE_ID,
    name: code,
    type: 'internal',
    barcode: `WH-001-${code}`,
  });
  return { id: created.id, name: created.name, fullPath: created.fullPath ?? created.name };
}

/** Create a lot-tracked product with ONE lot split across TWO shelves (A-01: qty1, secondShelf: qty2). */
async function createLotSplitProduct(
  request: APIRequestContext,
  shelf2Id: string,
  qty1 = 6,
  qty2 = 4,
): Promise<{ productId: string; name: string; sku: string; lotNumber: string }> {
  // Ensure docks & billing plan exist via createStockedProduct's base setup or directly
  const inputRes = await api<any>(
    request,
    'GET',
    `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=input&status=active&limit=1`,
  );
  const inputItems: any[] = Array.isArray(inputRes) ? inputRes : (inputRes?.items ?? inputRes?.data ?? []);
  let inputId = inputItems[0]?.id as string | undefined;
  if (!inputId) {
    // Bootstrap base data (plan + docks) via createStockedProduct once
    await createStockedProduct(request, 1);
    const retry = await api<any>(
      request,
      'GET',
      `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=input&status=active&limit=1`,
    );
    const retryItems: any[] = Array.isArray(retry) ? retry : (retry?.items ?? retry?.data ?? []);
    inputId = retryItems[0]?.id as string;
  }

  const tag = uid();
  const name = `E2E Lot Split ${tag}`;
  const product = await api<any>(request, 'POST', '/products', {
    companyId: ACME_ID,
    name,
    weightKg: 1,
    lengthCm: 10,
    widthCm: 10,
    heightCm: 10,
  });
  const totalQty = qty1 + qty2;
  const inbound = await api<any>(request, 'POST', '/inbound-orders', {
    companyId: ACME_ID,
    expectedArrivalDate: today(),
    executionMode: 'admin',
    executionPlan: {
      warehouseId: WAREHOUSE_ID,
      receivingDockId: inputId,
      lines: [
        {
          productId: product.id,
          expectedQty: totalQty,
          putaway: [
            { locationId: STORAGE_LOCATION_ID, qty: qty1 },
            { locationId: shelf2Id, qty: qty2 },
          ],
        },
      ],
    },
    lines: [{ productId: product.id, expectedQuantity: totalQty }],
  });
  await api(request, 'POST', `/inbound-orders/${inbound.id}/approve`, {});
  await api(request, 'POST', `/inbound-orders/${inbound.id}/complete-receiving`, {});
  await api(request, 'POST', `/inbound-orders/${inbound.id}/complete-putaway`, {});

  const lotsRes = await api<any>(request, 'GET', `/products/${product.id}/lots`);
  const lots: any[] = Array.isArray(lotsRes) ? lotsRes : (lotsRes?.items ?? []);
  const lotNumber = lots[0]?.lotNumber ?? '';

  return { productId: product.id, name, sku: product.sku, lotNumber };
}

/** Create and dispatch a standalone (non-OMS) outbound order for Acme. */
async function createStandaloneShippedOutbound(
  request: APIRequestContext,
  productId: string,
  qty = 2,
): Promise<{ outboundId: string; orderNumber: string }> {
  const [packingRes, outputRes] = await Promise.all([
    api<any>(request, 'GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=packing&status=active&limit=1`),
    api<any>(request, 'GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=output&status=active&limit=1`),
  ]);
  const packingItems: any[] = Array.isArray(packingRes) ? packingRes : (packingRes?.items ?? []);
  const outputItems: any[] = Array.isArray(outputRes) ? outputRes : (outputRes?.items ?? []);
  const packingLocationId = packingItems[0]?.id as string;
  const dispatchDockId = outputItems[0]?.id as string;

  const ob = await api<any>(request, 'POST', '/outbound-orders', {
    companyId: ACME_ID,
    destinationAddress: 'Aleppo Standalone Test Street',
    requiredShipDate: today(),
    requiresPacking: true,
    executionMode: 'admin',
    executionPlan: {
      warehouseId: WAREHOUSE_ID,
      requiresPacking: true,
      packingLocationId,
      dispatchDockId,
      lines: [{ productId, expectedQty: qty }],
      planUpdatedAt: new Date().toISOString(),
    },
    lines: [{ productId, requestedQuantity: qty }],
  });
  const base = `/outbound-orders/${ob.id}`;
  await api(request, 'POST', `${base}/approve`, {});
  await api(request, 'POST', `${base}/complete-picking`, {});
  await api(request, 'POST', `${base}/complete-packing`, {});
  await api(request, 'POST', `${base}/select-shipping-method`, { shippingMethod: 'manual' });
  await api(request, 'POST', `${base}/complete-shipping-details`, {});
  await api(request, 'POST', `${base}/complete-dispatch`, {});
  return { outboundId: ob.id, orderNumber: ob.orderNumber };
}

/** Format HH:MM in Aleppo time (UTC+03:00) for a given Date. */
function aleppoHhMm(d: Date): string {
  const aleppo = new Date(d.getTime() + 180 * 60_000);
  const hh = String(aleppo.getUTCHours()).padStart(2, '0');
  const mm = String(aleppo.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

test.describe('M1-04 Cycle Count, Outbound Order Returns & Stock Movement (browser)', () => {
  test('Cycle Count full UX: live Aleppo schedule fires notification -> admin assigns employee -> employee edits multi-shelf lot & confirms -> Stock Movement graph + Adjustment', async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(180_000);

    // Ensure no lingering active cycle counts block this test
    const existing = await api<any>(
      request,
      'GET',
      `/cycle-count/counts?companyId=${ACME_ID}&warehouseId=${WAREHOUSE_ID}&limit=50&offset=0`,
    );
    for (const c of existing.items ?? []) {
      if (['scheduled', 'in_progress', 'pending_review'].includes(c.status)) {
        await api(request, 'POST', `/cycle-count/counts/${c.id}/cancel`, {});
      }
    }

    // Prepare Lot A split across TWO shelves (A-01: 6, shelf2: 4) + disposable warehouse employee
    const shelf2 = await ensureSecondStorageLocation(request);
    const { productId, name, sku } = await createLotSplitProduct(request, shelf2.id, 6, 4);

    const empTag = uid().toLowerCase();
    const empEmail = `e2e-cc-emp-${empTag}@example.test`;
    const empPass = 'E2eCountPass123!';
    const empName = `Count Emp ${empTag.slice(-4).toUpperCase()}`;
    await api(request, 'POST', '/users', {
      kind: 'system',
      email: empEmail,
      fullName: empName,
      password: empPass,
      systemRole: 'worker',
      workerWarehouseId: WAREHOUSE_ID,
    });

    // 1. Admin logs in, opens /cycle-count, creates a per-product schedule ~1-2 min ahead in Aleppo time
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/cycle-count`);
    await expect(page.getByRole('button', { name: '+ New cycle count' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Schedules' })).toBeEnabled();

    await page.getByRole('button', { name: 'Schedules' }).click();
    const schedDialog = page.locator('[role="dialog"]').last();
    await expect(schedDialog).toBeVisible();
    await expect(schedDialog.getByText(/Current Aleppo time/i)).toBeVisible();

    // Pick client Acme
    await schedDialog.getByLabel('Client').first().click();
    await page.getByRole('option', { name: /Acme/i }).first().click();

    // Pick our lot-split product
    await schedDialog.getByLabel('Product').first().click();
    await page.getByRole('option', { name: new RegExp(sku) }).first().click();

    // Pick 1 minute ahead in Aleppo (or 2 minutes if close to the minute boundary)
    const now = new Date();
    const minutesAhead = now.getUTCSeconds() >= 40 ? 2 : 1;
    const fireTimeAleppo = aleppoHhMm(new Date(now.getTime() + minutesAhead * 60_000));
    await schedDialog.getByLabel('Every N days', { exact: true }).fill('1');
    await schedDialog.getByLabel('Time (Aleppo)', { exact: true }).fill(fireTimeAleppo);
    await schedDialog.getByRole('button', { name: 'Save product schedule' }).click();
    await expect(page.getByText('Product schedule saved.')).toBeVisible();
    await maybeShot(page, '01-schedules-modal');
    await schedDialog.getByRole('button', { name: 'Close' }).last().click();

    // 2. Switch to "Product schedule" tab -> schedule MUST appear immediately in the Product schedule table!
    await page
      .getByRole('navigation', { name: 'Cycle count views' })
      .getByText('Product schedule', { exact: true })
      .click();
    await expect(page.getByText('Configured product schedules')).toBeVisible();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText(new RegExp(`Every 1d @ ${fireTimeAleppo}`))).toBeVisible();
    await maybeShot(page, '02-product-schedule-tab');

    // 3. Wait for the REAL live backend cron (* * * * *) to fire at that Aleppo minute and send notification!
    let scheduledCountId = '';
    await expect
      .poll(
        async () => {
          const list = await api<any>(
            request,
            'GET',
            `/cycle-count/counts?companyId=${ACME_ID}&warehouseId=${WAREHOUSE_ID}&status=scheduled&limit=20&offset=0`,
          );
          const hit = (list.items ?? []).find((c: any) => c.source === 'scheduled');
          if (hit) {
            scheduledCountId = hit.id;
            return hit.id;
          }
          return '';
        },
        { timeout: 140_000, intervals: [2_000] },
      )
      .not.toBe('');

    // Verify notification arrived in Admin topbar notification bell!
    await page.reload();
    await page.getByRole('button', { name: /Notifications/i }).click();
    await expect(page.getByText(new RegExp(`Cycle count due.*${sku}`)).first()).toBeVisible();
    await maybeShot(page, '03-notification-fired');
    await page.getByText(new RegExp(`Cycle count due.*${sku}`)).first().click();
    await expect(page).toHaveURL(new RegExp(`/cycle-count/${scheduledCountId}$`));

    // 4. Admin assigns our warehouse employee to the cycle count
    await page.getByRole('button', { name: 'Assign employee' }).click();
    const assignDialog = page.locator('[role="dialog"]').last();
    await assignDialog.getByLabel('Employee').selectOption({ label: empName });
    await assignDialog.getByRole('button', { name: 'Assign & notify' }).click();
    await expect(page.getByText(/Employee assigned and notified/i)).toBeVisible();
    await maybeShot(page, '04-admin-assigned-employee');

    // 5. Log in as the warehouse employee in a separate browser context!
    const empCtx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const empPage = await empCtx.newPage();
    try {
      await empPage.goto(`${ADMIN_URL}/login`);
      await empPage.locator('input[type="email"], input[name="email"]').first().fill(empEmail);
      await empPage.locator('input[type="password"]').first().fill(empPass);
      await empPage.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(empPage).not.toHaveURL(/\/login/);

      // Employee clicks their "Cycle count task assigned" notification -> auto-redirects to /execute!
      await empPage.getByRole('button', { name: /Notifications/i }).click();
      await expect(empPage.getByText(/Cycle count task assigned/i).first()).toBeVisible();
      await empPage.getByText(/Cycle count task assigned/i).first().click();
      await expect(empPage).toHaveURL(new RegExp(`/cycle-count/${scheduledCountId}/execute$`));

      // Verify BOTH shelves for Lot A are shown distinctly!
      await expect(empPage.getByText('WH-001/A/A-01')).toBeVisible();
      await expect(empPage.getByText(shelf2.fullPath)).toBeVisible();

      const lineCards = empPage.locator('[data-testid^="cc-exec-line-"]');
      await expect(lineCards).toHaveCount(2);

      const cardA01 = lineCards.filter({ hasText: 'WH-001/A/A-01' });
      const cardShelf2 = lineCards.filter({ hasText: shelf2.fullPath });

      // Employee enters wrong qty 5 on A-01 -> saves -> then EDITS it to 4 (unlocked before confirm!)
      await cardA01.getByLabel('Actual quantity').fill('5');
      await cardA01.getByRole('button', { name: 'Save qty' }).click();
      await expect(cardA01.getByText(/Saved:\s*5/)).toBeVisible();

      await cardA01.getByLabel('Actual quantity').fill('4');
      await cardA01.getByRole('button', { name: 'Update qty' }).click();
      await expect(cardA01.getByText(/Saved:\s*4/)).toBeVisible();

      // Employee enters 4 on shelf 2 (unchanged from expected 4)
      await cardShelf2.getByLabel('Actual quantity').fill('4');
      await cardShelf2.getByRole('button', { name: 'Save qty' }).click();
      await expect(cardShelf2.getByText(/Saved:\s*4/)).toBeVisible();
      await maybeShot(empPage, '05-employee-edited-both-shelves');

      // One-step Confirm & update stock!
      await empPage.getByRole('button', { name: 'Confirm & update stock' }).click();
      const confirmModal = empPage.locator('[role="dialog"]').last();
      await confirmModal.getByRole('button', { name: 'Confirm & complete' }).click();
      await expect(empPage.getByText(/Cycle count confirmed/i).first()).toBeVisible();
      // Now locked (inputs gone, final confirmed quantity shown)
      await expect(empPage.getByText(/Final confirmed quantity:/i).first()).toBeVisible();
      await maybeShot(empPage, '06-employee-confirmed-locked');
    } finally {
      await empCtx.close();
    }

    // 6. Admin verifies Inventory Product Detail:
    //    - Exact shelf quantities (A-01 = 4, shelf2 = 4)
    //    - Merged Stock Movement tab (NO Logs tab!), Stock over time graph, and Adjustment (-2) movement!
    await page.goto(`${ADMIN_URL}/inventory/product/${productId}?tab=locations`);
    await expect(page.getByRole('button', { name: 'Logs', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Stock Movement', exact: true })).toBeVisible();

    const stockRes = await api<any>(
      request,
      'GET',
      `/inventory/stock?companyId=${ACME_ID}&warehouseId=${WAREHOUSE_ID}&productId=${productId}`,
    );
    const stockRows: any[] = Array.isArray(stockRes) ? stockRes : (stockRes?.items ?? []);
    const rowA01 = stockRows.find((r) => r.locationId === STORAGE_LOCATION_ID);
    const rowShelf2 = stockRows.find((r) => r.locationId === shelf2.id);
    expect(Number(rowA01?.quantityOnHand ?? -1)).toBe(4);
    expect(Number(rowShelf2?.quantityOnHand ?? -1)).toBe(4);

    // Open renamed Stock Movement tab -> verify Stock over time chart + Adjustment filter shows -2!
    await page.getByRole('button', { name: 'Stock Movement', exact: true }).click();
    await expect(page.getByText('Stock over time')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Stock over time' })).toBeVisible();
    await page.locator('select[name="mvTypeCompact"]').selectOption('adjustment');
    // v5: filters apply on change (no Apply button); the assertions below wait for the list to update.
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.getByText('-2').first()).toBeVisible();
    await expect(page.getByText('Adjustment').first()).toBeVisible();
    await maybeShot(page, '07-stock-movement-graph-and-adjustment');

    // Clean up our test product schedule so future runs stay tidy
    const schedList = await api<any[]>(
      request,
      'GET',
      `/cycle-count/product-schedules?companyId=${ACME_ID}&warehouseId=${WAREHOUSE_ID}`,
    );
    for (const ps of schedList) {
      if (ps.productId === productId) {
        await request.fetch(`${ADMIN_URL}/api/cycle-count/product-schedules/${ps.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${(await page.evaluate(() => localStorage.getItem('token') ?? ''))}` },
        }).catch(() => undefined);
      }
    }
  });

  test('Outbound Order Returns: renamed UI, strict OMS isolation, receive-inspect-post-complete & OMS vs Outbound Stock Movement filter', async ({
    page,
    request,
  }) => {
    const { productId } = await createStockedProduct(request, 10);
    const standalone = await createStandaloneShippedOutbound(request, productId, 2);
    const omsOrder = await createDeliveredCodOrder(request, { quantity: 1, unitPrice: 8 });
    const omsDetail = await api<any>(request, 'GET', `/oms/orders/${omsOrder.orderId}`);
    const omsOutboundNumber = omsDetail.outboundOrder?.orderNumber ?? '';
    const omsProductId = omsDetail.lines?.[0]?.productId as string | undefined;

    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/returns`);

    // Must show renamed heading, no broken tenant-selection blocker, and enabled create button
    await expect(page.getByRole('heading', { name: 'Outbound Order Returns' })).toBeVisible();
    await expect(page.getByText('Select a tenant company to list returns.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '+ New outbound return' })).toBeEnabled();

    // Open creation modal and verify ONLY standalone outbounds appear (OMS outbound excluded!)
    await page.getByRole('button', { name: '+ New outbound return' }).click();
    const modal = page.locator('[role="dialog"]').last();
    await expect(modal).toBeVisible();

    await modal.getByLabel('Client').first().click();
    await page.getByRole('option', { name: /Acme/i }).first().click();

    const outboundCombo = modal.getByLabel('Linked outbound (shipped, non-OMS)').first();
    await outboundCombo.click();
    await expect(page.getByRole('option', { name: new RegExp(standalone.orderNumber) })).toBeVisible();
    if (omsOutboundNumber) {
      await expect(page.getByRole('option', { name: new RegExp(omsOutboundNumber) })).toHaveCount(0);
    }
    await page.getByRole('option', { name: new RegExp(standalone.orderNumber) }).click();

    // Pick outbound line (remaining 2) and create return for qty 1
    await modal.getByLabel('Outbound line').first().click();
    await page.getByRole('option', { name: /remaining 2/i }).first().click();
    await modal.getByLabel('Qty').fill('1');
    await modal.getByRole('button', { name: 'Create return' }).click();
    await expect(page).toHaveURL(/\/returns\/[0-9a-f-]+$/);

    // Confirm -> Process -> Receive -> Inspect (Restock) -> Post -> Complete
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByRole('link', { name: 'Process' }).first().click();
    await expect(page).toHaveURL(/\/returns\/[0-9a-f-]+\/process$/);

    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save inspection' })).toBeVisible();

    const locInput = page.getByLabel('Target location');
    await locInput.click();
    await locInput.fill('A-01');
    await page.getByRole('listbox').getByRole('option', { name: /A-01/i }).first().click();

    await page.getByRole('button', { name: 'Save inspection' }).click();
    await expect(page.getByRole('button', { name: 'Post line' })).toBeVisible();
    await page.getByRole('button', { name: 'Post line' }).click();
    await expect(page.getByRole('button', { name: 'Complete return' })).toBeEnabled();
    await page.getByRole('button', { name: 'Complete return' }).click();
    await expect(page.getByText('Return completed.')).toBeVisible();

    // Verify stock was restocked (+1: started at 10, shipped 2 -> 8, returned 1 -> 9)
    const stockAfterReturn = await api<any>(
      request,
      'GET',
      `/inventory/stock?companyId=${ACME_ID}&warehouseId=${WAREHOUSE_ID}&productId=${productId}`,
    );
    const rowsAfter: any[] = Array.isArray(stockAfterReturn)
      ? stockAfterReturn
      : (stockAfterReturn?.items ?? []);
    const storageRow = rowsAfter.find((r) => r.locationId === STORAGE_LOCATION_ID);
    expect(Number(storageRow?.quantityOnHand ?? -1)).toBe(9);

    // Verify OMS vs Outbound differentiation in Stock Movement tab
    if (omsProductId) {
      await page.goto(`${ADMIN_URL}/inventory/product/${omsProductId}?tab=stock-movement`);
      await page.locator('select[name="mvTypeCompact"]').selectOption('oms');
      // v5: filters apply on change (no Apply button); the assertions below wait for the list to update.
      await expect(page.getByText('OMS').first()).toBeVisible();
      await maybeShot(page, '08-stock-movement-oms-filter');
    }
  });

  test('English + Arabic (RTL) navigation, renamed labels, Aleppo schedules & zero console/page errors', async ({
    page,
  }) => {
    await loginAdmin(page);
    await page.goto(`${ADMIN_URL}/returns`);
    await expect(page.getByRole('heading', { name: 'Outbound Order Returns' })).toBeVisible();

    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.reload();
    await expect(page.getByRole('link', { name: 'Outbound Order Returns' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Outbound Order Returns' })).toBeVisible();

    // Switch to Arabic via user menu
    await page.getByRole('button', { name: /Demo Super Admin/i }).click();
    await page.getByRole('menuitemradio', { name: 'AR' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await expect(page.getByRole('link', { name: 'مرتجعات أوامر الصادر' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'مرتجعات أوامر الصادر' })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ إرجاع صادر جديد' })).toBeEnabled();

    await page.goto(`${ADMIN_URL}/cycle-count`);
    await expect(page.getByRole('button', { name: '+ جلسة جرد جديدة' })).toBeEnabled();
    await page.getByRole('button', { name: 'الجداول' }).click();
    const schedDialog = page.locator('[role="dialog"]').last();
    await expect(schedDialog).toBeVisible();
    await expect(schedDialog.getByText(/حلب/).first()).toBeVisible();
    await schedDialog.getByRole('button', { name: 'إغلاق' }).last().click();

    await page.getByRole('button', { name: /Demo Super Admin/i }).click();
    await page.getByRole('menuitemradio', { name: 'EN' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    expect(errors).toEqual([]);
  });
});
