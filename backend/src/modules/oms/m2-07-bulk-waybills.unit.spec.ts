import { PDFDocument } from 'pdf-lib';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import { waybillEligibility, waybillEligibilityForOrder } from './oms-label-ready';
import { serializeOmsOrderListItem } from './oms-order.mapper';
import { OmsWaybillService } from './oms-waybill.service';

/**
 * M2-07 (owner's answer): a carrier waybill exists only from Ready to Ship onward and always shows
 * the CURRENT carrier and its tracking number. Owner 2026-12-13: a MANUAL order's waybill prints from
 * Processing (the warehouse sticks it on while preparing the parcel, as before the 12 Dec release).
 * One rule, on the server, used by single and bulk PDFs, batches and the order list.
 */
const BEFORE_PROCESSING = [
  'draft',
  'pending',
  'pending_approval',
  'waiting_for_confirmation',
  'confirmed',
  'confirmed_waiting_for_admin_approval',
  'approved',
];
const PROCESSING_STAGE = ['processing', 'allocated', 'picking', 'packing'];
const READY_ONWARD = [
  'ready_to_ship',
  'shipped',
  'out_for_delivery',
  'delivered',
  'completed',
  'failed_delivery',
  'return_pending_receipt',
  'returned',
];

const shipment = (over: Record<string, unknown> = {}) => ({
  id: 'sh-new',
  status: 'created',
  supersededAt: null,
  providerCode: 'SENA',
  trackingNumber: 'AWB-222',
  externalAwb: null,
  rawResultMeta: null,
  createdAt: new Date('2026-11-29T10:00:00Z'),
  ...over,
});

describe('M2-07 — one waybill rule', () => {
  it.each(BEFORE_PROCESSING)('B1: %s is refused as not ready to ship (manual and carrier)', (status) => {
    expect(waybillEligibility({ status, shippingMethod: 'manual' })).toEqual({ printable: false, reason: 'not_ready_to_ship' });
    expect(waybillEligibility({ status, shippingMethod: 'carrier', activeShipment: shipment() })).toEqual({
      printable: false,
      reason: 'not_ready_to_ship',
    });
  });

  it.each(PROCESSING_STAGE)('B1b (owner 2026-12-13): %s prints for a manual order, not for a carrier order', (status) => {
    expect(waybillEligibility({ status, shippingMethod: 'manual' })).toEqual({ printable: true, reason: null });
    expect(waybillEligibility({ status: 'processing', outboundStatus: status, outboundShippingMethod: 'manual' })).toEqual({
      printable: true,
      reason: null,
    });
    expect(waybillEligibility({ status, shippingMethod: 'carrier', activeShipment: shipment() })).toEqual({
      printable: false,
      reason: 'not_ready_to_ship',
    });
  });

  it('B1c: production shape (OMS-2026-11024): Processing, no OMS method, warehouse order allocated + manual → prints', () => {
    const o = { status: 'processing', shippingMethod: null, outboundOrder: { status: 'allocated', shippingMethod: 'manual', carrierShipments: [] } };
    expect(waybillEligibilityForOrder(o)).toEqual({ printable: true, reason: null });
  });

  it('B1d: Processing with no shipping method chosen yet → still not ready (could become a carrier order)', () => {
    expect(waybillEligibility({ status: 'processing', outboundStatus: 'allocated' })).toEqual({
      printable: false,
      reason: 'not_ready_to_ship',
    });
  });

  it.each(READY_ONWARD)('B2: %s prints for a manual order', (status) => {
    expect(waybillEligibility({ status, shippingMethod: 'manual' })).toEqual({ printable: true, reason: null });
  });

  it.each(['cancelled', 'rejected'])('B3: %s never prints', (status) => {
    expect(waybillEligibility({ status, shippingMethod: 'manual' }).printable).toBe(false);
    expect(waybillEligibility({ status, shippingMethod: 'carrier', activeShipment: shipment() }).printable).toBe(false);
  });

  describe('B4: carrier orders need the current carrier tracking number', () => {
    it('active shipment with a tracking number → prints', () => {
      expect(waybillEligibility({ status: 'ready_to_ship', shippingMethod: 'carrier', activeShipment: shipment() })).toEqual({
        printable: true,
        reason: null,
      });
    });

    it('tracking still pending (no number yet) → waiting for tracking', () => {
      expect(
        waybillEligibility({
          status: 'ready_to_ship',
          shippingMethod: 'carrier',
          activeShipment: shipment({ trackingNumber: null, externalAwb: null }),
        }),
      ).toEqual({ printable: false, reason: 'awaiting_carrier_tracking' });
    });

    it('carrier reassignment in progress → waiting for tracking, even if an old number is stored', () => {
      expect(
        waybillEligibility({
          status: 'ready_to_ship',
          shippingMethod: 'carrier',
          activeShipment: shipment({ rawResultMeta: { awbPendingReassignment: true } }),
        }),
      ).toEqual({ printable: false, reason: 'awaiting_carrier_tracking' });
    });

    it('old shipment cancelled, no new one yet → waiting for tracking (never an internal label)', () => {
      expect(waybillEligibility({ status: 'ready_to_ship', shippingMethod: 'carrier', activeShipment: null })).toEqual({
        printable: false,
        reason: 'awaiting_carrier_tracking',
      });
      expect(
        waybillEligibility({ status: 'ready_to_ship', shippingMethod: null, outboundShippingMethod: 'carrier', activeShipment: null }),
      ).toEqual({ printable: false, reason: 'awaiting_carrier_tracking' });
    });

    it('externalAwb only (no trackingNumber) still counts, as on the label', () => {
      expect(
        waybillEligibility({
          status: 'shipped',
          shippingMethod: 'carrier',
          activeShipment: shipment({ trackingNumber: null, externalAwb: 'EXT-9' }),
        }).printable,
      ).toBe(true);
    });
  });

  it('B5: the outbound order being shipped counts as ready even if the OMS status lags', () => {
    expect(waybillEligibility({ status: 'processing', outboundStatus: 'shipped', shippingMethod: 'manual' }).printable).toBe(true);
  });

  it('picks the active shipment from a list (superseded / cancelled ones ignored)', () => {
    const order = {
      status: 'ready_to_ship',
      shippingMethod: 'carrier',
      outboundOrder: {
        status: 'ready_to_ship',
        shippingMethod: 'carrier',
        carrierShipments: [
          shipment({ id: 'old', providerCode: 'BABEL', trackingNumber: 'AWB-111', supersededAt: new Date(), status: 'cancelled' }),
        ],
      },
    };
    expect(waybillEligibilityForOrder(order)).toEqual({ printable: false, reason: 'awaiting_carrier_tracking' });
    order.outboundOrder.carrierShipments.push(shipment());
    expect(waybillEligibilityForOrder(order)).toEqual({ printable: true, reason: null });
  });
});

// ── Service: bulk, batch, single, carrier change ─────────────────────────────────────────────
const user = {
  id: 'user-1',
  companyId: 'comp-1',
  role: 'wh_operator',
  tenantScope: 'restricted',
  authorizedCompanyIds: ['comp-1'],
} as AuthPrincipal;

function order(id: string, over: Record<string, unknown> = {}) {
  const { outboundOrder, ...rest } = over as { outboundOrder?: Record<string, unknown> };
  return {
    id,
    orderNumber: id.toUpperCase(),
    companyId: 'comp-1',
    status: 'ready_to_ship',
    shippingMethod: 'manual',
    outboundOrderId: `ob-${id}`,
    carrier: null,
    trackingNumber: null,
    shippingProviderCode: null,
    shippingServiceId: null,
    createdAt: new Date('2026-11-20T00:00:00Z'),
    recipientName: 'علي',
    recipientPhone: '0999',
    city: 'دمشق',
    district: 'المزة',
    addressLine1: 'حي',
    addressLine2: 'شارع',
    destinationAddress: '',
    deliveryInstructions: '',
    notes: '',
    codAmount: 0,
    currency: 'USD',
    shippingFee: 0,
    paymentMethod: 'COD',
    subtotal: 10,
    company: { id: 'comp-1', name: 'Co', tradeName: 'Co', logoUrl: null, contactPhone: '' },
    lines: [],
    ...rest,
    outboundOrder: { id: `ob-${id}`, status: 'ready_to_ship', shippingMethod: null, carrier: null, carrierShipments: [], ...outboundOrder },
  };
}

// Stand-in for Chromium: one PDF page per label section of the HTML it is given (min. one page).
async function labelPagesPdf(html = ''): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const labels = (html.match(/<section class="label /g) ?? []).length;
  for (let i = 0; i < Math.max(labels, 1); i++) doc.addPage([283, 425]);
  return Buffer.from(await doc.save());
}

function build(orders: ReturnType<typeof order>[]) {
  const byId = new Map(orders.map((o) => [o.id, o]));
  const activeOf = (o: ReturnType<typeof order>) =>
    (o.outboundOrder.carrierShipments as Array<ReturnType<typeof shipment>>).find(
      (s) => !s.supersededAt && !['failed', 'cancelled'].includes(s.status),
    ) ?? null;
  const prisma = {
    omsOrder: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] }; companyId?: string } }) =>
        where.id.in.map((id) => byId.get(id)).filter((o) => o && (!where.companyId || o.companyId === where.companyId)),
      ),
      findFirst: jest.fn(async ({ where }: { where: { id: string; companyId?: string } }) => {
        const o = byId.get(where.id);
        return o && (!where.companyId || o.companyId === where.companyId) ? o : null;
      }),
    },
    carrierShipment: {
      findFirst: jest.fn(async ({ where }: { where: { outboundOrderId: string } }) => {
        const o = orders.find((x) => x.outboundOrderId === where.outboundOrderId);
        return o ? activeOf(o) : null;
      }),
    },
    shippingOriginAddress: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const pdf = { logo: '', renderHtml: jest.fn(async (html: string) => labelPagesPdf(html)) };
  return { service: new OmsWaybillService(prisma as never, pdf as never), pdf };
}

describe('M2-07 — bulk PDF', () => {
  const mixed = () => [
    order('m1'),
    order('c1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [shipment()] } }),
    order('p1', { status: 'approved', outboundOrder: { status: 'pending' } }),
    order('c2', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } }),
    order('x1', { status: 'cancelled' }),
    order('m2', { status: 'delivered' }),
    order('other', { companyId: 'comp-2' }),
  ];

  it('B6: prints only eligible orders, in the order selected, and reports the skipped ones', async () => {
    const { service, pdf } = build(mixed());
    const result = await service.generateCombinedWaybillPdf(['m2', 'p1', 'c1', 'x1', 'c2', 'm1', 'other'], user);
    expect(result.count).toBe(3);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(3);
    // One Chromium print for the whole selection (was one per label): 3 label sections in it.
    expect(pdf.renderHtml).toHaveBeenCalledTimes(1);
    expect(((pdf.renderHtml.mock.calls[0] as unknown as [string])[0].match(/<section class="label /g) ?? []).length).toBe(3);
    expect(result.printedOrderNumbers).toEqual(['M2', 'C1', 'M1']);
    expect(result.skipped).toEqual([
      { orderId: 'p1', orderNumber: 'P1', reason: 'not_ready_to_ship' },
      { orderId: 'x1', orderNumber: 'X1', reason: 'not_ready_to_ship' },
      { orderId: 'c2', orderNumber: 'C2', reason: 'awaiting_carrier_tracking' },
    ]);
    // Another company's order is neither printed nor named.
    expect(JSON.stringify(result.skipped)).not.toContain('OTHER');
  });

  it('B7: nothing printable → a clear error in English and Arabic with the reasons', async () => {
    const { service } = build(mixed());
    await expect(service.generateCombinedWaybillPdf(['p1', 'c2'], user)).rejects.toThrow(
      /not ready to ship.*waiting for the carrier's tracking number.*لم يصبح جاهزاً للشحن.*بانتظار رقم التتبع/s,
    );
  });

  it('B10: the response headers tell the app the label count and the skipped counts', async () => {
    const { service } = build(mixed());
    const result = await service.generateCombinedWaybillPdf(['m1', 'p1', 'c2'], user);
    const headers: Record<string, string> = {};
    OmsWaybillService.labelPdfHeaders(result, (name, value) => (headers[name] = value));
    expect(headers['X-Label-Count']).toBe('1');
    expect(JSON.parse(headers['X-Label-Skipped'])).toEqual({ not_ready_to_ship: 1, awaiting_carrier_tracking: 1 });
    expect(headers['Access-Control-Expose-Headers']).toMatch(/X-Label-Count.*X-Label-Skipped/);
  });
});

/**
 * Client 2026-12-16: after confirming a Sila shipment the waybill waits a minute or two for Sila's
 * tracking number. The app asks "which of these can print now?" without making a PDF (the PDF route
 * allows 10 calls a minute), and the answer must be the PDF's own rule.
 */
describe('Waybill readiness — which orders can print now, by the same rule as the PDF', () => {
  const mixed = () => [
    order('m1'),
    order('c1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [shipment()] } }),
    order('p1', { status: 'approved', outboundOrder: { status: 'pending' } }),
    order('c2', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } }),
    order('other', { companyId: 'comp-2' }),
  ];

  it('R1: one answer per order, in the order asked, with the PDF reasons', async () => {
    const { service, pdf } = build(mixed());
    const result = await service.waybillReadiness(['c2', 'm1', 'p1', 'c1'], user);
    expect(result).toEqual([
      { orderId: 'c2', orderNumber: 'C2', printable: false, reason: 'awaiting_carrier_tracking' },
      { orderId: 'm1', orderNumber: 'M1', printable: true, reason: null },
      { orderId: 'p1', orderNumber: 'P1', printable: false, reason: 'not_ready_to_ship' },
      { orderId: 'c1', orderNumber: 'C1', printable: true, reason: null },
    ]);
    expect(pdf.renderHtml).not.toHaveBeenCalled(); // no PDF is made to answer
  });

  it('R2: the answer matches what the PDF prints and skips for the same orders', async () => {
    const ids = ['c2', 'm1', 'p1', 'c1'];
    const { service } = build(mixed());
    const ready = await service.waybillReadiness(ids, user);
    const printed = await service.generateCombinedWaybillPdf(ids, user);
    expect(ready.filter((r) => r.printable).map((r) => r.orderNumber)).toEqual(printed.printedOrderNumbers);
    expect(ready.filter((r) => !r.printable).map((r) => ({ orderId: r.orderId, orderNumber: r.orderNumber, reason: r.reason })))
      .toEqual(printed.skipped);
  });

  it('R3: another company\'s order, an unknown id and repeats are left out', async () => {
    const { service } = build(mixed());
    const result = await service.waybillReadiness(['m1', 'other', 'nope', 'm1', ' '], user);
    expect(result.map((r) => r.orderId)).toEqual(['m1']);
  });

  it('R4: the tracking number arriving later flips the answer (Sila webhook)', async () => {
    const waiting = order('s1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } });
    expect((await build([waiting]).service.waybillReadiness(['s1'], user))[0].printable).toBe(false);
    const arrived = order('s1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [shipment()] } });
    expect((await build([arrived]).service.waybillReadiness(['s1'], user))[0].printable).toBe(true);
  });

  it('R5: the route exists next to the PDF, with its own allowance for checking every few seconds', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'oms.controller.ts'), 'utf8');
    expect(src).toMatch(/@Post\('orders\/waybills\/readiness'\)\s*@Throttle\(\{ default: \{ limit: 60, ttl: 60_000 \} \}\)/);
    expect(src).toMatch(/this\.waybillService\.waybillReadiness\(dto\.orderIds, user\)/);
  });
});

describe('M2-07 — carrier change and single waybill', () => {
  it('B8: after a carrier change the label shows the new carrier and new tracking, never the old ones', async () => {
    const changed = order('c9', {
      shippingMethod: 'carrier',
      carrier: 'Babel Express', // stale text from the old carrier
      outboundOrder: {
        carrier: 'Babel Express',
        carrierShipments: [
          shipment({ id: 'old', providerCode: 'BABEL', trackingNumber: 'AWB-111', supersededAt: new Date('2026-11-28'), status: 'cancelled' }),
          shipment({ providerCode: 'SENA', trackingNumber: 'AWB-222' }),
        ],
      },
    });
    const { service } = build([changed]);
    const data = await service.getWaybillData('c9', user);
    expect(data.carrier).toMatch(/SENA/);
    expect(data.carrier).not.toMatch(/Babel/i);
    expect(data.carrierTrackingNumber).toBe('AWB-222');
    const html = await service.labelHtml(data);
    expect(html).toContain('AWB-222');
    expect(html).not.toContain('AWB-111');
  });

  it('B9: between carriers the single PDF is refused, and the preview says it is waiting for the carrier', async () => {
    const between = order('c8', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } });
    const { service } = build([between]);
    await expect(service.generateWaybillPdf('c8', user)).rejects.toThrow(/waiting for the carrier's tracking number/);
    const data = await service.getWaybillData('c8', user);
    expect(data.waybill).toEqual({ printable: false, reason: 'awaiting_carrier_tracking' });
    expect(data.carrier).not.toMatch(/إمداد اكسبرس/);
    expect(data.shippingMethod).toBe('carrier');
  });

  it('B9: a single PDF before Processing is refused with the reason', async () => {
    const { service } = build([order('p2', { status: 'approved', outboundOrder: { status: 'pending' } })]);
    await expect(service.generateWaybillPdf('p2', user)).rejects.toThrow(/not ready to ship/);
  });

  it('B9b (owner 2026-12-13): a single PDF for a manual order in Processing downloads', async () => {
    const { service } = build([
      order('p3', { status: 'processing', shippingMethod: null, outboundOrder: { status: 'allocated', shippingMethod: 'manual' } }),
    ]);
    const result = await service.generateWaybillPdf('p3', user);
    expect((await PDFDocument.load(result.buffer)).getPageCount()).toBe(1);
  });

  it('B9c: a carrier order in Processing is still refused as not ready to ship', async () => {
    const { service } = build([
      order('p4', { status: 'packing', shippingMethod: 'carrier', outboundOrder: { status: 'packing', carrierShipments: [shipment()] } }),
    ]);
    await expect(service.generateWaybillPdf('p4', user)).rejects.toThrow(/not ready to ship/);
  });
});

describe('M2-07 — the order list and batch rows carry the same answer', () => {
  it('F1 (server side): every list item has waybill = the rule’s answer', () => {
    const cases = [
      order('m1'),
      order('p1', { status: 'approved', outboundOrder: { status: 'pending' } }),
      order('c2', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [] } }),
      order('c1', { shippingMethod: 'carrier', outboundOrder: { carrierShipments: [shipment()] } }),
    ];
    const answers = cases.map((o) => serializeOmsOrderListItem(o as never).waybill);
    expect(answers).toEqual([
      { printable: true, reason: null },
      { printable: false, reason: 'not_ready_to_ship' },
      { printable: false, reason: 'awaiting_carrier_tracking' },
      { printable: true, reason: null },
    ]);
  });
});

describe('M2-07 — batch labels', () => {
  it('B11: only batch members are printed, in the order picked, with the same headers', async () => {
    const { OmsBatchController } = await import('./oms-batch.controller');
    const waybills = {
      generateCombinedWaybillPdf: jest.fn(async (ids: string[]) => ({
        buffer: Buffer.from('%PDF'),
        filename: 'shipping-labels-2.pdf',
        count: ids.length,
        printedOrderNumbers: ids,
        skipped: [{ orderId: 'z', orderNumber: 'Z', reason: 'awaiting_carrier_tracking' as const }],
      })),
    };
    const batches = { get: jest.fn().mockResolvedValue({ orders: [{ order: { id: 'b' } }, { order: { id: 'a' } }] }) };
    const controller = new OmsBatchController(batches as never, {} as never, waybills as never);
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => (headers[k] = v), end: jest.fn() };
    await controller.downloadLabels(user, 'batch-1', { ids: ['a', 'outsider', 'b'] } as never, res as never);
    expect(waybills.generateCombinedWaybillPdf).toHaveBeenCalledWith(['a', 'b'], user);
    expect(headers['X-Label-Count']).toBe('2');
    expect(JSON.parse(headers['X-Label-Skipped'])).toEqual({ awaiting_carrier_tracking: 1 });
  });

  it('B11: batch rows load only the active shipment with the fields the rule needs', () => {
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'oms-batch.service.ts'), 'utf8');
    const block = source.slice(source.indexOf('carrierShipments: {'), source.indexOf('carrierShipments: {') + 400);
    expect(block).toMatch(/where:\s*ACTIVE_CARRIER_SHIPMENT_WHERE/);
    for (const field of ['trackingNumber', 'externalAwb', 'providerCode', 'rawResultMeta', 'supersededAt', 'status']) {
      expect(block).toMatch(new RegExp(`${field}: true`));
    }
  });
});
