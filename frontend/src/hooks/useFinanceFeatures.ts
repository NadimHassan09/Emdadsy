import { useQuery } from '@tanstack/react-query';

import { SettlementsApi } from '../api/settlements';
import type { NavFeatures } from '../lib/rbac';

const FINANCE_READERS = new Set(['super_admin', 'wh_manager', 'finance', 'viewer']);

/** FIN-0212: which switched features are on (only finance readers ask; everyone else sees none). */
export function useFinanceFeatures(role: string | undefined): NavFeatures {
  const enabled = !!role && FINANCE_READERS.has(role);
  const q = useQuery({
    queryKey: ['finance', 'features'],
    queryFn: () => SettlementsApi.features(),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
  return { settlementsEnabled: enabled && q.data?.settlementsEnabled === true };
}
