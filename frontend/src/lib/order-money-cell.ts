/**
 * Owner 2026-12-12: one money cell of the OMS orders list ("COD", "Carrier fee", "EMDAD shipping fee").
 * Empty values show "—"; a number is shown with 2 decimals and its currency.
 */
export function moneyCell(value: string | number | null | undefined, currency: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(2)}${currency ? ` ${currency}` : ''}`;
}
