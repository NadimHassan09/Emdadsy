import { pushFollowUpNotifications } from './contact-failure-follow-up.db';
import {
  BABEL_VOCABULARY,
  FATIH_VOCABULARY,
  SENA_VOCABULARY,
  SILA_VOCABULARY,
} from './carrier-event-classification';
import {
  CARRIER_CONTACT_FAILURE_STATUSES,
  CARRIER_POSTPONED_STATUSES,
  DEFAULT_FOLLOW_UP_THRESHOLD,
  FOLLOW_UP_THRESHOLD_POLICY_KEY,
  contactSignal,
  countContactFailures,
  parseFollowUpThreshold,
  type ContactEventRow,
} from './contact-failure-follow-up';

/**
 * M1-03 (D-128, D-135): contact failures are counted per active shipment; at N the order is flagged
 * "needs follow-up". The status never changes. These are the counting rules.
 */
describe('M1-03 contact-failure counting (D-128, D-135)', () => {
  let seq = 0;
  const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 10, min));
  const staff = (key: string, min: number, id = `s${++seq}`): ContactEventRow => ({
    id,
    isCarrierEvent: false,
    eventType: 'staff_entry',
    normalizedStatus: key,
    providerCode: 'manual',
    createdAt: at(min),
  });
  const carrier = (status: string, min: number, extra: Partial<ContactEventRow> = {}): ContactEventRow => ({
    id: `c${++seq}`,
    isCarrierEvent: true,
    eventType: status,
    normalizedStatus: 'unknown',
    originalCarrierStatus: status,
    providerCode: 'BABEL_EXPRESS',
    externalEventId: `ev-${seq}`,
    classification: 'post_handover',
    createdAt: at(min),
    ...extra,
  });

  describe('contactSignal: reuses the M1-01b labels and the carrier vocabulary', () => {
    it('M1-03 staff "no answer", "phone off" and "phone closed after contact" are contact failures', () => {
      expect(contactSignal(staff('contacted_no_answer', 1))).toBe('failure');
      expect(contactSignal(staff('phone_off_message_sent', 1))).toBe('failure');
      expect(contactSignal(staff('undeliverable_phone_closed', 1))).toBe('failure');
    });

    it('M1-03 staff "postponed by agreement" is a reset; other staff entries are neither', () => {
      expect(contactSignal(staff('delivery_postponed', 1))).toBe('postponed');
      for (const k of ['left_main_warehouse', 'arrived_delivery_city', 'returned_customer_refused']) {
        expect(contactSignal(staff(k, 1))).toBeNull();
      }
      // A failed delivery attempt is its own filter (M1-01), not a contact failure.
      expect(contactSignal({ ...staff('delivery_failed', 1), eventType: 'failed_attempt' })).toBeNull();
    });

    it('M1-03 carrier "no response" / "phone off" are contact failures and are known carrier statuses', () => {
      for (const s of CARRIER_CONTACT_FAILURE_STATUSES) {
        expect(contactSignal(carrier(s, 1))).toBe('failure');
        expect(
          [BABEL_VOCABULARY, SILA_VOCABULARY, FATIH_VOCABULARY, SENA_VOCABULARY].some((v) => v.post.includes(s)),
        ).toBe(true);
      }
      for (const s of CARRIER_POSTPONED_STATUSES) {
        expect(contactSignal(carrier(s, 1))).toBe('postponed');
        expect(
          [BABEL_VOCABULARY, SILA_VOCABULARY, FATIH_VOCABULARY, SENA_VOCABULARY].some((v) => v.post.includes(s)),
        ).toBe(true);
      }
    });

    it('M1-03 a Babel delivery contact whose text says no answer is a failure; one about postponing is a reset', () => {
      expect(
        contactSignal(carrier('DeliveryContact', 1, { eventDescription: 'تم الاتصال بالمستلم ولم يتم الرد' })),
      ).toBe('failure');
      expect(
        contactSignal(carrier('DeliveryContact', 1, { eventDescription: 'تم التواصل مع العميل وتم التاجيل' })),
      ).toBe('postponed');
      // An agreed time is neither.
      expect(contactSignal(carrier('DeliveryContact', 1, { eventDescription: 'تم التواصل مع العميل' }))).toBeNull();
    });

    it('M1-03 a pre-handover carrier event never counts (D-016), and an ordinary status is not a contact failure', () => {
      expect(contactSignal(carrier('phone_off', 1, { classification: 'pre_handover' }))).toBeNull();
      expect(contactSignal(carrier('out_for_delivery', 1))).toBeNull();
      expect(contactSignal(carrier('delivered', 1))).toBeNull();
    });
  });

  describe('countContactFailures', () => {
    it('M1-03 counts distinct failures', () => {
      const rows = [staff('contacted_no_answer', 1), carrier('phone_off', 2), staff('phone_off_message_sent', 3)];
      expect(countContactFailures(rows, null).count).toBe(3);
    });

    it('M1-03 a replayed carrier event (same event id) does not count twice', () => {
      const first = carrier('client_no_response', 1);
      const replay = { ...carrier('client_no_response', 2), externalEventId: first.externalEventId };
      expect(countContactFailures([first, replay], null).count).toBe(1);
    });

    it('M1-03 a carrier event without an id is keyed on its payload hash', () => {
      const a = carrier('phone_off', 1, { externalEventId: null, payloadHash: 'h1' });
      const b = carrier('phone_off', 2, { externalEventId: null, payloadHash: 'h1' });
      const c = carrier('phone_off', 3, { externalEventId: null, payloadHash: 'h2' });
      expect(countContactFailures([a, b, c], null).count).toBe(2);
    });

    it('M1-03 "postponed by agreement" resets the count; failures after it count again', () => {
      const rows = [
        staff('contacted_no_answer', 1),
        staff('contacted_no_answer', 2),
        staff('delivery_postponed', 3),
        staff('contacted_no_answer', 4),
      ];
      const r = countContactFailures(rows, null);
      expect(r.count).toBe(1);
      expect(r.lastPostponedAt?.toISOString()).toBe(at(3).toISOString());
    });

    it('M1-03 only failures after the reset point count (a previous flag was cleared)', () => {
      const rows = [staff('contacted_no_answer', 1), staff('contacted_no_answer', 2), staff('contacted_no_answer', 6)];
      expect(countContactFailures(rows, at(5)).count).toBe(1);
    });

    it('M1-03 rows come in any order', () => {
      const rows = [staff('contacted_no_answer', 4), staff('delivery_postponed', 3), staff('contacted_no_answer', 1)];
      expect(countContactFailures(rows, null).count).toBe(1);
    });
  });

  describe('threshold setting', () => {
    it('M1-03 the threshold defaults to 3 and is read from one policy key', () => {
      expect(DEFAULT_FOLLOW_UP_THRESHOLD).toBe(3);
      expect(FOLLOW_UP_THRESHOLD_POLICY_KEY).toBe('contact_failure_follow_up_threshold');
      expect(parseFollowUpThreshold(undefined)).toBe(3);
      expect(parseFollowUpThreshold(null)).toBe(3);
      expect(parseFollowUpThreshold('5')).toBe(5);
    });

    it('M1-03 an invalid stored threshold falls back to 3 (whole number 1 to 20)', () => {
      for (const v of ['0', '-1', '2.5', 'abc', '21', '']) expect(parseFollowUpThreshold(v)).toBe(3);
      expect(parseFollowUpThreshold('1')).toBe(1);
      expect(parseFollowUpThreshold('20')).toBe(20);
    });
  });
});

describe('M1-03 live bell push (D-135)', () => {
  it('M1-03 pushes each follow-up notification of the open flag to its recipient', async () => {
    const flaggedAt = new Date('2026-12-06T10:00:00Z');
    const row = (id: string, userId: string) => ({
      id, userId, companyId: null, type: 'oms_follow_up_needed', title: 'Order needs follow-up', body: 'b',
      referenceType: 'oms_order', referenceId: 'o1', isRead: false, readAt: null, createdAt: flaggedAt,
    });
    const db = {
      omsOrderFollowUpFlag: { findFirst: jest.fn().mockResolvedValue({ flaggedAt }) },
      notification: { findMany: jest.fn().mockResolvedValue([row('n1', 'u1'), row('n2', 'u2')]) },
    };
    const realtime = { emitNotificationCreated: jest.fn() };
    await expect(pushFollowUpNotifications(db as never, realtime, 'o1')).resolves.toBe(2);
    expect(db.notification.findMany.mock.calls[0][0].where).toMatchObject({
      type: 'oms_follow_up_needed', referenceId: 'o1', createdAt: { gte: flaggedAt },
    });
    expect(realtime.emitNotificationCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }), { userId: 'u1' });
    expect(realtime.emitNotificationCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'n2' }), { userId: 'u2' });
  });

  it('M1-03 pushes nothing when no flag is open', async () => {
    const db = { omsOrderFollowUpFlag: { findFirst: jest.fn().mockResolvedValue(null) }, notification: { findMany: jest.fn() } };
    const realtime = { emitNotificationCreated: jest.fn() };
    await expect(pushFollowUpNotifications(db as never, realtime, 'o1')).resolves.toBe(0);
    expect(db.notification.findMany).not.toHaveBeenCalled();
  });
});
