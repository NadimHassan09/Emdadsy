import { moneyText } from './money-text';

/** D-165: amounts of different currencies are listed, never added. The server sends one row per currency. */
export type CurrencyAmount = { currency: string; amount: string | number };

/** One total per currency, in the order the rows come. */
export function sumPerCurrency(rows: readonly CurrencyAmount[]): CurrencyAmount[] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.currency, (sums.get(r.currency) ?? 0) + Number(r.amount));
  return [...sums].map(([currency, amount]) => ({ currency, amount }));
}

/** ["$45.50", "3,000 SYP"] */
export const totalTexts = (totals: readonly CurrencyAmount[], isArabic: boolean): string[] =>
  totals.map((t) => moneyText(t.amount, t.currency, isArabic ? 'ar' : 'en'));
