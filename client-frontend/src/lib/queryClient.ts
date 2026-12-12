import { QueryClient } from '@tanstack/react-query';

/**
 * Client portal data cache.
 * staleTime 10 s (owner 2026-12-12): with 0, data was stale the moment it arrived, so clicking into the
 * window right after a page loaded fetched every query on it a second time. Freshness does not depend
 * on this: a live update marks changed data stale at once, so it is refetched immediately.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: true, staleTime: 10_000 },
  },
});
