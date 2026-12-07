/**
 * Owner report (2026-12-07): the order timeline gained "carrier tracking in_transit" every 20 minutes.
 *
 * Production evidence (counts only): while a Babel parcel is out for delivery, trackShipment returns the
 * courier's live position (tracking.lastLocation lat/lng). It changes on every poll, so the payload hash
 * was new each time and the same carrier status was stored again (up to 26 times per shipment).
 *
 * A poll answer that says the same as the shipment's last stored carrier entry (same carrier status,
 * meaning, text and place) is now skipped. Anything that really changed is still stored. Webhooks are
 * not affected. Polls stay store-only (M1-01b).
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


const last = (over: Record<string, unknown> = {}) => ({
  originalCarrierStatus: 'OutForDelivery',
  normalizedStatus: 'out_for_delivery',
  eventDescription: 'خرجت الشحنة للتسليم',
  locationText: 'المزة, دمشق',
  ...over,
});

const pollEv = (over: Partial<NormalizedTrackingEvent> = {}) =>
  ev({
    providerCode: 'BABEL_EXPRESS',
    sourceType: 'poll',
    costSource: 'poll',
    normalizedStatus: 'out_for_delivery',
    originalCarrierStatus: 'OutForDelivery',
    eventDescription: 'خرجت الشحنة للتسليم',
    locationText: 'المزة, دمشق',
    // the courier's live position: different on every poll
    rawPayload: { tracking: { lastLocation: { lat: 33.5 + Math.random(), lng: 36.2 } } },
    ...over,
  });

describe('repeated poll answers (owner 2026-12-07)', () => {
  it('a poll that only differs by the courier position is not stored again', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipmentEvent.findFirst
      .mockResolvedValueOnce(null) // no event with this exact payload
      .mockResolvedValueOnce(last()); // the shipment's last stored carrier entry
    const res = await service.processTrackingEvent(pollEv());
    expect(res.action).toBe('skipped_same_as_last_entry');
    expect(prisma.carrierShipmentEvent.create).not.toHaveBeenCalled();
    expect(prisma.omsOrderEvent.create).not.toHaveBeenCalled();
  });

  it.each([
    ['a new carrier status', { originalCarrierStatus: 'Delivered', normalizedStatus: 'delivered' }],
    ['a new text', { eventDescription: 'تم الاتصال ولم يتم الرد' }],
    ['a new place', { locationText: 'كفرسوسة, دمشق' }],
  ])('a poll with %s is stored', async (_label, change) => {
    const { service, prisma } = setup({});
    prisma.carrierShipmentEvent.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(last());
    const res = await service.processTrackingEvent(pollEv(change as Partial<NormalizedTrackingEvent>));
    expect(res.action).toBe('poll_stored_only');
    expect(prisma.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('the first poll of a shipment is stored', async () => {
    const { service, prisma } = setup({});
    const res = await service.processTrackingEvent(pollEv());
    expect(res.action).toBe('poll_stored_only');
  });

  it('the comparison reads the last entry of this carrier and parcel', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipmentEvent.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await service.processTrackingEvent(pollEv());
    expect(prisma.carrierShipmentEvent.findFirst.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        where: { providerCode: 'BABEL_EXPRESS', awb: 'AWB-1' },
        orderBy: { createdAt: 'desc' },
      }),
    );
  });

  it('a webhook that repeats the last entry is still processed (webhooks are not affected)', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipmentEvent.findFirst.mockResolvedValue(null);
    await service.processTrackingEvent(pollEv({ sourceType: 'webhook', costSource: undefined }));
    // only the payload idempotency lookup ran; no "same as last entry" lookup for webhooks
    expect(prisma.carrierShipmentEvent.findFirst).toHaveBeenCalledTimes(1);
  });
});
