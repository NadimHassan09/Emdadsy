import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { PrintDocument } from '@ds5';

import { SettlementsApi } from '../../api/settlements';
import { Button } from '../../components/Button';
import { SettlementStatementView } from '../../components/finance/SettlementStatementView';
import { adminOwesText, SETTLEMENT_STATUS_LABEL } from '../../lib/settlements';

/**
 * FIN-0218 (Q-35, D-101): the printable settlement; the browser prints or saves it as PDF. Two copies:
 * the Emdad copy (with carrier cost and margin) and the client copy (`?copy=client`), which is built by
 * the server from the client statement, so no carrier data is on that page at all.
 */
export function SettlementPrintPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [search] = useSearchParams();
  const forClient = search.get('copy') === 'client';
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const admin = useQuery({ queryKey: ['finance', 'settlements', id], queryFn: () => SettlementsApi.get(id), enabled: !!id && !forClient });
  const client = useQuery({ queryKey: ['finance', 'settlements', id, 'client-copy'], queryFn: () => SettlementsApi.clientCopy(id), enabled: !!id && forClient });
  const q = forClient ? client : admin;
  const s = q.data;
  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;
  const day = (d: string | null) => (d ? d.slice(0, 10) : '—');
  const status = SETTLEMENT_STATUS_LABEL[s.status];
  // The client copy speaks to the client; the amount's sign is the client's.
  const clientResult = () => {
    const c = client.data!;
    const amount = `$${Math.abs(Number(c.net)).toFixed(2)}`;
    if (c.whoOwes === 'even') return t('Nothing is owed', 'لا يوجد مبلغ مستحق');
    return c.whoOwes === 'emdad_owes_client'
      ? t(`Emdad owes you ${amount}`, `مستحق لكم لدى إمداد ${amount}`)
      : t(`You owe Emdad ${amount}`, `مستحق عليكم لإمداد ${amount}`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link to={`/finance/settlements/${s.id}`} className="ed-link">
          {t('Back to the settlement', 'العودة إلى التسوية')}
        </Link>
        <Button size="sm" data-testid="settlement-print" onClick={() => window.print()}>
          {forClient ? t('Print client copy', 'طباعة نسخة العميل') : t('Print', 'طباعة')}
        </Button>
      </div>
      <PrintDocument
        className="settlement-print-area"
        testId="settlement-print-area"
        isArabic={isArabic}
        copyLabel={forClient ? t('Client copy', 'نسخة العميل') : t('Emdad copy — internal', 'نسخة إمداد — داخلية')}
        title={t('Settlement', 'تسوية')}
        number={s.number}
        facts={[
          { label: t('Client', 'العميل'), value: s.company?.name ?? '—' },
          { label: t('Status', 'الحالة'), value: t(status.en, status.ar) },
          { label: t('Period', 'الفترة'), value: <span dir="ltr">{`${day(s.periodFrom)} → ${day(s.periodTo)}`}</span> },
          { label: t('Payment reference', 'مرجع الدفع'), value: s.paymentReference ?? '—' },
        ]}
        result={forClient ? clientResult() : adminOwesText(admin.data!.adminAmount, admin.data!.whoOwes, isArabic)}
        resultTestId="settlement-print-result"
        footer={<span>{new Date().toISOString().slice(0, 10)}</span>}
      >
        <SettlementStatementView statement={s.statement} isArabic={isArabic} printAll />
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
