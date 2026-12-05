/**
 * M1-05 (D-129, D-134): what the client sees of a received return line: the good and damaged
 * quantities only. Where the damaged units went (quarantine or scrap) is internal and is also
 * removed by the API; this helper never reads it.
 */
export type ClientReturnLineReceiptSource = {
  goodQuantity?: string | number | null;
  damagedQuantity?: string | number | null;
};

const shown = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : '—';
};

export function clientReturnLineReceipt(line: ClientReturnLineReceiptSource): { good: string; damaged: string } {
  return { good: shown(line.goodQuantity), damaged: shown(line.damagedQuantity) };
}
