import { useQuery } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { Navigate } from 'react-router-dom';

import { fetchClientFinanceFeatures } from '../services/clientSettlementsService';

/**
 * Milestone 13 (D-121, owner rule D-124): once settlements are live the old invoice and balance pages
 * are hidden. `visible` waits for the server's answer so no old endpoint is called meanwhile.
 */
export function useLegacyMoney(): { pending: boolean; visible: boolean; hidden: boolean } {
  const q = useQuery({ queryKey: ['client-finance-features'], queryFn: fetchClientFinanceFeatures, staleTime: 5 * 60_000 });
  const pending = q.isPending;
  const hidden = q.data?.settlementsEnabled === true;
  return { pending, hidden, visible: !pending && !hidden };
}

export function LegacyMoneyRoute({ children }: { children: ReactNode }): ReactElement | null {
  const legacy = useLegacyMoney();
  if (legacy.pending) return null;
  return legacy.hidden ? <Navigate to="/settlements" replace /> : <>{children}</>;
}
