/**
 * Owner 2026-12-11: staff may change products and quantities after picking, until the shipment is sent
 * to a carrier (or the order left the warehouse). Clients keep the old rule (lineEditBlock).
 */
import {
  MSG_LINES_CARRIER_SHIPMENT,
  MSG_LINES_PICKING_IN_PROGRESS,
  lineEditBlock,
  staffLineEditBlock,
} from './oms-order-edit-rules';

describe('staff product edit rule (after picking, before the shipment is sent)', () => {
  it('allowed before picking and after picking finished (packing, waiting for shipping, ready to ship)', () => {
    expect(staffLineEditBlock({ omsStatus: 'processing', outboundStatus: 'allocated' })).toBeNull();
    expect(staffLineEditBlock({ omsStatus: 'packing', outboundStatus: 'packing', pickingStartedAt: new Date() })).toBeNull();
    expect(staffLineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'waiting_for_shipping_method', pickingStartedAt: new Date() })).toBeNull();
    expect(staffLineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship', pickingStartedAt: new Date() })).toBeNull();
  });

  it('refused while picking is in progress, with a clear reason', () => {
    const b = staffLineEditBlock({ omsStatus: 'picking', outboundStatus: 'picking', pickingStartedAt: new Date() });
    expect(b?.code).toBe('picking_in_progress');
    expect(b?.message).toBe(MSG_LINES_PICKING_IN_PROGRESS);
  });

  it('refused once the shipment was sent to a carrier', () => {
    const b = staffLineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship', hasCarrierShipment: true });
    expect(b?.code).toBe('carrier_shipment');
    expect(b?.message).toBe(MSG_LINES_CARRIER_SHIPMENT);
  });

  it('still refused when cancelled, left the warehouse, or the COD record is fixed', () => {
    expect(staffLineEditBlock({ omsStatus: 'cancelled' })?.code).toBe('cancelled');
    expect(staffLineEditBlock({ omsStatus: 'out_for_delivery', outboundStatus: 'shipped' })?.code).toBe('left_warehouse');
    expect(staffLineEditBlock({ omsStatus: 'ready_to_ship', hasCodRecord: true })?.code).toBe('cod_fixed');
  });

  it('the client rule is unchanged: no product change once picking started', () => {
    expect(lineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' })?.code).toBe('picking_started');
  });
});
