import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { portalCodStatusFromRecord } from '../client-portal/oms/portal-cod-status.util';
import { isPartiallyDelivered } from '../oms/oms-order.mapper';
import { COD_ACTIVE_STATUSES, legacyOrderCodStatus, returnCoversWholeOrder } from './cod-lifecycle';
import { collectionStatusLabel, payoutStatusLabel } from './cod-export.util';
import { toCodStatusCounts } from './cod-list-filter.util';
import { CreateCodAdjustmentDto } from './dto/cod.dto';

describe('Milestone 4 COD lifecycle', () => {
  it('FIN-0051 the order COD status is always derived from the COD record', () => {
    expect(legacyOrderCodStatus('pending')).toBe('pending');
    expect(legacyOrderCodStatus('available')).toBe('collected');
    expect(legacyOrderCodStatus('paid_out')).toBe('remitted');
    expect(legacyOrderCodStatus('settled')).toBe('settled');
    expect(legacyOrderCodStatus('returned')).toBeNull();
    expect(legacyOrderCodStatus('invalidated')).toBeNull();
    expect(legacyOrderCodStatus(null)).toBeNull();
  });

  it('FIN-0054 invalidated and returned COD never count in totals; every status has a label', () => {
    expect(COD_ACTIVE_STATUSES).not.toContain('invalidated');
    expect(COD_ACTIVE_STATUSES).not.toContain('returned');
    expect(collectionStatusLabel('invalidated')).toBe('Invalidated (delivery reverted)');
    expect(payoutStatusLabel('paid_out')).toBe('Paid out before settlements');
    expect(payoutStatusLabel('settled')).toBe('Settled');
    expect(portalCodStatusFromRecord('invalidated')).toBe('invalidated');
    expect(portalCodStatusFromRecord('settled')).toBe('settled');
    const counts = toCodStatusCounts([{ status: 'invalidated', _count: { _all: 2 } }, { status: 'pending', _count: { _all: 1 } }] as never);
    expect(counts).toMatchObject({ all: 3, invalidated: 2, pending: 1, settled: 0 });
  });

  it('FIN-0049 a manual COD correction always carries a reason', () => {
    const errs = (body: object) =>
      validateSync(plainToInstance(CreateCodAdjustmentDto, body) as object, { whitelist: true, forbidNonWhitelisted: true })
        .map((e) => e.property);
    expect(errs({ amount: -2 })).toEqual(['reason']);
    expect(errs({ amount: -2, reason: '   ' })).toEqual(['reason']);
    expect(errs({ amount: -2, reason: 'carrier short' })).toEqual([]);
  });
});

describe('FIN-0222 partially delivered marker', () => {
  it('FIN-0222 only a delivered order with a completed return is partially delivered', () => {
    expect(isPartiallyDelivered({ status: 'delivered', omsReturns: [{ status: 'completed' }] })).toBe(true);
    expect(isPartiallyDelivered({ status: 'delivered', omsReturns: [{ status: 'requested' }] })).toBe(false);
    expect(isPartiallyDelivered({ status: 'returned', omsReturns: [{ status: 'completed' }] })).toBe(false);
    expect(isPartiallyDelivered({ status: 'delivered' })).toBe(false);
  });
});

describe('FIN-0050 partial or full return', () => {
  it('FIN-0050 the order is fully returned only when every ordered unit came back', () => {
    const order = [{ productId: 'a', requestedQuantity: 2 }, { productId: 'b', requestedQuantity: 1 }];
    expect(returnCoversWholeOrder(order, [{ productId: 'a', quantity: 1 }])).toBe(false);
    expect(returnCoversWholeOrder(order, [{ productId: 'a', quantity: 2 }])).toBe(false);
    expect(returnCoversWholeOrder(order, [{ productId: 'a', quantity: 1 }, { productId: 'a', quantity: 1 }, { productId: 'b', quantity: 1 }])).toBe(true);
  });
});
