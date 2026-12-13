import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { NEEDS_MEASURING_ORDER_WHERE, serializeOmsOrder, serializeOmsOrderListItem } from './oms-order.mapper';

/**
 * Owner 2026-12-13 (client report: "no reference code, no orders received through the integration").
 * After the 12 Dec release every OMS order with a product missing weight or dimensions was refused,
 * so the client's store never got an order number back. Now the order is ACCEPTED, carries
 * `needsMeasuring` (the products still to measure) and waits at admin approval until the warehouse
 * enters the measurements; then it continues as usual.
 */
const unmeasured = { sku: 'BKR2XL', weightKg: '0.1000', lengthCm: null, widthCm: null, heightCm: null };
const measured = { sku: 'OK-1', weightKg: '0.5', lengthCm: '10', widthCm: '8', heightCm: '4' };

function order(over: Record<string, unknown> = {}) {
  return {
    id: 'o1',
    orderNumber: 'OMS-2026-20001',
    companyId: 'comp-1',
    status: 'waiting_for_confirmation',
    shippingMethod: 'manual',
    outboundOrderId: null,
    carrier: null,
    trackingNumber: null,
    shippingProviderCode: null,
    shippingServiceId: null,
    createdAt: new Date('2026-12-13T08:08:01Z'),
    recipientName: 'علي',
    recipientPhone: '0999',
    city: 'دمشق',
    district: 'المزة',
    addressLine1: 'حي',
    addressLine2: 'شارع',
    destinationAddress: '',
    deliveryInstructions: '',
    notes: '',
    codAmount: 10,
    currency: 'USD',
    shippingFee: 0,
    paymentMethod: 'COD',
    subtotal: 10,
    company: { id: 'comp-1', name: 'Co', tradeName: 'Co', logoUrl: null, contactPhone: '' },
    outboundOrder: null,
    lines: [
      { id: 'l1', lineNumber: 1, productId: 'p1', requestedQuantity: 1, product: { id: 'p1', ...unmeasured } },
      { id: 'l2', lineNumber: 2, productId: 'p2', requestedQuantity: 1, product: { id: 'p2', ...measured } },
    ],
    ...over,
  };
}

describe('NM — an order with unmeasured products is accepted and marked "needs measuring"', () => {
  it.each(['waiting_for_confirmation', 'confirmed_waiting_for_admin_approval', 'pending_approval'])(
    'NM1: %s → list and detail name the products to measure',
    (status) => {
      expect(serializeOmsOrderListItem(order({ status }) as never).needsMeasuring).toEqual(['BKR2XL']);
      expect(serializeOmsOrder(order({ status }) as never).needsMeasuring).toEqual(['BKR2XL']);
    },
  );

  it('NM2: every product measured → nothing to measure', () => {
    const o = order({ lines: [{ id: 'l2', lineNumber: 1, productId: 'p2', requestedQuantity: 1, product: { id: 'p2', ...measured } }] });
    expect(serializeOmsOrderListItem(o as never).needsMeasuring).toEqual([]);
  });

  it.each(['processing', 'ready_to_ship', 'delivered', 'cancelled', 'rejected'])(
    'NM3: %s (already past approval, or ended) → no marker',
    (status) => {
      expect(serializeOmsOrderListItem(order({ status }) as never).needsMeasuring).toEqual([]);
    },
  );

  it('NM4: the order query loads the product dimensions the marker needs', () => {
    const src = readFileSync(join(__dirname, 'oms-orders.service.ts'), 'utf8');
    const include = src.slice(src.indexOf('const ORDER_INCLUDE = {'), src.indexOf('} satisfies Prisma.OmsOrderInclude;'));
    for (const f of ['weightKg: true', 'lengthCm: true', 'widthCm: true', 'heightCm: true']) expect(include).toContain(f);
  });
});

describe('NM — create accepts, approval holds', () => {
  const src = readFileSync(join(__dirname, 'oms-orders.service.ts'), 'utf8');
  const body = (name: string) => {
    const start = src.indexOf(`  async ${name}(`);
    return src.slice(start, src.indexOf('\n  async ', start + 10));
  };

  it('FIN-0011 NM5: create, import check and staff edit never refuse an order for missing measurements', () => {
    expect(src).not.toMatch(/assertProductsMeasured\(/);
  });

  it('FIN-0011 NM6: approve() holds the order before it leaves for the warehouse (single, bulk and QR approval all use it)', () => {
    const approve = body('approve');
    const hold = approve.indexOf('assertOrderMeasuredForApproval(');
    expect(hold).toBeGreaterThan(0);
    expect(hold).toBeLessThan(approve.indexOf('createOutboundFromOms'));
  });

  it('FIN-0011 NM7: the one gate into the warehouse (createOutboundFromOms) also refuses unmeasured products, before both of its branches', () => {
    const sync = readFileSync(join(__dirname, 'oms-outbound-sync.service.ts'), 'utf8');
    const fn = sync.slice(sync.indexOf('  async createOutboundFromOms('));
    const gate = fn.indexOf('assertOrderMeasuredForApproval(');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(fn.indexOf('if (oms.outboundOrderId)'));
    for (const f of ['weightKg: true', 'lengthCm: true', 'widthCm: true', 'heightCm: true']) expect(fn.slice(0, gate)).toContain(f);
  });

  it('FIN-0011 NM8: an order already approved cannot get an unmeasured product through a staff edit', () => {
    const start = src.indexOf('  private async validateEditLines(');
    const fn = src.slice(start, src.indexOf('  private ', start + 10));
    expect(fn).toMatch(/OMS_PRE_FULFILLMENT\.has\([^)]*status[^)]*\)/);
    expect(fn).toContain('assertAddedProductsMeasured(');
  });

  it('FIN-0011 NM9: the admin list can show only the orders waiting for measurements', () => {
    const dto = readFileSync(join(__dirname, 'dto', 'list-oms-orders-query.dto.ts'), 'utf8');
    expect(dto).toMatch(/needsMeasuring\?: boolean;/);
    expect(src).toMatch(/if \(query\.needsMeasuring\) \{\s*andParts\.push\(NEEDS_MEASURING_ORDER_WHERE\)/);
  });
});

describe('NM — the "waiting for measurements" query', () => {
  it('FIN-0011 NM10: before approval, with a line whose product lacks weight or any dimension', () => {
    const where = JSON.stringify(NEEDS_MEASURING_ORDER_WHERE);
    for (const s of ['waiting_for_confirmation', 'confirmed_waiting_for_admin_approval', 'pending_approval']) expect(where).toContain(s);
    expect(where).not.toContain('processing');
    for (const f of ['weightKg', 'lengthCm', 'widthCm', 'heightCm']) {
      expect(where).toContain(`{"${f}":null}`);
      expect(where).toContain(`{"${f}":{"lte":0}}`);
    }
  });
});

