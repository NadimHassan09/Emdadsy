/** Milestone 6: carrier events through the tracking pipeline (D-016, D-023). */
import { BabelExpressAdapter } from './providers/babel-express/babel-express.adapter';
import { NormalizedTrackingEvent } from './shipping-provider.interface';
import { ShippingTrackingService } from './shipping-tracking.service';

type Order = Record<string, unknown>;

function setup(order: Order, shipment: Record<string, unknown> = {}) {
  const outbound = { id: 'out-1', status: order.outboundStatus ?? 'shipped', companyId: 'c1', omsOrder: null as unknown };
  const omsOrder = {
    id: 'oms-1',
    orderNumber: 'OMS-1',
    companyId: 'c1',
    createdBy: 'u1',
    outboundOrderId: 'out-1',
    carrierUpdatesDisabledAt: null,
    ...order,
  };
  outbound.omsOrder = omsOrder;
  const prisma: any = {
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
        ...shipment,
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
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }, { id: 'mgr-1' }]) },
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
    normalizedStatus: 'in_transit',
    rawPayload: { n: Math.random() },
    ...partial,
  };
}

function storedEvent(prisma: any) {
  return prisma.carrierShipmentEvent.create.mock.calls.at(-1)[0].data;
}

describe('Milestone 6 carrier events in the tracking pipeline', () => {
  it('FIN-0200 an event on a cancelled order is recorded only and flagged for staff', async () => {
    const { service, prisma, autoReturn } = setup({ status: 'cancelled', outboundStatus: 'cancelled' });
    const res = await service.processTrackingEvent(
      ev({ originalCarrierStatus: 'delivered', normalizedStatus: 'delivered', timestamp: new Date() }),
    );
    expect(res.action).toBe('order_cancelled_event_recorded');
    expect(autoReturn.handleCarrierDeliveredEvent).not.toHaveBeenCalled();
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
    expect(prisma.outboundOrder.update).not.toHaveBeenCalled();
    expect(storedEvent(prisma)).toEqual(
      expect.objectContaining({ status: 'recorded_order_cancelled', needsReview: true, omsOrderId: 'oms-1' }),
    );
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
  });

  it('FIN-0200 an in-transit event on a cancelled order is recorded and staff are told; nothing changes', async () => {
    const { service, prisma } = setup({ status: 'cancelled', outboundStatus: 'cancelled' });
    await service.processTrackingEvent(ev({ originalCarrierStatus: 'in_transit' }));
    expect(storedEvent(prisma)).toEqual(expect.objectContaining({ status: 'recorded_order_cancelled', needsReview: true }));
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
    expect(prisma.carrierShipment.update).not.toHaveBeenCalled();
  });

  it('FIN-0209 with carrier updates stopped, events are recorded for staff and never applied', async () => {
    const { service, prisma, autoReturn } = setup({ status: 'out_for_delivery', carrierUpdatesDisabledAt: new Date() });
    const res = await service.processTrackingEvent(
      ev({ originalCarrierStatus: 'delivered', normalizedStatus: 'delivered', timestamp: new Date() }),
    );
    expect(res.action).toBe('carrier_updates_disabled_recorded');
    expect(autoReturn.handleCarrierDeliveredEvent).not.toHaveBeenCalled();
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
    expect(prisma.carrierShipment.update).not.toHaveBeenCalled();
    expect(storedEvent(prisma)).toEqual(
      expect.objectContaining({ status: 'ignored_updates_disabled', classification: 'post_handover', needsReview: false }),
    );
  });

  it('FIN-0209 polling skips an order whose carrier updates are stopped', async () => {
    const { service, prisma, registry } = setup({});
    const poll = jest.fn();
    registry.get.mockReturnValue({ pollTracking: poll });
    prisma.carrierShipment.findFirst.mockResolvedValueOnce({
      id: 'cs-1',
      providerCode: 'FATIH_CARGO',
      provider: { connection: { status: 'connected', encryptedUsername: 'u' } },
      outboundOrder: { omsOrder: { carrierUpdatesDisabledAt: new Date() } },
    });
    const res = await service.syncShipmentByAwb('AWB-1');
    expect(res.success).toBe(false);
    expect(res.message).toMatch(/stopped/);
    expect(poll).not.toHaveBeenCalled();
  });

  it('FIN-0201 + P-010 a carrier cancel after dispatch never cancels the order: it starts the return', async () => {
    for (const [providerCode, raw] of [
      ['FATIH_CARGO', 'canceled'],
      ['SENA_EXPRESS', 'cancelled'],
      ['SILA_SY', 'cancelled'],
    ]) {
      const { service, prisma, autoReturn } = setup({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery' }, { providerCode });
      const res = await service.processTrackingEvent(
        ev({ providerCode, originalCarrierStatus: raw, normalizedStatus: 'cancelled' }),
      );
      expect([providerCode, res.action]).toEqual([providerCode, 'carrier_return_return_created']);
      expect(autoReturn.processCarrierReturnEvent).toHaveBeenCalledWith(expect.objectContaining({ stage: 'return_created' }));
      expect(prisma.omsOrder.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'cancelled' }) }),
      );
      expect(storedEvent(prisma)).toEqual(
        expect.objectContaining({
          classification: 'post_handover',
          classificationReason: 'cancel_after_handover_return',
          normalizedStatus: 'return_created',
          originalCarrierStatus: raw,
        }),
      );
    }
  });

  it('P-010 a carrier cancel that reports the parcel lost, or on a delivered order, still needs a staff decision', async () => {
    const lost = setup({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery' }, { providerCode: 'SILA_SY' });
    const lostRes = await lost.service.processTrackingEvent(
      ev({ providerCode: 'SILA_SY', originalCarrierStatus: 'cancelled', normalizedStatus: 'cancelled', notes: 'الشحنة مفقودة' }),
    );
    expect(lostRes.action).toBe('carrier_event_ambiguous_flagged');
    expect(lost.autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();

    const delivered = setup({ status: 'delivered', outboundStatus: 'delivered' }, { providerCode: 'SILA_SY' });
    const deliveredRes = await delivered.service.processTrackingEvent(
      ev({ providerCode: 'SILA_SY', originalCarrierStatus: 'cancelled', normalizedStatus: 'cancelled' }),
    );
    expect(deliveredRes.action).toBe('carrier_event_ambiguous_flagged');
    expect(delivered.autoReturn.processCarrierReturnEvent).not.toHaveBeenCalled();
    expect(storedEvent(delivered.prisma)).toEqual(expect.objectContaining({ needsReview: true }));
  });

  it('owner 2026-12-12: a flagged event that states a new fee still updates the actual fee (status unchanged)', async () => {
    const { service, prisma } = setup({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery' }, { providerCode: 'SENA_EXPRESS' });
    const spy = jest.spyOn(service as any, 'applyVerifiedCarrierCost').mockResolvedValue('applied');
    const res = await service.processTrackingEvent(
      ev({
        providerCode: 'SENA_EXPRESS',
        originalCarrierStatus: 'shipment_lost',
        normalizedStatus: 'unknown',
        sourceType: 'webhook',
        rawPayload: { shipment_number: 'AWB-1', delivery_price: { amount: 7, currency: 'USD' } },
      }),
    );
    expect(res.action).toBe('carrier_event_ambiguous_flagged');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
  });

  it('owner 2026-12-12: with carrier updates stopped, a new fee is not applied either', async () => {
    const { service } = setup({ status: 'out_for_delivery', carrierUpdatesDisabledAt: new Date() }, { providerCode: 'SENA_EXPRESS' });
    const spy = jest.spyOn(service as any, 'applyVerifiedCarrierCost').mockResolvedValue('applied');
    await service.processTrackingEvent(
      ev({ providerCode: 'SENA_EXPRESS', normalizedStatus: 'delivered', sourceType: 'webhook', rawPayload: { delivery_price: { amount: 9, currency: 'USD' } } }),
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('FIN-0202 a pre-handover carrier cancel still unlinks the shipment (the order is not cancelled)', async () => {
    const { service, prisma } = setup({ status: 'ready_to_ship', outboundStatus: 'ready_to_ship' });
    const res = await service.processTrackingEvent(
      ev({ originalCarrierStatus: 'canceled', normalizedStatus: 'cancelled' }),
    );
    expect(res.action).toBe('pre_dispatch_carrier_failure_unlocked');
    const omsUpdates = prisma.omsOrder.update.mock.calls.map((c: any[]) => c[0].data.status);
    expect(omsUpdates).not.toContain('cancelled');
    expect(storedEvent(prisma)).toEqual(expect.objectContaining({ classification: 'pre_handover' }));
  });

  it('FIN-0199 D-016 case 3: a lost parcel is recorded, flagged and staff are notified; the order does not change', async () => {
    const { service, prisma } = setup({ status: 'out_for_delivery', outboundStatus: 'out_for_delivery' }, { providerCode: 'SENA_EXPRESS' });
    const res = await service.processTrackingEvent(
      ev({ providerCode: 'SENA_EXPRESS', originalCarrierStatus: 'shipment_lost', normalizedStatus: 'unknown' }),
    );
    expect(res.action).toBe('carrier_event_ambiguous_flagged');
    expect(prisma.omsOrder.update).not.toHaveBeenCalled();
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ userId: 'admin-1', type: 'carrier_event_flagged', referenceId: 'oms-1' }),
      ]),
    });
    expect(prisma.omsOrderEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: expect.objectContaining({ classification: 'ambiguous', flagged: true, recordedOnly: true }),
        }),
      }),
    );
  });

  it('FIN-0208 a later carrier event corrects Delivered through the COD lifecycle', async () => {
    const deliveredAt = new Date('2026-11-01T10:00:00Z');
    const { service, prisma, autoReturn } = setup({ status: 'delivered', outboundStatus: 'delivered', deliveredAt });
    const res = await service.processTrackingEvent(
      ev({ originalCarrierStatus: 'in_transit', normalizedStatus: 'in_transit', timestamp: new Date('2026-11-02T09:00:00Z') }),
    );
    expect(res.action).toBe('delivery_corrected_by_carrier');
    expect(autoReturn.applyCarrierDeliveryCorrection).toHaveBeenCalledWith(
      // M1-01 (D-127): a correction always lands on Out for delivery (was target 'shipped' for in_transit).
      expect.objectContaining({ omsOrderId: 'oms-1', target: 'out_for_delivery', carrierStatus: 'in_transit' }),
    );
    expect(storedEvent(prisma)).toEqual(expect.objectContaining({ classification: 'post_handover', needsReview: false }));
  });

  it('FIN-0208 a correction the COD blocks is flagged instead; an older event stays a blocked regression', async () => {
    const deliveredAt = new Date('2026-11-01T10:00:00Z');
    const blocked = setup({ status: 'delivered', outboundStatus: 'delivered', deliveredAt });
    blocked.autoReturn.applyCarrierDeliveryCorrection.mockResolvedValueOnce({ applied: false, message: 'COD settled' });
    const res = await blocked.service.processTrackingEvent(
      ev({ originalCarrierStatus: 'in_transit', normalizedStatus: 'out_for_delivery', timestamp: new Date('2026-11-03T00:00:00Z') }),
    );
    expect(res.action).toBe('delivery_correction_blocked_flagged');
    expect(storedEvent(blocked.prisma)).toEqual(expect.objectContaining({ needsReview: true }));

    const older = setup({ status: 'delivered', outboundStatus: 'delivered', deliveredAt });
    await older.service.processTrackingEvent(
      ev({ originalCarrierStatus: 'in_transit', normalizedStatus: 'out_for_delivery', timestamp: new Date('2026-10-30T00:00:00Z') }),
    );
    expect(older.autoReturn.applyCarrierDeliveryCorrection).not.toHaveBeenCalled();
    expect(older.prisma.omsOrder.update).not.toHaveBeenCalled();
  });

  it('FIN-0206 Babel cancel calls POST /deleteShipment and reports a confirmed delete', async () => {
    const http = { post: jest.fn().mockResolvedValue({ status: 'success' }) };
    const adapter = new BabelExpressAdapter(http as never);
    const ok = await adapter.cancelShipment({ username: 'u', password: 'p' }, 'BBL-1');
    expect(http.post).toHaveBeenCalledWith('deleteShipment', { username: 'u', password: 'p' }, { awb: 'BBL-1' });
    expect(ok).toEqual(expect.objectContaining({ outcome: 'cancelled', deletedAtCarrier: true }));

    http.post.mockResolvedValueOnce({ status: 'error', errorMessage: 'Shipment already picked up' });
    const refused = await adapter.cancelShipment({ username: 'u', password: 'p' }, 'BBL-1');
    expect(refused.outcome).toBe('refused');
    expect(refused.message).toContain('Shipment already picked up');
  });
});
