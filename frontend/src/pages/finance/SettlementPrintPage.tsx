import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { SettlementsApi } from '../../api/settlements';
import { Button } from '../../components/Button';
import { SettlementStatementView } from '../../components/finance/SettlementStatementView';
import { adminOwesText, SETTLEMENT_STATUS_LABEL } from '../../lib/settlements';

/** FIN-0218 (Q-35, D-101): the printable view of one settlement; the browser prints or saves it as PDF. */
export function SettlementPrintPage() {
  const { id = '' } = useParams<{ id: string }>();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['finance', 'settlements', id], queryFn: () => SettlementsApi.get(id), enabled: !!id });
  const s = q.data;
  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;
  const day = (d: string | null) => (d ? d.slice(0, 10) : '—');

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 print:hidden">
        <Link to={`/finance/settlements/${s.id}`} className="text-sm text-brand-600 underline">
          {t('Back to the settlement', 'العودة إلى التسوية')}
        </Link>
        <Button size="sm" data-testid="settlement-print" onClick={() => window.print()}>
          {t('Print', 'طباعة')}
        </Button>
      </div>
      <div className="settlement-print-area space-y-3 bg-white p-4 text-black" data-testid="settlement-print-area">
        <h1 className="text-xl font-bold">
          {t('Settlement', 'تسوية')} {s.number}
        </h1>
        <div className="grid grid-cols-2 gap-1 text-sm">
          <div>{t('Client', 'العميل')}: {s.company?.name}</div>
          <div>{t('Status', 'الحالة')}: {t(SETTLEMENT_STATUS_LABEL[s.status].en, SETTLEMENT_STATUS_LABEL[s.status].ar)}</div>
          <div>{t('Period', 'الفترة')}: {day(s.periodFrom)} → {day(s.periodTo)}</div>
          <div>{t('Payment reference', 'مرجع الدفع')}: {s.paymentReference ?? '—'}</div>
          <div className="col-span-2 font-semibold" data-testid="settlement-print-result">
            {adminOwesText(s.adminAmount, s.whoOwes, isArabic)}
          </div>
        </div>
        <SettlementStatementView statement={s.statement} isArabic={isArabic} printAll />
      </div>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .settlement-print-area, .settlement-print-area * { visibility: visible !important; }
          .settlement-print-area { position: absolute; inset: 0 auto auto 0; width: 100%; }
        }
      `}</style>
    </div>
  );
}
