import { mergeStoredRows, toClientMovementEvent, type MovementRow } from './movement-events';
import { currentShipmentRows, withoutBackwardSteps } from './movement-current-shipment';
import type { UnifiedShipmentMovementEvent } from './shipping-provider.interface';
import { ShippingTrackingService } from './shipping-tracking.service';

/**
 * D-186 (client 2026-12-30), from two production orders:
 * - 12036: after the carrier was changed, "the shipment was cancelled" of the old shipment stayed on the new one;
 * - 11930: a late "on its way to the delivery city" after staff had recorded the arrival in the city.
 */
const at = (t: string) => new Date(`2026-12-${t}:00Z`);
type Row = MovementRow & { id: string; carrierShipmentId: string | null; omsOrderId: string };
const row = (id: string, time: string, over: Partial<Row>): Row =>
  ({
    id, createdAt: at(time), processedAt: at(time), eventTimestamp: at(time), eventType: 'status', providerCode: 'SILA_SY', normalizedStatus: null,
    originalCarrierStatus: null, eventDescription: null, locationText: null, notes: null, sourceType: 'webhook', isCarrierEvent: true, status: 'processed',
    carrierShipmentId: null, omsOrderId: 'o1', ...over,
  }) as Row;
const carrier = (id: string, time: string, normalizedStatus: string, original: string, shipment: string | null) =>
  row(id, time, { normalizedStatus, originalCarrierStatus: original, carrierShipmentId: shipment });
const staff = (id: string, time: string, key: string, shipment: string | null, sourceType = 'staff') =>
  row(id, time, { eventType: 'staff_entry', normalizedStatus: key, isCarrierEvent: false, sourceType, carrierShipmentId: shipment });
const ids = (rows: ReadonlyArray<{ id?: string | null }>) => rows.map((r) => r.id).sort();

const CHANGED = [
  carrier('sila-pending', '29T13:04', 'in_transit', 'pending', null),
  carrier('sila-cancel', '29T15:11', 'cancelled', 'cancelled', null),
  carrier('sila-cancel-2', '29T15:11', 'cancelled', 'cancelled', null),
  staff('left', '29T15:58', 'left_main_warehouse', 'babel', 'system'),
];
const LATE = [
  staff('left', '28T15:40', 'left_main_warehouse', 'sila', 'system'),
  staff('city', '29T07:14', 'arrived_delivery_city', 'sila'),
  carrier('shipped', '29T12:30', 'in_transit', 'shipped', 'sila'),
];

describe('D-186 which stored steps belong to the current shipment', () => {
  it('steps of a replaced shipment do not; its number was removed with it', () => {
    expect(ids(currentShipmentRows(CHANGED, true))).toEqual(['left']);
  });
  it("the current shipment's own cancellation does", () => {
    expect(ids(currentShipmentRows([carrier('own', '29T16:00', 'cancelled', 'cancelled', 'babel')], true))).toEqual(['own']);
  });
  it('a staff step without a shipment always does', () => {
    expect(ids(currentShipmentRows([staff('s', '29T10:00', 'contacted_no_answer', null)], true))).toEqual(['s']);
  });
  it('no shipment is left (a returned order): the steps are its only history and stay', () => {
    const history = [staff('left', '20T08:00', 'left_main_warehouse', null, 'system'), carrier('back', '22T08:00', 'returned_to_sender', 'returned', null)];
    expect(ids(currentShipmentRows(history, false))).toEqual(['back', 'left']);
  });
  it('moved to our own driver: what the carrier said before the parcel left us goes', () => {
    const own = [carrier('cancel', '29T15:11', 'cancelled', 'cancelled', null), staff('left', '29T15:58', 'left_main_warehouse', null, 'system')];
    expect(ids(currentShipmentRows(own, false))).toEqual(['left']);
  });
  it('cancelled and no new shipment yet: staff still see why', () => {
    expect(ids(currentShipmentRows([carrier('cancel', '29T15:11', 'cancelled', 'cancelled', null)], false))).toEqual(['cancel']);
  });
});

describe('D-186 a carrier step that goes back on the way', () => {
  const shown = (rows: Row[]) => withoutBackwardSteps(mergeStoredRows([], rows)).map((e) => e.entryId);
  it('is not on the card', () => expect(shown(LATE)).toEqual(['city', 'left']));
  it('also when the same step was shown before', () => {
    expect(shown([...LATE, carrier('first', '28T18:00', 'in_transit', 'shipped', 'sila')])).toEqual(['city', 'first', 'left']);
  });
  it('a second "out for delivery" after an agreed contact stays for staff', () => {
    expect(shown([
      carrier('out-1', '28T09:00', 'out_for_delivery', 'out_for_delivery', 'sila'), staff('agreed', '28T12:00', 'contacted_delivery_agreed', 'sila'),
      carrier('out-2', '29T09:00', 'out_for_delivery', 'out_for_delivery', 'sila'),
    ])).toContain('out-2');
  });
  it('"delivered" after a return stays for staff: somebody must look at it', () => {
    expect(shown([carrier('back', '28T09:00', 'returned_to_sender', 'returned', 'sila'), carrier('done', '29T09:00', 'delivered', 'delivered', 'sila')])).toContain('done');
  });
  it('a step staff added is never hidden', () => {
    expect(shown([staff('city', '29T07:00', 'arrived_delivery_city', 'sila'), staff('road', '29T08:00', 'in_transit_between_governorates', 'sila')])).toContain('road');
  });
});

describe('D-186 the order page and the order lists', () => {
  const service = (rows: Row[], shipments: object[]) => {
    const prisma = {
      carrierShipmentEvent: { findMany: jest.fn(async ({ where }: { where: { id?: unknown } }) => (where.id ? [] : [...rows].sort((a, b) => +b.createdAt! - +a.createdAt!))) },
      carrierShipment: { findMany: jest.fn(async () => shipments) },
    };
    return Object.assign(Object.create(ShippingTrackingService.prototype), { prisma }) as ShippingTrackingService;
  };
  const page = async (rows: Row[], shipmentId: string | null) =>
    (await service(rows, []).withStoredOrderMovement({ events: [] as UnifiedShipmentMovementEvent[], providerCode: 'SILA_SY' }, { omsOrderId: 'o1', shipmentId })).events;

  it('12036: no cancelled step, for staff and for the shop', async () => {
    const events = await page(CHANGED, 'babel');
    expect(events.map((e) => e.entryId)).toEqual(['left']);
    expect(JSON.stringify(events.map(toClientMovementEvent))).not.toMatch(/cancel|إلغاء/i);
  });
  it('11930: the parcel is in the city, nothing after it', async () => {
    expect((await page(LATE, 'sila')).map((e) => e.entryId)).toEqual(['city', 'left']);
  });
  it('the "latest movement" of the lists follows the same rule', async () => {
    const babel = { id: 'babel', outboundOrderId: 'out', status: 'created', supersededAt: null };
    const list = [{ id: 'o1', status: 'processing', outboundOrderId: 'out' }];
    // Before the parcel leaves us there is no step yet: the list must not say "cancelled".
    expect((await service(CHANGED.slice(0, 3), [babel]).latestStoredMovementFor(list)).get('o1')).toBeUndefined();
    expect((await service(CHANGED, [babel]).latestStoredMovementFor(list)).get('o1')?.entryId).toBe('left');
  });
});
