/** Milestone 7: cancellation and revert rules (D-012, D-013, D-015, D-090..D-096). */
import { BadRequestException } from '@nestjs/common';
import { OmsOrderStatus, OutboundOrderStatus } from '@prisma/client';

import {
  CANCEL_REASON_REQUIRED_MESSAGE,
  CLIENT_CANCELLABLE,
  COD_CANCEL_REASON,
  clientMayUndo,
  dispatchKeyForAttempt,
  netTakenRows,
  normalizeCancelReason,
  outboundCancelReason,
  revertBlockers,
  stockStateOnCancel,
} from './oms-cancellation.rules';
import { resolvePreviousOmsStatus } from './oms-cancel-revert';
import { assertOmsTransition } from './oms-order-transitions';

const S = OmsOrderStatus;

describe('Milestone 7 cancellation rules', () => {
  it('FIN-0216 a cancelled Delivered order has no revert target, even when earlier events name one', () => {
    const events = [{ eventType: 'oms.ready_to_ship' }, { eventType: 'oms.cancelled' }];
    expect(resolvePreviousOmsStatus({ cancelledFromStatus: OmsOrderStatus.delivered, events })).toBeNull();
    expect(resolvePreviousOmsStatus({ cancelledFromStatus: null, events })).toBe(OmsOrderStatus.ready_to_ship);
  });

  it('FIN-0181 a staff cancel without a reason (or with fewer than 3 characters) is refused', () => {
    for (const raw of [undefined, null, '', '   ', 'ab', ' a ']) {
      expect(() => normalizeCancelReason(raw, true)).toThrow(BadRequestException);
      expect(() => normalizeCancelReason(raw, true)).toThrow(CANCEL_REASON_REQUIRED_MESSAGE);
    }
    expect(normalizeCancelReason('  wrong address  ', true)).toBe('wrong address');
  });

  it('FIN-0187 a client reason is optional and never blocks', () => {
    expect(normalizeCancelReason(undefined, false)).toBeNull();
    expect(normalizeCancelReason('', false)).toBeNull();
    expect(normalizeCancelReason('ok', false)).toBe('ok');
    expect(normalizeCancelReason(' changed my mind ', false)).toBe('changed my mind');
  });

  it('FIN-0187 clients cancel only before admin approval; staff from every stage before delivery and Delivered', () => {
    expect([...CLIENT_CANCELLABLE].sort()).toEqual(
      [S.waiting_for_confirmation, S.confirmed_waiting_for_admin_approval, S.pending_approval].sort(),
    );
    for (const st of CLIENT_CANCELLABLE) expect(assertOmsTransition(st, 'cancel', 'client')).toBe(S.cancelled);
    for (const st of [S.processing, S.ready_to_ship, S.shipped, S.out_for_delivery, S.delivered]) {
      expect(() => assertOmsTransition(st, 'cancel', 'client')).toThrow(/not allowed/i);
      expect(assertOmsTransition(st, 'cancel', 'admin')).toBe(S.cancelled);
    }
  });

  it('FIN-0216 staff may cancel a Delivered order; a returned or failed delivery order may not', () => {
    expect(assertOmsTransition(S.delivered, 'cancel', 'admin')).toBe(S.cancelled);
    for (const st of [S.returned, S.return_pending_receipt, S.failed_delivery]) {
      expect(() => assertOmsTransition(st, 'cancel', 'admin')).toThrow(/not allowed/i);
    }
  });

  it('FIN-0182 the outbound-cancel reason names the outbound order and the user', () => {
    expect(outboundCancelReason('OUT-123', 'Sara Ops')).toBe('Outbound order OUT-123 was cancelled by Sara Ops.');
    expect(outboundCancelReason('OUT-9', null)).toContain('OUT-9');
  });

  it('FIN-0192 a client undoes only its own company cancel, back to a pre-approval stage', () => {
    const own = { actorKind: 'client', companyId: 'c1' };
    expect(clientMayUndo({ record: own, clientCompanyId: 'c1', restoreTo: S.waiting_for_confirmation }).ok).toBe(true);
    expect(clientMayUndo({ record: own, clientCompanyId: 'c1', restoreTo: S.pending_approval }).ok).toBe(true);
    expect(clientMayUndo({ record: { actorKind: 'staff', companyId: 'c1' }, clientCompanyId: 'c1', restoreTo: S.waiting_for_confirmation }).ok).toBe(false);
    expect(clientMayUndo({ record: { actorKind: 'system', companyId: 'c1' }, clientCompanyId: 'c1', restoreTo: S.waiting_for_confirmation }).ok).toBe(false);
    expect(clientMayUndo({ record: { actorKind: 'client', companyId: 'c2' }, clientCompanyId: 'c1', restoreTo: S.waiting_for_confirmation }).ok).toBe(false);
    expect(clientMayUndo({ record: null, clientCompanyId: 'c1', restoreTo: S.waiting_for_confirmation }).ok).toBe(false);
    expect(clientMayUndo({ record: own, clientCompanyId: 'c1', restoreTo: S.processing }).ok).toBe(false);
  });

  it('FIN-0193 what left the warehouse is the picks minus what came back, per product, lot and location', () => {
    const rows = netTakenRows([
      { movementType: 'outbound_pick', productId: 'p1', lotId: null, fromLocationId: 'L1', toLocationId: null, quantity: '3' },
      { movementType: 'outbound_pick', productId: 'p1', lotId: null, fromLocationId: 'L2', toLocationId: null, quantity: '2' },
      { movementType: 'return_receive', productId: 'p1', lotId: null, fromLocationId: null, toLocationId: 'L2', quantity: '2' },
      { movementType: 'outbound_pick', productId: 'p2', lotId: 'lot', fromLocationId: 'L1', toLocationId: null, quantity: 1 },
      { movementType: 'putaway', productId: 'p3', lotId: null, fromLocationId: 'L9', toLocationId: 'L8', quantity: 5 },
    ]);
    expect(rows).toEqual([
      { productId: 'p1', lotId: null, locationId: 'L1', quantity: '3' },
      { productId: 'p2', lotId: 'lot', locationId: 'L1', quantity: '1' },
    ]);
  });

  it('FIN-0193 stock goes back at cancel only without a live shipment, not delivered and with usable locations (Q-30, Q-32)', () => {
    expect(stockStateOnCancel({ taken: 0, delivered: false, liveShipment: true, unusableLocations: 0 })).toBe('none');
    expect(stockStateOnCancel({ taken: 2, delivered: false, liveShipment: false, unusableLocations: 0 })).toBe('restored');
    expect(stockStateOnCancel({ taken: 2, delivered: false, liveShipment: true, unusableLocations: 0 })).toBe('awaiting_return');
    expect(stockStateOnCancel({ taken: 2, delivered: true, liveShipment: false, unusableLocations: 0 })).toBe('awaiting_return');
    expect(stockStateOnCancel({ taken: 2, delivered: false, liveShipment: false, unusableLocations: 1 })).toBe('awaiting_return');
  });

  it('FIN-0194 the first dispatch keeps its historical key; a dispatch after a restore gets its own', () => {
    expect(dispatchKeyForAttempt('bm:outbound:o:p:line:l:loc:x:lot:null:1', 0)).toBe('bm:outbound:o:p:line:l:loc:x:lot:null:1');
    expect(dispatchKeyForAttempt('bm:outbound:o:p:line:l:loc:x:lot:null:1', 1)).toBe('bm:outbound:o:p:line:l:loc:x:lot:null:1:attempt:1');
    expect(dispatchKeyForAttempt('k', 2)).not.toBe(dispatchKeyForAttempt('k', 1));
  });

  it('FIN-0185 a revert is blocked by every change since the cancel, each listed', () => {
    const none = revertBlockers({
      outboundStatusNow: OutboundOrderStatus.cancelled,
      outboundExpectedCancelled: true,
      codStatusNow: 'invalidated',
      codInvalidatedByCancel: true,
      codInvalidationReasonNow: COD_CANCEL_REASON,
      stockShortRows: [],
      shipmentLostMeanwhile: false,
    });
    expect(none).toEqual([]);
    const all = revertBlockers({
      outboundStatusNow: OutboundOrderStatus.picking,
      outboundExpectedCancelled: true,
      codStatusNow: 'pending',
      codInvalidatedByCancel: true,
      codInvalidationReasonNow: null,
      stockShortRows: [{ productId: 'p', locationId: 'L', needed: '3', available: '1' }],
      shipmentLostMeanwhile: true,
    });
    expect(all.map((b) => b.code)).toEqual(['OUTBOUND_CHANGED', 'COD_CHANGED', 'STOCK_NOT_AVAILABLE', 'SHIPMENT_CHANGED']);
  });

  it('FIN-0204 a COD invalidated by something else than this cancel blocks the revert', () => {
    const b = revertBlockers({
      outboundStatusNow: null,
      outboundExpectedCancelled: false,
      codStatusNow: 'invalidated',
      codInvalidatedByCancel: true,
      codInvalidationReasonNow: 'Delivery reverted',
      stockShortRows: [],
      shipmentLostMeanwhile: false,
    });
    expect(b.map((x) => x.code)).toEqual(['COD_CHANGED']);
  });
});
