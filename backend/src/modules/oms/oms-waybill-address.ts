/**
 * M2-05: the address line printed on the waybill (label PDF, its screen preview, and the Excel
 * export). City and district are printed on the line above it, so this line is the detail:
 * neighbourhood (`addressLine1`), then the detailed street (`addressLine2`), each once.
 * Orders from before the split fields only have `destinationAddress`, which is used as is.
 */
export type WaybillAddressInput = {
  city?: string | null;
  district?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  destinationAddress?: string | null;
};

const clean = (value?: string | null) => (value ?? '').replace(/\s+/g, ' ').trim();
const key = (value: string) => value.toLocaleLowerCase();

export function waybillAddressText(order: WaybillAddressInput): string {
  const lines = [order.addressLine1, order.addressLine2]
    .map((value) => ({ text: (value ?? '').trim(), key: key(clean(value)) }))
    .filter((line) => line.key);
  if (lines.length === 0) return clean(order.destinationAddress);

  // Already on the line above.
  const shown = new Set([clean(order.city), clean(order.district)].filter(Boolean).map(key));

  const kept: typeof lines = [];
  for (const line of lines) {
    if (shown.has(line.key)) continue;
    // The same text twice, or one part that already contains the other: keep the longer, once.
    const clash = kept.findIndex((k) => k.key.includes(line.key) || line.key.includes(k.key));
    if (clash === -1) kept.push(line);
    else if (line.key.length > kept[clash].key.length) kept[clash] = line;
  }
  return kept.map((line) => line.text).join('، ');
}
