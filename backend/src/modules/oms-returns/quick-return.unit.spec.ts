import { OmsOrderStatus, OmsReturnStatus, Prisma } from '@prisma/client';

import {
  OPENS_RETURN_PENDING,
  orderCodeWhere,
  pickByCandidate,
  planQuickReturnLines,
  quickReturnLedgerKey,
  returnCodeWhere,
  samePlan,
  scanCodeCandidates,
} from './quick-return';

const D = (v: number | string) => new Prisma.Decimal(v);

describe('D-144 quick return (QR scan) rules', () => {
  describe('scanCodeCandidates', () => {
    it('QR1 trims and ignores empty codes', () => {
      expect(scanCodeCandidates('  OMS-2026-00001 ')).toEqual(['OMS-2026-00001']);
      expect(scanCodeCandidates('   ')).toEqual([]);
      expect(scanCodeCandidates(undefined)).toEqual([]);
    });

    it('QR2 a waybill URL gives its last segment first, then the full text', () => {
      expect(scanCodeCandidates('https://emdadsy.com/track/OMS-2026-00042')).toEqual([
        'OMS-2026-00042',
        'https://emdadsy.com/track/OMS-2026-00042',
      ]);
    });
  });

  describe('lookups', () => {
    it('QR3 one query covers every candidate (return number, case-insensitive; uuid by id)', () => {
      const id = '0eaf7c86-caef-4266-8d3d-22bf186505b6';
      expect(returnCodeWhere(['OR-2026-1', id])).toEqual({
        OR: [{ returnNumber: { equals: 'OR-2026-1', mode: 'insensitive' } }, { id }],
      });
      const w = orderCodeWhere(['OMS-1']);
      expect(w.OR).toHaveLength(3);
    });

    it('QR4 the row matching the first candidate wins', () => {
      const rows = [
        { id: 'a', orderNumber: 'X' },
        { id: 'b', orderNumber: 'OMS-1' },
      ];
      expect(pickByCandidate(rows, ['oms-1', 'x'], (r) => [r.orderNumber])?.id).toBe('b');
      expect(pickByCandidate([], ['x'], () => [])).toBeNull();
    });
  });

  describe('planQuickReturnLines', () => {
    const lines = [
      { productId: 'p1', requestedQuantity: D(2), unitPrice: D(10) },
      { productId: 'p2', requestedQuantity: D(1), unitPrice: null },
    ];

    it('QR5 no earlier return: the whole order comes back, valued at unit price x qty', () => {
      const plan = planQuickReturnLines(lines, []);
      expect(plan.map((l) => [l.productId, l.quantity.toString(), l.lineTotal?.toString() ?? null])).toEqual([
        ['p1', '2', '20'],
        ['p2', '1', null],
      ]);
    });

    it('QR6 units on open or completed returns are not returned twice; cancelled/rejected do not count', () => {
      const plan = planQuickReturnLines(lines, [
        { productId: 'p1', quantity: D(1), status: OmsReturnStatus.completed },
        { productId: 'p2', quantity: D(1), status: OmsReturnStatus.cancelled },
        { productId: 'p2', quantity: D(1), status: OmsReturnStatus.rejected },
      ]);
      expect(plan.map((l) => [l.productId, l.quantity.toString()])).toEqual([
        ['p1', '1'],
        ['p2', '1'],
      ]);
    });

    it('QR7 everything already back: nothing to return', () => {
      expect(
        planQuickReturnLines(lines, [
          { productId: 'p1', quantity: D(2), status: OmsReturnStatus.completed },
          { productId: 'p2', quantity: D(1), status: OmsReturnStatus.requested },
        ]),
      ).toEqual([]);
    });

    it('QR8 two order lines of the same product share what was already returned', () => {
      const dup = [
        { productId: 'p1', requestedQuantity: D(1), unitPrice: D(5) },
        { productId: 'p1', requestedQuantity: D(2), unitPrice: D(5) },
      ];
      const plan = planQuickReturnLines(dup, [{ productId: 'p1', quantity: D(2), status: OmsReturnStatus.completed }]);
      expect(plan.map((l) => l.quantity.toString())).toEqual(['1']);
    });
  });

  it('QR9 samePlan detects a change made by another scan meanwhile', () => {
    const a = [{ productId: 'p1', quantity: D(2) }];
    expect(samePlan(a, [{ productId: 'p1', quantity: D('2.0') }])).toBe(true);
    expect(samePlan(a, [{ productId: 'p1', quantity: D(1) }])).toBe(false);
    expect(samePlan(a, [])).toBe(false);
  });

  it('QR10 the order opens "Return pending receipt" from the same statuses as create()', () => {
    expect(OPENS_RETURN_PENDING.has(OmsOrderStatus.out_for_delivery)).toBe(true);
    expect(OPENS_RETURN_PENDING.has(OmsOrderStatus.delivered)).toBe(true);
    expect(OPENS_RETURN_PENDING.has(OmsOrderStatus.return_pending_receipt)).toBe(false);
  });

  it('QR11 ledger key matches the order page receipt, so a rollback finds the stock', () => {
    expect(quickReturnLedgerKey('r1', 'p1', 0)).toBe('return:warehouse_confirm:r1:line:p1:0:post');
  });
});
