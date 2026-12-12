import { MutationCache, QueryClient } from '@tanstack/react-query';

import { isLiveConnected, refreshCurrentPage } from '../realtime/live-refresh';

export const queryClient: QueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3 * 60_000,
      gcTime: 20 * 60_000,
      refetchOnWindowFocus: false,
      // Owner 2026-12-12: a page opened again must not show old data. `true` refetches on open only
      // when the data was marked changed (a live update or an action invalidated it) or is older than
      // staleTime; unchanged data is shown from memory with no request. (`false` showed stale data.)
      refetchOnMount: true,
      refetchOnReconnect: true,
      retry: 1,
    },
    mutations: {
      retry: 0,
    },
  },
  mutationCache: new MutationCache({
    onSuccess: () => {
      // While the live channel is down, nothing announces the change: refresh the current page here.
      if (!isLiveConnected() && typeof window !== 'undefined') {
        refreshCurrentPage(queryClient, window.location.pathname);
      }
    },
  }),
});
