import { reportCode } from '../../../common/money/currency-totals';

/**
 * How a currency column reads in reports and in the chat (D-184). `order`: an order without a code is in dollars, and an
 * old SYP row from before the change stays on its own, never beside the new lira. `carrier`: both codes are the same new
 * lira (D-183), and a cost without a currency stays without one.
 */
export type CurrencyKind = 'order' | 'carrier';

const STORED: Record<CurrencyKind, Array<[shown: string, stored: Array<string | null>]>> = {
  order: [
    ['USD', ['USD', null]],
    ['SYP', ['SYP_NEW']],
    [reportCode('SYP'), ['SYP']],
  ],
  carrier: [
    ['USD', ['USD']],
    ['SYP', ['SYP_NEW', 'SYP']],
  ],
};

export function shownCurrency(kind: CurrencyKind, stored: string | null): string | null {
  return STORED[kind].find(([, codes]) => codes.includes(stored))?.[0] ?? stored;
}

/** The stored codes a filter means; people and the assistant ask with the code they see. */
export function storedCodesFor(kind: CurrencyKind, op: string, value: unknown): Array<string | null> {
  const asked = (Array.isArray(value) ? value : [value]).map((v) => shownText(v));
  const hit = (shown: string) => (op === 'contains' ? asked.some((a) => shown.toUpperCase().includes(a)) : asked.includes(shown.toUpperCase()));
  return STORED[kind].filter(([shown]) => (op === 'neq' ? !hit(shown) : hit(shown))).flatMap(([, codes]) => codes);
}

/** What somebody typed as a currency, as the code people see. */
export function shownText(value: unknown): string {
  const v = String(value).trim().toUpperCase();
  return v === 'SYP_NEW' ? 'SYP' : v;
}
