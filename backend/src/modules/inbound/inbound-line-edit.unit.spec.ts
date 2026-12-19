/**
 * P-008 (client 2026-12-19): staff change the products and quantities of an inbound order the client
 * sent (fewer arrived, or an item did not come). Before this fix "Save plan" kept only the plan, so the
 * order lines (what receiving counts) never changed. Built from the real order INB-2026-00152.
 */
import { BadRequestException } from '@nestjs/common';

import {
  INBOUND_LINES_LOCKED_MESSAGE,
  inboundLinesEditable,
  inboundPlanLinesMismatch,
  planInboundLineEdit,
} from './inbound-line-edit';

// INB-2026-00152 as the client sent it: five products, the second one 50 units.
const SENT = [
  { id: 'l1', productId: 'pkvxr9', expectedQuantity: 20, lineNumber: 1 },
  { id: 'l2', productId: '44qy2c', expectedQuantity: 50, lineNumber: 2 },
  { id: 'l3', productId: 'vwda9q', expectedQuantity: 20, lineNumber: 3 },
  { id: 'l4', productId: 'ynpsf6', expectedQuantity: 20, lineNumber: 4 },
  { id: 'l5', productId: 'bhlm2u', expectedQuantity: 20, lineNumber: 5 },
];
const keep = (...skip: string[]) =>
  SENT.filter((l) => !skip.includes(l.productId)).map(({ productId, expectedQuantity }) => ({ productId, expectedQuantity }));

describe('P-008 planInboundLineEdit: the order lines follow what staff saved', () => {
  it('removing the item that has not arrived deletes only its line', () => {
    const r = planInboundLineEdit(SENT, keep('44qy2c'));
    expect(r.deletes).toEqual(['l2']);
    expect(r.updates).toEqual([]);
    expect(r.creates).toEqual([]);
    expect(r.changed).toBe(true);
  });

  it('fewer arrived: a lower quantity updates that line only', () => {
    const next = keep().map((l) => (l.productId === 'pkvxr9' ? { ...l, expectedQuantity: 15 } : l));
    const r = planInboundLineEdit(SENT, next);
    expect(r.updates).toEqual([{ id: 'l1', expectedQuantity: 15 }]);
    expect(r.deletes).toEqual([]);
    expect(r.creates).toEqual([]);
  });

  it('a new product gets the next line number after the highest one', () => {
    const r = planInboundLineEdit(SENT, [...keep('44qy2c'), { productId: 'new1', expectedQuantity: 7 }]);
    expect(r.creates).toEqual([{ productId: 'new1', expectedQuantity: 7, lineNumber: 6 }]);
    expect(r.deletes).toEqual(['l2']);
  });

  it('saving the same lines changes nothing', () => {
    expect(planInboundLineEdit(SENT, keep())).toEqual({ updates: [], deletes: [], creates: [], changed: false });
  });

  it('refuses no lines, a product twice, and a quantity of 0', () => {
    expect(() => planInboundLineEdit(SENT, [])).toThrow(BadRequestException);
    expect(() => planInboundLineEdit(SENT, [...keep(), { productId: 'pkvxr9', expectedQuantity: 1 }])).toThrow(
      /only appear once/,
    );
    expect(() => planInboundLineEdit(SENT, [{ productId: 'pkvxr9', expectedQuantity: 0 }])).toThrow(BadRequestException);
  });
});

describe('P-008 products and quantities change only before approval', () => {
  it('draft and awaiting approval are editable; approved or later is locked', () => {
    expect(inboundLinesEditable('draft')).toBe(true);
    expect(inboundLinesEditable('pending_approval')).toBe(true);
    for (const s of ['confirmed', 'in_progress', 'partially_received', 'completed', 'cancelled']) {
      expect(inboundLinesEditable(s)).toBe(false);
    }
    expect(INBOUND_LINES_LOCKED_MESSAGE).toMatch(/before the order is approved/);
  });
});

describe('P-008 approve refuses a plan that does not match the order lines', () => {
  const plan = (lines: Array<{ productId: string; expectedQty: number }>) => ({ lines });

  it('INB-2026-00152 today: the plan lacks the 50-unit line, so approving would receive 50 that never came', () => {
    const msg = inboundPlanLinesMismatch(
      SENT,
      plan(keep('44qy2c').map((l) => ({ productId: l.productId, expectedQty: l.expectedQuantity }))),
    );
    expect(msg).not.toBeNull();
    expect(msg).toMatch(/Edit plan/);
  });

  it('a different quantity or an extra plan line is a mismatch too; equal lines are fine', () => {
    const same = SENT.map((l) => ({ productId: l.productId, expectedQty: l.expectedQuantity }));
    expect(inboundPlanLinesMismatch(SENT, plan(same))).toBeNull();
    expect(
      inboundPlanLinesMismatch(SENT, plan(same.map((l) => (l.productId === 'vwda9q' ? { ...l, expectedQty: 19 } : l)))),
    ).not.toBeNull();
    expect(inboundPlanLinesMismatch(SENT, plan([...same, { productId: 'other', expectedQty: 1 }]))).not.toBeNull();
  });
});
