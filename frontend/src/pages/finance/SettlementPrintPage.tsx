import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { PrintDocument } from '@ds5';

import { SettlementsApi } from '../../api/settlements';
import { Button } from '../../components/Button';
import { SettlementClientPdf } from '../../components/finance/SettlementClientPdf';
import { partDollars, SettlementStatementView } from '../../components/finance/SettlementStatementView';
import { partTitle } from '../../components/finance/SettlementTotals';
import { adminOwesText, settlementPaymentText, settlementStatusText } from '../../lib/settlements';

/**
 * FIN-0218 (Q-35, D-101): the printable settlement, in two copies. The client copy (`?copy=client`) is the A4 PDF
 * the server makes from the client statement (P-007), so no carrier data can be on it. The Emdad copy (with carrier
 * cost and margin) is this page, printed by the browser.
 */
export function SettlementPrintPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [search] = useSearchParams();
  const forClient = search.get('copy') === 'client';
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['finance', 'settlements', id], queryFn: () => SettlementsApi.get(id), enabled: !!id && !forClient });
  const s = q.data;
  const back = (
    <Link to={`/finance/settlements/${id}`} className="ed-link">
      {t('Back to the settlement', 'العودة إلى التسوية')}
    </Link>
  );
  if (forClient) {
    return (
      <div className="space-y-3">
        {back}
        <SettlementClientPdf key={id} id={id} isArabic={isArabic} />
      </div>
    );
  }
  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;
  const day = (d: string | null) => (d ? d.slice(0, 10) : '—');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {back}
        <Button size="sm" data-testid="settlement-print" onClick={() => window.print()}>
          {t('Print', 'طباعة')}
        </Button>
      </div>
      <PrintDocument
        className="settlement-print-area"
        testId="settlement-print-area"
        isArabic={isArabic}
        copyLabel={t('Emdad copy — internal', 'نسخة إمداد — داخلية')}
        title={t('Settlement', 'تسوية')}
        number={s.number}
        facts={[
          { label: t('Client', 'العميل'), value: s.company?.name ?? '—' },
          { label: t('Status', 'الحالة'), value: settlementStatusText(s, isArabic) },
          { label: t('Period', 'الفترة'), value: <span dir="ltr">{`${day(s.periodFrom)} → ${day(s.periodTo)}`}</span> },
          { label: t('Payment reference', 'مرجع الدفع'), value: settlementPaymentText(s) ?? '—' },
        ]}
        result={
          s.net !== null
            ? adminOwesText(s.adminAmount, s.whoOwes, isArabic)
            : s.parts.map((p) => <div key={p.currency}>{adminOwesText(p.adminAmount, p.whoOwes, isArabic, p.currency)}</div>)
        }
        resultTestId="settlement-print-result"
        footer={<span>{new Date().toISOString().slice(0, 10)}</span>}
      >
        {s.statement ? (
          <SettlementStatementView statement={s.statement} isArabic={isArabic} printAll />
        ) : (
          s.parts.map((p) => (
            <section key={p.currency}>
              <h2 className="font-semibold">{partTitle(p.currency, isArabic)}</h2>
              <SettlementStatementView statement={p.statement} currency={p.currency} dollars={partDollars(s, p)} isArabic={isArabic} printAll />
            </section>
          ))
        )}
      </PrintDocument>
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
