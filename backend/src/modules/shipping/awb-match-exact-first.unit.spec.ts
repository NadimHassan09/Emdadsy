/**
 * Latent risk found while investigating the owner report (2026-12-07): a carrier event was matched to a
 * shipment with one query that OR-ed the exact AWB with "AWB contains", and no exact match was preferred.
 * An event for a short id ("1234") could land on another parcel whose AWB merely contains it ("51234").
 * Production AWBs never collided (Babel 12 chars, Sila 32-36), but Fatih, Sena and Delivery Joud use
 * short numeric ids.
 *
 * Now: exact ids and the order reference first; the "contains" fallback is used only when exactly one
 * shipment (or order) matches. Several matches = unmatched (stored for staff), never a guess.
 */
import { NormalizedTrackingEvent } from './shipping-provider.interface';
import { ShippingTrackingService } from './shipping-tracking.service';

type Order = Record<string, unknown>;

function setup(order: Order, opts: { webhooksEnabled?: boolean | undefined } = {}) {
  const outbound = { id: 'out-1', status: order.outboundStatus ?? 'out_for_delivery', companyId: 'c1', omsOrder: null as unknown };
  const omsOrder = {
    id: 'oms-1',
    orderNumber: 'OMS-1',
    companyId: 'c1',
    createdBy: 'u1',
    outboundOrderId: 'out-1',
    status: 'out_for_delivery',
    carrierUpdatesDisabledAt: null,
    ...order,
  };
  outbound.omsOrder = omsOrder;
  const prisma: any = {
    shippingProvider: {
      findUnique: jest.fn().mockResolvedValue(
        opts.webhooksEnabled === undefined ? null : { webhooksEnabled: opts.webhooksEnabled },
      ),
    },
    carrierShipmentEvent: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'cs-1',
        providerCode: 'FATIH_CARGO',
        status: 'created',
        supersededAt: null,
        trackingNumber: 'AWB-1',
        externalAwb: 'AWB-1',
        rawResultMeta: {},
        originalCarrierStatus: null,
        outboundOrder: outbound,
      }),
      findUnique: jest.fn().mockResolvedValue({ rawResultMeta: {}, trackingNumber: null }),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    omsOrder: { findFirst: jest.fn(), update: jest.fn() },
    omsReturn: { findFirst: jest.fn().mockResolvedValue(null) },
    outboundOrder: { update: jest.fn() },
    omsOrderEvent: { create: jest.fn() },
    omsBatchOrder: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    carrierCostChange: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
    codRecord: { create: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
    notification: { createMany: jest.fn() },
  };
  const autoReturn: any = {
    processCarrierReturnEvent: jest.fn().mockResolvedValue({ success: true }),
    handleCarrierDeliveredEvent: jest.fn().mockResolvedValue({ actionTaken: 'order_delivered' }),
    cancelUnconfirmedDraftReturns: jest.fn().mockResolvedValue({ cancelledIds: [] }),
    applyCarrierDeliveryCorrection: jest.fn().mockResolvedValue({ applied: true, message: 'corrected' }),
  };
  const registry: any = { get: jest.fn() };
  const realtime: any = { emitOmsOrderEvent: jest.fn() };
  const service = new ShippingTrackingService(prisma, registry, autoReturn, realtime, { decrypt: (s: string) => s } as never);
  return { service, prisma, autoReturn, registry };
}

function ev(partial: Partial<NormalizedTrackingEvent>): NormalizedTrackingEvent {
  return {
    providerCode: 'FATIH_CARGO',
    awb: 'AWB-1',
    eventType: 'status',
    normalizedStatus: 'delivered',
    originalCarrierStatus: 'delivered',
    timestamp: new Date('2026-12-02T10:00:00Z'),
    rawPayload: { n: Math.random() },
    ...partial,
  };
}


const shipment = (id: string, awb: string) => ({
  id,
  providerCode: 'FATIH_CARGO',
  status: 'created',
  supersededAt: null,
  trackingNumber: awb,
  externalAwb: awb,
  rawResultMeta: {},
  originalCarrierStatus: null,
  outboundOrder: { id: `out-${id}`, status: 'out_for_delivery', companyId: 'c1', omsOrder: {
    id: `oms-${id}`, orderNumber: `OMS-${id}`, companyId: 'c1', createdBy: 'u1', status: 'out_for_delivery', carrierUpdatesDisabledAt: null,
  } },
});

describe('carrier event to shipment matching (exact first, unique fallback)', () => {
  it('an exact AWB match is used and the "contains" search is not run', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipment.findMany = jest.fn();
    await service.processTrackingEvent(ev({ awb: 'AWB-1', sourceType: 'poll' }));
    const firstWhere = prisma.carrierShipment.findFirst.mock.calls[0][0].where;
    expect(JSON.stringify(firstWhere)).not.toContain('contains');
    expect(prisma.carrierShipment.findMany).not.toHaveBeenCalled();
  });

  it('no exact match, one shipment contains the id: that shipment is used', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipment.findFirst.mockResolvedValueOnce(null);
    prisma.carrierShipment.findMany = jest.fn().mockResolvedValue([shipment('A', 'FC-51234')]);
    const res = await service.processTrackingEvent(ev({ awb: '51234', sourceType: 'poll' }));
    expect(res.orderId).toBe('oms-A');
    expect(prisma.carrierShipment.findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({ where: { externalAwb: { contains: '51234', mode: 'insensitive' } }, take: 2 }),
    );
  });

  it('no exact match, two shipments contain the id: unmatched, nothing applied to either order', async () => {
    const { service, prisma, autoReturn } = setup({});
    prisma.carrierShipment.findFirst.mockResolvedValueOnce(null);
    prisma.carrierShipment.findMany = jest.fn().mockResolvedValue([shipment('A', '51234'), shipment('B', '12345')]);
    prisma.omsOrder.findFirst.mockResolvedValue(null);
    prisma.omsOrder.findMany = jest.fn().mockResolvedValue([]);
    const res = await service.processTrackingEvent(ev({ awb: '1234', sourceType: 'webhook', normalizedStatus: 'delivered' }));
    expect(res.action).toBe('unmatched_awb');
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
    expect(autoReturn.handleCarrierDeliveredEvent).not.toHaveBeenCalled();
  });

  it('order tracking-number fallback follows the same rule: two orders contain the id = unmatched', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipment.findFirst.mockResolvedValueOnce(null);
    prisma.carrierShipment.findMany = jest.fn().mockResolvedValue([]);
    prisma.omsOrder.findFirst.mockResolvedValueOnce(null);
    prisma.omsOrder.findMany = jest.fn().mockResolvedValue([
      { id: 'o1', companyId: 'c1', trackingNumber: '51234', outboundOrder: null },
      { id: 'o2', companyId: 'c1', trackingNumber: '12345', outboundOrder: null },
    ]);
    const res = await service.processTrackingEvent(ev({ awb: '1234', sourceType: 'poll' }));
    expect(res.action).toBe('unmatched_awb');
  });
});
