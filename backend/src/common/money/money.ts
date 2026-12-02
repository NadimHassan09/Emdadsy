import { Prisma } from '@prisma/client';

/**
 * FIN-0005: the one rounding rule for every financial amount.
 * Half-up to 2 decimals per line; a total is the sum of the rounded lines.
 */
export type MoneyInput = Prisma.Decimal | number | string;

const ROUND_HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

export function toDecimal(value: MoneyInput | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined || value === '') return new Prisma.Decimal(0);
  // Numbers go through their shortest string form so 1.005 stays 1.005 (not 1.00499...).
  return new Prisma.Decimal(typeof value === 'number' ? String(value) : value);
}

/** Half-up to 2 decimals (2.345 -> 2.35, -2.345 -> -2.35). */
export function roundMoney(value: MoneyInput | null | undefined): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(2, ROUND_HALF_UP);
}

/** Sum of the rounded lines (never round the raw sum). */
export function sumMoney(values: Iterable<MoneyInput | null | undefined>): Prisma.Decimal {
  let total = new Prisma.Decimal(0);
  for (const v of values) total = total.plus(roundMoney(v));
  return total;
}

/** Rounded amount as a fixed 2-decimal string, the API format. */
export function moneyString(value: MoneyInput | null | undefined): string {
  return roundMoney(value).toFixed(2);
}

/** Rounded amount as a JS number (exports and PDFs only, never for further maths). */
export function moneyNumber(value: MoneyInput | null | undefined): number {
  return roundMoney(value).toNumber();
}
