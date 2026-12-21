/**
 * Owner 2026-12-11 first let staff change products after picking; D-151 (owner 2026-12-20) lets them
 * change products in every status. The rule now only picks how the stock follows (`staffLineStage`).
 * Clients keep the old rule (lineEditBlock).
 */
import { lineEditBlock, staffLineStage } from './oms-order-edit-rules';

const stage = (omsStatus: string, outboundStatus?: string, more = {}) =>
  staffLineStage({ omsStatus, outboundStatus, hasOutbound: !!outboundStatus, ...more });

describe('(D-151) staff product edit rule', () => {
  it('before picking the reservation is made again; after picking it moves', () => {
    expect(stage('processing', 'allocated')).toBe('before_picking');
    expect(stage('packing', 'packing', { pickingStartedAt: new Date() })).toBe('reserved');
    expect(stage('ready_to_ship', 'waiting_for_shipping_method', { pickingStartedAt: new Date() })).toBe('reserved');
    expect(stage('ready_to_ship', 'ready_to_ship', { pickingStartedAt: new Date() })).toBe('reserved');
  });

  it('a running pick, a sent carrier shipment and a fixed COD record no longer block staff', () => {
    expect(stage('picking', 'picking', { pickingStartedAt: new Date() })).toBe('reserved');
    expect(stage('ready_to_ship', 'ready_to_ship', { hasCodRecord: true })).toBe('reserved');
  });

  it('after it left the warehouse real stock moves; a cancelled order moves none', () => {
    expect(stage('out_for_delivery', 'shipped')).toBe('sent');
    expect(stage('cancelled')).toBe('lines_only');
  });

  it('the client rule is unchanged: no product change once picking started', () => {
    expect(lineEditBlock({ omsStatus: 'ready_to_ship', outboundStatus: 'ready_to_ship' })?.code).toBe('picking_started');
  });
});
