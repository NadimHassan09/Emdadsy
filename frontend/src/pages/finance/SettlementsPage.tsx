import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { SettlementsApi, type SettlementListItem, type SettlementStatus } from '../../api/settlements';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { Button } from '../../components/Button';
import { DataTable, type Column } from '../../components/DataTable';
import { FinanceNav } from '../../components/finance/FinanceNav';
import { SettlementStatusBadge, useFinanceLabels, usd } from '../../components/finance/finance-ui';
import { Modal } from '../../components/Modal';
import { SelectField } from '../../components/SelectField';
import { useToast } from '../../components/ToastProvider';
import { useAuth } from '../../auth/AuthContext';

const PAGE_SIZE = 50;

/** All settlements, filterable by client and status, and the start of a new one. */
export function SettlementsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { L, t, isArabic } = useFinanceLabels();
  const canManage = user?.role === 'super_admin' || user?.role === 'finance';
  const [status, setStatus] = useState<SettlementStatus | ''>('');
  const [companyId, setCompanyId] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [newCompanyId, setNewCompanyId] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const companies = useQuery({ queryKey: ['companies', 'all'], queryFn: () => CompaniesApi.list({ includeAll: true }) });
  const list = useQuery({
    queryKey: ['settlements', 'list', { status, companyId, page }],
    queryFn: () =>
      SettlementsApi.list({
        status: status || undefined,
        companyId: companyId || undefined,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
  });

  const create = useMutation({
    mutationFn: () => SettlementsApi.create(newCompanyId, idempotencyKey),
    onSuccess: (s) => {
      setCreateOpen(false);
      setIdempotencyKey(crypto.randomUUID());
      navigate(`/finance/settlements/${s.id}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const companyOptions = [
    { value: '', label: t('All clients', 'كل العملاء') },
    ...(companies.data ?? []).map((c) => ({ value: c.id, label: c.name })),
  ];
  const statusOptions = [
    { value: '', label: t('All statuses', 'كل الحالات') },
    ...(['draft', 'issued', 'settled', 'cancelled'] as const).map((s) => ({ value: s, label: L(s) })),
  ];

  const columns: Column<SettlementListItem>[] = [
    { header: L('number'), accessor: (r) => <span className="font-mono">{r.number}</span> },
    { header: L('client'), accessor: (r) => r.companyName },
    { header: L('status'), accessor: (r) => <SettlementStatusBadge status={r.status} /> },
    { header: L('totalCod'), accessor: (r) => usd(r.summary?.totalCod), className: 'text-end tabular-nums' },
    { header: L('totalFees'), accessor: (r) => usd(r.summary?.totalFees), className: 'text-end tabular-nums' },
    {
      header: L('net'),
      accessor: (r) => (
        <strong className={Number(r.net) < 0 ? 'text-red-600 dark:text-red-400' : ''}>{usd(r.net)}</strong>
      ),
      className: 'text-end tabular-nums',
    },
    { header: L('reference'), accessor: (r) => r.reference ?? '—' },
    {
      header: t('Date', 'التاريخ'),
      accessor: (r) => new Date(r.settledAt ?? r.issuedAt ?? r.createdAt).toLocaleDateString(isArabic ? 'ar' : 'en-GB'),
    },
  ];

  return (
    <AdminListPageShell
      icon="Reports"
      title={L('settlements')}
      isArabic={isArabic}
      showSectionNav={false}
      actions={
        canManage ? (
          <Button variant="brand" onClick={() => setCreateOpen(true)}>
            {L('newSettlement')}
          </Button>
        ) : undefined
      }
    >
      <FinanceNav />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
        <SelectField
          label={L('client')}
          value={companyId}
          onChange={(e) => {
            setCompanyId(e.target.value);
            setPage(1);
          }}
          options={companyOptions}
        />
        <SelectField
          label={L('status')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as SettlementStatus | '');
            setPage(1);
          }}
          options={statusOptions}
        />
      </div>
      {list.error ? <Alert variant="error" title={(list.error as Error).message} /> : null}
      <DataTable
        columns={columns}
        rows={list.data?.items ?? []}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        onRowClick={(r) => navigate(`/finance/settlements/${r.id}`)}
        empty={t('No settlements yet.', 'لا توجد تسويات بعد.')}
        serverPagination={{
          total: list.data?.total ?? 0,
          page,
          pageSize: PAGE_SIZE,
          onPageChange: setPage,
          onPageSizeChange: () => undefined,
          pageSizeOptions: [PAGE_SIZE],
        }}
      />

      <Modal
        open={createOpen}
        onClose={() => !create.isPending && setCreateOpen(false)}
        title={L('newSettlement')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={create.isPending}>
              {L('cancel')}
            </Button>
            <Button variant="brand" loading={create.isPending} disabled={!newCompanyId} onClick={() => create.mutate()}>
              {t('Build draft', 'إنشاء مسودة')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-text-muted">
            {t(
              'The draft takes every finished order, fee and correction of this client that is not settled yet. You can review and change it before issuing.',
              'تأخذ المسودة كل الطلبات المنتهية والرسوم والتصحيحات غير المسوّاة لهذا العميل. يمكنك مراجعتها وتعديلها قبل الإصدار.',
            )}
          </p>
          <SelectField
            label={L('client')}
            required
            value={newCompanyId}
            onChange={(e) => setNewCompanyId(e.target.value)}
            options={[{ value: '', label: t('Choose a client', 'اختر عميلاً') }, ...companyOptions.slice(1)]}
          />
        </div>
      </Modal>
    </AdminListPageShell>
  );
}
