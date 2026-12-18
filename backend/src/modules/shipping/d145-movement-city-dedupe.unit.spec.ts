/**
 * D-145 (owner 2026-12-18): the shipment movement shows each step once, the "reached the delivery city"
 * step always names the delivery city (whoever added it), and a staff comment reaches the client only
 * when staff chose to share it. Pure functions, no database.
 */
import {
  DELIVERY_CITY_LABEL_KEYS,
  mergeStoredRows,
  storedRowToEvent,
  toClientMovementEvent,
  withDeliveryCity,
} from './movement-events';
import { recordMovementEntryInTx } from './movement-entries';

const row = (id: string, over: Record<string, unknown>) => ({
  id,
  createdAt: new Date('2026-12-16T09:57:00Z'),
  eventTimestamp: new Date('2026-12-16T09:57:00Z'),
  providerCode: 'SILA_SY',
  eventType: 'return_created',
  normalizedStatus: 'return_created',
  originalCarrierStatus: 'return_created',
  isCarrierEvent: true,
  sourceType: 'webhook',
  status: 'processed',
  ...over,
});

describe('D-145 one card per step: a catch-up copy of a carrier step is not shown twice', () => {
  it('D-145 a stored-only catch-up row of the same step, minutes apart, is merged into the applied carrier event', () => {
    const events = mergeStoredRows(
      [],
      [
        // The applied carrier event (webhook).
        row('w1', { eventDescription: 'تم تكوين شحنة متابعة' }),
        // The same step stored again by the catch-up sync (poll), a few seconds later, with a location.
        row('p1', {
          sourceType: 'poll',
          status: 'recorded_store_only',
          eventTimestamp: new Date('2026-12-16T09:57:40Z'),
          createdAt: new Date('2026-12-16T09:57:40Z'),
          eventDescription: 'تم تكوين شحنة الاعادة',
          locationText: 'الشهداء, مدينة درعا',
        }),
      ] as never,
    );
    expect(events).toHaveLength(1);
    expect(events[0].labelKey).toBe('generic_return_created');
    const sameStep = events.filter((e) => e.labelKey === 'generic_return_created');
    expect(sameStep).toHaveLength(1);
    // The kept card is the applied one (the one the client sees), and it keeps the location.
    expect(sameStep[0].recordedOnly).toBeFalsy();
    expect(sameStep[0].sourceKind).toBe('carrier');
    expect(sameStep[0].location).toBe('الشهداء, مدينة درعا');
    // So the newest card (the one with the "Latest" badge) is the applied step.
    expect(events[0].recordedOnly).toBeFalsy();
  });

  it('D-145 the same step far apart in time (a real repeat) stays visible to staff', () => {
    const events = mergeStoredRows(
      [],
      [
        row('w1', {}),
        row('p1', {
          sourceType: 'poll',
          status: 'recorded_store_only',
          eventTimestamp: new Date('2026-12-17T09:57:00Z'),
          createdAt: new Date('2026-12-17T09:57:00Z'),
        }),
      ] as never,
    );
    expect(events).toHaveLength(2);
  });

  it('D-145 two staff contact attempts of the same kind are both kept (they can repeat)', () => {
    const staff = (id: string, minute: number) =>
      row(id, {
        eventType: 'staff_entry',
        normalizedStatus: 'contacted_no_answer',
        originalCarrierStatus: null,
        isCarrierEvent: false,
        sourceType: 'staff',
        providerCode: 'manual',
        eventTimestamp: new Date(`2026-12-16T10:0${minute}:00Z`),
      });
    const events = mergeStoredRows([], [staff('s1', 1), staff('s2', 3)] as never);
    expect(events).toHaveLength(2);
  });
});

describe('D-145 the delivery-city step always names the delivery city', () => {
  const manual = storedRowToEvent({
    id: 's1',
    createdAt: new Date('2026-12-18T10:45:00Z'),
    eventType: 'staff_entry',
    normalizedStatus: 'arrived_delivery_city',
    isCarrierEvent: false,
    sourceType: 'staff',
    providerCode: 'manual',
  });

  it('D-145 the keys of the step (staff built-in and Babel arrival) are known', () => {
    expect(DELIVERY_CITY_LABEL_KEYS.has('arrived_delivery_city')).toBe(true);
    expect(DELIVERY_CITY_LABEL_KEYS.has('babel_arrived_delivery_city')).toBe(true);
  });

  it('D-145 a manual entry (no location) gets the order city and district', () => {
    const [e] = withDeliveryCity([manual], { city: 'حلب', district: 'أتارب' });
    expect(e.deliveryCity).toBe('حلب');
    expect(e.location).toBe('أتارب, حلب');
  });

  it('D-145 the district is not repeated when it is the city itself; a missing district shows the city only', () => {
    expect(withDeliveryCity([manual], { city: 'دمشق', district: 'دمشق' })[0].location).toBe('دمشق');
    expect(withDeliveryCity([manual], { city: 'حلب', district: null })[0].location).toBe('حلب');
  });

  it('D-145 a carrier event keeps its own location for staff and also carries the order city', () => {
    const carrier = { ...manual, source: 'carrier' as const, sourceKind: 'carrier' as const, labelKey: 'babel_arrived_delivery_city', location: 'الشهداء, مدينة درعا' };
    const [e] = withDeliveryCity([carrier], { city: 'درعا', district: 'الشهداء' });
    expect(e.location).toBe('الشهداء, مدينة درعا');
    expect(e.deliveryCity).toBe('درعا');
  });

  it('D-145 other steps are not touched; an order without a city adds nothing', () => {
    const other = { ...manual, labelKey: 'contacted_no_answer' };
    expect(withDeliveryCity([other], { city: 'حلب', district: 'أتارب' })[0]).toEqual(other);
    const [e] = withDeliveryCity([manual], { city: '  ', district: null });
    expect(e.deliveryCity ?? null).toBeNull();
    expect(e.location ?? null).toBeNull();
  });

  it('D-145 the client gets the delivery city of that step, never the raw carrier location', () => {
    const carrier = { ...manual, source: 'carrier' as const, labelKey: 'babel_arrived_delivery_city', location: 'فرع بابل - درعا' };
    const client = toClientMovementEvent(withDeliveryCity([carrier], { city: 'درعا', district: null })[0]);
    expect(client.deliveryCity).toBe('درعا');
    expect(client.location).toBeNull();
    expect(JSON.stringify(client)).not.toMatch(/بابل|babel/i);
    // Another step never carries a city to the client.
    const other = toClientMovementEvent({ ...carrier, labelKey: 'babel_out_for_delivery', deliveryCity: 'درعا' });
    expect(other.deliveryCity).toBeNull();
  });
});

describe('D-145 a staff comment reaches the client only when staff shared it', () => {
  const staffRow = (commentForClient?: boolean) => ({
    id: 's1',
    createdAt: new Date('2026-12-18T10:45:00Z'),
    eventType: 'staff_entry',
    normalizedStatus: 'arrived_delivery_city',
    notes: 'سيتم التسليم غدا صباحا',
    isCarrierEvent: false,
    sourceType: 'staff',
    providerCode: 'manual',
    actorName: 'Nadim Hassan',
    commentForClient,
  });

  it('D-145 a shared comment is sent as `comment`; `notes` and the staff name stay hidden', () => {
    const admin = storedRowToEvent(staffRow(true));
    expect(admin.commentForClient).toBe(true);
    const client = toClientMovementEvent(admin);
    expect(client.comment).toBe('سيتم التسليم غدا صباحا');
    expect(client.notes).toBeNull();
    expect(JSON.stringify(client)).not.toContain('Nadim');
    expect(JSON.stringify(client)).not.toContain('actorName');
    expect(JSON.stringify(client)).not.toContain('commentForClient');
  });

  it('D-145 an unshared (or old) comment never reaches the client', () => {
    for (const flag of [false, undefined]) {
      const client = toClientMovementEvent(storedRowToEvent(staffRow(flag)));
      expect(client.comment ?? null).toBeNull();
      expect(JSON.stringify(client)).not.toContain('سيتم التسليم');
    }
  });

  it('D-145 a carrier note is never sent as a client comment', () => {
    const carrier = storedRowToEvent({ ...staffRow(true), isCarrierEvent: true, eventType: 'webhook', sourceType: 'webhook' });
    expect(toClientMovementEvent(carrier).comment ?? null).toBeNull();
  });

  it('D-145 the share choice is stored in the entry payload', async () => {
    const create = jest.fn(async (args: unknown) => args);
    const tx = {
      omsOrder: { findUnique: jest.fn(async () => ({ outboundOrderId: null })) },
      carrierShipment: { findFirst: jest.fn(), findUnique: jest.fn() },
      carrierShipmentEvent: { create },
    };
    await recordMovementEntryInTx(tx as never, {
      omsOrderId: 'o-1',
      eventType: 'staff_entry',
      normalizedStatus: 'arrived_delivery_city',
      comment: 'note',
      commentForClient: true,
      sourceType: 'staff',
      actorId: 'u-1',
    });
    const data = (create.mock.calls[0][0] as { data: { payload: Record<string, unknown> } }).data;
    expect(data.payload.commentForClient).toBe(true);
  });
});
