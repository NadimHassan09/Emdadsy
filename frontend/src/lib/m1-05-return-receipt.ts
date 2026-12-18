/**
 * M1-05 (D-129, D-134): the logic of the "Confirm return receipt" form and of the one-click
 * "Arrange return". Kept out of the components so it can be unit tested.
 *
 * Staff enter how many units came back good (0 to the expected quantity) per line. The rest is
 * broken. D-146 (owner 2026-12-18): broken units are not added to stock at all (`broken`); the form no
 * longer offers quarantine or scrap (the server still accepts them). The money is not affected: the
 * returned fee and the COD follow the return, not the condition of the goods.
 */

export type ReceiptDisposition = 'broken' | 'quarantine' | 'scrap';

export type ReceiptRow = {
  lineId: string;
  sku: string;
  name: string;
  uom: string;
  expected: number;
  /** As typed in the input. */
  good: string;
  disposition: ReceiptDisposition;
};

export type ReceiptSourceLine = {
  id: string;
  quantity: string | number;
  /** D-146: broken units typed when the return was created (prefilled as not good). */
  damagedQuantity?: string | number | null;
  damagedDisposition?: string | null;
  product?: { sku?: string | null; name?: string | null; uom?: string | null } | null;
};

export type ReceiptPayload = {
  lines: Array<{ lineId: string; goodQuantity: number; remainderDisposition?: ReceiptDisposition }>;
};

/** Units counted whole (same list as the backend's discrete UOMs). */
const DISCRETE_UOMS = new Set(['piece', 'box', 'roll', 'pallet', 'carton']);

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * The form starts at full quantity (every unit good), minus the broken units typed when the return was
 * created (D-146). Any remainder is broken: not added to stock.
 */
export function initialReceiptRows(lines: ReceiptSourceLine[]): ReceiptRow[] {
  return lines.map((l) => {
    const expected = Number(l.quantity);
    const storedBroken =
      l.damagedDisposition === 'broken' && l.damagedQuantity != null ? Math.min(expected, Number(l.damagedQuantity) || 0) : 0;
    return {
      lineId: l.id,
      sku: l.product?.sku ?? '—',
      name: l.product?.name ?? '—',
      uom: l.product?.uom ?? '',
      expected,
      good: String(round4(expected - storedBroken)),
      disposition: 'broken',
    };
  });
}

function parsedGood(row: ReceiptRow): number | null {
  const text = row.good.trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Damaged units of the line: expected minus good (never below 0 while typing). */
export function receiptRemainder(row: ReceiptRow): number {
  const good = parsedGood(row);
  if (good === null) return row.expected;
  return Math.max(0, round4(row.expected - good));
}

/** The message shown under a line, or null when it is valid. */
export function receiptRowError(row: ReceiptRow): string | null {
  const good = parsedGood(row);
  if (good === null || good < 0) return 'Enter a good quantity of 0 or more.';
  if (good > row.expected) return `Enter at most ${row.expected} (the expected quantity).`;
  if (DISCRETE_UOMS.has(row.uom) && !Number.isInteger(good)) return 'Enter a whole number.';
  return null;
}

/** The message that blocks sending the form, or null. */
export function receiptFormError(rows: ReceiptRow[]): string | null {
  if (rows.length === 0) return 'This return has no lines to receive.';
  const bad = rows.find((r) => receiptRowError(r) !== null);
  return bad ? `${bad.sku}: ${receiptRowError(bad)}` : null;
}

/** The request body: the disposition is sent only for lines with damaged units. */
export function buildReceiptPayload(rows: ReceiptRow[]): ReceiptPayload {
  return {
    lines: rows.map((r) => {
      const goodQuantity = parsedGood(r) ?? 0;
      return receiptRemainder(r) > 0
        ? { lineId: r.lineId, goodQuantity, remainderDisposition: r.disposition }
        : { lineId: r.lineId, goodQuantity };
    }),
  };
}

/**
 * D-010: a settled (or legacy paid out) COD is locked, so the warehouse could never confirm the
 * receipt of a return on that order. The order's COD field shows it as "settled" or "remitted".
 * Returns the reason "Arrange return" is not offered, or null.
 */
export function arrangeReturnCodBlock(codStatus: string | null | undefined): string | null {
  if (codStatus === 'settled') {
    return 'The COD of this order is settled, so a return cannot be received. No return was arranged.';
  }
  if (codStatus === 'remitted') {
    return 'The COD of this order was paid out before settlements, so a return cannot be received. No return was arranged.';
  }
  return null;
}

/**
 * The one-click "Arrange return" is for Delivered orders whose COD is not locked (D-010). Out for
 * delivery orders already have their one click ("Return pending receipt").
 */
export function canArrangeReturn(
  status: string | null | undefined,
  codStatus?: string | null,
): boolean {
  return status === 'delivered' && arrangeReturnCodBlock(codStatus) === null;
}
