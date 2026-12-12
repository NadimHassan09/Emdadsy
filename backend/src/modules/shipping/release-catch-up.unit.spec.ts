/**
 * Post-release carrier catch-up (2026-12-12). While production is closed for a release, Nginx answers
 * carrier webhooks with 503; the 10-minute poll still records the carrier's status (store-only), so an
 * order can stay behind the carrier. These cases pin which polled statuses the catch-up may apply.
 */
import { catchUpCarrierStatus, decideCatchUp, type CatchUpOrderState } from './release-catch-up';

const base: CatchUpOrderState = {
  orderStatus: 'out_for_delivery',
  outboundStatus: 'out_for_delivery',
  carrierUpdatesDisabled: false,
  carrierWebhooksEnabled: true,
  codRecordStatus: null,
  codStatus: null,
};
const state = (patch: Partial<CatchUpOrderState>): CatchUpOrderState => ({ ...base, ...patch });

describe('catchUpCarrierStatus: the shared carrier code mapping, never Babel isDelivered', () => {
  it('Babel ReturnedToSender stored as delivered by an old isDelivered read is a return, never delivered', () => {
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'ReturnedToSender')).toBe('returned_to_sender');
  });

  it('Babel known codes use babelEventStatus whatever was stored', () => {
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'Delivered')).toBe('delivered');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'OutForDelivery')).toBe('out_for_delivery');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'DeliveryContact')).toBe('unknown');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'Disposed')).toBe('unknown');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'Created')).toBe('in_transit');
  });

  it('Babel CreatedFollowupShipment keeps a stored return_created only', () => {
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'return_created', 'CreatedFollowupShipment')).toBe('return_created');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'CreatedFollowupShipment')).toBe('unknown');
  });

  it('Babel without a known code (Arabic text fallback) keeps what the poll mapping stored', () => {
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'delivered', 'تم تسليم الشحنة')).toBe('delivered');
    expect(catchUpCarrierStatus('BABEL_EXPRESS', 'returning_to_sender', 'قيد الارجاع')).toBe('returning_to_sender');
  });

  it('other carriers keep the status their adapter stored at poll time', () => {
    expect(catchUpCarrierStatus('SILA_SY', 'delivered', 'delivered')).toBe('delivered');
    expect(catchUpCarrierStatus('SENA_EXPRESS', 'out_for_delivery', 'with_courier')).toBe('out_for_delivery');
    expect(catchUpCarrierStatus('FATIH_CARGO', 'returned_to_sender', 'returned')).toBe('returned_to_sender');
    expect(catchUpCarrierStatus('FATIH_CARGO', null, 'x')).toBe('unknown');
    expect(catchUpCarrierStatus('FATIH_CARGO', 'not-a-status', 'x')).toBe('unknown');
  });
});

describe('decideCatchUp', () => {
  it('delivered applies on an order still shipped / out for delivery / failed delivery', () => {
    for (const orderStatus of ['shipped', 'out_for_delivery', 'failed_delivery']) {
      expect(decideCatchUp(state({ orderStatus }), 'delivered')).toEqual({ kind: 'apply', target: 'delivered' });
    }
  });

  it('delivered is never applied over a returned, return-pending or cancelled order', () => {
    expect(decideCatchUp(state({ orderStatus: 'returned' }), 'delivered')).toEqual({ kind: 'blocked', reason: 'order_returned' });
    expect(decideCatchUp(state({ orderStatus: 'return_pending_receipt' }), 'delivered')).toEqual({ kind: 'blocked', reason: 'order_returned' });
    expect(decideCatchUp(state({ orderStatus: 'cancelled' }), 'delivered')).toEqual({ kind: 'blocked', reason: 'order_cancelled' });
  });

  it('a status the order already reached is nothing to apply', () => {
    expect(decideCatchUp(state({ orderStatus: 'delivered' }), 'delivered')).toEqual({ kind: 'none' });
    expect(decideCatchUp(state({ orderStatus: 'out_for_delivery' }), 'out_for_delivery')).toEqual({ kind: 'none' });
    expect(decideCatchUp(state({ orderStatus: 'delivered' }), 'out_for_delivery')).toEqual({ kind: 'none' });
    expect(decideCatchUp(state({ orderStatus: 'return_pending_receipt' }), 'returned_to_sender')).toEqual({ kind: 'none' });
    expect(decideCatchUp(state({ orderStatus: 'returned' }), 'return_created')).toEqual({ kind: 'none' });
  });

  it('out for delivery applies on shipped and on a legacy failed delivery', () => {
    expect(decideCatchUp(state({ orderStatus: 'shipped', outboundStatus: 'shipped' }), 'out_for_delivery')).toEqual({ kind: 'apply', target: 'out_for_delivery' });
    expect(decideCatchUp(state({ orderStatus: 'failed_delivery' }), 'out_for_delivery')).toEqual({ kind: 'apply', target: 'out_for_delivery' });
  });

  it('return stages apply on an order on its way, and are blocked on a delivered or cancelled order', () => {
    for (const s of ['return_created', 'returning_to_sender', 'returned_to_sender', 'returned'] as const) {
      expect(decideCatchUp(state({ orderStatus: 'out_for_delivery' }), s)).toEqual({ kind: 'apply', target: 'return' });
      expect(decideCatchUp(state({ orderStatus: 'delivered' }), s)).toEqual({ kind: 'blocked', reason: 'order_delivered' });
      expect(decideCatchUp(state({ orderStatus: 'cancelled' }), s)).toEqual({ kind: 'blocked', reason: 'order_cancelled' });
    }
  });

  it('an order that has not left the warehouse is blocked (the webhook path would only record it)', () => {
    const notLeft = state({ orderStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' });
    expect(decideCatchUp(notLeft, 'delivered')).toEqual({ kind: 'blocked', reason: 'not_left_warehouse' });
    expect(decideCatchUp(notLeft, 'out_for_delivery')).toEqual({ kind: 'blocked', reason: 'not_left_warehouse' });
    expect(decideCatchUp(notLeft, 'returned_to_sender')).toEqual({ kind: 'blocked', reason: 'not_left_warehouse' });
  });

  it('statuses that are movement only never move the order', () => {
    for (const s of ['in_transit', 'unknown', 'cancelled', 'delivery_failed'] as const) {
      expect(decideCatchUp(state({ orderStatus: 'shipped' }), s)).toEqual({ kind: 'none' });
    }
  });

  it('switches and paid-out COD block an otherwise applicable status', () => {
    expect(decideCatchUp(state({ carrierUpdatesDisabled: true }), 'delivered')).toEqual({ kind: 'blocked', reason: 'updates_stopped' });
    expect(decideCatchUp(state({ carrierWebhooksEnabled: false }), 'delivered')).toEqual({ kind: 'blocked', reason: 'carrier_switch_off' });
    expect(decideCatchUp(state({ codRecordStatus: 'paid_out' }), 'returned_to_sender')).toEqual({ kind: 'blocked', reason: 'cod_paid_out' });
    expect(decideCatchUp(state({ codRecordStatus: 'settled' }), 'returned_to_sender')).toEqual({ kind: 'blocked', reason: 'cod_paid_out' });
    expect(decideCatchUp(state({ codStatus: 'remitted' }), 'delivered')).toEqual({ kind: 'blocked', reason: 'cod_paid_out' });
    expect(decideCatchUp(state({ codRecordStatus: 'pending' }), 'delivered')).toEqual({ kind: 'apply', target: 'delivered' });
    // A delivered order whose COD was paid out: the COD reason is the one staff must read first.
    expect(decideCatchUp(state({ orderStatus: 'delivered', codRecordStatus: 'paid_out' }), 'returned_to_sender')).toEqual({ kind: 'blocked', reason: 'cod_paid_out' });
    // Paid-out COD on an order with nothing to apply is not listed.
    expect(decideCatchUp(state({ orderStatus: 'delivered', codRecordStatus: 'paid_out' }), 'delivered')).toEqual({ kind: 'none' });
  });
});
