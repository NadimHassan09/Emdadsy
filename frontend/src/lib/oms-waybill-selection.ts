/**
 * M2-07 — which selected orders get a waybill, and what the user is told afterwards.
 *
 * The rule itself lives on the server (Ready to Ship onward; a carrier order also needs the
 * current carrier's tracking number). Every list and batch row carries the server's answer in
 * `row.waybill`, so this file only reads that answer and never re-implements the rule.
 */

export type WaybillSkipReason = 'not_ready_to_ship' | 'awaiting_carrier_tracking';
export type WaybillSkipCounts = Partial<Record<WaybillSkipReason, number>>;

type WaybillRow = {
  id: string;
  orderNumber: string;
  waybill?: { printable: boolean; reason: WaybillSkipReason | null } | null;
};

const SKIP_TEXT: Record<WaybillSkipReason, { en: string; ar: string }> = {
  not_ready_to_ship: { en: 'not ready to ship yet', ar: 'لم يصبح جاهزاً للشحن بعد' },
  awaiting_carrier_tracking: {
    en: "waiting for the carrier's tracking number",
    ar: 'بانتظار رقم التتبع من شركة الشحن',
  },
};

const REASONS = Object.keys(SKIP_TEXT) as WaybillSkipReason[];

/** True only when the server said this order's waybill can be printed now. */
export function canPrintWaybill(row: WaybillRow): boolean {
  return row.waybill?.printable === true;
}

function skipReason(row: WaybillRow): WaybillSkipReason {
  return row.waybill?.reason ?? 'not_ready_to_ship';
}

/** The ids to send (printable only, in the given order) and why the others are left out. */
export function planWaybills(rows: WaybillRow[]): { ids: string[]; skipped: WaybillSkipCounts } {
  const ids: string[] = [];
  const skipped: WaybillSkipCounts = {};
  for (const row of rows) {
    if (canPrintWaybill(row)) ids.push(row.id);
    else {
      const reason = skipReason(row);
      skipped[reason] = (skipped[reason] ?? 0) + 1;
    }
  }
  return { ids, skipped };
}

/**
 * Batch page: the selected orders, or the whole batch when nothing is selected. Never falls
 * back to the whole batch when a selection has nothing printable. Sorted by order number.
 */
export function batchWaybillTargets(
  orders: WaybillRow[],
  selected: ReadonlySet<string>,
): { ids: string[]; skipped: WaybillSkipCounts; total: number } {
  const target = (selected.size ? orders.filter((order) => selected.has(order.id)) : orders)
    .slice()
    .sort((a, b) => a.orderNumber.localeCompare(b.orderNumber, undefined, { numeric: true }));
  return { ...planWaybills(target), total: target.length };
}

export function mergeSkipCounts(...parts: Array<WaybillSkipCounts | null | undefined>): WaybillSkipCounts {
  const merged: WaybillSkipCounts = {};
  for (const part of parts) {
    for (const reason of REASONS) {
      const value = part?.[reason] ?? 0;
      if (value > 0) merged[reason] = (merged[reason] ?? 0) + value;
    }
  }
  return merged;
}

/** "N skipped: 1 not ready to ship yet, 2 waiting…", or '' when nothing was skipped. */
export function waybillSkipSummary(skipped: WaybillSkipCounts, isArabic: boolean): string {
  const parts = REASONS.filter((reason) => (skipped[reason] ?? 0) > 0).map(
    (reason) => `${skipped[reason]} ${SKIP_TEXT[reason][isArabic ? 'ar' : 'en']}`,
  );
  return parts.join(isArabic ? '، ' : ', ');
}

/** Message after a download. The server's count is what is in the file, so it wins. */
export function waybillDownloadMessage(
  result: { count: number; skipped: WaybillSkipCounts },
  isArabic: boolean,
): string {
  const skippedTotal = REASONS.reduce((sum, reason) => sum + (result.skipped[reason] ?? 0), 0);
  const printed = isArabic
    ? `تم تجهيز ${result.count} ${result.count === 1 ? 'بوليصة' : 'بوالص'}.`
    : `${result.count} ${result.count === 1 ? 'waybill' : 'waybills'} ready.`;
  if (!skippedTotal) return printed;
  const reasons = waybillSkipSummary(result.skipped, isArabic);
  return isArabic
    ? `${printed} تم تخطي ${skippedTotal}: ${reasons}.`
    : `${printed} ${skippedTotal} skipped: ${reasons}.`;
}

/**
 * Warning when the server cut a long selection to its limit (500): the PDF holds only the first
 * `limit` orders. Returns null when nothing was cut or the server did not say.
 */
export function waybillCutWarning(
  result: { requested?: number | null; limit?: number | null },
  isArabic: boolean,
): string | null {
  const { requested, limit } = result;
  if (requested == null || limit == null || requested <= limit) return null;
  return isArabic
    ? `تمت طباعة أول ${limit} بوليصة فقط من أصل ${requested}. اطبع الباقي في تحديد آخر.`
    : `Only the first ${limit} of ${requested} labels were printed. Print the rest in another selection.`;
}

/**
 * The single waybill (page and order-list window): what to say when the server will not print it now,
 * or null when it will. Read from the server's own answer (`waybill`); absent from older servers = print.
 */
export function singleWaybillBlockedText(
  data: { orderNumber: string; waybill?: { printable: boolean; reason: WaybillSkipReason | null } | null },
  isArabic: boolean,
): string | null {
  if (!data.waybill || data.waybill.printable) return null;
  const reason = SKIP_TEXT[data.waybill.reason ?? 'not_ready_to_ship'][isArabic ? 'ar' : 'en'];
  return isArabic
    ? `لا توجد بوليصة للطلب ${data.orderNumber} بعد: ${reason}.`
    : `No waybill for ${data.orderNumber} yet: ${reason}.`;
}
