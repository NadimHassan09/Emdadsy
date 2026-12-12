/**
 * Owner 2026-12-12: cancelling a shipment in EMDAD must not depend on the carrier. When the carrier
 * refuses, is down, no longer has the shipment (cancelled in its portal) or is not connected, the
 * admin's "cancel locally" (force) still releases the order; the carrier's answer is kept in the reason.
 */
import { ShippingTrackingService } from './shipping-tracking.service';

type Result = Awaited<ReturnType<ShippingTrackingService['cancelCarrierShipmentForOrder']>>;

const admin = { id: 'u1', role: 'super_admin', companyId: null };
const omsOrder = {
  id: 'oms-1',
  orderNumber: 'OMS-1',
  companyId: 'c1',
  status: 'ready_to_ship',
  outboundOrder: {
    id: 'out-1',
    status: 'waiting_for_shipping_details',
    carrierShipments: [
      { id: 'cs-1', status: 'created', supersededAt: null, providerCode: 'FATIH_CARGO', externalAwb: '5018004', trackingNumber: '5018004', provider: { connection: null } },
    ],
  },
};

function build(carrierAnswer: Partial<Result>) {
  const prisma = { omsOrder: { findUnique: jest.fn().mockResolvedValue(omsOrder) } };
  const service = new ShippingTrackingService(
    prisma as never,
    { get: jest.fn() } as never,
    {} as never,
    { emitOmsOrderEvent: jest.fn() } as never,
    { decrypt: (s: string) => s } as never,
  );
  const viaCarrier = jest
    .spyOn(service as never as { cancelViaCarrier: () => Promise<Result> }, 'cancelViaCarrier')
    .mockResolvedValue({ success: false, orderId: 'oms-1', orderNumber: 'OMS-1', providerCode: 'FATIH_CARGO', awb: '5018004', ...carrierAnswer } as Result);
  const release = jest
    .spyOn(service as never as { applyConfirmedShipmentCancellation: () => Promise<void> }, 'applyConfirmedShipmentCancellation')
    .mockResolvedValue(undefined);
  return { service, viaCarrier, release };
}

describe('local cancel is never blocked by the carrier (force)', () => {
  const failures: Array<[string, Partial<Result>]> = [
    ['carrier refused', { status: 'refused', errorCode: 'shipment_not_cancellable', message: 'picked up' }],
    ['carrier down', { status: 'error', errorCode: 'api_error', message: 'Carrier cancellation request failed: 503' }],
    ['not found at the carrier', { status: 'refused', errorCode: 'not_found_at_carrier', message: 'Fatih has no shipment 5018004' }],
    ['not connected', { status: 'error', errorCode: 'provider_not_connected', message: 'not connected' }],
    ['pending confirmation', { status: 'pending_confirmation', errorCode: 'pending_confirmation', message: 'pending' }],
    ['retry later', { status: 'refused', errorCode: 'carrier_unavailable', message: 'try later' }],
  ];

  it.each(failures)('%s: force releases the order in EMDAD', async (_name, answer) => {
    const { service, release } = build(answer);
    const res = await service.cancelCarrierShipmentForOrder({ omsOrderId: 'oms-1', user: admin, force: true });
    expect(res).toMatchObject({ success: true, status: 'cancelled' });
    expect(release).toHaveBeenCalledTimes(1);
    const reason = (release.mock.calls[0] as unknown as [{ reason: string }])[0].reason;
    expect(reason).toContain(answer.message as string);
  });

  it.each(failures)('%s: without force nothing is released (the admin decides)', async (_name, answer) => {
    const { service, release } = build(answer);
    const res = await service.cancelCarrierShipmentForOrder({ omsOrderId: 'oms-1', user: admin });
    expect(res.success).toBe(false);
    expect(release).not.toHaveBeenCalled();
  });

  it('a successful carrier cancel is returned as is (no second release)', async () => {
    const { service, release } = build({ success: true, status: 'cancelled', message: 'ok' });
    const res = await service.cancelCarrierShipmentForOrder({ omsOrderId: 'oms-1', user: admin, force: true });
    expect(res.success).toBe(true);
    expect(release).not.toHaveBeenCalled();
  });

  it('an order already past shipping is still refused, even with force', async () => {
    const { service, release } = build({ status: 'refused', errorCode: 'invalid_status', message: 'progressed' });
    const res = await service.cancelCarrierShipmentForOrder({ omsOrderId: 'oms-1', user: admin, force: true });
    expect(res.success).toBe(false);
    expect(release).not.toHaveBeenCalled();
  });
});
