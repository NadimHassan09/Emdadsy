import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { WAREHOUSE_ID, STORAGE_LOCATION_ID, api, ensureAcmePlan } from './setup';
import { ADMIN_EMAIL, ADMIN_URL, CLIENT_URL, DEMO_PASSWORD, pickClient } from './ui';

/**
 * Milestone 16: each scenario runs on its own new client, so its settlement holds exactly the
 * scenario's items and both portals can be checked to the cent. Data is created through the same
 * endpoints the admin buttons call; the scenario steps themselves are clicked in the tests.
 * Plan: subscription 10, fulfillment fee 1 per OMS order, inbound free, COD fee 10 %.
 */

const API = `${ADMIN_URL}/api`;
export const CLIENT_PASSWORD = 'M16-client-pass-1';
const today = () => new Date().toISOString().slice(0, 10);
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export type World = { companyId: string; name: string; email: string; productId: string; sku: string };

let token: string | null = null;

/** Call the API as the super admin, in the scenario's client. */
export async function call<T = any>(request: APIRequestContext, w: { companyId?: string }, method: string, path: string, body?: unknown): Promise<T> {
  if (!token) {
    const res = await request.post(`${API}/auth/login`, { data: { email: ADMIN_EMAIL, password: DEMO_PASSWORD } });
    expect(res.ok(), `admin API login: HTTP ${res.status()}`).toBeTruthy();
    token = (await res.json()).data.access_token as string;
  }
  const res = await request.fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(w.companyId ? { 'X-Company-Id': w.companyId } : {}) },
    data: body === undefined ? undefined : body,
  });
  const text = await res.text();
  expect(res.ok(), `${method} ${path}: HTTP ${res.status()} ${text.slice(0, 400)}`).toBeTruthy();
  const json = text ? JSON.parse(text) : {};
  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
}

export async function createWorld(request: APIRequestContext, plan: { fixedSubscriptionFee?: number; codFeePercent?: number } = {}): Promise<World> {
  // The shared docks and warehouse billing data the other flows also use.
  await ensureAcmePlan(request);
  const tag = uid();
  const zero = { baseWeightKg: 0, baseUnits: 0, basePrice: 0, weightStepKg: 0, weightStepPrice: 0, unitStep: 0, unitStepPrice: 0 };
  const name = `Scenario Client ${tag.replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)])}`;
  const company = await call<any>(request, {}, 'POST', '/companies', {
    name,
    contactEmail: `m16-${tag}@emdad.example`,
    country: 'Syria',
    city: 'Damascus',
    plan: {
      cycleLengthDays: 30,
      fixedSubscriptionFee: 10,
      codFeePercent: 10,
      ...plan,
      rules: { inbound: zero, outbound: zero, oms: { ...zero, baseWeightKg: 1000, baseUnits: 1000, basePrice: 1 } },
    },
  });
  const w = { companyId: company.id as string };
  const email = `m16-client-${tag}@emdad.example`;
  await call(request, w, 'POST', '/users', { kind: 'client', email, fullName: 'Scenario client', password: CLIENT_PASSWORD, companyId: w.companyId, clientRole: 'client_admin' });

  const dock = async (type: string) => {
    const found = await call<any>(request, w, 'GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=${type}&status=active&limit=1`);
    const items: any[] = Array.isArray(found) ? found : (found?.items ?? found?.data ?? []);
    if (items[0]?.id) return items[0].id as string;
    const made = await call<any>(request, w, 'POST', '/locations', { warehouseId: WAREHOUSE_ID, name: `E2E ${type}`, type, barcode: `E2E-${type}-${tag}`.toUpperCase() });
    return made.id as string;
  };
  const inputId = await dock('input');
  await dock('packing');
  await dock('output');
  const product = await call<any>(request, w, 'POST', '/products', { companyId: w.companyId, name: `Scenario product ${tag}`, weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10 });
  const inbound = await call<any>(request, w, 'POST', '/inbound-orders', {
    companyId: w.companyId,
    expectedArrivalDate: today(),
    executionMode: 'admin',
    executionPlan: { warehouseId: WAREHOUSE_ID, receivingDockId: inputId, lines: [{ productId: product.id, expectedQty: 50, putaway: [{ locationId: STORAGE_LOCATION_ID, qty: 50 }] }] },
    lines: [{ productId: product.id, expectedQuantity: 50 }],
  });
  for (const step of ['approve', 'complete-receiving', 'complete-putaway']) await call(request, w, 'POST', `/inbound-orders/${inbound.id}/${step}`, {});
  return { companyId: w.companyId, name, email, productId: product.id, sku: product.sku };
}

export type Order = { id: string; orderNumber: string };

/** A COD order (shipping fee 3) taken through the warehouse flow to dispatch. */
export async function dispatchedOrder(request: APIRequestContext, w: World, cod = 10): Promise<Order> {
  const order = await call<any>(request, w, 'POST', '/oms/orders', {
    companyId: w.companyId,
    requiredShipDate: today(),
    recipientName: 'Browser Flow',
    recipientPhone: '+963944123456',
    shippingPhoneCountry: 'SY',
    city: 'إدلب',
    district: 'أبو الظهور',
    addressLine1: 'أبو الظهور',
    paymentMethod: 'COD',
    currency: 'USD',
    shippingFee: 3,
    lines: [{ productId: w.productId, requestedQuantity: 1, unitPrice: cod }],
  });
  await call(request, w, 'POST', `/oms/orders/${order.id}/confirm`, {});
  const approved = await call<any>(request, w, 'POST', `/oms/orders/${order.id}/approve`, {});
  const outboundId = approved?.outboundOrderId ?? (await call<any>(request, w, 'GET', `/oms/orders/${order.id}`)).outboundOrderId;
  const ob = `/outbound-orders/${outboundId}`;
  for (const step of ['approve', 'complete-picking', 'complete-packing']) await call(request, w, 'POST', `${ob}/${step}`, {});
  await call(request, w, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
  await call(request, w, 'POST', `${ob}/complete-shipping-details`, {});
  await call(request, w, 'POST', `${ob}/complete-dispatch`, {});
  // Configured shipping rates may price the order at approval: set the scenario's fee with "Edit shipping fee".
  await call(request, w, 'POST', `/oms/orders/${order.id}/adjust-shipping-fee`, { shippingFee: 3, reason: 'scenario rate' });
  return { id: order.id, orderNumber: order.orderNumber };
}

export const codOf = (request: APIRequestContext, w: World, orderId: string) => call<any>(request, w, 'GET', `/cod/by-order/${orderId}`);

export async function deliveredOrder(request: APIRequestContext, w: World, cod = 10): Promise<Order & { codId: string }> {
  const o = await dispatchedOrder(request, w, cod);
  await call(request, w, 'POST', `/oms/orders/${o.id}/delivered`, {});
  return { ...o, codId: (await codOf(request, w, o.id)).id };
}

/** The staff switch on the COD page: Pending to Available, confirming the question. */
export async function setAvailableOnCodPage(page: Page, codId: string) {
  await page.goto(`/oms/cod/${codId}`);
  page.once('dialog', (d) => void d.accept());
  await page.getByLabel('COD status').selectOption('available');
  await expect(page.getByLabel('COD status')).toHaveValue('available');
}

/** "Build from eligible items" for the client; returns the new draft's id. */
export async function buildSettlement(page: Page, w: World): Promise<string> {
  await page.goto('/finance/settlements');
  await page.getByTestId('settlement-new-open').click(); // v5: the create form opens in a side sheet
  await pickClient(page, page.getByTestId('settlement-new-company'), w.companyId);
  await page.getByTestId('settlement-build').click();
  await expect(page).toHaveURL(/\/finance\/settlements\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('settlement-status')).toContainText('Draft');
  return page.url().split('/').pop()!;
}

export async function issueAndSettle(page: Page, id: string) {
  await page.goto(`/finance/settlements/${id}`);
  await page.getByTestId('settlement-issue').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Issued');
  await page.getByTestId('settlement-payment-reference').fill(`TRX-${uid()}`);
  await page.getByTestId('settlement-settle').click();
  await expect(page.getByTestId('settlement-status')).toContainText('Settled');
}

export type Numbers = { cod: string; charges: string; clientNet: string };

const negate = (v: string) => (v === '0.00' ? v : v.startsWith('-') ? v.slice(1) : `-${v}`);

/** The admin page and the client page show the same COD and charges, the net with opposite signs. */
export async function expectBothPortals(page: Page, w: World, id: string, n: Numbers) {
  const abs = n.clientNet.replace(/^-/, '');
  const owed = n.clientNet.startsWith('-');
  await page.goto(`/finance/settlements/${id}`);
  await expect(page.getByTestId('statement-overview-net')).toHaveText(negate(n.clientNet));
  await test16Screenshot(page, `admin-${id}`);
  await expect(page.getByTestId('settlement-owes')).toContainText(owed ? `Client owes Emdad $${abs}` : `Emdad owes the client $${abs}`);
  await page.getByTestId('statement-tab-cod').click();
  await expect(page.getByTestId('statement-cod-total')).toHaveText(n.cod);
  await page.getByTestId('statement-tab-fees').click();
  await expect(page.getByTestId('statement-fees-total')).toHaveText(n.charges);

  const ctx = await page.context().browser()!.newContext({ baseURL: CLIENT_URL, viewport: { width: 1400, height: 1000 } });
  try {
    const client = await ctx.newPage();
    await client.goto('/login');
    const email = client.locator('input[type="email"]').first();
    await email.waitFor();
    await email.fill(w.email);
    await client.locator('input[type="password"]').first().fill(CLIENT_PASSWORD);
    await client.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(client).toHaveURL(/\/dashboard/);
    await client.goto(`/settlements/${id}`);
    await expect(client.getByTestId('client-settlement-status')).toHaveText('Settled');
    await expect(client.getByTestId('client-statement-overview-net')).toHaveText(n.clientNet);
    await expect(client.getByTestId('client-settlement-owes')).toHaveText(owed ? `You owe Emdad $${abs}` : `Emdad owes you $${abs}`);
    await client.getByTestId('client-statement-tab-cod').click();
    await expect(client.getByTestId('client-statement-cod').locator('tr').last().locator('td').last()).toHaveText(n.cod);
    await client.getByTestId('client-statement-tab-fees').click();
    await expect(client.getByTestId('client-statement-fees').locator('tr').last().locator('td').last()).toHaveText(n.charges);
    await expect(client.getByText(/carrier cost|margin/i)).toHaveCount(0);
    await test16Screenshot(client, `client-${id}`);
  } finally {
    await ctx.close();
  }
}

/** Screenshots of the walked scenarios, kept only when M16_SHOTS names a folder. */
export async function test16Screenshot(page: Page, name: string) {
  const dir = process.env.M16_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}
