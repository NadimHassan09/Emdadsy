import { useQuery } from '@tanstack/react-query';
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Alert, Button, Card, EmptyState, ListPageHeader, Skeleton, StatusBadge } from '@ds';
import { PrintDocument } from '@ds5';

import { ClientLinkButton } from '../components/ClientLinkButton';
import { ClientStatementView } from '../components/settlements/ClientStatementView';
import { isClientArabic } from '../lib/client-ui-language';
import {
  CLIENT_SETTLEMENT_STATUS_LABEL,
  clientOwesText,
  downloadClientSettlement,
  fetchClientSettlement,
  fetchClientSettlements,
  type ClientSettlementStatus,
} from '../services/clientSettlementsService';

const day = (d: string | null) => (d ? d.slice(0, 10) : '—');

/** Badge key in the shared status map for each settlement status. */
const SETTLEMENT_BADGE_KEY: Record<ClientSettlementStatus, string> = {
  issued: 'pending',
  settled: 'settled',
  cancelled: 'cancelled',
};

/** FIN-0141: the client's Issued and Settled settlements (never a Draft). */
export function ClientSettlementsPage(): ReactElement {
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const q = useQuery({ queryKey: ['client-settlements'], queryFn: fetchClientSettlements });
  const rows = q.data ?? [];

  const head = (
    <tr>
      <th className="px-5 py-3 text-start">{t('Number', 'الرقم')}</th>
      <th className="px-5 py-3 text-start">{t('Status', 'الحالة')}</th>
      <th className="px-5 py-3 text-start">{t('Period', 'الفترة')}</th>
      <th className="px-5 py-3 text-end">{t('COD', 'التحصيل')}</th>
      <th className="px-5 py-3 text-end">{t('Charges', 'الرسوم')}</th>
      <th className="px-5 py-3 text-end">{t('Net (+ Emdad owes you)', 'الصافي (+ إمداد تدين لك)')}</th>
    </tr>
  );

  return (
    <div className="ds5-text space-y-5 animate-enter" dir={isArabic ? 'rtl' : 'ltr'}>
      <ListPageHeader icon="fa-scale-balanced" title={t('Settlements', 'التسويات')} />

      <Alert variant="info">
        {t(
          'Each settlement is your COD collected less Emdad charges. + means Emdad owes you; − means you owe Emdad.',
          'كل تسوية هي التحصيل ناقص رسوم إمداد. + تعني أن إمداد تدين لك؛ − تعني أنك تدين لإمداد.',
        )}
      </Alert>

      {q.isError ? <Alert variant="error" title={t('Settlements are not available.', 'التسويات غير متاحة.')} /> : null}

      <Card padding="none" className="overflow-hidden">
        {q.isLoading ? (
          <div className="overflow-x-auto" role="status" aria-label={t('Loading…', 'جارٍ التحميل…')}>
            <table className="w-full text-sm">
              <thead className="bg-surface-card-muted text-xs font-medium text-text-muted">{head}</thead>
              <tbody className="divide-y divide-border-subtle">
                {Array.from({ length: 4 }).map((_, rowIdx) => (
                  <tr key={`sk-${rowIdx}`}>
                    {Array.from({ length: 6 }).map((__, colIdx) => (
                      <td key={colIdx} className="px-5 py-3.5">
                        <Skeleton height={14} width={colIdx === 0 ? '70%' : '55%'} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : q.isError ? null : rows.length === 0 ? (
          <EmptyState
            data-testid="client-settlements-empty"
            icon={<i className="fa-solid fa-scale-balanced text-2xl" aria-hidden="true" />}
            title={t('No settlements yet.', 'لا توجد تسويات بعد.')}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-sm" data-testid="client-settlements-table">
              <thead className="bg-surface-card-muted text-xs font-medium text-text-muted">{head}</thead>
              <tbody className="divide-y divide-border-subtle">
                {rows.map((s) => (
                  <tr key={s.id} className="transition-colors hover:bg-surface-hover">
                    <td className="px-5 py-3.5 font-mono font-semibold text-text-strong">
                      <Link
                        to={`/settlements/${s.id}`}
                        className="text-brand-700 no-underline hover:text-brand-800 hover:underline"
                        data-testid="client-settlement-link"
                      >
                        {s.number}
                      </Link>
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={SETTLEMENT_BADGE_KEY[s.status]} isArabic={isArabic}>
                        {t(CLIENT_SETTLEMENT_STATUS_LABEL[s.status].en, CLIENT_SETTLEMENT_STATUS_LABEL[s.status].ar)}
                      </StatusBadge>
                    </td>
                    <td className="px-5 py-3.5 text-text-body">
                      {day(s.periodFrom)} → {day(s.periodTo)}
                    </td>
                    <td className="px-5 py-3.5 text-end tabular-nums text-text-body">{s.codTotal}</td>
                    <td className="px-5 py-3.5 text-end tabular-nums text-text-body">{s.chargesTotal}</td>
                    <td
                      className="px-5 py-3.5 text-end font-medium tabular-nums text-text-strong"
                      data-testid="client-settlement-row-net"
                    >
                      {s.net}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-text-strong">{children}</dd>
    </div>
  );
}

/** FIN-0142 and FIN-0218: one settlement, its statement, export and printable view. */
export function ClientSettlementDetailPage({ print = false }: { print?: boolean }): ReactElement {
  const { id = '' } = useParams<{ id: string }>();
  const isArabic = isClientArabic();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [exportError, setExportError] = useState(false);
  const q = useQuery({ queryKey: ['client-settlements', id], queryFn: () => fetchClientSettlement(id), enabled: !!id });
  const s = q.data;
  const dir = isArabic ? 'rtl' : 'ltr';

  if (q.isLoading) {
    return (
      <div className="ds5-text space-y-5 animate-enter" dir={dir} role="status" aria-label={t('Loading…', 'جارٍ التحميل…')}>
        <Skeleton height={28} width="40%" />
        <Skeleton height={140} />
        <Skeleton height={220} />
      </div>
    );
  }
  if (!s) {
    return (
      <div className="ds5-text space-y-5 animate-enter" dir={dir}>
        <Alert variant="error" title={t('Settlement not found.', 'التسوية غير موجودة.')} />
      </div>
    );
  }

  const statusLabel = t(CLIENT_SETTLEMENT_STATUS_LABEL[s.status].en, CLIENT_SETTLEMENT_STATUS_LABEL[s.status].ar);

  return (
    <div className="ds5-text space-y-5 animate-enter" dir={dir}>
      <Link
        to="/settlements"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-text-muted no-underline transition-colors hover:text-text-strong print:hidden"
      >
        <i className={`fa-solid ${isArabic ? 'fa-arrow-right' : 'fa-arrow-left'} text-xs`} aria-hidden="true" />
        {t('All settlements', 'كل التسويات')}
      </Link>

      <ListPageHeader
        className="print:hidden"
        icon="fa-scale-balanced"
        title={`${t('Settlement', 'تسوية')} ${s.number}`}
      />

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {print ? (
          <>
            <ClientLinkButton to={`/settlements/${s.id}`}>{t('Back', 'رجوع')}</ClientLinkButton>
            <Button
              variant="primary"
              size="md"
              data-testid="client-settlement-print"
              onClick={() => window.print()}
              startIcon={<i className="fa-solid fa-print text-xs" aria-hidden="true" />}
            >
              {t('Print', 'طباعة')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              size="md"
              data-testid="client-settlement-export"
              onClick={() => {
                setExportError(false);
                downloadClientSettlement(s.id, s.number).catch(() => setExportError(true));
              }}
              startIcon={<i className="fa-solid fa-file-export text-xs" aria-hidden="true" />}
            >
              {t('Export Excel', 'تصدير Excel')}
            </Button>
            <ClientLinkButton to={`/settlements/${s.id}/print`} data-testid="client-settlement-print-link">
              {t('Printable view', 'نسخة للطباعة')}
            </ClientLinkButton>
          </>
        )}
      </div>
      {exportError ? <Alert variant="error" title={t('The export failed.', 'فشل التصدير.')} className="print:hidden" /> : null}

      {print ? (
        <PrintDocument
          className="settlement-print-area"
          isArabic={isArabic}
          title={t('Settlement', 'تسوية')}
          number={s.number}
          facts={[
            { label: t('Status', 'الحالة'), value: <span data-testid="client-settlement-status">{statusLabel}</span> },
            { label: t('Period', 'الفترة'), value: <span dir="ltr">{`${day(s.periodFrom)} → ${day(s.periodTo)}`}</span> },
            { label: t('Payment reference', 'مرجع الدفع'), value: s.paymentReference ?? '—' },
          ]}
          result={clientOwesText(s.net, s.whoOwes, isArabic)}
          resultTestId="client-settlement-owes"
        >
          <ClientStatementView statement={s.statement} isArabic={isArabic} printAll />
        </PrintDocument>
      ) : (
      <Card padding="none" className="settlement-print-area overflow-hidden">
        <Card.Body className="space-y-5">
          <h1 className="hidden text-xl font-bold text-text-strong print:block">
            {t('Settlement', 'تسوية')} {s.number}
          </h1>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <DetailRow label={t('Status', 'الحالة')}>
              <span data-testid="client-settlement-status">
                <StatusBadge status={SETTLEMENT_BADGE_KEY[s.status]} isArabic={isArabic}>
                  {statusLabel}
                </StatusBadge>
              </span>
            </DetailRow>
            <DetailRow label={t('Period', 'الفترة')}>
              {day(s.periodFrom)} → {day(s.periodTo)}
            </DetailRow>
            <DetailRow label={t('Payment reference', 'مرجع الدفع')}>{s.paymentReference ?? '—'}</DetailRow>
            <DetailRow label={t('Result', 'النتيجة')}>
              <span data-testid="client-settlement-owes">{clientOwesText(s.net, s.whoOwes, isArabic)}</span>
            </DetailRow>
          </dl>
          {s.cancelReason ? (
            <Alert variant="error" title={`${t('Cancelled', 'ملغاة')}: ${s.cancelReason}`} />
          ) : null}
          <ClientStatementView statement={s.statement} isArabic={isArabic} printAll={print} />
        </Card.Body>
      </Card>
      )}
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

export function ClientSettlementPrintPage(): ReactElement {
  return <ClientSettlementDetailPage print />;
}
