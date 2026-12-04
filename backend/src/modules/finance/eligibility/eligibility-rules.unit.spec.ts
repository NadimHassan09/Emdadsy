import { CodRecordStatus, OmsOrderStatus, OutboundOrderStatus } from '@prisma/client';

import {
  CANCELLED_STATUSES,
  OUTBOUND_LEFT_STATUSES,
  cancellationExclusion,
  inPeriod,
  inboundEligibility,
  omsEligibility,
  outboundEligibility,
  type OmsEligibilityFacts,
  feeRuleMissing,
  feeRuleMissingText,
} from './eligibility-rules';

const T1 = new Date('2027-01-10T10:00:00Z');
const T2 = new Date('2027-01-12T10:00:00Z');

function oms(over: Partial<OmsEligibilityFacts> = {}): OmsEligibilityFacts {
  return {
    status: OmsOrderStatus.delivered,
    paymentMethod: 'COD',
    deliveredAt: T1,
    returnedAt: null,
    outboundStatus: OutboundOrderStatus.delivered,
    cod: { status: CodRecordStatus.available, availableAt: T2 },
    ...over,
  };
}

describe('Milestone 9 eligibility rules', () => {
  describe('FIN-0184 cancelled orders are excluded by the single rule', () => {
    const everyOmsStatus = Object.values(OmsOrderStatus);

    it.each(everyOmsStatus.map((s) => [s]))('FIN-0184 an OMS order cancelled from %s is never eligible, even delivered with Available COD', (from) => {
      // The order was cancelled after reaching `from`: its status is cancelled, it keeps its stored COD and fee.
      const d = omsEligibility(oms({ status: OmsOrderStatus.cancelled, deliveredAt: from === 'delivered' ? T1 : null }));
      expect(d).toEqual({ eligible: false, reason: 'cancelled' });
    });

    it('FIN-0184 an OMS order whose outbound was cancelled is excluded even when the OMS status says delivered', () => {
      expect(omsEligibility(oms({ outboundStatus: OutboundOrderStatus.cancelled }))).toEqual({ eligible: false, reason: 'cancelled' });
    });

    it('FIN-0184 an OMS order with a cancellation that was not reverted stays excluded whatever its status says', () => {
      expect(omsEligibility(oms({ openCancellation: true }))).toEqual({ eligible: false, reason: 'cancelled' });
      expect(omsEligibility(oms({ openCancellation: false })).eligible).toBe(true);
    });

    it('FIN-0184 a rejected (legacy) OMS order is excluded as cancelled', () => {
      expect(omsEligibility(oms({ status: OmsOrderStatus.rejected }))).toEqual({ eligible: false, reason: 'cancelled' });
    });

    it('FIN-0184 cancelled outbound and inbound orders are excluded; the rule lists exactly the cancelled statuses', () => {
      expect(outboundEligibility({ status: 'cancelled', shippedAt: T1, hasOmsOrder: false })).toEqual({ eligible: false, reason: 'cancelled' });
      expect(inboundEligibility({ status: 'cancelled', completedAt: T1 })).toEqual({ eligible: false, reason: 'cancelled' });
      expect(CANCELLED_STATUSES.oms).toEqual(['cancelled', 'rejected']);
      expect(cancellationExclusion({ kind: 'outbound', status: 'shipped' })).toBeNull();
    });
  });

  describe('FIN-0076 left the warehouse', () => {
    it('FIN-0076 the left-the-warehouse statuses are shipped and every later outbound status, never before dispatch', () => {
      expect([...OUTBOUND_LEFT_STATUSES].sort()).toEqual(['delivered', 'out_for_delivery', 'returned', 'shipped']);
      for (const s of ['draft', 'picking', 'packing', 'ready_to_ship'] as OutboundOrderStatus[]) {
        expect(OUTBOUND_LEFT_STATUSES).not.toContain(s);
      }
    });
  });

  describe('FIN-0078 inbound', () => {
    it('FIN-0078 inbound is eligible from completedAt, never before completion', () => {
      expect(inboundEligibility({ status: 'completed', completedAt: T1 })).toEqual({ eligible: true, basis: 'inbound_completed', eligibleAt: T1 });
      for (const s of ['draft', 'pending_approval', 'confirmed', 'in_progress', 'partially_received'] as const) {
        expect(inboundEligibility({ status: s, completedAt: null })).toEqual({ eligible: false, reason: 'not_completed' });
      }
    });
  });

  describe('FIN-0079 outbound', () => {
    it('FIN-0079 a plain outbound is eligible once it left the warehouse, at its shipped timestamp, also when delivered or returned', () => {
      for (const s of OUTBOUND_LEFT_STATUSES) {
        expect(outboundEligibility({ status: s, shippedAt: T1, hasOmsOrder: false })).toEqual({ eligible: true, basis: 'outbound_dispatched', eligibleAt: T1 });
      }
      expect(outboundEligibility({ status: 'ready_to_ship', shippedAt: null, hasOmsOrder: false })).toEqual({ eligible: false, reason: 'not_dispatched' });
      expect(outboundEligibility({ status: 'externally_fulfilled', shippedAt: null, hasOmsOrder: false })).toEqual({ eligible: false, reason: 'externally_fulfilled' });
    });

    it('FIN-0079 an outbound made from an OMS order is never eligible as outbound (charged once, as OMS)', () => {
      expect(outboundEligibility({ status: 'shipped', shippedAt: T1, hasOmsOrder: true })).toEqual({ eligible: false, reason: 'charged_as_oms' });
    });
  });

  describe('FIN-0080 delivered OMS', () => {
    it('FIN-0080 a delivered COD order is eligible only with Available COD, from the later of delivery and Available', () => {
      expect(omsEligibility(oms())).toEqual({ eligible: true, basis: 'oms_delivered_cod_available', eligibleAt: T2 });
      expect(omsEligibility(oms({ cod: { status: 'available', availableAt: null } }))).toEqual({
        eligible: true,
        basis: 'oms_delivered_cod_available',
        eligibleAt: T1,
      });
    });

    it.each([
      ['pending', 'cod_not_available'],
      ['invalidated', 'cod_not_available'],
      ['returned', 'cod_not_available'],
      ['settled', 'already_settled'],
      ['paid_out', 'already_settled'],
    ] as const)('FIN-0080 a delivered COD order with %s COD is not eligible (%s)', (codStatus, reason) => {
      expect(omsEligibility(oms({ cod: { status: codStatus, availableAt: null } }))).toEqual({ eligible: false, reason });
    });

    it('FIN-0080 a delivered COD order without a COD record is not eligible (Retry COD first)', () => {
      expect(omsEligibility(oms({ cod: null }))).toEqual({ eligible: false, reason: 'cod_missing' });
    });

    it('FIN-0080 a delivered prepaid or credit order is eligible from delivery, without COD', () => {
      for (const pm of ['PREPAID', 'CREDIT'] as const) {
        expect(omsEligibility(oms({ paymentMethod: pm, cod: null }))).toEqual({ eligible: true, basis: 'oms_delivered_no_cod', eligibleAt: T1 });
      }
    });

    it('FIN-0080 orders still in progress are never eligible', () => {
      for (const s of ['processing', 'ready_to_ship', 'shipped', 'out_for_delivery', 'failed_delivery', 'waiting_for_confirmation'] as OmsOrderStatus[]) {
        expect(omsEligibility(oms({ status: s, deliveredAt: null, cod: null }))).toEqual({ eligible: false, reason: 'in_progress' });
      }
    });
  });

  describe('FIN-0081 returned OMS', () => {
    it('FIN-0081 a returned order is eligible for fees only after the return is received; never while pending receipt', () => {
      expect(omsEligibility(oms({ status: 'returned', returnedAt: T2, cod: { status: 'returned', availableAt: null } }))).toEqual({
        eligible: true,
        basis: 'oms_returned',
        eligibleAt: T2,
      });
      expect(omsEligibility(oms({ status: 'return_pending_receipt', cod: { status: 'available', availableAt: T2 } }))).toEqual({
        eligible: false,
        reason: 'return_not_received',
      });
    });
  });

  describe('period', () => {
    it('FIN-0076 the period is from inclusive, to exclusive; an unknown moment is kept (flagged by the service)', () => {
      expect(inPeriod(T1, T1, T2)).toBe(true);
      expect(inPeriod(T2, T1, T2)).toBe(false);
      expect(inPeriod(T1, T2, null)).toBe(false);
      expect(inPeriod(null, T1, T2)).toBe(true);
    });
  });
});

describe('FIN-0094 a fee fixed without a plan rule is not a price (D-111)', () => {
  it('FIN-0094 missing rule or missing plan means never eligible; a rule, even a zero one, is a price', () => {
    expect(feeRuleMissing({ missingRule: true })).toBe(true);
    expect(feeRuleMissing({ missingPlan: true, missingRule: false })).toBe(true);
    expect(feeRuleMissing({ missingRule: false, basePrice: '0.00' })).toBe(false);
    expect(feeRuleMissing(null)).toBe(false);
  });

  it('FIN-0094 the reason names the order type', () => {
    expect(feeRuleMissingText('oms').en).toBe('Fee missing: plan has no rule for OMS');
    expect(feeRuleMissingText('inbound').en).toBe('Fee missing: plan has no rule for inbound');
  });
});
