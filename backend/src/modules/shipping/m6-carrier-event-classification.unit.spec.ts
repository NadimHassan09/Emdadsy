/** Milestone 6: carrier event classification and the documented carrier vocabularies. */
import {
  BABEL_DOCUMENTED_STATUSES,
  FATIH_DOCUMENTED_STATUSES,
  SENA_DOCUMENTED_STATUSES,
  SILA_DOCUMENTED_STATUSES,
  carrierStatusPossession,
  classifyCarrierEvent,
} from './carrier-event-classification';
import { BabelExpressAdapter } from './providers/babel-express/babel-express.adapter';
import { mapFatihStatusToNormalized } from './providers/fatih-cargo/fatih-cargo.mapper';
import { mapSilaStatus } from './providers/sila-sy/sila-sy.adapter';
import type { NormalizedTrackingStatus } from './shipping-provider.interface';

const SILA = 'SILA_SY';
const BABEL = 'BABEL_EXPRESS';
const FATIH = 'FATIH_CARGO';
const SENA = 'SENA_EXPRESS';
const JOUD = 'DELIVERY_JOUD';

function babelWebhookStatus(type: string): NormalizedTrackingStatus {
  const adapter = new BabelExpressAdapter({} as never);
  const ev = adapter.normalizeWebhook({}, { awb: 'B1', type, time: 1_800_000_000, details: {} });
  return ev ? ev.normalizedStatus : 'unknown';
}

/** Expected class for each documented status when nothing else is known (not dispatched, no history). */
const EXPECTED: Record<string, Record<string, 'pre_handover' | 'post_handover' | 'ambiguous'>> = {
  [SILA]: {
    draft: 'pre_handover',
    new: 'pre_handover',
    awaiting_merchant: 'pre_handover',
    pending: 'pre_handover',
    ready_for_pickup: 'pre_handover',
    received_by_courier: 'post_handover',
    processing: 'ambiguous',
    picked_up: 'post_handover',
    at_warehouse: 'post_handover',
    in_transit_intercity: 'post_handover',
    with_distributor: 'post_handover',
    shipped: 'post_handover',
    out_for_delivery: 'post_handover',
    postponed: 'post_handover',
    // Problems before our dispatch with no carrier possession: D-016 case 1 (unlink).
    failed: 'pre_handover',
    delivered: 'post_handover',
    returned: 'pre_handover',
    cancelled: 'pre_handover',
    lost_compensated: 'ambiguous',
  },
  [BABEL]: {
    Created: 'pre_handover',
    ArrivedToHub: 'post_handover',
    EnRoute: 'post_handover',
    DeliveryContact: 'post_handover',
    DeliveryFailed: 'pre_handover',
    CreatedFollowupShipment: 'post_handover',
    OutForDelivery: 'post_handover',
    Delivered: 'post_handover',
    ReturnedToSender: 'pre_handover',
    ChangedReceiver: 'post_handover',
    Disposed: 'ambiguous',
    ShipmentLost: 'ambiguous',
  },
  [FATIH]: {
    pending: 'pre_handover',
    in_transit: 'post_handover',
    delivered: 'post_handover',
    returning: 'pre_handover',
    returned: 'pre_handover',
    canceled: 'pre_handover',
    lost: 'ambiguous',
    damaged: 'ambiguous',
  },
  [SENA]: {
    pending: 'pre_handover',
    awaiting_pickup: 'pre_handover',
    awaiting_address_confirmation: 'pre_handover',
    on_hold: 'pre_handover',
    customer_confirmed: 'pre_handover',
    merchant_pickup_scanned: 'post_handover',
    picked_up: 'post_handover',
    warehouse_pickup_received: 'post_handover',
    logistic_partner_assigned: 'post_handover',
    out_for_delivery: 'post_handover',
    delivered: 'post_handover',
    in_return: 'pre_handover',
    warehouse_return_received: 'pre_handover',
    return_handed_to_courier: 'pre_handover',
    returned_to_sender: 'pre_handover',
    reverse_return: 'pre_handover',
    cancelled: 'pre_handover',
    shipment_lost: 'ambiguous',
    shipment_damaged: 'ambiguous',
    delivered_with_issues: 'ambiguous',
    cod_mismatch: 'ambiguous',
    under_investigation: 'ambiguous',
    out_of_delivery_area: 'ambiguous',
  },
};

/** D-169: Sena is retired. This is how its old events were stored, so its old shipments keep reading the same. */
const SENA_STORED: Record<string, NormalizedTrackingStatus> = {
  pending: 'in_transit', awaiting_pickup: 'in_transit', awaiting_address_confirmation: 'in_transit', on_hold: 'in_transit',
  customer_confirmed: 'in_transit', merchant_pickup_scanned: 'in_transit', picked_up: 'in_transit',
  warehouse_pickup_received: 'in_transit', logistic_partner_assigned: 'in_transit',
  out_for_delivery: 'out_for_delivery', delivered: 'delivered', reverse_return: 'delivery_failed', cancelled: 'cancelled',
  in_return: 'returning_to_sender', warehouse_return_received: 'returning_to_sender', return_handed_to_courier: 'returning_to_sender',
  returned_to_sender: 'returned_to_sender', shipment_lost: 'unknown', shipment_damaged: 'unknown', delivered_with_issues: 'unknown',
  cod_mismatch: 'unknown', under_investigation: 'unknown', out_of_delivery_area: 'unknown',
};

function normalizedFor(provider: string, status: string): NormalizedTrackingStatus {
  if (provider === SILA) return mapSilaStatus(status).normalized;
  if (provider === BABEL) return status === 'Created' ? 'in_transit' : babelWebhookStatus(status);
  if (provider === FATIH) return mapFatihStatusToNormalized(status);
  return SENA_STORED[status] ?? 'unknown';
}

describe('Milestone 6 carrier event classification (D-016)', () => {
  it('FIN-0203 every documented status of Sila, Babel, Fatih and Sena is covered by the vocabulary and has an expected class', () => {
    const docs: Record<string, readonly string[]> = {
      [SILA]: SILA_DOCUMENTED_STATUSES,
      [BABEL]: BABEL_DOCUMENTED_STATUSES,
      [FATIH]: FATIH_DOCUMENTED_STATUSES,
      [SENA]: SENA_DOCUMENTED_STATUSES,
    };
    expect(SILA_DOCUMENTED_STATUSES).toHaveLength(19);
    expect(BABEL_DOCUMENTED_STATUSES).toHaveLength(12);
    expect(FATIH_DOCUMENTED_STATUSES).toHaveLength(8);
    for (const [provider, statuses] of Object.entries(docs)) {
      for (const status of statuses) {
        expect([provider, status, carrierStatusPossession(provider, status)]).not.toEqual([provider, status, 'undocumented']);
        expect(Object.keys(EXPECTED[provider])).toContain(status);
      }
      expect(Object.keys(EXPECTED[provider]).sort()).toEqual([...statuses].sort());
    }
  });

  it('FIN-0199 classifies every documented status (not dispatched, no carrier history)', () => {
    for (const [provider, table] of Object.entries(EXPECTED)) {
      for (const [status, expected] of Object.entries(table)) {
        const res = classifyCarrierEvent({
          providerCode: provider,
          rawStatus: status,
          normalizedStatus: normalizedFor(provider, status),
          dispatched: false,
        });
        expect([provider, status, res.classification]).toEqual([provider, status, expected]);
      }
    }
  });

  it('FIN-0199 after our dispatch, problem events are post-handover and a cancel is ambiguous', () => {
    expect(
      classifyCarrierEvent({ providerCode: SILA, rawStatus: 'failed', normalizedStatus: 'delivery_failed', dispatched: true }),
    ).toEqual({ classification: 'post_handover', reason: 'carrier_has_parcel' });
    expect(
      classifyCarrierEvent({ providerCode: BABEL, rawStatus: 'ReturnedToSender', normalizedStatus: 'returned_to_sender', dispatched: true })
        .classification,
    ).toBe('post_handover');
    for (const [provider, raw] of [
      [SILA, 'cancelled'],
      [FATIH, 'canceled'],
      [SENA, 'cancelled'],
      ['MOCK_CARRIER', 'cancelled'],
    ]) {
      expect(classifyCarrierEvent({ providerCode: provider, rawStatus: raw, normalizedStatus: 'cancelled', dispatched: true })).toEqual({
        classification: 'ambiguous',
        reason: 'cancel_after_handover',
      });
    }
  });

  it('FIN-0199 a cancel after the carrier reported possession is ambiguous even before our dispatch', () => {
    expect(
      classifyCarrierEvent({
        providerCode: SILA,
        rawStatus: 'cancelled',
        normalizedStatus: 'cancelled',
        dispatched: false,
        lastCarrierStatus: 'received_by_courier',
      }),
    ).toEqual({ classification: 'ambiguous', reason: 'cancel_after_handover' });
    expect(
      classifyCarrierEvent({
        providerCode: SENA,
        rawStatus: 'reverse_return',
        normalizedStatus: 'delivery_failed',
        dispatched: false,
        lastCarrierStatus: 'picked_up',
      }),
    ).toEqual({ classification: 'ambiguous', reason: 'carrier_had_parcel_not_dispatched' });
  });

  it('FIN-0199 Joud cancels, Sila pending cancels and undocumented statuses are ambiguous', () => {
    expect(
      classifyCarrierEvent({ providerCode: JOUD, rawStatus: 'ملغي', normalizedStatus: 'cancelled', dispatched: false }).reason,
    ).toBe('cancel_timing_not_documented');
    expect(
      classifyCarrierEvent({
        providerCode: SILA,
        rawStatus: 'cancelled',
        normalizedStatus: 'cancelled',
        dispatched: false,
        silaPendingCancel: true,
      }).reason,
    ).toBe('cancel_pending_courier_confirmation');
    for (const [provider, raw] of [
      [SILA, 'rejected'],
      [SILA, 'undelivered'],
      [SILA, 'something_new'],
      [SENA, 'تم الاتصال بالعميل'],
      [BABEL, 'NewUndocumentedType'],
    ]) {
      const normalized = normalizedFor(provider, raw);
      expect([raw, normalized]).toEqual([raw, 'unknown']);
      expect(classifyCarrierEvent({ providerCode: provider, rawStatus: raw, normalizedStatus: normalized, dispatched: true }).classification).toBe(
        'ambiguous',
      );
    }
  });

  it('FIN-0206 "Shipment not found" is pre-handover only after we deleted the shipment at Babel', () => {
    const base = { providerCode: BABEL, rawStatus: 'Shipment not found', normalizedStatus: 'unknown' as const, lookupNotFound: true };
    expect(classifyCarrierEvent({ ...base, dispatched: false, deletedByUs: true })).toEqual({
      classification: 'pre_handover',
      reason: 'deleted_by_us',
    });
    expect(classifyCarrierEvent({ ...base, dispatched: false })).toEqual({ classification: 'ambiguous', reason: 'lookup_not_found' });
    expect(classifyCarrierEvent({ ...base, dispatched: true, deletedByUs: true }).classification).toBe('ambiguous');
  });

  it('FIN-0205 Sila maps every documented status; undocumented ones never move the order', () => {
    for (const status of SILA_DOCUMENTED_STATUSES) {
      const m = mapSilaStatus(status);
      expect(m.labelAr).toBeTruthy();
      expect(m.labelAr).not.toContain('تحديث حالة الشحنة');
    }
    expect(mapSilaStatus('received_by_courier').normalized).toBe('in_transit');
    expect(mapSilaStatus('with_distributor').normalized).toBe('in_transit');
    expect(mapSilaStatus('lost_compensated').normalized).toBe('unknown');
    expect(mapSilaStatus('postponed').normalized).toBe('unknown');
    // Milestone 6 changed these on purpose (D-050): undocumented values used to map to delivery
    // failed (rejected, undelivered) or in transit (anything else).
    expect(mapSilaStatus('rejected').normalized).toBe('unknown');
    expect(mapSilaStatus('undelivered').normalized).toBe('unknown');
    expect(mapSilaStatus('anything_else').normalized).toBe('unknown');
  });

  it('FIN-0207 Fatih maps its documented statuses', () => {
    expect(mapFatihStatusToNormalized('pending')).toBe('in_transit');
    expect(mapFatihStatusToNormalized('lost')).toBe('unknown');
    expect(mapFatihStatusToNormalized('damaged')).toBe('unknown');
    expect(mapFatihStatusToNormalized('returning')).toBe('returning_to_sender');
  });
});
