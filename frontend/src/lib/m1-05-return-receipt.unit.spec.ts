import { describe, expect, it } from 'vitest';

import {
  arrangeReturnCodBlock,
  buildReceiptPayload,
  canArrangeReturn,
  initialReceiptRows,
  receiptFormError,
  receiptRemainder,
  receiptRowError,
  type ReceiptRow,
} from './m1-05-return-receipt';

/** M1-05 (D-129, D-134): the "Confirm return receipt" form and the one-click "Arrange return". */
describe('M1-05 return receipt form', () => {
  const lines = [
    { id: 'l1', quantity: '2', product: { sku: 'SKU-1', name: 'Cup', uom: 'piece' } },
    { id: 'l2', quantity: '1.5', product: { sku: 'SKU-2', name: 'Rice', uom: 'kg' } },
  ];

  // D-146 (owner 2026-12-18) replaces the quarantine default of D-134: the remainder is broken and is
  // not added to stock at all.
  it('M1-05 starts with every unit good and broken (not to stock) for any remainder', () => {
    const rows = initialReceiptRows(lines);
    expect(rows).toEqual([
      { lineId: 'l1', sku: 'SKU-1', name: 'Cup', uom: 'piece', expected: 2, good: '2', disposition: 'broken' },
      { lineId: 'l2', sku: 'SKU-2', name: 'Rice', uom: 'kg', expected: 1.5, good: '1.5', disposition: 'broken' },
    ]);
    expect(rows.map(receiptRemainder)).toEqual([0, 0]);
  });

  it('M1-05 the remainder is expected minus good, shown per line', () => {
    const [row] = initialReceiptRows(lines);
    expect(receiptRemainder({ ...row, good: '1' })).toBe(1);
    expect(receiptRemainder({ ...row, good: '0' })).toBe(2);
  });

  it('M1-05 accepts any good quantity from 0 to expected', () => {
    const [row] = initialReceiptRows(lines);
    for (const good of ['0', '1', '2']) expect(receiptRowError({ ...row, good })).toBeNull();
  });

  it('M1-05 refuses above expected, negative, empty and decimals for whole-unit products', () => {
    const [row, kg] = initialReceiptRows(lines);
    expect(receiptRowError({ ...row, good: '3' })).toMatch(/at most 2/i);
    expect(receiptRowError({ ...row, good: '-1' })).toMatch(/0 or more/i);
    expect(receiptRowError({ ...row, good: '' })).toMatch(/0 or more/i);
    expect(receiptRowError({ ...row, good: '1.5' })).toMatch(/whole number/i);
    expect(receiptRowError({ ...kg, good: '0.5' })).toBeNull();
  });

  it('M1-05 the payload sends the disposition only for lines with a remainder', () => {
    const rows: ReceiptRow[] = initialReceiptRows(lines);
    rows[0] = { ...rows[0], good: '1' };
    rows[1] = { ...rows[1], good: '1.5', disposition: 'scrap' };
    expect(buildReceiptPayload(rows)).toEqual({
      lines: [
        { lineId: 'l1', goodQuantity: 1, remainderDisposition: 'broken' },
        { lineId: 'l2', goodQuantity: 1.5 },
      ],
    });
  });

  it('D-146 broken units typed when the return was created are prefilled as not good', () => {
    const rows = initialReceiptRows([
      { ...lines[0], quantity: '5', damagedQuantity: '1', damagedDisposition: 'broken' },
      { ...lines[1], damagedQuantity: '1', damagedDisposition: 'quarantine' },
    ]);
    expect(rows[0].good).toBe('4');
    expect(receiptRemainder(rows[0])).toBe(1);
    // Only the broken marker counts; other stored values are ignored.
    expect(rows[1].good).toBe('1.5');
  });

  it('D-146 one unit, broken: 0 good, the payload sends broken', () => {
    const rows = initialReceiptRows([{ id: 'l9', quantity: '1', product: { sku: 'S9', name: 'Mug', uom: 'piece' } }]).map(
      (r) => ({ ...r, good: '0' }),
    );
    expect(receiptFormError(rows)).toBeNull();
    expect(buildReceiptPayload(rows)).toEqual({ lines: [{ lineId: 'l9', goodQuantity: 0, remainderDisposition: 'broken' }] });
  });

  it('M1-05 zero good with scrap', () => {
    const rows = initialReceiptRows([lines[0]]).map((r) => ({ ...r, good: '0', disposition: 'scrap' as const }));
    expect(buildReceiptPayload(rows)).toEqual({ lines: [{ lineId: 'l1', goodQuantity: 0, remainderDisposition: 'scrap' }] });
  });

  it('M1-05 the form cannot be sent with an invalid line or without lines', () => {
    const rows = initialReceiptRows(lines);
    expect(receiptFormError(rows)).toBeNull();
    expect(receiptFormError([{ ...rows[0], good: '5' }, rows[1]])).toMatch(/SKU-1/);
    expect(receiptFormError([])).toMatch(/no lines/i);
  });

  it('M1-05 one-click "Arrange return" is offered on Delivered orders only (Out for delivery keeps "Return pending receipt")', () => {
    expect(canArrangeReturn('delivered')).toBe(true);
    for (const s of ['out_for_delivery', 'return_pending_receipt', 'returned', 'cancelled', 'ready_to_ship', undefined]) {
      expect(canArrangeReturn(s)).toBe(false);
    }
  });

  it('M1-05 D-010: no "Arrange return" when the COD is settled or paid out (the receipt would be refused and the order stuck)', () => {
    expect(canArrangeReturn('delivered', 'settled')).toBe(false);
    expect(canArrangeReturn('delivered', 'remitted')).toBe(false);
    for (const c of ['pending', 'collected', null, undefined] as const) {
      expect(canArrangeReturn('delivered', c)).toBe(true);
    }
    expect(arrangeReturnCodBlock('settled')).toMatch(/settled/i);
    expect(arrangeReturnCodBlock('remitted')).toMatch(/paid out/i);
    expect(arrangeReturnCodBlock('collected')).toBeNull();
    expect(arrangeReturnCodBlock(null)).toBeNull();
  });
});
