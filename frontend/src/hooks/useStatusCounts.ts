import { keepPreviousData, useQueries } from '@tanstack/react-query';

/**
 * One count per status card, for list APIs that only return the total of the current filter: asks for one
 * row per status and reads `total`. '' is the "all" card. `params` are the other active filters, so the
 * cards count what the table would show. Undefined while loading, null when the request failed.
 */
export function useStatusCounts({
  keyPrefix,
  params,
  statuses,
  fetchTotal,
}: {
  /** Start of the query key: use the list's prefix so its invalidations refresh the counts too. */
  keyPrefix: readonly unknown[];
  params: object;
  statuses: readonly string[];
  fetchTotal: (status: string) => Promise<number>;
}): Record<string, number | null | undefined> {
  const results = useQueries({
    queries: statuses.map((status) => ({
      queryKey: [...keyPrefix, 'status-count', params, status],
      queryFn: () => fetchTotal(status),
      // Keep the old figures while new ones load, so the cards do not empty and jump.
      placeholderData: keepPreviousData,
    })),
  });
  return Object.fromEntries(
    statuses.map((status, i) => [status, results[i].isError ? null : results[i].data]),
  );
}
