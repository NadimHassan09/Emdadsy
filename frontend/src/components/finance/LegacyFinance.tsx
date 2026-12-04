import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';

import { SettlementsApi } from '../../api/settlements';
import { useAuth } from '../../auth/AuthContext';

const FINANCE_READERS = new Set(['super_admin', 'wh_manager', 'finance', 'viewer']);

/**
 * Milestone 13 (D-120, D-121, owner rule D-124): once settlements are live the old money system
 * (cycle and on-demand invoices, ledger balances, payouts) is hidden completely. Its data stays in
 * the database. `visible` is true only once the server says it is still in use, so a hidden page or
 * widget never calls an old endpoint while the answer is loading.
 */
export function useLegacyMoney(): { pending: boolean; visible: boolean; hidden: boolean } {
  const { user } = useAuth();
  const reader = !!user?.role && FINANCE_READERS.has(user.role);
  const q = useQuery({
    queryKey: ['finance', 'features'],
    queryFn: () => SettlementsApi.features(),
    enabled: reader,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const pending = reader && q.isPending;
  const hidden = reader && q.data?.settlementsEnabled === true;
  return { pending, hidden, visible: !pending && !hidden };
}

/** A route of the old money system: a direct URL goes to Settlements once it is retired. */
export function LegacyMoneyRoute({ children }: { children: ReactNode }) {
  const legacy = useLegacyMoney();
  if (legacy.pending) return null;
  return legacy.hidden ? <Navigate to="/finance/settlements" replace /> : <>{children}</>;
}
