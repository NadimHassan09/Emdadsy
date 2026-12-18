import { BadRequestException } from '@nestjs/common';
import { MovementType, Prisma, ReturnItemDisposition } from '@prisma/client';

import { isDiscreteProductUom } from '../../common/utils/discrete-uom-quantity';

/**
 * M1-05 (D-129, D-134): the plan of one "Confirm return receipt".
 *
 * Staff enter, per OMS return line, how many units came back good (0 to the expected quantity). The
 * rest (expected minus good) is the damaged remainder, and staff choose where it goes: quarantine or
 * scrap. It is posted through the existing damaged dispositions, so stock and the ledger always add
 * up to the expected quantity: nothing is dropped.
 *
 * The OMS return line quantities are never changed here. They are what the COD change and the
 * "order returned" decision read (FIN-0046, FIN-0050, FIN-0081), so the money is the same whatever
 * the condition of the goods.
 */

/**
 * D-146 (owner 2026-12-18): `broken` units are recorded on the return line only. They are not posted
 * to any bin and write no ledger row, so they never count in the product's stock again. The forms send
 * `broken`; quarantine and scrap stay accepted for older callers.
 */
export type ReceiptRemainderChoice = 'broken' | 'quarantine' | 'scrap';

/** Remainder choices that put the units into a bin (stock and ledger). */
export type StockedRemainderChoice = Exclude<ReceiptRemainderChoice, 'broken'>;

export const RECEIPT_REMAINDER_CHOICES: readonly ReceiptRemainderChoice[] = ['broken', 'quarantine', 'scrap'];

export function isStockedRemainder(choice: ReceiptRemainderChoice | null | undefined): choice is StockedRemainderChoice {
  return choice === 'quarantine' || choice === 'scrap';
}

/** The existing return disposition each stocked remainder choice is posted with (see return-disposition.policy). */
export const REMAINDER_DISPOSITION: Record<StockedRemainderChoice, ReturnItemDisposition> = {
  quarantine: ReturnItemDisposition.damaged,
  scrap: ReturnItemDisposition.scrap,
};

/** Ledger movements a damaged remainder is posted with (undo and rollback reverse them too). */
export const RECEIPT_REMAINDER_MOVEMENTS: readonly MovementType[] = [MovementType.qc_quarantine, MovementType.scrap];

export interface ReceiptLineInput {
  lineId: string;
  goodQuantity: number;
  remainderDisposition?: ReceiptRemainderChoice | null;
}

export interface ReturnLineFacts {
  id: string;
  productId: string;
  lotId: string | null;
  quantity: Prisma.Decimal | number | string;
  uom?: string | null;
}

export interface PlannedReceiptLine {
  lineId: string;
  productId: string;
  lotId: string | null;
  expected: Prisma.Decimal;
  good: Prisma.Decimal;
  remainder: Prisma.Decimal;
  remainderDisposition: ReceiptRemainderChoice | null;
}

const isChoice = (v: unknown): v is ReceiptRemainderChoice =>
  typeof v === 'string' && (RECEIPT_REMAINDER_CHOICES as readonly string[]).includes(v);

/**
 * Validates staff input against the return lines. No input (or an empty list) is today's full receipt:
 * every unit good. Otherwise every line must be answered exactly once.
 */
export function planReturnReceipt(
  lines: ReturnLineFacts[],
  input: ReceiptLineInput[] | null | undefined,
): PlannedReceiptLine[] {
  if (!input || input.length === 0) {
    return lines.map((l) => {
      const expected = new Prisma.Decimal(l.quantity);
      return {
        lineId: l.id,
        productId: l.productId,
        lotId: l.lotId,
        expected,
        good: expected,
        remainder: new Prisma.Decimal(0),
        remainderDisposition: null,
      };
    });
  }

  const byId = new Map(lines.map((l) => [l.id, l]));
  const seen = new Set<string>();
  for (const entry of input) {
    if (!byId.has(entry.lineId)) {
      throw new BadRequestException(`Line ${entry.lineId} is not a line of this return.`);
    }
    if (seen.has(entry.lineId)) {
      throw new BadRequestException('A return line was given more than once.');
    }
    seen.add(entry.lineId);
  }
  if (seen.size !== lines.length) {
    throw new BadRequestException('Enter the good quantity for every line of the return.');
  }

  const given = new Map(input.map((e) => [e.lineId, e]));
  return lines.map((l) => {
    const entry = given.get(l.id)!;
    const expected = new Prisma.Decimal(l.quantity);
    const raw = entry.goodQuantity;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
      throw new BadRequestException('The good quantity must be 0 or more.');
    }
    if (l.uom && isDiscreteProductUom(l.uom as never) && !Number.isInteger(raw)) {
      throw new BadRequestException(`The good quantity must be a whole number for UOM "${l.uom}".`);
    }
    const good = new Prisma.Decimal(raw);
    if (good.gt(expected)) {
      throw new BadRequestException(
        `The good quantity cannot exceed the expected quantity (${expected.toString()}).`,
      );
    }
    const remainder = expected.minus(good);
    let remainderDisposition: ReceiptRemainderChoice | null = null;
    if (remainder.gt(0)) {
      if (!isChoice(entry.remainderDisposition)) {
        throw new BadRequestException(
          'Choose broken, quarantine or scrap for the damaged units (expected minus good) of every line.',
        );
      }
      remainderDisposition = entry.remainderDisposition;
    }
    return {
      lineId: l.id,
      productId: l.productId,
      lotId: l.lotId,
      expected,
      good,
      remainder,
      remainderDisposition,
    };
  });
}

/**
 * D-146: broken units typed when the return was created (create-return form) are kept on the return
 * line (`damagedQuantity`, `damagedDisposition = 'broken'`) until the return is received. A receipt
 * without a form uses them, so every receive path (one click, bulk, scan) leaves them out of stock.
 * Null when no line carries broken units (today's full receipt).
 */
export function storedBrokenReceipt(
  lines: Array<{
    id: string;
    quantity: Prisma.Decimal | number | string;
    damagedQuantity?: Prisma.Decimal | number | string | null;
    damagedDisposition?: string | null;
  }>,
): ReceiptLineInput[] | null {
  const broken = (l: (typeof lines)[number]) =>
    l.damagedDisposition === 'broken' && l.damagedQuantity != null ? new Prisma.Decimal(l.damagedQuantity) : new Prisma.Decimal(0);
  if (!lines.some((l) => broken(l).gt(0))) return null;
  return lines.map((l) => {
    const qty = new Prisma.Decimal(l.quantity);
    const b = Prisma.Decimal.min(broken(l), qty);
    return b.gt(0)
      ? { lineId: l.id, goodQuantity: Number(qty.minus(b)), remainderDisposition: 'broken' as const }
      : { lineId: l.id, goodQuantity: Number(qty) };
  });
}
