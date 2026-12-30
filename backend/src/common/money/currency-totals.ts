import { Prisma } from '@prisma/client';

import { outsideCode, storedCurrency } from './order-currency';

/** D-165: dollars first, then lira, then the old rows with the code SYP. */
const RANK: Record<string, number> = { USD: 0, SYP_NEW: 1 };
export const compareCurrency = (a: string, b: string): number => (RANK[a] ?? 2) - (RANK[b] ?? 2) || a.localeCompare(b);

/** "3000" lira or "45.50" dollars: lira has no decimals. */
export const totalText = (amount: Prisma.Decimal, currency: string): string => amount.toFixed(currency === 'SYP_NEW' ? 0 : 2);

/** The code people and files see for a stored row. An old row keeps the code SYP it always showed. */
export function shownCode(stored: string | null | undefined): string {
  const known = storedCurrency(stored);
  return known ? outsideCode(known) : (stored ?? '').trim().toUpperCase();
}

/** How a report and the assistant name the lira of before the change. */
export const OLD_LIRA = 'SYP (before the change)';

/** The same for a report that adds rows up: an old row says so, and its amounts never join the new lira (D-184). */
export const reportCode = (stored: string | null | undefined): string =>
  (stored ?? '').trim().toUpperCase() === 'SYP' ? OLD_LIRA : shownCode(stored);

/** One total per currency, never a sum over two. */
export function totalsByCurrency(rows: ReadonlyArray<{ currency: string; amount: Prisma.Decimal }>): Array<{ currency: string; amount: string }> {
  const sums = new Map<string, Prisma.Decimal>();
  for (const r of rows) sums.set(r.currency, (sums.get(r.currency) ?? new Prisma.Decimal(0)).add(r.amount));
  return [...sums].sort(([a], [b]) => compareCurrency(a, b)).map(([currency, sum]) => ({ currency, amount: totalText(sum, currency) }));
}
