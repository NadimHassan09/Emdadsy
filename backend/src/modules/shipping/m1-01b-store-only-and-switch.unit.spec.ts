/**
 * M1-01b (D-127): no polling changes anything (U4), the per-carrier switch (U5).
 * Mocks only: no database, no live carrier.
 */
import { ShippingSyncScheduler } from './shipping-sync.scheduler';
import { SilaEventSyncService } from './sila-event-sync.service';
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

const stored = (prisma: any) => prisma.carrierShipmentEvent.create.mock.calls.at(-1)[0].data;

/** Nothing of the order, its outbound, its COD or its returns may have been touched. */
function expectNothingApplied(prisma: any, autoReturn: any) {
  expect(prisma.omsOrder.update).not.toHaveBeenCalled();
  expect(prisma.outboundOrder.update).not.toHaveBeenCalled();
  expect(prisma.codRecord.create).not.toHaveBeenCalled();
  expect(prisma.codRecord.update).not.toHaveBeenCalled();
  expect(prisma.codRecord.upsert).not.toHaveBeenCalled();
  expect(prisma.carrierShipment.update).not.toHaveBeenCalled();
  expect(prisma.carrierCostChange.create).not.toHaveBeenCalled();
  for (const fn of Object.values(autoReturn) as jest.Mock[]) expect(fn).not.toHaveBeenCalled();
}

describe('M1-01b FIN-0219 U4 polling and catch-up sync are store-only', () => {
  it.each([
    ['delivered', 'delivered'],
    ['out_for_delivery', 'out_for_delivery'],
    ['delivery_failed', 'delivery_failed'],
    ['returned_to_sender', 'returned_to_sender'],
    ['in_transit', 'in_transit'],
  ] as const)('M1-01b FIN-0219 U4 a polled "%s" event is stored (recorded only) and applies nothing', async (normalized, raw) => {
    const { service, prisma, autoReturn } = setup({});
    const res = await service.processTrackingEvent(
      ev({ sourceType: 'poll', costSource: 'poll', normalizedStatus: normalized, originalCarrierStatus: raw }),
    );
    expect(res.action).toBe('poll_stored_only');
    expect(prisma.carrierShipmentEvent.create).toHaveBeenCalledTimes(1);
    expect(stored(prisma)).toEqual(
      expect.objectContaining({ status: 'recorded_store_only', sourceType: 'poll', needsReview: false, omsOrderId: 'oms-1' }),
    );
    expectNothingApplied(prisma, autoReturn);
  });

  it('M1-01b FIN-0219 U4 the same poll answer is stored once (a duplicate is skipped)', async () => {
    const { service, prisma } = setup({});
    prisma.carrierShipmentEvent.findFirst.mockResolvedValueOnce({ id: 'old', status: 'recorded_store_only' });
    const res = await service.processTrackingEvent(ev({ sourceType: 'poll' }));
    expect(res.action).toBe('skipped_duplicate');
    expect(prisma.carrierShipmentEvent.create).not.toHaveBeenCalled();
  });

  it('M1-01b FIN-0219 U4 syncShipmentByAwb (the 10-minute poll and the manual refresh) stores and never applies', async () => {
    const { service, prisma, autoReturn, registry } = setup({});
    const polled = ev({}); // the adapter does not even say it is a poll: the service marks it
    registry.get.mockReturnValue({ pollTracking: jest.fn().mockResolvedValue(polled) });
    prisma.carrierShipment.findFirst.mockResolvedValueOnce({
      id: 'cs-1',
      providerCode: 'FATIH_CARGO',
      provider: { webhooksEnabled: true, connection: { status: 'connected', encryptedUsername: 'u', encryptedPassword: 'p' } },
      outboundOrder: { omsOrder: { carrierUpdatesDisabledAt: null } },
    });
    const res = await service.syncShipmentByAwb('AWB-1');
    expect(res.message).toBe('poll_stored_only');
    expect(stored(prisma).status).toBe('recorded_store_only');
    expectNothingApplied(prisma, autoReturn);
  });

  it('M1-01b FIN-0219 U4 syncShipmentByAwb skips an order with the per-order switch off, and a carrier with the per-carrier switch off', async () => {
    const poll = jest.fn();
    for (const shipment of [
      {
        id: 'cs-1',
        providerCode: 'FATIH_CARGO',
        provider: { webhooksEnabled: true, connection: { status: 'connected', encryptedUsername: 'u' } },
        outboundOrder: { omsOrder: { carrierUpdatesDisabledAt: new Date() } },
      },
      {
        id: 'cs-1',
        providerCode: 'FATIH_CARGO',
        provider: { webhooksEnabled: false, connection: { status: 'connected', encryptedUsername: 'u' } },
        outboundOrder: { omsOrder: { carrierUpdatesDisabledAt: null } },
      },
    ]) {
      const { service, prisma, registry } = setup({});
      registry.get.mockReturnValue({ pollTracking: poll });
      prisma.carrierShipment.findFirst.mockResolvedValueOnce(shipment);
      const res = await service.syncShipmentByAwb('AWB-1');
      expect(res.success).toBe(false);
      expect(prisma.carrierShipmentEvent.create).not.toHaveBeenCalled();
    }
    expect(poll).not.toHaveBeenCalled();
  });

  it('M1-01b FIN-0219 U4 the 10-minute scheduler only picks orders and carriers whose switches are on, and only stores', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'cs-1', externalAwb: 'AWB-1', providerCode: 'DELIVERY_JOUD', pollAttemptsCount: 0, outboundOrder: { orderNumber: 'X' } },
    ]);
    const update = jest.fn();
    const sync = jest.fn().mockResolvedValue({ success: true, message: 'poll_stored_only' });
    const scheduler = new ShippingSyncScheduler(
      { carrierShipment: { findMany, update } } as never,
      { syncShipmentByAwb: sync } as never,
      {} as never,
    );
    await scheduler.handlePeriodicTrackingSync();
    const where = findMany.mock.calls[0][0].where;
    // D-169: a retired carrier is not asked either.
    expect(where.provider).toEqual({ webhooksEnabled: true, retiredAt: null });
    expect(where.NOT).toEqual({ outboundOrder: { omsOrder: { carrierUpdatesDisabledAt: { not: null } } } });
    expect(sync).toHaveBeenCalledWith('AWB-1', 'DELIVERY_JOUD');
    // The scheduler has no way to apply anything: it only calls the store-only sync and bumps counters.
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pollAttemptsCount: { increment: 1 } }) }));
  });

  describe("Sila's twice-daily backup sync", () => {
    function silaSetup(webhooksEnabled: boolean) {
      const listCargosUpdatedSince = jest.fn().mockResolvedValue({ cargos: [{ id: 'tok-1', updated_at: '2026-12-02T10:00:00Z' }], hasMore: false });
      const polled = ev({ providerCode: 'SILA_SY', sourceType: 'poll' });
      const pollTracking = jest.fn().mockResolvedValue(polled);
      const processTrackingEvent = jest.fn().mockResolvedValue({ success: true, action: 'poll_stored_only' });
      const prisma: any = {
        shippingProviderConnection: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'conn-1',
            status: 'connected',
            encryptedUsername: 'u',
            encryptedPassword: 'p',
            silaEventSyncAt: null,
            provider: { webhooksEnabled },
          }),
          update: jest.fn(),
        },
      };
      const svc = new SilaEventSyncService(
        prisma,
        { decrypt: (s: string) => s } as never,
        { listCargosUpdatedSince, pollTracking } as never,
        { processTrackingEvent } as never,
      );
      return { svc, listCargosUpdatedSince, processTrackingEvent, polled };
    }

    it('M1-01b FIN-0219 U4 passes every event to the store-only path, marked as a poll', async () => {
      const { svc, processTrackingEvent, polled } = silaSetup(true);
      await svc.syncUpdatedSince();
      expect(processTrackingEvent).toHaveBeenCalledTimes(1);
      expect(processTrackingEvent.mock.calls[0][0]).toBe(polled);
      expect(polled.sourceType).toBe('poll');
      expect(polled.costSource).toBe('poll');
    });

    it('M1-01b FIN-0219 U4 does not even call Sila while the Sila carrier switch is off', async () => {
      const { svc, listCargosUpdatedSince, processTrackingEvent } = silaSetup(false);
      await svc.syncUpdatedSince();
      expect(listCargosUpdatedSince).not.toHaveBeenCalled();
      expect(processTrackingEvent).not.toHaveBeenCalled();
    });

    it('M1-01b FIN-0219 U4 an event for an order with the per-order switch off is stored as missed, never applied', async () => {
      const { service, prisma, autoReturn } = setup({ carrierUpdatesDisabledAt: new Date() });
      const res = await service.processTrackingEvent(ev({ sourceType: 'poll', providerCode: 'SILA_SY' }));
      expect(res.action).toBe('carrier_updates_disabled_recorded');
      expect(stored(prisma).status).toBe('ignored_updates_disabled');
      expectNothingApplied(prisma, autoReturn);
    });
  });
});

describe('M1-01b FIN-0220 U5 the per-carrier webhook switch', () => {
  it('M1-01b FIN-0220 U5 switch OFF: a delivered webhook is stored (recorded only); order, outbound and COD are untouched', async () => {
    const { service, prisma, autoReturn } = setup({}, { webhooksEnabled: false });
    const res = await service.processTrackingEvent(ev({ sourceType: 'webhook' }));
    expect(res.action).toBe('carrier_webhooks_disabled_recorded');
    expect(prisma.shippingProvider.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { code: 'FATIH_CARGO' } }),
    );
    expect(stored(prisma)).toEqual(
      expect.objectContaining({ status: 'ignored_carrier_disabled', sourceType: 'webhook', omsOrderId: 'oms-1', needsReview: false }),
    );
    expectNothingApplied(prisma, autoReturn);
    // The order page can still list it (recordedOnly in the order event).
    expect(prisma.omsOrderEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ payload: expect.objectContaining({ recordedOnly: true }) }) }),
    );
  });

  it('M1-01b FIN-0220 U5 switch OFF: even a failed or returned webhook is stored only', async () => {
    for (const normalized of ['delivery_failed', 'out_for_delivery', 'returned_to_sender'] as const) {
      const { service, prisma, autoReturn } = setup({}, { webhooksEnabled: false });
      const res = await service.processTrackingEvent(ev({ normalizedStatus: normalized }));
      expect(res.action).toBe('carrier_webhooks_disabled_recorded');
      expectNothingApplied(prisma, autoReturn);
    }
  });

  it('M1-01b FIN-0220 U5 switch ON: the same webhook is applied as before', async () => {
    const { service, autoReturn, prisma } = setup({}, { webhooksEnabled: true });
    const res = await service.processTrackingEvent(ev({ sourceType: 'webhook' }));
    expect(res.action).toBe('order_delivered');
    expect(autoReturn.handleCarrierDeliveredEvent).toHaveBeenCalledTimes(1);
    expect(stored(prisma).status).toBe('processed');
  });

  it('M1-01b FIN-0220 U5 a carrier with no switch row value counts as ON (existing carriers stay on)', async () => {
    const { service, autoReturn } = setup({}, { webhooksEnabled: undefined });
    const res = await service.processTrackingEvent(ev({ sourceType: 'webhook' }));
    expect(res.action).toBe('order_delivered');
    expect(autoReturn.handleCarrierDeliveredEvent).toHaveBeenCalledTimes(1);
  });

  it('M1-01b FIN-0220 U5 turning the switch on does not replay what was stored while it was off', async () => {
    const off = setup({}, { webhooksEnabled: false });
    await off.service.processTrackingEvent(ev({ sourceType: 'webhook', rawPayload: { id: 1 } }));
    expect(off.autoReturn.handleCarrierDeliveredEvent).not.toHaveBeenCalled();
    // Switching on is a plain flag change: nothing in the service reads old rows to apply them.
    off.prisma.shippingProvider.findUnique.mockResolvedValue({ webhooksEnabled: true });
    await off.service.processTrackingEvent(ev({ sourceType: 'webhook', normalizedStatus: 'in_transit', rawPayload: { id: 2 } }));
    expect(off.autoReturn.handleCarrierDeliveredEvent).not.toHaveBeenCalled();
  });
});
