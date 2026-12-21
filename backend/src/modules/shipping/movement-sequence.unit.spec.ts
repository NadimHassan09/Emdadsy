/** Owner 2026-12-11 (shipping status workflow, memo item 1): staff movement entries follow the journey order. */
import {
  checkStaffMovementEntry,
  movementSequenceStage,
  staffMovementAvailability,
} from './movement-sequence';

describe('movement sequence (owner 2026-12-11)', () => {
  it('journey steps get increasing ranks in the approved order', () => {
    const order = [
      'left_main_warehouse',
      'generic_transfer_point',
      'babel_en_route',
      'arrived_delivery_city',
      'babel_out_for_delivery',
      'babel_delivery_contact',
      'babel_delivered',
    ].map((k) => movementSequenceStage(k));
    for (let i = 1; i < order.length; i++) {
      expect(order[i].kind).not.toBe('free');
      const prev = order[i - 1] as { rank: number };
      const cur = order[i] as { rank: number };
      expect(cur.rank).toBeGreaterThan(prev.rank);
    }
  });

  it('carrier generic labels share the rank of the matching approved step', () => {
    expect(movementSequenceStage('generic_in_transit')).toEqual(movementSequenceStage('babel_en_route'));
    expect(movementSequenceStage('generic_out_for_delivery')).toEqual(movementSequenceStage('babel_out_for_delivery'));
    expect(movementSequenceStage('generic_delivered')).toEqual(movementSequenceStage('babel_delivered'));
    // P-010: "refused by the customer" starts the return leg, with the carrier's stop (no longer the delivered rank).
    expect(movementSequenceStage('returned_customer_refused')).toEqual(movementSequenceStage('shipment_stopped_return'));
  });

  it('a journey step cannot be added twice (the screenshot: "Returned, the customer refused" twice)', () => {
    expect(checkStaffMovementEntry(['returned_customer_refused'], 'returned_customer_refused')).toEqual({
      ok: false,
      // P-010: still refused; the reason now names the step that was already added.
      reason: 'already_used',
      blockingKey: 'returned_customer_refused',
    });
    expect(checkStaffMovementEntry(['left_main_warehouse'], 'left_main_warehouse')).toEqual({
      ok: false,
      reason: 'already_used',
      blockingKey: 'left_main_warehouse',
    });
  });

  it('an earlier step cannot follow a later one (the screenshot: arrived in the city, then left the warehouse)', () => {
    expect(checkStaffMovementEntry(['arrived_delivery_city'], 'left_main_warehouse')).toEqual({
      ok: false,
      reason: 'out_of_order',
      blockingKey: 'arrived_delivery_city',
    });
    // A carrier event counts too.
    expect(checkStaffMovementEntry(['generic_out_for_delivery'], 'arrived_delivery_city')).toMatchObject({
      ok: false,
      reason: 'out_of_order',
    });
  });

  it('the next steps stay allowed, also when steps are skipped', () => {
    expect(checkStaffMovementEntry([], 'arrived_delivery_city')).toEqual({ ok: true });
    expect(checkStaffMovementEntry(['left_main_warehouse'], 'arrived_delivery_city')).toEqual({ ok: true });
    expect(checkStaffMovementEntry(['left_main_warehouse', 'generic_transfer_point'], 'arrived_delivery_city')).toEqual({ ok: true });
    expect(checkStaffMovementEntry(['generic_in_transit'], 'returned_customer_refused')).toEqual({ ok: true });
  });

  it('contact attempts may repeat, in any order, until the shipment is closed', () => {
    const keys = ['contacted_no_answer', 'phone_off_message_sent', 'delivery_postponed', 'undeliverable_phone_closed', 'failed_attempt'];
    for (const k of keys) {
      expect(movementSequenceStage(k).kind).toBe('repeatable');
      expect(checkStaffMovementEntry([k, k, 'generic_out_for_delivery'], k)).toEqual({ ok: true });
      expect(checkStaffMovementEntry(['generic_delivered'], k)).toEqual({ ok: false, reason: 'closed', blockingKey: 'generic_delivered' });
    }
  });

  it('a contact attempt never blocks a journey step', () => {
    expect(checkStaffMovementEntry(['contacted_no_answer', 'failed_attempt'], 'left_main_warehouse')).toEqual({ ok: true });
  });

  it('a custom movement is always allowed and blocks nothing', () => {
    expect(movementSequenceStage('custom_movement').kind).toBe('free');
    expect(checkStaffMovementEntry(['custom_movement'], 'left_main_warehouse')).toEqual({ ok: true });
    expect(checkStaffMovementEntry(['generic_delivered', 'returned_customer_refused'], 'custom_movement')).toEqual({ ok: true });
  });

  it('unknown or unranked carrier rows block nothing', () => {
    for (const k of ['shipment_update', 'generic_cancelled', 'something_new']) {
      expect(movementSequenceStage(k).kind).toBe('free');
    }
    // D-141: a carrier failed attempt repeats like the staff one (never blocks, allowed until closed).
    expect(movementSequenceStage('generic_delivery_failed').kind).toBe('repeatable');
    expect(checkStaffMovementEntry(['shipment_update', 'generic_cancelled'], 'left_main_warehouse')).toEqual({ ok: true });
  });

  it('carrier return events close the shipment for staff steps', () => {
    for (const k of ['generic_return_created', 'generic_returning_to_sender', 'generic_returned_to_sender', 'generic_returned']) {
      expect(checkStaffMovementEntry([k], 'arrived_delivery_city')).toMatchObject({ ok: false, reason: 'closed' });
    }
  });

  it('availability lists every staff label with its reason', () => {
    const list = staffMovementAvailability(['arrived_delivery_city'], [
      'left_main_warehouse',
      'arrived_delivery_city',
      'contacted_no_answer',
      'returned_customer_refused',
    ]);
    expect(list).toEqual({
      left_main_warehouse: { ok: false, reason: 'out_of_order', blockingKey: 'arrived_delivery_city' },
      arrived_delivery_city: { ok: false, reason: 'already_used', blockingKey: 'arrived_delivery_city' },
      contacted_no_answer: { ok: true },
      returned_customer_refused: { ok: true },
    });
  });

  describe('owner 2026-12-12: the three new built-in steps follow the same rules', () => {
    it('they sit at journey steps 2, 3 and 6', () => {
      expect(movementSequenceStage('arrived_departure_centre')).toEqual({ kind: 'ordered', rank: 2 });
      expect(movementSequenceStage('in_transit_between_governorates')).toEqual({ kind: 'ordered', rank: 3 });
      expect(movementSequenceStage('contacted_delivery_agreed')).toEqual({ kind: 'ordered', rank: 6 });
    });

    it('the full journey in order is allowed step by step', () => {
      const journey = [
        'left_main_warehouse',
        'arrived_departure_centre',
        'in_transit_between_governorates',
        'arrived_delivery_city',
        'contacted_delivery_agreed',
        'returned_customer_refused',
      ];
      const done: string[] = [];
      for (const key of journey) {
        expect(checkStaffMovementEntry(done, key)).toEqual({ ok: true });
        done.push(key);
      }
    });

    it('none of them can be added twice', () => {
      for (const k of ['arrived_departure_centre', 'in_transit_between_governorates', 'contacted_delivery_agreed']) {
        expect(checkStaffMovementEntry([k], k)).toEqual({ ok: false, reason: 'already_used', blockingKey: k });
      }
    });

    it('none of them can follow a later step', () => {
      expect(checkStaffMovementEntry(['arrived_delivery_city'], 'arrived_departure_centre')).toMatchObject({ ok: false, reason: 'out_of_order' });
      expect(checkStaffMovementEntry(['arrived_delivery_city'], 'in_transit_between_governorates')).toMatchObject({ ok: false, reason: 'out_of_order' });
      expect(checkStaffMovementEntry(['in_transit_between_governorates'], 'arrived_departure_centre')).toMatchObject({ ok: false, reason: 'out_of_order' });
      expect(checkStaffMovementEntry(['generic_delivered'], 'contacted_delivery_agreed')).toMatchObject({ ok: false, reason: 'closed' });
    });

    it('the same step from the carrier blocks the staff one (and the other way round)', () => {
      expect(checkStaffMovementEntry(['generic_transfer_point'], 'arrived_departure_centre')).toMatchObject({ ok: false, reason: 'out_of_order' });
      expect(checkStaffMovementEntry(['babel_en_route'], 'in_transit_between_governorates')).toMatchObject({ ok: false, reason: 'out_of_order' });
      expect(checkStaffMovementEntry(['babel_delivery_contact'], 'contacted_delivery_agreed')).toMatchObject({ ok: false, reason: 'out_of_order' });
    });

    it('contact attempts may still be added after "agreed the delivery time"', () => {
      expect(checkStaffMovementEntry(['contacted_delivery_agreed'], 'contacted_no_answer')).toEqual({ ok: true });
    });
  });
});
