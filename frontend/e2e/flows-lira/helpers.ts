import { readFileSync } from 'node:fs';

import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

import { CLIENT_PASSWORD, call, createWorld, test16Screenshot, type Order, type World } from '../flows/helpers/m16';
import { CLIENT_URL, loginClient } from '../flows/helpers/ui';
import { xlsxText } from './xlsx-text';

/** Damascus, priced at $2.50 for the shop of the test. Packing is $1.00 and the COD fee 1%: section 3 of the plan. */
export const ADDRESS = { city: 'دمشق', district: 'دمشق', addressLine1: 'أبو رمانة' };
const today = () => new Date().toISOString().slice(0, 10);

export async function createLiraShop(request: APIRequestContext): Promise<World> {
  const w = await createWorld(request, { fixedSubscriptionFee: 0, codFeePercent: 1 });
  const { cityRegions } = await call<{ cityRegions: string[] }>(request, w, 'GET', `/shipping/fee-rates/locations?governorate=${encodeURIComponent(ADDRESS.city)}`);
  expect(cityRegions).toContain(ADDRESS.district);
  await call(request, w, 'PUT', '/shipping/fee-rates/settings', { currency: 'USD', baseWeightKg: 3, incrementKg: 1, incrementCharge: 0.5 });
  await call(request, w, 'POST', '/shipping/fee-rates/groups', {
    companyId: w.companyId, nameAr: w.name, nameEn: w.name, areaCategory: 'custom', baseRate: 2.5,
    locations: [{ level: 'city_region', governorate: ADDRESS.city, cityRegion: ADDRESS.district }],
  });
  return w;
}

/** The shop's own browser window, signed in. */
export async function openShop(browser: Browser, w: World): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
  const shop = await ctx.newPage();
  await loginClient(shop, w.email, CLIENT_PASSWORD);
  return shop;
}

/** The global rate, typed on the Carriers page. */
export async function setRate(page: Page, rate: string) {
  await page.goto('/shipping/companies?tab=rate');
  await page.locator('#exchange-rate').fill(rate);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`${rate} SYP for one dollar`, { exact: true })).toBeVisible();
}

/** "Order currency": the word is typed, and carriers that take dollars only are accepted. */
export async function switchNewOrders(page: Page, to: 'lira' | 'dollar') {
  await page.goto('/settings/order-currency');
  await page.locator('#order-currency-word').fill(to);
  const accept = page.locator('main input[type="checkbox"]');
  if (await accept.count()) await accept.check();
  await page.getByRole('button', { name: `Switch new orders to ${to === 'lira' ? 'lira' : 'dollars'}` }).click();
  await expect(page.getByRole('heading', { name: `New orders are in ${to === 'lira' ? 'lira' : 'dollars'}` })).toBeVisible();
}

async function choose(page: Page, label: string | RegExp, option: string) {
  const box = page.getByLabel(label).first();
  await box.click();
  await box.fill(option);
  await page.getByRole('option').filter({ hasText: option }).first().click();
}

/** The shop fills in "New online order": one piece for 3,000 SYP, cash on delivery. */
export async function orderInPortal(shop: Page, w: World): Promise<Order> {
  await shop.goto('/ecommerce-orders/new');
  await shop.getByLabel(/^Recipient name/).fill('Browser Flow');
  await shop.locator('input[type="tel"]').first().fill('944123456');
  await choose(shop, /^Governorate/, ADDRESS.city);
  await choose(shop, /^City\/Region/, ADDRESS.district);
  await choose(shop, /^Town\/Neighborhood/, ADDRESS.addressLine1);
  await shop.getByLabel(/^Required ship date/).fill(today());
  await shop.getByLabel(/^Payment method/).selectOption('COD');
  await choose(shop, /^Product/, w.sku);
  await shop.getByLabel(/^Qty/).fill('1');
  await shop.getByLabel(/^Price \(SYP\)/).fill('3000');
  await shop.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(shop).toHaveURL(/\/ecommerce-orders\/[0-9a-f-]{36}$/);
  const id = shop.url().split('/').pop()!;
  const number = await shop.getByText(/OMS-[\w-]+/).first().textContent();
  return { id, orderNumber: number!.match(/OMS-[\w-]+/)![0] };
}

/** The shop's button "Confirm order"; until then the warehouse cannot approve it. */
export async function confirmInPortal(shop: Page, o: Order) {
  await shop.goto(`/ecommerce-orders/${o.id}`);
  shop.once('dialog', (d) => void d.accept());
  await shop.getByRole('button', { name: 'Confirm order' }).click();
  await expect(shop.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);
}

export async function expectShopFee(shop: Page, orderId: string, fee: string, state: 'Estimate' | 'Final') {
  await shop.goto(`/ecommerce-orders/${orderId}`);
  await expect(shop.getByTestId('client-order-shipping-fee')).toContainText(`${fee} SYP`);
  await expect(shop.getByTestId('client-order-shipping-fee')).toContainText(state);
  await expect(shop.locator('main')).not.toContainText(/\$|USD|for one dollar/);
}

/** An order made by staff in the warehouse's own form; `cod` null is prepaid. */
export async function orderByStaff(request: APIRequestContext, w: World, currency: 'SYP' | 'USD', cod: number | null): Promise<Order> {
  const o = await call<any>(request, w, 'POST', '/oms/orders', {
    companyId: w.companyId, requiredShipDate: today(), recipientName: 'Browser Flow', recipientPhone: '+963944123456', shippingPhoneCountry: 'SY',
    ...ADDRESS, paymentMethod: cod === null ? 'PREPAID' : 'COD', currency,
    lines: [{ productId: w.productId, requestedQuantity: 1, ...(cod === null ? {} : { unitPrice: cod }) }],
  });
  await call(request, w, 'POST', `/oms/orders/${o.id}/confirm`, {});
  return { id: o.id, orderNumber: o.orderNumber };
}

/** The staff button "Approve" on the order. */
export async function approve(page: Page, o: Order) {
  await page.goto(`/orders/oms/${o.id}`);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
}

/** Picked, packed and handed over, with the same requests as the warehouse's buttons; no live carrier. */
export async function sendOut(request: APIRequestContext, w: World, o: Order) {
  const { outboundOrderId } = await call<any>(request, w, 'GET', `/oms/orders/${o.id}`);
  const ob = `/outbound-orders/${outboundOrderId}`;
  for (const step of ['approve', 'complete-picking', 'complete-packing']) await call(request, w, 'POST', `${ob}/${step}`, {});
  await call(request, w, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
  for (const step of ['complete-shipping-details', 'complete-dispatch']) await call(request, w, 'POST', `${ob}/${step}`, {});
}

/** What the shop reads of one settlement: page, message, Excel and PDF. */
export async function expectShopSettlement(shop: Page, id: string, number: string, owes: string, net: string) {
  await shop.goto(`/settlements/${id}`);
  await expect(shop.getByTestId('client-settlement-owes')).toHaveText(owes);
  await expect(shop.getByTestId('client-statement-overview-net')).toHaveText(`${net} SYP`);
  await expect(shop.locator('main')).not.toContainText(/\$|USD|for one dollar/);

  const download = shop.waitForEvent('download');
  await shop.getByTestId('client-settlement-export').click();
  const excel = xlsxText(readFileSync(await (await download).path()));
  expect(excel).toMatch(new RegExp(`\\b${net.replace(',', ',?')}\\b`));
  expect(excel).not.toMatch(/\$|USD/);

  // The amounts inside the PDF are checked by the server's own tests; here the page must really show the document.
  const pdf = shop.waitForResponse((r) => r.url().includes(`/settlements/${id}/pdf`));
  await shop.getByTestId('client-settlement-print-link').click();
  expect((await (await pdf).body()).subarray(0, 5).toString()).toBe('%PDF-');

  await shop.goto('/notifications');
  await expect(shop.locator('main')).toContainText(number);
  await expect(shop.locator('main')).toContainText(`${net} SYP`);
}

/** J6: the page on a phone. It is read by scrolling down only: nothing pushes it wider than the screen. */
export async function expectFitsPhone(page: Page, path: string, name: string) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.locator('main')).toContainText(/SYP|lira/);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await test16Screenshot(page, `phone-${name}`);
  expect(wide, `${path} is ${wide} px wider than the phone`).toBeLessThanOrEqual(0);
  await page.setViewportSize(size);
}
