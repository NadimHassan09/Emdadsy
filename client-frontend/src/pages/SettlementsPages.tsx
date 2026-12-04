import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { ClientStatementView } from '../components/settlements/ClientStatementView';
import { isClientArabic } from '../lib/client-ui-language';
import {
  CLIENT_SETTLEMENT_STATUS_LABEL,
  clientOwesText,
  downloadClientSettlement,
  fetchClientSettlement,
  fetchClientSettlements,
} from '../services/clientSettlementsService';

const day = (d: string | null) => (d ? d.slice(0, 10) : '—');

/** FIN-0141: the client's Issued and Settled settlements (never a Draft). */
export function ClientSettlementsPage() {
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['client-settlements'], queryFn: fetchClientSettlements });
  const rows = q.data ?? [];

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-xl font-semibold">{t('Settlements', 'التسويات')}</h1>
        <p className="text-sm text-slate-500">
          {t(
            'Each settlement is your COD collected less Emdad charges. + means Emdad owes you; − means you owe Emdad.',
            'كل تسوية هي التحصيل ناقص رسوم إمداد. + تعني أن إمداد تدين لك؛ − تعني أنك تدين لإمداد.',
          )}
        </p>
      </div>
      {q.isLoading ? (
        <div>{t('Loading…', 'جارٍ التحميل…')}</div>
      ) : q.isError ? (
        <div className="text-red-700">{t('Settlements are not available.', 'التسويات غير متاحة.')}</div>
      ) : rows.length === 0 ? (
        <div className="text-slate-500" data-testid="client-settlements-empty">{t('No settlements yet.', 'لا توجد تسويات بعد.')}</div>
      ) : (
        <table className="w-full rounded-md bg-white text-sm shadow-sm" data-testid="client-settlements-table">
          <thead>
            <tr className="text-slate-500">
              <th className="px-3 py-2 text-start">{t('Number', 'الرقم')}</th>
              <th className="px-3 py-2 text-start">{t('Status', 'الحالة')}</th>
              <th className="px-3 py-2 text-start">{t('Period', 'الفترة')}</th>
              <th className="px-3 py-2 text-end">{t('COD', 'التحصيل')}</th>
              <th className="px-3 py-2 text-end">{t('Charges', 'الرسوم')}</th>
              <th className="px-3 py-2 text-end">{t('Net (+ Emdad owes you)', 'الصافي (+ إمداد تدين لك)')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} className="border-t border-slate-100">
                <td className="px-3 py-2">
                  <Link to={`/settlements/${s.id}`} className="font-medium text-indigo-600 underline" data-testid="client-settlement-link">
                    {s.number}
                  </Link>
                </td>
                <td className="px-3 py-2">{t(CLIENT_SETTLEMENT_STATUS_LABEL[s.status].en, CLIENT_SETTLEMENT_STATUS_LABEL[s.status].ar)}</td>
                <td className="px-3 py-2">{day(s.periodFrom)} → {day(s.periodTo)}</td>
                <td className="px-3 py-2 text-end tabular-nums">{s.codTotal}</td>
                <td className="px-3 py-2 text-end tabular-nums">{s.chargesTotal}</td>
                <td className="px-3 py-2 text-end tabular-nums" data-testid="client-settlement-row-net">{s.net}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** FIN-0142 and FIN-0218: one settlement, its statement, export and printable view. */
export function ClientSettlementDetailPage({ print = false }: { print?: boolean }) {
  const { id = '' } = useParams<{ id: string }>();
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [exportError, setExportError] = useState(false);
  const q = useQuery({ queryKey: ['client-settlements', id], queryFn: () => fetchClientSettlement(id), enabled: !!id });
  const s = q.data;
  if (q.isLoading) return <div className="p-4">{t('Loading…', 'جارٍ التحميل…')}</div>;
  if (!s) return <div className="p-4">{t('Settlement not found.', 'التسوية غير موجودة.')}</div>;

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Link to="/settlements" className="text-sm text-indigo-600 underline">{t('All settlements', 'كل التسويات')}</Link>
        {print ? (
          <>
            <Link to={`/settlements/${s.id}`} className="text-sm text-indigo-600 underline">{t('Back', 'رجوع')}</Link>
            <button type="button" className="rounded-md bg-indigo-600 px-3 py-1 text-sm text-white" data-testid="client-settlement-print" onClick={() => window.print()}>
              {t('Print', 'طباعة')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="rounded-md border border-slate-300 px-3 py-1 text-sm"
              data-testid="client-settlement-export"
              onClick={() => {
                setExportError(false);
                downloadClientSettlement(s.id, s.number).catch(() => setExportError(true));
              }}
            >
              {t('Export Excel', 'تصدير Excel')}
            </button>
            <Link to={`/settlements/${s.id}/print`} className="text-sm text-indigo-600 underline" data-testid="client-settlement-print-link">
              {t('Printable view', 'نسخة للطباعة')}
            </Link>
          </>
        )}
        {exportError && <span className="text-sm text-red-700">{t('The export failed.', 'فشل التصدير.')}</span>}
      </div>

      <div className="settlement-print-area space-y-3 rounded-md bg-white p-4 shadow-sm">
        <h1 className="text-xl font-semibold">
          {t('Settlement', 'تسوية')} {s.number}
        </h1>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <div>{t('Status', 'الحالة')}<div className="font-semibold" data-testid="client-settlement-status">{t(CLIENT_SETTLEMENT_STATUS_LABEL[s.status].en, CLIENT_SETTLEMENT_STATUS_LABEL[s.status].ar)}</div></div>
          <div>{t('Period', 'الفترة')}<div className="font-semibold">{day(s.periodFrom)} → {day(s.periodTo)}</div></div>
          <div>{t('Payment reference', 'مرجع الدفع')}<div className="font-semibold">{s.paymentReference ?? '—'}</div></div>
          <div>{t('Result', 'النتيجة')}<div className="font-semibold" data-testid="client-settlement-owes">{clientOwesText(s.net, s.whoOwes, isArabic)}</div></div>
        </div>
        {s.cancelReason && <div className="text-sm text-red-700">{t('Cancelled', 'ملغاة')}: {s.cancelReason}</div>}
        <ClientStatementView statement={s.statement} isArabic={isArabic} printAll={print} />
      </div>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .settlement-print-area, .settlement-print-area * { visibility: visible !important; }
          .settlement-print-area { position: absolute; inset: 0 auto auto 0; width: 100%; box-shadow: none; }
        }
      `}</style>
    </div>
  );
}

export function ClientSettlementPrintPage() {
  return <ClientSettlementDetailPage print />;
}
