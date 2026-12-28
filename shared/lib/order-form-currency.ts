import { useCallback, useEffect, useState } from 'react';

/**
 * D-162: the currency an order form works in, for both portals. SYP is the new Syrian lira; the database code is
 * never shown or sent.
 */
export type FormCurrency = 'USD' | 'SYP';

export const formCurrency = (code: string | null | undefined): FormCurrency =>
  code === 'SYP_NEW' || code === 'SYP' ? 'SYP' : 'USD';

/** The short form next to an amount or in a label. */
export const currencyMark = (currency: FormCurrency, isArabic: boolean): string =>
  currency === 'SYP' && isArabic ? 'ل.س' : currency;

const CURRENCY_NAME = {
  SYP: { en: 'Syrian lira (SYP)', ar: 'بالليرة السورية (ل.س)' },
  USD: { en: 'US dollars (USD)', ar: 'بالدولار (USD)' },
} as const;

/** Shown after the prices of a form were emptied because they were typed in another currency. */
export const pricesClearedText = (currency: FormCurrency, isArabic: boolean): string =>
  isArabic
    ? `الطلبات الآن ${CURRENCY_NAME[currency].ar}. حُذفت الأسعار التي أدخلتها سابقًا، أدخلها من جديد.`
    : `Orders are in ${CURRENCY_NAME[currency].en}. The prices you typed before were removed; enter them again.`;

export const CURRENCY_UNKNOWN = {
  en: 'Could not read the currency of new orders. Check your connection and try again.',
  ar: 'تعذرت قراءة عملة الطلبات الجديدة. تحقق من الاتصال وحاول مرة أخرى.',
} as const;

export const LIRA_WHOLE = {
  price: { en: 'Prices in lira are whole numbers, without decimals.', ar: 'الأسعار بالليرة أرقام صحيحة بدون كسور.' },
  total: {
    en: 'Quantity × price must be a whole number of lira. Change the price or the quantity.',
    ar: 'يجب أن يكون حاصل الكمية × السعر عددًا صحيحًا بالليرة. غيّر السعر أو الكمية.',
  },
} as const;

/** The server's rule for a lira line, checked before sending. Null when the line is fine or the order is in dollars. */
export function liraLineProblem(currency: FormCurrency, quantity: number, price: number): (typeof LIRA_WHOLE)[keyof typeof LIRA_WHOLE] | null {
  if (currency !== 'SYP') return null;
  if (!Number.isInteger(price)) return LIRA_WHOLE.price;
  // Quantities have at most 4 decimals; this removes the noise of binary fractions (0.1 x 30).
  return Number.isInteger(Number((quantity * price).toFixed(6))) ? null : LIRA_WHOLE.total;
}

/**
 * Keeps the prices of a new-order form and the currency they were typed in together. When the switch says another
 * currency than the one the prices were typed in (or that is not known), the prices are emptied, never carried over.
 */
export function useOrderFormCurrency(p: {
  /** What the switch says now; undefined while it is not known. */
  live: string | undefined;
  /** The currency the kept, half-typed prices were typed in, if any. */
  typedIn?: string | null;
  hasPrices: boolean;
  clearPrices: () => void;
  /** Asks what the switch says now. */
  reload: () => Promise<unknown>;
}): { currency: FormCurrency | null; typedIn: FormCurrency | null; cleared: boolean; refused: () => boolean } {
  const [typedIn, setTypedIn] = useState<FormCurrency | null>(p.typedIn ? formCurrency(p.typedIn) : null);
  const [cleared, setCleared] = useState(false);
  const live = p.live === undefined ? null : formCurrency(p.live);
  const { hasPrices, clearPrices, reload } = p;

  const [asking, setAsking] = useState(false);
  const empty = useCallback(() => {
    if (!hasPrices) return false;
    clearPrices();
    setCleared(true);
    return true;
  }, [hasPrices, clearPrices]);

  useEffect(() => {
    if (!live || live === typedIn) return;
    empty();
    setTypedIn(live);
  }, [live, typedIn, empty]);

  /** The server refused the currency. False when there was no price to empty, so nothing was said about it yet. */
  const refused = useCallback(() => {
    const emptied = empty();
    setAsking(true); // the old answer is wrong now, so no currency is shown until the new one is here
    void reload().finally(() => setAsking(false));
    return emptied;
  }, [empty, reload]);

  return { currency: !asking && live !== null && live === typedIn ? live : null, typedIn, cleared, refused };
}
