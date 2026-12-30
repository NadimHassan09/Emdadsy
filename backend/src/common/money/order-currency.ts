import { Prisma } from '@prisma/client';

import { toDecimal, type MoneyInput } from './money';

/** D-160: the two currencies an order, a COD, a settlement or a subscription cycle can have. */
export type OrderCurrency = 'USD' | 'SYP_NEW';

const HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

/** What people and files write for the lira. It always means the new lira; the old one is not used. */
/** What a request or an uploaded file may say. ل.س is only read here, never written (D-189). */
const LIRA_WORDS = ['SYP', 'SYP_NEW', 'ل.س'];

/** What an entrance (form, Excel, API, carrier) sent. Anything unknown is null, never a silent USD. */
export function parseOrderCurrency(value: unknown): OrderCurrency | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase();
  if (v === 'USD') return 'USD';
  return LIRA_WORDS.includes(v) ? 'SYP_NEW' : null;
}

/** What a saved ORDER, COD or settlement holds. Empty is USD. The code SYP on a row from before D-160 is null: never guessed. */
export function storedCurrency(value: string | null | undefined): OrderCurrency | null {
  const v = (value ?? '').trim().toUpperCase();
  if (v === '' || v === 'USD') return 'USD';
  return v === 'SYP_NEW' ? 'SYP_NEW' : null;
}

/** The code that people, files and the API see: SYP, never the database code. */
export function outsideCode(currency: OrderCurrency): 'USD' | 'SYP' {
  return currency === 'SYP_NEW' ? 'SYP' : 'USD';
}

/** A dollar fee in new lira: rounded half-up to the nearest 10. A fee above 0 is never less than 10. */
export function feeInLira(usd: MoneyInput, newSypPerUsd: MoneyInput): Prisma.Decimal {
  const rate = toDecimal(newSypPerUsd);
  if (!rate.isFinite() || rate.lte(0)) throw new RangeError('A positive exchange rate is needed.');
  const lira = toDecimal(usd).times(rate);
  if (lira.lte(0)) return new Prisma.Decimal(0);
  const rounded = lira.div(10).toDecimalPlaces(0, HALF_UP).times(10);
  return rounded.isZero() ? new Prisma.Decimal(10) : rounded;
}

/**
 * The approximate shipping fee people see until the settlement: today's dollar fee at the rate of the day the
 * order was created. It moves when the fee moves, never when the rate moves. Never used to charge anybody.
 */
export function estimatedFee(
  usd: MoneyInput | null | undefined,
  rateAtCreation: MoneyInput | null | undefined,
): Prisma.Decimal | null {
  if (usd === null || usd === undefined || rateAtCreation === null || rateAtCreation === undefined) return null;
  return feeInLira(usd, rateAtCreation);
}

/** The COD fee: a percentage of the lira COD, rounded half-up to a whole lira. No rate. */
export function codFeeInLira(cod: MoneyInput, percent: MoneyInput): Prisma.Decimal {
  return toDecimal(cod).times(toDecimal(percent)).div(100).toDecimalPlaces(0, HALF_UP);
}

/** Lira in dollars, 2 decimals: the COD fee, typed amounts and carrier costs for EMDAD's own eyes. Never what a client pays. */
export function liraToUsd(amount: MoneyInput, newSypPerUsd: MoneyInput): Prisma.Decimal {
  const rate = toDecimal(newSypPerUsd);
  if (!rate.isFinite() || rate.lte(0)) throw new RangeError('A positive exchange rate is needed.');
  return toDecimal(amount).div(rate).toDecimalPlaces(2, HALF_UP);
}

export function isWholeLira(amount: MoneyInput): boolean {
  const v = toDecimal(amount);
  return v.isFinite() && v.isInteger();
}

/** The currency's full name, for paper. Screens and messages use the short form SYP (D-189). */
export function currencyText(currency: string | null | undefined, lang: 'ar' | 'en'): string {
  if (currency === 'SYP_NEW') return lang === 'ar' ? 'ليرة سورية جديدة' : 'new Syrian pounds';
  if (currency === 'SYP') return lang === 'ar' ? 'ليرة سورية' : 'Syrian pounds';
  return lang === 'ar' ? 'دولار أمريكي' : 'US dollars';
}
