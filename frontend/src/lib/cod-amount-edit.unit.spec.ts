import { describe, expect, it } from 'vitest';

import {
  codEditLinesFromOrder,
  codEditPayload,
  codEditProblem,
  emptyCodEditDraft,
  nextCodAmount,
  type CodEditDraft,
  type CodEditLine,
} from './cod-amount-edit';
import { canEditCodAmount } from './finance-access';

/** D-146 (owner 2026-12-18): staff change the COD down to 0, or take broken units off it. */
describe('D-146 COD change', () => {
  const lines: CodEditLine[] = [
    { productId: 'p1', label: 'SKU-1', quantity: 5, unitPrice: 10 },
    { productId: 'p2', label: 'SKU-2', quantity: 1, unitPrice: null },
  ];
  const draft = (patch: Partial<CodEditDraft>): CodEditDraft => ({ ...emptyCodEditDraft(), reason: 'buyer refunded', ...patch });

  it('accepts a new COD of 0 with a reason', () => {
    const d = draft({ amount: '0' });
    expect(nextCodAmount(50, lines, d)).toBe(0);
    expect(codEditProblem(50, lines, d)).toBeNull();
    expect(codEditPayload(lines, d)).toEqual({ amount: 0, reason: 'buyer refunded' });
  });

  it('refuses a negative COD, an unchanged COD and a missing reason', () => {
    expect(codEditProblem(50, lines, draft({ amount: '-1' }))).toMatch(/below 0/);
    expect(codEditProblem(50, lines, draft({ amount: '50' }))).toMatch(/same/);
    expect(codEditProblem(50, lines, draft({ amount: '20', reason: ' ' }))).toMatch(/reason/i);
    expect(codEditProblem(50, lines, draft({ amount: '' }))).toMatch(/Enter the new COD/);
  });

  it('2 of 5 broken at 10 each: 50 becomes 30', () => {
    const d = draft({ mode: 'broken', broken: { p1: '2' } });
    expect(nextCodAmount(50, lines, d)).toBe(30);
    expect(codEditProblem(50, lines, d)).toBeNull();
    expect(codEditPayload(lines, d)).toEqual({ brokenUnits: [{ productId: 'p1', quantity: 2 }], reason: 'buyer refunded' });
  });

  it('everything broken: the COD becomes 0, never below', () => {
    expect(nextCodAmount(50, lines, draft({ mode: 'broken', broken: { p1: '5' } }))).toBe(0);
    expect(nextCodAmount(30, lines, draft({ mode: 'broken', broken: { p1: '5' } }))).toBe(0);
  });

  it('refuses more broken than ordered, decimals, a product without price and nothing entered', () => {
    expect(codEditProblem(50, lines, draft({ mode: 'broken', broken: { p1: '6' } }))).toMatch(/at most 5/);
    expect(codEditProblem(50, lines, draft({ mode: 'broken', broken: { p1: '1.5' } }))).toMatch(/whole number/);
    expect(codEditProblem(50, lines, draft({ mode: 'broken', broken: { p2: '1' } }))).toMatch(/no price/);
    expect(codEditProblem(50, lines, draft({ mode: 'broken', broken: {} }))).toMatch(/how many units/);
  });

  it('builds one row per product from the order lines', () => {
    const rows = codEditLinesFromOrder({
      lines: [
        { productId: 'p1', requestedQuantity: '2', unitPrice: '10', product: { sku: 'S1', name: 'Cup' } },
        { productId: 'p1', requestedQuantity: '1', unitPrice: '10', product: { sku: 'S1', name: 'Cup' } },
        { productId: 'p2', requestedQuantity: '1', unitPrice: null, product: { sku: 'S2', name: 'Mug' } },
      ],
    });
    expect(rows).toEqual([
      { productId: 'p1', label: 'S1 — Cup', quantity: 3, unitPrice: 10 },
      { productId: 'p2', label: 'S2 — Mug', quantity: 1, unitPrice: null },
    ]);
  });

  it('only owner, admins, warehouse staff and finance; COD orders not closed or paid', () => {
    const order = { status: 'delivered', paymentMethod: 'COD' };
    for (const role of ['super_admin', 'wh_manager', 'wh_operator', 'finance']) {
      expect(canEditCodAmount(role, order, { status: 'available' })).toBe(true);
    }
    for (const role of ['client_admin', 'client_staff', 'viewer', 'inventory_controller', null]) {
      expect(canEditCodAmount(role, order, null)).toBe(false);
    }
    expect(canEditCodAmount('wh_manager', { status: 'shipped', paymentMethod: 'COD' }, null)).toBe(true);
    expect(canEditCodAmount('wh_manager', { ...order, paymentMethod: 'PREPAID' }, null)).toBe(false);
    expect(canEditCodAmount('wh_manager', { ...order, status: 'returned' }, null)).toBe(false);
    expect(canEditCodAmount('wh_manager', order, { status: 'paid_out' })).toBe(false);
    expect(canEditCodAmount('wh_manager', order, { status: 'settled' })).toBe(false);
  });
});
