/**
 * Owner request (2026-12-07): nested group-by on the OMS orders list. Choosing a level shows another
 * dropdown beside it for the next level (client → city → …); "None" on a level removes it and every
 * level after it. A key is used once. The server sorts the whole filtered list by the levels (up to
 * OMS_GROUP_SORT_MAX orders) and the export follows them.
 */
export const OMS_GROUP_KEYS = ['city', 'client', 'product', 'carrier', 'status', 'batch'] as const;
export type OmsGroupKey = (typeof OMS_GROUP_KEYS)[number];

/** Same cap as the server: above it only the rows on the current page are grouped. */
export const OMS_GROUP_SORT_MAX = 5000;

export const OMS_GROUP_LABEL: Record<OmsGroupKey, { en: string; ar: string }> = {
  city: { en: 'City', ar: 'المحافظة' },
  client: { en: 'Client', ar: 'العميل' },
  product: { en: 'Product', ar: 'المنتج' },
  carrier: { en: 'Carrier', ar: 'شركة الشحن' },
  status: { en: 'Status', ar: 'الحالة' },
  batch: { en: 'Batch', ar: 'المجموعة' },
};

/** Choose `value` at `index`; "none" (or an unknown key) ends the levels there. Deeper levels are cleared. */
export function setGroupLevel(levels: readonly OmsGroupKey[], index: number, value: string): OmsGroupKey[] {
  const head = levels.slice(0, index);
  if (!(OMS_GROUP_KEYS as readonly string[]).includes(value) || head.includes(value as OmsGroupKey)) return head;
  return [...head, value as OmsGroupKey];
}

/** The keys a level's dropdown offers: those not used by an earlier level. */
export function groupLevelOptions(levels: readonly OmsGroupKey[], index: number): OmsGroupKey[] {
  const used = new Set(levels.slice(0, index));
  return OMS_GROUP_KEYS.filter((k) => !used.has(k));
}

/** How many dropdowns to show: one per chosen level plus an empty one for the next (until all are used). */
export function groupDropdownCount(levels: readonly OmsGroupKey[]): number {
  return Math.min(levels.length + 1, OMS_GROUP_KEYS.length);
}

/** Query value for the list ("client,city"); undefined when not grouping. */
export function groupByParam(levels: readonly OmsGroupKey[]): string | undefined {
  return levels.length ? levels.join(',') : undefined;
}
