/**
 * Owner report (2026-12-07): orders shown as Delivered although the carrier never delivered them.
 *
 * Production evidence (history snapshot to 2026-11-30, counts only): Babel's trackShipment sets
 * `isDelivered: true` (and `deliverDate`) whenever a shipment is CLOSED, also for a return
 * (CreatedFollowupShipment 397 shipments, ReturnedToSender 167, ArrivedToHub "waiting to return" 14).
 * The poll trusted `isDelivered` first and called them delivered.
 *
 * Babel's OpenAPI (Tracking.shipmentStatus.code, required) names the real event. The poll now reads that
 * code with the same meaning as the webhook; `isDelivered` alone never means delivered.
 * Polls stay store-only (M1-01b, D-127.1): this fixes what the movement log and timeline say.
 */
import { BabelExpressAdapter } from './babel-express.adapter';

type Update = { code: string; text: string; time: number };

const reply = (status: { code?: string; text: string }, isDelivered: boolean, updates: Update[]) => ({
  status: 'success',
  tracking: {
    step: 4,
    isDelivered,
    deliverDate: isDelivered ? 1764313531 : undefined,
    awb: '260101631112',
    shipmentStatus: { color: 'default', ...status },
    updates: updates.map((u) => ({ ...u, location: '', color: 'default' })),
    from: { neighbourhood: '', area: '', city: '', name: '' },
    to: { neighbourhood: '', area: '', city: '', name: '' },
    isMapAvailable: false,
  },
});

const created: Update = { code: 'Created', text: 'تم تكوين الشحنة', time: 1764300000 };

async function poll(body: unknown) {
  const http = { post: jest.fn().mockResolvedValue(body) };
  const adapter = new BabelExpressAdapter(http as never);
  return adapter.pollTracking({ username: 'u', password: 'p' }, '260101631112');
}

async function history(body: unknown) {
  const http = { post: jest.fn().mockResolvedValue(body) };
  const adapter = new BabelExpressAdapter(http as never);
  return adapter.getTrackingHistory({ username: 'u', password: 'p' }, '260101631112');
}

describe('Babel poll: a closed shipment is not a delivered one', () => {
  it('Delivered is delivered', async () => {
    const ev = await poll(
      reply({ code: 'Delivered', text: 'تم التسليم' }, true, [
        created,
        { code: 'Delivered', text: 'تم تسليم الشحنة', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('delivered');
    expect(ev?.originalCarrierStatus).toBe('Delivered');
  });

  it('a return follow-up shipment (isDelivered true) is a return created, not delivered', async () => {
    const ev = await poll(
      reply({ code: 'CreatedFollowupShipment', text: 'تم تكوين شحنة الاعادة' }, true, [
        created,
        { code: 'CreatedFollowupShipment', text: 'تم تكوين شحنة الاعادة', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('return_created');
    expect(ev?.carrierReturnStage).toBe('return_created');
  });

  it('a change-of-consignee follow-up is not a return and not delivered', async () => {
    const ev = await poll(
      reply({ code: 'CreatedFollowupShipment', text: 'تم متابعة الشحنة تحت بوليصة شحن جديدة' }, true, [
        created,
        { code: 'CreatedFollowupShipment', text: 'تم اكمال الشحنة ببوليصة جديدة', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('unknown');
  });

  it('returned to sender (last update "تم تسليم الشحنة الى المرسل") is returned, not delivered', async () => {
    const ev = await poll(
      reply({ code: 'ReturnedToSender', text: 'تمت الاعادة الى المرسل' }, true, [
        created,
        { code: 'ReturnedToSender', text: 'تم تسليم الشحنة الى المرسل', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('returned_to_sender');
  });

  it('"waiting to return" at a hub (isDelivered true) is in transit, not delivered', async () => {
    const ev = await poll(
      reply({ code: 'ArrivedToHub', text: 'بانتظار الاعادة الى المرسل' }, true, [
        created,
        { code: 'ArrivedToHub', text: 'تم ايقاف الشحنة', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('in_transit');
  });

  it.each([
    ['OutForDelivery', 'out_for_delivery'],
    ['DeliveryFailed', 'delivery_failed'],
    ['DeliveryContact', 'unknown'],
    ['EnRoute', 'in_transit'],
    ['Disposed', 'unknown'],
    ['ShipmentLost', 'unknown'],
  ])('%s maps like the webhook (%s)', async (code, expected) => {
    const ev = await poll(reply({ code, text: 'x' }, false, [created, { code, text: 'x', time: 1764313531 }]));
    expect(ev?.normalizedStatus).toBe(expected);
  });

  it('without a status code, the return text is read before the delivered text', async () => {
    const ev = await poll(
      reply({ text: 'تمت الاعادة الى المرسل' }, true, [
        { code: undefined as never, text: 'تم تسليم الشحنة الى المرسل', time: 1764313531 },
      ]),
    );
    expect(ev?.normalizedStatus).toBe('returned_to_sender');
  });

  it('the movement history says delivered only for a Delivered code', async () => {
    const returned = await history(
      reply({ code: 'ReturnedToSender', text: 'تمت الاعادة الى المرسل' }, true, [
        created,
        { code: 'ReturnedToSender', text: 'تم تسليم الشحنة الى المرسل', time: 1764313531 },
      ]),
    );
    expect(returned?.isDelivered).toBe(false);
    const delivered = await history(
      reply({ code: 'Delivered', text: 'تم التسليم' }, true, [
        created,
        { code: 'Delivered', text: 'تم تسليم الشحنة', time: 1764313531 },
      ]),
    );
    expect(delivered?.isDelivered).toBe(true);
  });
});
