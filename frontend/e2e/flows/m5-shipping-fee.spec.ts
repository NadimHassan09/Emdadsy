import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { ACME_ID, api, createStockedProduct } from './helpers/setup';
import { CLIENT_URL, loginAdmin, loginClient } from './helpers/ui';

/**
 * Milestone 5 owner checklist (shipping fee and carrier cost), clicked in the real admin and client
 * portals. Settings, rate groups and orders are prepared through the API; every checked step is
 * what a user sees or clicks. Each test uses its own destination (a random town) so the flows also
 * run against a database that already has data.
 *
 * Not covered here: entering a carrier cost (SYP with a rate, manual USD, the loss margin, the flag
 * at dispatch). It needs a carrier shipment, which only a live carrier creates; the database tests
 * FIN-0213 / FIN-0037 / FIN-0039 and the admin unit tests cover it.
 */

const SETTINGS = { currency: 'USD', baseWeightKg: 3, incrementKg: 1, incrementCharge: 0.5 };

function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function saveGlobalSettings(request: APIRequestContext) {
  await api(request, 'PUT', '/shipping/fee-rates/settings', SETTINGS);
}

type Destination = { governorate: string; cityRegion: string; town: string };

/**
 * A random town (never Idlib, which the M4 flows use), so each run gets its own destination. A town
 * that a rate group already covers (an earlier test's group, or one left by an earlier run) is never
 * picked: saving a second group with it is refused ("These locations already belong to another
 * group"), which failed FIN-0032 at random on small governorates (CI run 48997321749).
 */
async function randomDestination(request: APIRequestContext): Promise<Destination> {
  const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
  const { governorates } = await api<{ governorates: string[] }>(request, 'GET', '/shipping/fee-rates/locations');
  const config = await api<any>(request, 'GET', `/shipping/fee-rates?companyId=${ACME_ID}`);
  const taken: Array<{ governorate: string; cityRegion?: string | null; town?: string | null }> = (config.groups ?? []).flatMap(
    (g: any) =>
      (g.locations ?? []).map((l: any) => ({
        governorate: l.governorate,
        cityRegion: l.cityRegion ?? null,
        town: l.townNeighborhood ?? l.town ?? null,
      })),
  );
  // A group location covers the whole governorate (no city), the whole city (no town), or one town.
  const isTaken = (governorate: string, cityRegion: string, town: string) =>
    taken.some(
      (l) =>
        l.governorate === governorate &&
        (!l.cityRegion || (l.cityRegion === cityRegion && (!l.town || l.town === town))),
    );
  // Some city regions have no towns in the catalogue; a town-level group needs a real town, so keep
  // picking until one has towns (the old fallback to the city name was refused as "Unknown town").
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const governorate = pick(governorates.filter((g) => g !== 'إدلب'));
    const { cityRegions } = await api<{ cityRegions: string[] }>(
      request,
      'GET',
      `/shipping/fee-rates/locations?governorate=${encodeURIComponent(governorate)}`,
    );
    if (!cityRegions.length) continue;
    const cityRegion = pick(cityRegions);
    const { towns } = await api<{ towns: string[] }>(
      request,
      'GET',
      `/shipping/fee-rates/locations?governorate=${encodeURIComponent(governorate)}&cityRegion=${encodeURIComponent(cityRegion)}`,
    );
    const free = towns.filter((t) => !isTaken(governorate, cityRegion, t));
    if (free.length) return { governorate, cityRegion, town: pick(free) };
  }
  throw new Error('No city region with towns found in the location catalogue');
}

/** An Acme rate group for one town that uses the global weight policy. */
async function createTownGroup(request: APIRequestContext, dest: Destination, baseRate: number) {
  const nameAr = `E2E M5 ${uid()}`;
  const group = await api<any>(request, 'POST', '/shipping/fee-rates/groups', {
    companyId: ACME_ID,
    nameAr,
    nameEn: nameAr,
    areaCategory: 'custom',
    baseRate,
    locations: [{ level: 'town', governorate: dest.governorate, cityRegion: dest.cityRegion, townNeighborhood: dest.town }],
  });
  return { id: group.id as string, nameAr, body: { companyId: ACME_ID, nameAr, nameEn: nameAr, areaCategory: 'custom', locations: [{ level: 'town', governorate: dest.governorate, cityRegion: dest.cityRegion, townNeighborhood: dest.town }] } };
}

/** A confirmed and approved Acme COD order of one 1 kg unit to `dest`. */
async function createApprovedOrder(request: APIRequestContext, dest: Destination) {
  const { productId } = await createStockedProduct(request, 5);
  const order = await api<any>(request, 'POST', '/oms/orders', {
    companyId: ACME_ID,
    requiredShipDate: today(),
    recipientName: 'Browser Flow Fee',
    recipientPhone: '+963944123456',
    shippingPhoneCountry: 'SY',
    city: dest.governorate,
    district: dest.cityRegion,
    addressLine1: dest.town,
    paymentMethod: 'COD',
    currency: 'USD',
    lines: [{ productId, requestedQuantity: 1, unitPrice: 10 }],
  });
  await api(request, 'POST', `/oms/orders/${order.id}/confirm`);
  const approved = await api<any>(request, 'POST', `/oms/orders/${order.id}/approve`, {});
  let outboundId: string | undefined = approved?.outboundOrderId;
  if (!outboundId) {
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.id}`);
    outboundId = detail.outboundOrderId ?? detail.outboundOrder?.id;
  }
  expect(outboundId, 'approving the order is not blocked by the shipping fee').toBeTruthy();
  return { orderId: order.id as string, orderNumber: order.orderNumber as string, outboundId: outboundId as string };
}

async function dispatch(request: APIRequestContext, outboundId: string) {
  const ob = `/outbound-orders/${outboundId}`;
  await api(request, 'POST', `${ob}/approve`, {});
  await api(request, 'POST', `${ob}/complete-picking`, {});
  await api(request, 'POST', `${ob}/complete-packing`, {});
  await api(request, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
  await api(request, 'POST', `${ob}/complete-shipping-details`, {});
  await api(request, 'POST', `${ob}/complete-dispatch`, {});
}

/** The value shown next to a field label ("Label" then value, in the same block). */
function fieldValue(page: Page, label: string, scope: Locator = page.locator('main')) {
  return scope.getByText(label, { exact: true }).first().locator('xpath=following-sibling::*[1]');
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: /Global Weight & Currency Settings/ }).click();
  await expect(page.getByText('System Weight & Currency Settings')).toBeVisible();
}

/** Open a rate group's drawer on its Weight policy step. */
async function openWeightStep(page: Page, groupName: string): Promise<Locator> {
  const row = page.getByRole('row').filter({ hasText: groupName });
  await row.locator('button[title="Edit"], button[aria-label="Edit"]').first().click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Next: Destinations →' }).click();
  await drawer.getByRole('button', { name: 'Next: Weight policy →' }).click();
  await expect(drawer.getByText('Custom weight thresholds for this group')).toBeVisible();
  return drawer;
}

test.describe('M5 shipping fee (browser)', () => {
  test('FIN-0022 FIN-0033 weight settings: Cancel keeps the saved values; a non-USD currency is refused', async ({ page, request }) => {
    await saveGlobalSettings(request);
    await loginAdmin(page);
    await page.goto('/shipping/fee-rates');

    // Change the currency, then Cancel: reopening shows the saved USD, not the unsaved EUR.
    await openSettings(page);
    await page.getByLabel('Currency', { exact: true }).fill('EUR');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByText('System Weight & Currency Settings')).toBeHidden();
    await expect(page.locator('main')).not.toContainText('EUR');
    await openSettings(page);
    await expect(page.getByLabel('Currency', { exact: true })).toHaveValue('USD');
    await expect(page.getByLabel('Base weight included (kg)')).toHaveValue('3');

    // Saving another currency is refused and nothing changes.
    await page.getByLabel('Currency', { exact: true }).fill('EUR');
    await page.getByRole('button', { name: 'Save Settings' }).click();
    await expect(page.getByText(/Shipping fees are charged in USD only/).first()).toBeVisible();
    const config = await api<any>(request, 'GET', '/shipping/fee-rates');
    expect(config.settings.currency).toBe('USD');
  });

  test('FIN-0023 a custom weight policy group stays custom after saving; an empty custom policy says not configured', async ({ page, request }) => {
    await saveGlobalSettings(request);
    const dest = await randomDestination(request);
    const group = await createTownGroup(request, dest, 4);
    await loginAdmin(page);
    await page.goto('/shipping/fee-rates');

    let drawer = await openWeightStep(page, group.nameAr);
    await drawer.locator('input[type="radio"][value="custom"]').check();
    const inputs = drawer.locator('input[type="number"]');
    await expect(inputs).toHaveCount(3);
    // Empty custom thresholds: the example says so, never "+$ per kg".
    await expect(drawer.getByText('Not configured')).toHaveCount(2);
    await expect(drawer).not.toContainText('+$ per');

    await inputs.nth(0).fill('2');
    await inputs.nth(1).fill('1');
    await inputs.nth(2).fill('1');
    await expect(drawer.getByText('+$1 per 1 kg started')).toBeVisible();
    await drawer.getByRole('button', { name: 'Review group →' }).click();
    await drawer.getByRole('button', { name: 'Save rate group' }).click();
    await expect(page.getByText('Pricing group saved successfully.').first()).toBeVisible();

    const row = page.getByRole('row').filter({ hasText: group.nameAr });
    await expect(row).toContainText('Custom: Up to 2 kg, +$1 per started 1 kg');

    // Reopened (after a reload), the group still has its own policy.
    await page.reload();
    drawer = await openWeightStep(page, group.nameAr);
    await expect(drawer.locator('input[type="radio"][value="custom"]')).toBeChecked();
    await expect(drawer.locator('input[type="number"]').nth(0)).toHaveValue('2');
    await expect(drawer.locator('input[type="number"]').nth(1)).toHaveValue('1');
    await expect(drawer.locator('input[type="number"]').nth(2)).toHaveValue('1');
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    // The saved policy is the one the fee calculation uses: 5 kg = 4 + 3 started kg x $1.
    const quote = await api<any>(request, 'POST', '/shipping/fee-rates/preview', {
      scope: 'local',
      companyId: ACME_ID,
      governorate: dest.governorate,
      cityRegion: dest.cityRegion,
      townNeighborhood: dest.town,
      weightKg: 5,
    });
    expect(Number(quote.amount)).toBe(7);
  });

  test('FIN-0024 FIN-0031 an order whose fee cannot be calculated is approved with fee 0 and Needs attention says why', async ({ page, request }) => {
    await saveGlobalSettings(request);
    const config = await api<any>(request, 'GET', `/shipping/fee-rates?companyId=${ACME_ID}`);
    const globalGroups = (config.groups ?? []).filter((g: any) => g.active && !g.companyId);
    test.skip(globalGroups.length > 0, 'a global rate group covers every destination in this database');
    // Make sure rate groups exist, so the reason is "no rate covers the destination".
    await createTownGroup(request, await randomDestination(request), 4);
    let dest = await randomDestination(request);
    const covered = new Set(
      (config.groups ?? []).flatMap((g: any) => (g.locations ?? []).map((l: any) => `${l.governorate}|${l.cityRegion ?? ''}`)),
    );
    for (let i = 0; i < 5 && covered.has(`${dest.governorate}|${dest.cityRegion}`); i += 1) dest = await randomDestination(request);

    const order = await createApprovedOrder(request, dest);
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await expect(fieldValue(page, 'Client shipping rate')).toContainText(/(^|[^\d.])0(\.00)?\s*USD/);

    await page.goto('/finance/needs-attention');
    const row = page.getByRole('row').filter({ hasText: order.orderNumber });
    await expect(row).toBeVisible();
    await expect(row).toContainText('No rate group covers the destination');
    await expect(row).not.toContainText('no_rate');
  });

  test('FIN-0039 a shipping fee change needs a reason and is recorded', async ({ page, request }) => {
    const order = await createApprovedOrder(request, await randomDestination(request));
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);

    await page.getByRole('button', { name: 'Edit shipping fee' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/New Fee/).fill('9');
    await expect(dialog.getByRole('button', { name: 'Save Fee' })).toBeDisabled();
    await dialog.getByLabel('Adjustment reason (required)').fill('e2e agreed with client');
    await expect(dialog.getByRole('button', { name: 'Save Fee' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Save Fee' }).click();
    await expect(dialog).toBeHidden();
    await expect(fieldValue(page, 'Client shipping rate')).toContainText(/(^|[^\d.])9(\.00)?\s*USD/);

    const timeline = await api<any[]>(request, 'GET', `/oms/orders/${order.orderId}/timeline`);
    const adjusted = timeline.find((e) => e.eventType === 'shipping_fee.adjusted');
    expect(adjusted?.payload?.reason).toBe('e2e agreed with client');
    expect(String(adjusted?.payload?.newShippingFee)).toMatch(/^9(\.0+)?$/);
  });

  test('FIN-0032 FIN-0035 the fee is fixed when the order leaves the warehouse; the client never sees cost, rate or margin', async ({ page, request, browser }) => {
    await saveGlobalSettings(request);
    const dest = await randomDestination(request);
    const group = await createTownGroup(request, dest, 4);
    const order = await createApprovedOrder(request, dest);
    await dispatch(request, order.outboundId);

    // A later rate change does not touch the shipped order.
    await api(request, 'PUT', `/shipping/fee-rates/groups/${group.id}`, { ...group.body, baseRate: 9 });
    await loginAdmin(page);
    await page.goto(`/orders/oms/${order.orderId}`);
    await expect(fieldValue(page, 'Client shipping rate')).toContainText(/(^|[^\d.])4(\.00)?\s*USD/);
    await expect(page.getByText('Shipping margin')).toBeVisible();

    // Client portal: the fee shows; no carrier cost, rate or margin on the page or in its data.
    const clientCtx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
    const client = await clientCtx.newPage();
    await loginClient(client);
    const detail = client.waitForResponse((r) => r.url().endsWith(`/oms/orders/${order.orderId}`) && r.request().method() === 'GET');
    await client.goto(`/ecommerce-orders/${order.orderId}`);
    const body = await (await detail).text();
    // Exact JSON keys: the client's own COD fields (codFxRate) are not carrier cost data.
    expect(body).not.toMatch(/"(\w*carrierCost\w*|\w*carrier_cost\w*|\w*[mM]argin\w*|fxRate|costUsd|carrierShipments|rawResultMeta)"/i);
    expect(body).not.toContain('carrier_cost_adjusted');
    await expect(client.getByText('Shipping fee', { exact: true }).first()).toBeVisible();
    await expect(client.locator('main')).not.toContainText(/carrier cost|margin|SYP\/USD/i);
    await clientCtx.close();
  });
});
