/**
 * D-160, D-169: what a shop may read about money. A lira row speaks lira only: no dollar, no exchange rate, no
 * database code, and no dollar price left in a lira field. A dollar row speaks dollars only, as before.
 */
const LIRA = /\bSYP|ل\.س|ليرة/i;
const DOLLAR = /\bUSD\b|\$|دولار/i;
const RATE_KEY = /fx|exchange|(^|_)rate$|estimateRate|PerUsd/i;
const RATE_IS_OURS = /shippingRate|codFeePercent/i; // our own price list, not an exchange rate
const FEE_KEY = /^(shippingFee|fulfillmentFee|subscriptionFee)$/;

/** One line per leak, with the path of the field; empty when the answer is right. */
export function currencyLeaks(answer: unknown, path = '', currency: string | null = null): string[] {
  if (Array.isArray(answer)) return answer.flatMap((v, i) => currencyLeaks(v, `${path}[${i}]`, currency));
  if (answer && typeof answer === 'object') {
    const own = (answer as { currency?: unknown }).currency;
    const now = typeof own === 'string' ? own : currency;
    return Object.entries(answer).flatMap(([k, v]) => {
      const at = path ? `${path}.${k}` : k;
      if (now === 'SYP' || now === 'SYP_NEW') {
        if (RATE_KEY.test(k) && !RATE_IS_OURS.test(k) && v != null) return [`${at}: an exchange rate on a lira row`];
        if (FEE_KEY.test(k) && v != null && Number(v) % 10 !== 0) return [`${at}: ${String(v)} is not a lira fee (they are rounded to 10)`];
      }
      return currencyLeaks(v, at, now);
    });
  }
  if (typeof answer !== 'string') return [];
  if (/SYP_NEW/.test(answer)) return [`${path}: the database code SYP_NEW`];
  if ((currency === 'SYP' || currency === 'SYP_NEW') && DOLLAR.test(answer)) return [`${path}: dollars on a lira row`];
  if (currency === 'USD' && LIRA.test(answer)) return [`${path}: lira on a dollar row`];
  return [];
}
