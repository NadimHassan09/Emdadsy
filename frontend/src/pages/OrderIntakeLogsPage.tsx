import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { FilterBar, Input, Select, StatusPill } from '@ds5';
import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';

import {
  listOrderIntakeLogs,
  type OrderIntakeChannel,
  type OrderIntakeLogSummary,
  type OrderIntakeOutcome,
} from '../api/order-intake-logs';
import { CompaniesApi } from '../api/companies';
import { useAuth } from '../auth/AuthContext';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { QK } from '../constants/query-keys';
import {
  CHANNEL_LABELS,
  OUTCOME_LABELS,
  channelLabel,
  formatReceivedAt,
  outcomeLabel,
  outcomeTone,
  sentCurrencyLabel,
} from '../lib/order-intake-log-display';
import { defaultHomePath } from '../lib/rbac';
import { useDebounced } from '../lib/useDebounced';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

export function OrderIntakeLogsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [channel, setChannel] = useState('');
  const [outcome, setOutcome] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 350);

  const allowed = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const params = useMemo(() => ({ channel, outcome, companyId, from, to, q }), [channel, outcome, companyId, from, to, q]);

  const listQuery = useInfiniteQuery({
    queryKey: QK.orderIntakeLogs.list(params),
    queryFn: ({ pageParam }) => listOrderIntakeLogs({ ...params, cursor: pageParam || undefined, limit: 50 }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // A refused order sends no live event, so the open page also checks by itself.
    refetchInterval: 15_000,
    enabled: allowed,
  });

  const rows = useMemo(() => (listQuery.data?.pages ?? []).flatMap((p) => p.items), [listQuery.data]);

  const columns: Column<OrderIntakeLogSummary>[] = useMemo(
    () => [
      {
        header: t('Received', 'الاستلام'),
        accessor: (r) => (
          <span className="whitespace-nowrap font-mono text-xs text-text-body">{formatReceivedAt(r.receivedAt)}</span>
        ),
        width: '160px',
      },
      {
        header: t('Channel', 'القناة'),
        accessor: (r) => <span className="whitespace-nowrap text-xs">{channelLabel(r.channel, isArabic)}</span>,
        width: '110px',
      },
      {
        header: t('Client', 'العميل'),
        accessor: (r) => <span className="truncate text-xs">{r.companyName ?? '—'}</span>,
        width: '120px',
      },
      {
        header: t('Outcome', 'النتيجة'),
        accessor: (r) => <StatusPill tone={outcomeTone(r.outcome)}>{outcomeLabel(r.outcome, isArabic)}</StatusPill>,
        width: '100px',
      },
      {
        header: t('HTTP', 'HTTP'),
        accessor: (r) => <span className="font-mono text-xs">{r.statusCode ?? '—'}</span>,
        width: '60px',
      },
      {
        header: t('Order', 'الطلب'),
        accessor: (r) => (
          <div className="min-w-[7rem]">
            {r.omsOrderId && r.orderNumber ? (
              <Link
                to={`/oms/orders/${r.omsOrderId}`}
                className="ed-textbtn font-mono text-xs"
                onClick={(e) => e.stopPropagation()}
              >
                {r.orderNumber}
              </Link>
            ) : (
              <span className="font-mono text-xs">{r.orderNumber ?? '—'}</span>
            )}
            {r.externalOrderId ? (
              <div className="font-mono text-[11px] text-text-muted">{r.externalOrderId}</div>
            ) : null}
          </div>
        ),
        width: '140px',
      },
      {
        header: t('Recipient', 'المستلم'),
        accessor: (r) => (
          <div className="min-w-[8rem]">
            <div className="truncate text-xs text-text-strong">{r.recipientName ?? '—'}</div>
            <div className="font-mono text-[11px] text-text-muted">{r.recipientPhone ?? ''}</div>
          </div>
        ),
      },
      {
        header: t('COD', 'COD'),
        accessor: (r) => (
          <div>
            <span className="font-mono text-xs">{r.codAmount ?? '—'}</span>
            {r.currency ? (
              <div className="whitespace-nowrap text-[11px] text-text-muted">{sentCurrencyLabel(r.currency, isArabic)}</div>
            ) : null}
          </div>
        ),
        width: '96px',
      },
      {
        header: t('Client IP', 'عنوان IP'),
        accessor: (r) => <span className="font-mono text-xs">{r.clientIp ?? '—'}</span>,
        width: '120px',
      },
      {
        header: t('Reason', 'السبب'),
        accessor: (r) => (
          <span className="line-clamp-2 max-w-[18rem] text-xs text-text-body" title={r.errorMessage ?? undefined}>
            {r.errorMessage ?? ''}
          </span>
        ),
      },
    ],
    [isArabic],
  );

  if (user && !allowed) {
    return <Navigate to={defaultHomePath(user.role)} replace />;
  }

  const errMsg = listQuery.error instanceof Error ? listQuery.error.message : null;

  return (
    <AdminListPageShell
      icon="fa-clock-rotate-left"
      title={t('Order intake log', 'سجل استلام الطلبات')}
      subtitle={t(
        'Every attempt to create an order — with everything received. Click a row for the full request.',
        'كل محاولة لإنشاء طلب مع كل البيانات المستلمة. انقر على صف لرؤية الطلب كاملاً.',
      )}
      isArabic={isArabic}
      showSectionNav={false}
    >
      {errMsg ? <p className="mb-3 text-sm text-status-danger-fg">{errMsg}</p> : null}

      <FilterBar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t('Request id, order no., external id, phone, name…', 'معرّف الطلب، رقم الطلب، المعرّف الخارجي، الهاتف، الاسم…'),
          label: t('Search', 'بحث'),
        }}
        quick={
          <>
            <Select aria-label={t('Channel', 'القناة')} value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">{t('All channels', 'كل القنوات')}</option>
              {(Object.keys(CHANNEL_LABELS) as OrderIntakeChannel[]).map((c) => (
                <option key={c} value={c}>
                  {channelLabel(c, isArabic)}
                </option>
              ))}
            </Select>
            <Select aria-label={t('Outcome', 'النتيجة')} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="">{t('All outcomes', 'كل النتائج')}</option>
              {(Object.keys(OUTCOME_LABELS) as OrderIntakeOutcome[]).map((o) => (
                <option key={o} value={o}>
                  {outcomeLabel(o, isArabic)}
                </option>
              ))}
            </Select>
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companiesQuery.data}
              value={companyId}
              onChange={setCompanyId}
            />
            <Input type="date" className="w-40" aria-label={t('Date from', 'من تاريخ')} value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" className="w-40" aria-label={t('Date to', 'إلى تاريخ')} value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        }
        chips={[]}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={() => {
          setChannel('');
          setOutcome('');
          setCompanyId('');
          setFrom('');
          setTo('');
          setSearch('');
        }}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={listQuery.isLoading}
        empty={t('No intake attempts match the current filters.', 'لا توجد محاولات مطابقة للفلاتر الحالية.')}
        onRowClick={(r) => navigate(`/order-intake-logs/${r.id}`)}
        serverPagination={{
          total: rows.length,
          page: 1,
          pageSize: Math.max(rows.length, 1),
          onPageChange: () => undefined,
          onPageSizeChange: () => undefined,
          pageSizeOptions: [Math.max(rows.length, 1)],
        }}
      />

      {listQuery.hasNextPage ? (
        <div className="mt-3 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            loading={listQuery.isFetchingNextPage}
            onClick={() => void listQuery.fetchNextPage()}
          >
            {t('Load more', 'تحميل المزيد')}
          </Button>
        </div>
      ) : null}
    </AdminListPageShell>
  );
}

export default OrderIntakeLogsPage;
