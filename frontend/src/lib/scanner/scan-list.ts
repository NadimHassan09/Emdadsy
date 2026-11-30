/**
 * M2-06: every scan of a session in one list, newest first. A code already recorded is not
 * recorded again: its row moves to the top, marked "already scanned", keeping its first result.
 */
export type ScanRow = {
  /** Same code → same key (case and URL form do not matter). */
  key: string;
  code: string;
  ok: boolean;
  message: string;
  at: number;
  duplicate?: boolean;
};

/** The largest real burst was 535 orders; keep room for a long shift. */
export const SCAN_LIST_LIMIT = 1000;

export function scanKey(code: string): string {
  return code.trim().toLowerCase();
}

/** Has this code already been recorded successfully in this session? */
export function alreadyRecorded<T extends ScanRow>(list: readonly T[], key: string): boolean {
  return list.some((r) => r.key === key && r.ok);
}

export function addScanToList<T extends ScanRow>(
  list: readonly T[],
  row: T,
  limit = SCAN_LIST_LIMIT,
): { list: T[]; duplicate: boolean } {
  const i = list.findIndex((r) => r.key === row.key);
  if (i >= 0 && list[i].ok) {
    const moved = { ...list[i], duplicate: true, at: row.at };
    return { list: [moved, ...list.slice(0, i), ...list.slice(i + 1)], duplicate: true };
  }
  // New code, or a retry of one that failed: the new result replaces the failed row.
  const rest = i >= 0 ? [...list.slice(0, i), ...list.slice(i + 1)] : list;
  return { list: [{ ...row, duplicate: false }, ...rest].slice(0, limit), duplicate: false };
}
