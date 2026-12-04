import { expect, type APIRequestContext } from '@playwright/test';

import { ADMIN_EMAIL, ADMIN_URL, DEMO_PASSWORD } from './ui';

/**
 * Test data through the real API (the same endpoints the admin portal's buttons call), so every
 * flow starts from a fresh demo-seeded database: billing account, warehouse docks, a measured product
 * received by an inbound order (creates its lot), and a COD order taken through picking, packing,
 * manual shipping and dispatch to Delivered (creates its COD record).
 */

export const ACME_ID = '00000000-0000-4000-8000-000000000001';
export const WAREHOUSE_ID = '00000000-0000-4000-8000-000000000010';
export const STORAGE_LOCATION_ID = '00000000-0000-4000-8000-000000000021';

const API = `${ADMIN_URL}/api`;

let cachedToken: string | null = null;
let cachedDocks: { inputId: string } | null = null;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

async function token(request: APIRequestContext): Promise<string> {
  if (cachedToken) return cachedToken;
  const res = await request.post(`${API}/auth/login`, { data: { email: ADMIN_EMAIL, password: DEMO_PASSWORD } });
  expect(res.ok(), `admin API login: HTTP ${res.status()}`).toBeTruthy();
  cachedToken = (await res.json()).data.access_token as string;
  return cachedToken;
}

/** Call the API as the demo super admin; fails the test with the server's message on an error. */
export async function api<T = any>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await request.fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await token(request)}`, 'X-Company-Id': ACME_ID },
    data: body === undefined ? undefined : body,
  });
  const text = await res.text();
  expect(res.ok(), `${method} ${path}: HTTP ${res.status()} ${text.slice(0, 400)}`).toBeTruthy();
  const json = text ? JSON.parse(text) : {};
  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
}

/** Billing gate for products, orders and inbound: Acme needs an active plan (Billing > Plans). */
export async function ensureAcmePlan(request: APIRequestContext): Promise<void> {
  const plan = await request.post(`${API}/billing/plans`, {
    headers: { Authorization: `Bearer ${await token(request)}` },
    data: { companyId: ACME_ID, cycleLengthDays: 365 },
  });
  const planText = await plan.text();
  expect(
    plan.ok() || /already has an active billing plan/i.test(planText),
    `POST /billing/plans: HTTP ${plan.status()} ${planText.slice(0, 400)}`,
  ).toBeTruthy();
  // D-111: the seeded Acme plan predates the Milestone 8 rates; without rules its orders are never
  // eligible. Save explicit zero rules once, as an admin would on the plan page.
  const listed = await api<any>(request, 'GET', '/billing/plans?limit=100');
  // The paged list returns rows shaped { plan, ... }.
  const rows: any[] = (Array.isArray(listed) ? listed : (listed?.items ?? [])).map((r: any) => r.plan ?? r);
  const active = rows.find((p) => p.companyId === ACME_ID && p.active);
  expect(active?.id, 'Acme has a billing plan').toBeTruthy();
  if (active.hasRules === false) {
    const zero = { baseWeightKg: 0, baseUnits: 0, basePrice: 0, weightStepKg: 0, weightStepPrice: 0, unitStep: 0, unitStepPrice: 0 };
    await api(request, 'PATCH', `/billing/plans/${active.id}`, { rules: { inbound: zero, outbound: zero, oms: zero } });
  }
}

/** Billing account for Acme and the input, packing and output docks the warehouse flow needs. */
async function ensureBaseData(request: APIRequestContext): Promise<{ inputId: string }> {
  if (cachedDocks) return cachedDocks;
  await ensureAcmePlan(request);
  const ids: Record<string, string> = {};
  for (const type of ['input', 'packing', 'output'] as const) {
    const found = await api<any>(request, 'GET', `/locations/lookup?warehouseId=${WAREHOUSE_ID}&type=${type}&status=active&limit=1`);
    const items: any[] = Array.isArray(found) ? found : (found?.items ?? found?.data ?? []);
    if (items[0]?.id) {
      ids[type] = items[0].id;
      continue;
    }
    const created = await api<any>(request, 'POST', '/locations', {
      warehouseId: WAREHOUSE_ID,
      name: `E2E ${type}`,
      type,
      barcode: `E2E-${type.toUpperCase()}-${uid()}`,
    });
    ids[type] = created.id;
  }
  cachedDocks = { inputId: ids.input };
  return cachedDocks;
}

/**
 * A measured product with `qty` units in storage (received and put away by an inbound order).
 * Milestone 15: `{ measured: false }` creates it without dimensions (weight only).
 */
export async function createStockedProduct(
  request: APIRequestContext,
  qty = 10,
  opts: { measured?: boolean } = {},
): Promise<{ productId: string; name: string; sku: string }> {
  const { inputId } = await ensureBaseData(request);
  const name = `E2E Product ${uid()}`;
  const dims = opts.measured === false ? {} : { lengthCm: 10, widthCm: 10, heightCm: 10 };
  const product = await api<any>(request, 'POST', '/products', {
    companyId: ACME_ID,
    name,
    weightKg: 1,
    ...dims,
  });
  const inbound = await api<any>(request, 'POST', '/inbound-orders', {
    companyId: ACME_ID,
    expectedArrivalDate: today(),
    executionMode: 'admin',
    executionPlan: {
      warehouseId: WAREHOUSE_ID,
      receivingDockId: inputId,
      lines: [{ productId: product.id, expectedQty: qty, putaway: [{ locationId: STORAGE_LOCATION_ID, qty }] }],
    },
    lines: [{ productId: product.id, expectedQuantity: qty }],
  });
  await api(request, 'POST', `/inbound-orders/${inbound.id}/approve`, {});
  await api(request, 'POST', `/inbound-orders/${inbound.id}/complete-receiving`, {});
  await api(request, 'POST', `/inbound-orders/${inbound.id}/complete-putaway`, {});
  return { productId: product.id, name, sku: product.sku };
}

export type DeliveredCodOrder = { orderId: string; orderNumber: string; codRecordId: string; productId: string };

/**
 * A COD order (USD) for Acme taken through the whole warehouse flow to Delivered, with its COD record.
 * COD amount = quantity x unitPrice.
 */
export async function createDeliveredCodOrder(
  request: APIRequestContext,
  opts: { quantity: number; unitPrice: number },
): Promise<DeliveredCodOrder> {
  const { productId } = await createStockedProduct(request, Math.max(10, opts.quantity));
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
    lines: [{ productId, requestedQuantity: opts.quantity, unitPrice: opts.unitPrice }],
  });
  await api(request, 'POST', `/oms/orders/${order.id}/confirm`);
  const approved = await api<any>(request, 'POST', `/oms/orders/${order.id}/approve`, {});
  let outboundId: string | undefined = approved?.outboundOrderId;
  if (!outboundId) {
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.id}`);
    outboundId = detail.outboundOrderId ?? detail.outboundOrder?.id;
  }
  expect(outboundId, 'approving the OMS order creates its outbound order').toBeTruthy();

  const ob = `/outbound-orders/${outboundId}`;
  await api(request, 'POST', `${ob}/approve`, {});
  await api(request, 'POST', `${ob}/complete-picking`, {});
  await api(request, 'POST', `${ob}/complete-packing`, {});
  await api(request, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
  await api(request, 'POST', `${ob}/complete-shipping-details`, {});
  await api(request, 'POST', `${ob}/complete-dispatch`, {});
  await api(request, 'POST', `/oms/orders/${order.id}/delivered`);

  let cod = await api<any>(request, 'GET', `/cod/by-order/${order.id}`);
  if (!cod?.id) {
    // FIN-0042: a failed generation is stored on the order; staff press "Retry COD" (same endpoint).
    const detail = await api<any>(request, 'GET', `/oms/orders/${order.id}`);
    console.warn(`COD not created on delivery of ${order.orderNumber}: ${detail?.codGenerationError ?? 'no reason'}; retrying`);
    await api(request, 'POST', `/cod/orders/${order.id}/retry`);
    cod = await api<any>(request, 'GET', `/cod/by-order/${order.id}`);
  }
  expect(cod?.id, 'delivering the COD order creates its COD record').toBeTruthy();
  return { orderId: order.id, orderNumber: order.orderNumber, codRecordId: cod.id, productId };
}

export type CancelledOrder = { orderId: string; orderNumber: string };

/** Milestone 14: a client COD order for Acme that is still waiting for the client's confirmation. */
export async function createWaitingOrder(request: APIRequestContext): Promise<CancelledOrder> {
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
  return { orderId: order.id, orderNumber: order.orderNumber };
}

/**
 * Milestone 14: a cancelled COD order for Acme, cancelled with the same endpoint as the admin
 * "Cancel order" button (`POST /oms/orders/:id/cancel`). With `dispatched`, the order is first taken
 * through approval and dispatch, so stock left the warehouse. Since Milestone 7 (D-091) the cancel
 * then puts that stock back at once; with `delivered` the order is also Delivered first, so the stock
 * stays with the customer (a deletion blocker until it is put back).
 */
export async function createCancelledOrder(
  request: APIRequestContext,
  opts: { dispatched?: boolean; delivered?: boolean } = {},
): Promise<CancelledOrder> {
  const order = await createWaitingOrder(request);
  await api(request, 'POST', `/oms/orders/${order.orderId}/confirm`);
  if (opts.dispatched) {
    const approved = await api<any>(request, 'POST', `/oms/orders/${order.orderId}/approve`, {});
    let outboundId: string | undefined = approved?.outboundOrderId;
    if (!outboundId) {
      const detail = await api<any>(request, 'GET', `/oms/orders/${order.orderId}`);
      outboundId = detail.outboundOrderId ?? detail.outboundOrder?.id;
    }
    expect(outboundId, 'approving the OMS order creates its outbound order').toBeTruthy();
    const ob = `/outbound-orders/${outboundId}`;
    await api(request, 'POST', `${ob}/approve`, {});
    await api(request, 'POST', `${ob}/complete-picking`, {});
    await api(request, 'POST', `${ob}/complete-packing`, {});
    await api(request, 'POST', `${ob}/select-shipping-method`, { shippingMethod: 'manual' });
    await api(request, 'POST', `${ob}/complete-shipping-details`, {});
    await api(request, 'POST', `${ob}/complete-dispatch`, {});
    if (opts.delivered) await api(request, 'POST', `/oms/orders/${order.orderId}/delivered`);
  }
  await api(request, 'POST', `/oms/orders/${order.orderId}/cancel`, { reason: 'e2e: cancelled for the test' });
  return order;
}
