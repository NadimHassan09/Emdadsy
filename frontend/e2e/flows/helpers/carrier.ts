import { createHmac, randomUUID } from 'node:crypto';

import { expect, type APIRequestContext } from '@playwright/test';

import { ACME_ID, api, createStockedProduct } from './setup';
import { ADMIN_URL } from './ui';

/**
 * Milestone 6: carrier events through the real webhook endpoint the carriers call
 * (`POST /api/shipping/webhooks/FATIH_CARGO`), signed like Fatih Cargo v2 signs them
 * (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256>`). The e2e stack
 * sets the same test-only secret (.github/scripts/docker-compose.e2e.yml).
 */
const FATIH_SECRET = process.env.FATIH_WEBHOOK_SECRET ?? 'e2e-fatih-webhook-test-secret';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Sends one Fatih `shipment.status_changed` webhook for the order (matched by its order number). */
export async function sendFatihWebhook(
  request: APIRequestContext,
  opts: { orderNumber: string; status: string; label?: string; at?: Date },
): Promise<{ status: string; action?: string }> {
  const id = `evt_${randomUUID()}`;
  const body = JSON.stringify({
    id,
    type: 'shipment.status_changed',
    created_at: (opts.at ?? new Date()).toISOString(),
    data: {
      shipment: {
        id: Math.floor(Math.random() * 1e9),
        tracking_number: `FTH-${opts.orderNumber}`,
        reference: opts.orderNumber,
        status: opts.status,
        status_label: opts.label ?? opts.status,
        status_changed_at: (opts.at ?? new Date()).toISOString(),
      },
    },
  });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac('sha256', Buffer.from(FATIH_SECRET, 'utf8')).update(`${id}.${timestamp}.${body}`).digest('base64');
  const res = await request.post(`${ADMIN_URL}/api/shipping/webhooks/FATIH_CARGO`, {
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${signature}`,
    },
    data: body,
  });
  const text = await res.text();
  expect(res.ok(), `Fatih webhook ${opts.status}: HTTP ${res.status()} ${text.slice(0, 300)}`).toBeTruthy();
  const json = text ? JSON.parse(text) : {};
  return (json && typeof json === 'object' && 'data' in json ? json.data : json) as { status: string; action?: string };
}

export type DispatchedOrder = { orderId: string; orderNumber: string };

/** A COD order for Acme taken through the warehouse flow to dispatch (it left the warehouse). */
export async function createDispatchedCodOrder(request: APIRequestContext): Promise<DispatchedOrder> {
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
    lines: [{ productId, requestedQuantity: 1, unitPrice: 9 }],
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
  return { orderId: order.id, orderNumber: order.orderNumber };
}
