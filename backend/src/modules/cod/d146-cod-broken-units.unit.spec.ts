import { BadRequestException } from '@nestjs/common';
import { CodRecordStatus, Prisma } from '@prisma/client';

import {
  brokenUnitsDeduction,
  canEditCodAmount,
  codRecordAmountBlock,
  resolveNewCodAmount,
} from './cod-set-amount.rule';
import { planReturnReceipt, storedBrokenReceipt, isStockedRemainder } from '../shipping/return-receipt-plan';

/**
 * D-146 (owner 2026-12-18): staff change a COD down to 0, or take broken units off it at their
 * order-line price; returned broken units are recorded but never put back into stock.
 */
describe('D-146 COD change and broken units', () => {
  const d = (v: number | string) => new Prisma.Decimal(v);

  it('D146-1 owner, admins, warehouse staff and finance only', () => {
    for (const r of ['super_admin', 'wh_manager', 'wh_operator', 'finance']) expect(canEditCodAmount(r)).toBe(true);
    for (const r of ['client_admin', 'client_staff', 'viewer', 'inventory_controller', '', null, undefined]) {
      expect(canEditCodAmount(r as string)).toBe(false);
    }
  });

  it('D146-2 a new COD of 0 is accepted; negative or unchanged is refused', () => {
    expect(resolveNewCodAmount({ current: d(50), typed: 0 }).toString()).toBe('0');
    expect(resolveNewCodAmount({ current: d(50), typed: 70 }).toString()).toBe('70');
    expect(() => resolveNewCodAmount({ current: d(50), typed: -1 })).toThrow(BadRequestException);
    expect(() => resolveNewCodAmount({ current: d(50), typed: 50 })).toThrow(/same/);
    expect(() => resolveNewCodAmount({ current: d(50) })).toThrow(/Enter the new COD/);
  });

  it('D146-3 2 of 5 broken at 10 each takes 20 off; everything broken ends at 0, never below', () => {
    const lines = [{ productId: 'p1', requestedQuantity: 5, unitPrice: 10 }];
    const off = brokenUnitsDeduction(lines, [{ productId: 'p1', quantity: 2 }]);
    expect(off.toString()).toBe('20');
    expect(resolveNewCodAmount({ current: d(50), brokenDeduction: off }).toString()).toBe('30');
    const all = brokenUnitsDeduction(lines, [{ productId: 'p1', quantity: 5 }]);
    expect(resolveNewCodAmount({ current: d(30), brokenDeduction: all }).toString()).toBe('0');
  });

  it('D146-4 broken units: refuses unknown products, more than ordered, no price, duplicates, nothing', () => {
    const lines = [
      { productId: 'p1', requestedQuantity: 2, unitPrice: 10 },
      { productId: 'p1', requestedQuantity: 1, unitPrice: 10 },
      { productId: 'p2', requestedQuantity: 1, unitPrice: null },
    ];
    expect(brokenUnitsDeduction(lines, [{ productId: 'p1', quantity: 3 }]).toString()).toBe('30');
    expect(() => brokenUnitsDeduction(lines, [{ productId: 'p1', quantity: 4 }])).toThrow(/more than the ordered/);
    expect(() => brokenUnitsDeduction(lines, [{ productId: 'px', quantity: 1 }])).toThrow(/not part of this order/);
    expect(() => brokenUnitsDeduction(lines, [{ productId: 'p2', quantity: 1 }])).toThrow(/no price/);
    expect(() =>
      brokenUnitsDeduction(lines, [
        { productId: 'p1', quantity: 1 },
        { productId: 'p1', quantity: 1 },
      ]),
    ).toThrow(/more than once/);
    expect(() => brokenUnitsDeduction(lines, [{ productId: 'p1', quantity: 0 }])).toThrow(/how many units/);
  });

  it('D146-5 a COD paid in a settlement or closed cannot change; Pending and Available can', () => {
    expect(codRecordAmountBlock(CodRecordStatus.settled)).toMatch(/settlement/);
    expect(codRecordAmountBlock(CodRecordStatus.paid_out)).toMatch(/settlement/);
    expect(codRecordAmountBlock(CodRecordStatus.returned)).toMatch(/closed/);
    expect(codRecordAmountBlock(CodRecordStatus.invalidated)).toMatch(/closed/);
    expect(codRecordAmountBlock(CodRecordStatus.pending)).toBeNull();
    expect(codRecordAmountBlock(CodRecordStatus.available)).toBeNull();
  });

  it('D146-6 broken is a receipt choice that puts nothing into a bin', () => {
    const plan = planReturnReceipt(
      [{ id: 'l1', productId: 'p1', lotId: null, quantity: 1, uom: 'piece' }],
      [{ lineId: 'l1', goodQuantity: 0, remainderDisposition: 'broken' }],
    );
    expect(plan[0].good.toString()).toBe('0');
    expect(plan[0].remainder.toString()).toBe('1');
    expect(plan[0].remainderDisposition).toBe('broken');
    expect(isStockedRemainder('broken')).toBe(false);
    expect(isStockedRemainder('quarantine')).toBe(true);
    expect(isStockedRemainder('scrap')).toBe(true);
  });

  it('D146-7 broken units typed at creation become the receipt; none = full receipt', () => {
    expect(storedBrokenReceipt([{ id: 'l1', quantity: d(5) }])).toBeNull();
    expect(
      storedBrokenReceipt([
        { id: 'l1', quantity: d(5), damagedQuantity: d(1), damagedDisposition: 'broken' },
        { id: 'l2', quantity: d(2) },
        // A completed line's quarantine value is not a broken marker.
        { id: 'l3', quantity: d(2), damagedQuantity: d(2), damagedDisposition: 'quarantine' },
      ]),
    ).toEqual([
      { lineId: 'l1', goodQuantity: 4, remainderDisposition: 'broken' },
      { lineId: 'l2', goodQuantity: 2 },
      { lineId: 'l3', goodQuantity: 2 },
    ]);
    // Never more broken than returned.
    expect(storedBrokenReceipt([{ id: 'l1', quantity: d(1), damagedQuantity: d(3), damagedDisposition: 'broken' }])).toEqual([
      { lineId: 'l1', goodQuantity: 0, remainderDisposition: 'broken' },
    ]);
  });
});
