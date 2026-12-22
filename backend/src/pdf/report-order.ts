/** P-007 (client 2026-12-22): how the rows of a PDF report are sorted and grouped. */
export const REPORT_DIRECTIONS = ['asc', 'desc'] as const;
export type ReportDirection = (typeof REPORT_DIRECTIONS)[number];

type SortKey = string | number | Date | null | undefined;

const isMissing = (k: SortKey) => k === null || k === undefined || k === '' || (k instanceof Date && Number.isNaN(k.getTime()));
const text = new Intl.Collator('ar', { numeric: true });

/** A row without the value stands last in both directions: a missing date is not the oldest one. */
function compareKeys(a: SortKey, b: SortKey, dir: ReportDirection): number {
  if (isMissing(a) || isMissing(b)) return Number(isMissing(a)) - Number(isMissing(b));
  const order = typeof a === 'string' || typeof b === 'string' ? text.compare(String(a), String(b)) : Number(a) - Number(b);
  return dir === 'desc' ? -order : order;
}

/** Equal rows follow `tie`, always ascending, so the same choice gives the same document every time. */
export function sortRows<T>(rows: T[], key: (row: T) => SortKey, dir: ReportDirection, tie: (row: T) => SortKey): T[] {
  return rows
    .map((row) => ({ row, key: key(row), tie: tie(row) }))
    .sort((a, b) => compareKeys(a.key, b.key, dir) || compareKeys(a.tie, b.tie, 'asc'))
    .map((x) => x.row);
}

/** Rows keep their order inside a group; the groups stand in the order of their own key. */
export function groupRows<T>(rows: T[], key: (row: T) => SortKey, dir: ReportDirection = 'asc'): T[][] {
  const groups = new Map<SortKey, T[]>();
  for (const row of rows) {
    const value = key(row);
    const k = isMissing(value) ? null : value;
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return [...groups].sort(([a], [b]) => compareKeys(a, b, dir)).map(([, list]) => list);
}
