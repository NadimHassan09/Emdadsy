import 'reflect-metadata';

import { BadRequestException } from '@nestjs/common';
import { MovementType, Prisma, ReturnItemDisposition, StockStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { hideInternalReceiptFields } from '../client-portal/oms-returns/client-oms-returns.service';
import { ConfirmReturnReceiptDto } from '../oms/dto/confirm-return-receipt.dto';
import {
  movementTypeForDisposition,
  stockStatusForDisposition,
} from '../returns/return-disposition.policy';
import {
  REMAINDER_DISPOSITION,
  planReturnReceipt,
  type ReturnLineFacts,
} from './return-receipt-plan';

/**
 * M1-05 (D-129, D-134): the rules of "Confirm return receipt" with a good quantity per line.
 * Staff enter the good quantity (0 to expected); the remainder must get quarantine or scrap.
 */
describe('M1-05 partial return receipt (D-129, D-134)', () => {
  const lines: ReturnLineFacts[] = [
    { id: 'line-a', productId: 'prod-a', lotId: null, quantity: new Prisma.Decimal(2), uom: 'piece' },
    { id: 'line-b', productId: 'prod-b', lotId: 'lot-b', quantity: new Prisma.Decimal(3), uom: 'kg' },
  ];

  const message = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return (e as BadRequestException).message;
    }
    throw new Error('expected a refusal');
  };

  describe('planReturnReceipt', () => {
    it('M1-05 no lines given keeps today\'s full receipt: every unit is good, no remainder', () => {
      const plan = planReturnReceipt(lines, undefined);
      expect(plan.map((p) => [p.lineId, p.good.toString(), p.remainder.toString(), p.remainderDisposition])).toEqual([
        ['line-a', '2', '0', null],
        ['line-b', '3', '0', null],
      ]);
      expect(planReturnReceipt(lines, []).every((p) => p.remainder.isZero())).toBe(true);
    });

    it('M1-05 partial: good 1 of 2 with the remainder to quarantine', () => {
      const plan = planReturnReceipt(lines, [
        { lineId: 'line-a', goodQuantity: 1, remainderDisposition: 'quarantine' },
        { lineId: 'line-b', goodQuantity: 3 },
      ]);
      expect(plan[0]).toMatchObject({ lineId: 'line-a', productId: 'prod-a', remainderDisposition: 'quarantine' });
      expect(plan[0].good.toString()).toBe('1');
      expect(plan[0].remainder.toString()).toBe('1');
      expect(plan[0].expected.toString()).toBe('2');
      // A line with nothing left over carries no disposition.
      expect(plan[1].remainderDisposition).toBeNull();
      expect(plan[1].remainder.isZero()).toBe(true);
      expect(plan[1].lotId).toBe('lot-b');
    });

    it('M1-05 zero good is accepted with a remainder disposition (everything damaged)', () => {
      const plan = planReturnReceipt(lines, [
        { lineId: 'line-a', goodQuantity: 0, remainderDisposition: 'scrap' },
        { lineId: 'line-b', goodQuantity: 0, remainderDisposition: 'quarantine' },
      ]);
      expect(plan.map((p) => [p.good.toString(), p.remainder.toString(), p.remainderDisposition])).toEqual([
        ['0', '2', 'scrap'],
        ['0', '3', 'quarantine'],
      ]);
    });

    it('M1-05 refuses a remainder without a disposition', () => {
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 0 },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/quarantine or scrap/i);
    });

    it('M1-05 refuses an unknown disposition for the remainder', () => {
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 1, remainderDisposition: 'restock' as never },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/quarantine or scrap/i);
    });

    it('M1-05 refuses good above the expected quantity', () => {
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 3 },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/cannot exceed the expected quantity \(2\)/i);
    });

    it('M1-05 refuses a negative or non-numeric good quantity', () => {
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: -1, remainderDisposition: 'quarantine' },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/0 or more/i);
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: Number.NaN, remainderDisposition: 'quarantine' },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/0 or more/i);
    });

    it('M1-05 refuses a decimal good quantity for a product counted in whole units', () => {
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 1.5, remainderDisposition: 'quarantine' },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/whole number/i);
      // Weighed products may be decimal.
      const plan = planReturnReceipt(lines, [
        { lineId: 'line-a', goodQuantity: 2 },
        { lineId: 'line-b', goodQuantity: 2.5, remainderDisposition: 'quarantine' },
      ]);
      expect(plan[1].remainder.toString()).toBe('0.5');
    });

    it('M1-05 every line must be answered exactly once (good + remainder = expected for all lines)', () => {
      expect(message(() => planReturnReceipt(lines, [{ lineId: 'line-a', goodQuantity: 2 }]))).toMatch(
        /every line/i,
      );
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 2 },
            { lineId: 'line-a', goodQuantity: 2 },
            { lineId: 'line-b', goodQuantity: 3 },
          ]),
        ),
      ).toMatch(/more than once/i);
      expect(
        message(() =>
          planReturnReceipt(lines, [
            { lineId: 'line-a', goodQuantity: 2 },
            { lineId: 'line-b', goodQuantity: 3 },
            { lineId: 'line-x', goodQuantity: 1 },
          ]),
        ),
      ).toMatch(/not a line of this return/i);
    });

    it('M1-05 good + remainder always equals expected', () => {
      const plan = planReturnReceipt(lines, [
        { lineId: 'line-a', goodQuantity: 1, remainderDisposition: 'scrap' },
        { lineId: 'line-b', goodQuantity: 1.25, remainderDisposition: 'quarantine' },
      ]);
      for (const p of plan) expect(p.good.add(p.remainder).equals(p.expected)).toBe(true);
    });
  });

  describe('the remainder is posted through the existing damaged dispositions', () => {
    it('M1-05 quarantine uses the damaged disposition (qc_quarantine move, quarantined stock)', () => {
      expect(REMAINDER_DISPOSITION.quarantine).toBe(ReturnItemDisposition.damaged);
      expect(movementTypeForDisposition(REMAINDER_DISPOSITION.quarantine)).toBe(MovementType.qc_quarantine);
      expect(stockStatusForDisposition(REMAINDER_DISPOSITION.quarantine)).toBe(StockStatus.quarantined);
    });

    it('M1-05 scrap uses the scrap disposition (scrap move, quarantined stock in a scrap bin)', () => {
      expect(REMAINDER_DISPOSITION.scrap).toBe(ReturnItemDisposition.scrap);
      expect(movementTypeForDisposition(REMAINDER_DISPOSITION.scrap)).toBe(MovementType.scrap);
      expect(stockStatusForDisposition(REMAINDER_DISPOSITION.scrap)).toBe(StockStatus.quarantined);
    });

    it('M1-05 the shared movement mapping keeps the warehouse-returns behaviour', () => {
      expect(movementTypeForDisposition(ReturnItemDisposition.restock)).toBe(MovementType.return_receive);
      expect(movementTypeForDisposition(ReturnItemDisposition.quarantine)).toBe(MovementType.qc_quarantine);
      expect(movementTypeForDisposition(ReturnItemDisposition.discard)).toBe(MovementType.scrap);
    });
  });

  describe('ConfirmReturnReceiptDto', () => {
    const errors = (body: unknown) =>
      validateSync(plainToInstance(ConfirmReturnReceiptDto, body as object), {
        whitelist: true,
        forbidNonWhitelisted: true,
        forbidUnknownValues: true,
      });

    it('M1-05 an empty body is valid (today\'s one-click full receipt, bulk and batch pages)', () => {
      expect(errors({})).toHaveLength(0);
    });

    it('M1-05 accepts a good quantity of 0 with a remainder disposition', () => {
      expect(
        errors({
          lines: [{ lineId: '11111111-1111-4111-8111-111111111111', goodQuantity: 0, remainderDisposition: 'scrap' }],
        }),
      ).toHaveLength(0);
    });

    it('M1-05 refuses a negative quantity, an unknown disposition and unknown fields', () => {
      expect(
        errors({ lines: [{ lineId: '11111111-1111-4111-8111-111111111111', goodQuantity: -1 }] }).length,
      ).toBeGreaterThan(0);
      expect(
        errors({
          lines: [{ lineId: '11111111-1111-4111-8111-111111111111', goodQuantity: 1, remainderDisposition: 'restock' }],
        }).length,
      ).toBeGreaterThan(0);
      expect(
        errors({
          lines: [{ lineId: '11111111-1111-4111-8111-111111111111', goodQuantity: 1, locationId: 'x' }],
        }).length,
      ).toBeGreaterThan(0);
      expect(errors({ lines: [{ goodQuantity: 1 }] }).length).toBeGreaterThan(0);
    });
  });

  describe('client view', () => {
    it('M1-05 the client gets good and damaged quantities, never the disposition (detail and list)', () => {
      const ret = { id: 'r1', lines: [{ id: 'l1', quantity: '2', goodQuantity: '1', damagedQuantity: '1', damagedDisposition: 'scrap' }] };
      const one = hideInternalReceiptFields(ret);
      expect(one.lines[0]).toEqual({ id: 'l1', quantity: '2', goodQuantity: '1', damagedQuantity: '1' });
      const page = hideInternalReceiptFields({ items: [ret], total: 1 });
      expect('damagedDisposition' in page.items[0].lines[0]).toBe(false);
      expect(page.total).toBe(1);
      // The original object is not modified (the admin view keeps it).
      expect(ret.lines[0].damagedDisposition).toBe('scrap');
    });
  });
});
