import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../../auth/AuthContext';
import { useFinanceFeatures } from '../../hooks/useFinanceFeatures';

/**
 * Milestone 13 (D-001, D-121): once settlements are live, the old invoice, ledger and payout pages are
 * read-only history (FIN-0130, FIN-0175); pages that only created or configured them are retired. The
 * server refuses the writes as well (FIN-0171..FIN-0174).
 */
export function useLegacyFinanceRetired(): boolean {
  const { user } = useAuth();
  return useFinanceFeatures(user?.role).settlementsEnabled === true;
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="note" className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="legacy-finance-notice">
      {children}{' '}
      <Link className="font-medium underline" to="/finance/settlements">
        Open Settlements
      </Link>
    </div>
  );
}

/** A page of old records: still readable, with a notice. */
export function LegacyHistory({ children }: { children: ReactNode }) {
  const retired = useLegacyFinanceRetired();
  return (
    <>
      {retired ? <Notice>Read-only history. Settlements replaced invoices, balances and payout requests.</Notice> : null}
      {children}
    </>
  );
}

/** A page that only creates or configures the old records: gone once settlements are live. */
export function RetiredPage({ children }: { children: ReactNode }) {
  const retired = useLegacyFinanceRetired();
  return retired ? <Notice>This page is retired. Settlements replaced invoices, balances and payout requests.</Notice> : <>{children}</>;
}
