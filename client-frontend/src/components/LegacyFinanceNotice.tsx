import { useQuery } from '@tanstack/react-query';
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { isClientArabic } from '../lib/client-ui-language';
import { fetchClientFinanceFeatures } from '../services/clientSettlementsService';

/** FIN-0145 (D-121): once settlements are live, the old invoice and balance pages are read-only history. */
export function useLegacyFinanceRetired(): boolean {
  const q = useQuery({ queryKey: ['client-finance-features'], queryFn: fetchClientFinanceFeatures, staleTime: 5 * 60_000 });
  return q.data?.settlementsEnabled === true;
}

export function LegacyHistory({ children }: { children: ReactNode }): ReactElement {
  const retired = useLegacyFinanceRetired();
  const ar = isClientArabic();
  return (
    <>
      {retired ? (
        <div role="note" className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="legacy-finance-notice">
          {ar
            ? 'سجل للقراءة فقط. حلّت التسويات محل الفواتير والأرصدة وطلبات الدفع.'
            : 'Read-only history. Settlements replaced invoices, balances and payout requests.'}{' '}
          <Link className="font-medium underline" to="/settlements">
            {ar ? 'فتح التسويات' : 'Open Settlements'}
          </Link>
        </div>
      ) : null}
      {children}
    </>
  );
}
