import { runInChunks } from './chunk-ids';

/** The server takes at most this many orders in one bulk request. */
export const BULK_PART_SIZE = 100;

/** One answer from the answers of all the parts: numbers are added up and lists are joined. */
export function mergeBulkParts<T>(parts: T[]): T {
  if (parts.length <= 1) return parts[0];
  if (Array.isArray(parts[0])) return (parts as unknown[][]).flat() as T;
  const merged: Record<string, unknown> = {};
  for (const part of parts as Array<Record<string, unknown>>) {
    for (const [key, value] of Object.entries(part)) {
      const prev = merged[key];
      if (typeof value === 'number' && typeof prev === 'number') merged[key] = prev + value;
      else if (Array.isArray(value) && Array.isArray(prev)) merged[key] = [...prev, ...value];
      else merged[key] = value;
    }
  }
  return merged as T;
}

/**
 * Owner 2026-12-19: a batch can hold 1000 orders, so a bulk action runs in parts of 100, one after the
 * other, and gives one answer. If a part fails, the error says how many orders were sent before it.
 */
export async function bulkInParts<T>(ids: string[], run: (ids: string[]) => Promise<T>): Promise<T> {
  if (ids.length <= BULK_PART_SIZE) return run(ids);
  let sent = 0;
  const parts = await runInChunks(ids, BULK_PART_SIZE, async (part) => {
    try {
      const answer = await run(part);
      sent += part.length;
      return answer;
    } catch (error) {
      const why = error instanceof Error ? error.message : 'Request failed';
      throw sent === 0 ? error : new Error(`${sent} / ${ids.length}: ${why}`);
    }
  });
  return mergeBulkParts(parts);
}
