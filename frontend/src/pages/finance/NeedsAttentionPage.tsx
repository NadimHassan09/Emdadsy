import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Card, ListPageHeader } from '@ds';

import { CompaniesApi } from '../../api/companies';
import { MissingValuesApi, type MissingValueRow, type MissingValuesQuery } from '../../api/finance';
import { Button } from '../../components/Button';
import { Column, DataTable } from '../../components/DataTable';
import { useToast } from '../../components/ToastProvider';
import {
  bulkCorrectionProblem,
  editLinkForMissingValue,
  isSelectableMissingValue,
  missingValueReason,
} from '../../lib/missing-values';
import { ClientFilterSelect } from '../../components/ClientFilterSelect';

const PAGE_SIZE = 50;

/**
 * FIN-0009 (D-009): financial values that were missing and replaced by a safe default.
 * Staff filter the list, tick rows and correct them together, with a reason (audited).
 * Empty until later milestones start flagging their fields.
 */
export function NeedsAttentionPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const qc = useQueryClient();

  const [status, setStatus] = useState<'open' | 'resolved' | 'all'>('open');
  const [companyId, setCompanyId] = useState('');
  const [field, setField] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');

  const params: MissingValuesQuery = {
    status,
    companyId: companyId || undefined,
    field: field || undefined,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  };
  const listQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['finance', 'missing-values', params],
    queryFn: () => MissingValuesApi.missingValues(params),
  });
  const fieldsQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: ['finance', 'missing-values', 'fields'],
    queryFn: () => MissingValuesApi.missingValueFields(),
  });
  const companiesQuery = useQuery({
    queryKey: ['companies', 'needs-attention'],
    queryFn: () => CompaniesApi.list(),
  });

  const rows = listQuery.data?.items ?? [];
  const counts = listQuery.data?.counts;
  const fieldLabel = useMemo(() => {
    const map = new Map((fieldsQuery.data ?? []).map((f) => [f.key, isArabic ? f.label.ar : f.label.en]));
    return (row: MissingValueRow) => map.get(`${row.entityType}.${row.field}`) ?? row.field;
  }, [fieldsQuery.data, isArabic]);

  const correct = useMutation({
    mutationFn: () => MissingValuesApi.bulkCorrect({ ids: [...selected], value: value.trim(), reason: reason.trim() }),
    onSuccess: (res) => {
      toast.success(t(`${res.updated} value(s) corrected.`, `تم تصحيح ${res.updated} قيمة.`));
      setSelected(new Set());
      setValue('');
      setReason('');
      void qc.invalidateQueries({ queryKey: ['finance', 'missing-values'] });
    },
    onError: (err: { response?: { data?: { error?: { message?: string }; message?: string } } }) => {
      toast.error(
        err.response?.data?.error?.message ?? err.response?.data?.message ?? t('Correction failed.', 'فشل التصحيح.'),
      );
    },
  });

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const selectable = rows.filter(isSelectableMissingValue);
  const allTicked = selectable.length > 0 && selectable.every((r) => selected.has(r.id));

  const columns: Column<MissingValueRow>[] = [
    {
      header: (
        <input
          type="checkbox"
          aria-label={t('Select all', 'تحديد الكل')}
          checked={allTicked}
          disabled={selectable.length === 0}
          onChange={() =>
            setSelected(allTicked ? new Set() : new Set(selectable.map((r) => r.id)))
          }
        />
      ),
      width: '2.5rem',
      accessor: (row) =>
        isSelectableMissingValue(row) ? (
          <input
            type="checkbox"
            aria-label={t('Select', 'تحديد')}
            checked={selected.has(row.id)}
            onChange={() => toggle(row.id)}
          />
        ) : null,
    },
    { header: t('Client', 'العميل'), accessor: (row) => row.company?.name ?? '—' },
    { header: t('Record', 'السجل'), accessor: (row) => row.entityLabel ?? row.entityId.slice(0, 8) },
    { header: t('Field', 'الحقل'), accessor: (row) => fieldLabel(row) },
    { header: t('Why', 'السبب'), accessor: (row) => missingValueReason(row, isArabic) },
    { header: t('Default used', 'القيمة الافتراضية'), accessor: (row) => row.defaultValue ?? '—' },
    {
      header: t('Status', 'الحالة'),
      accessor: (row) =>
        row.status === 'resolved' ? (
          <span className="text-status-success-fg">
            {t('Corrected', 'مصحح')}{row.dollarsHidden ? '' : `: ${row.correctedValue}`}
          </span>
        ) : row.correctable ? (
          <span className="text-status-warning-fg">{t('Needs value', 'بحاجة لقيمة')}</span>
        ) : editLinkForMissingValue(row) ? (
          <Link className="font-medium text-brand-600 underline" to={editLinkForMissingValue(row)!}>
            {t('Measure and enter on the product', 'قِس المنتج وأدخل القيم عليه')}
          </Link>
        ) : row.dollarsHidden ? (
          <span className="text-text-muted">{t('Only a super admin can correct this price', 'مدير النظام فقط يمكنه تصحيح هذا السعر')}</span>
        ) : (
          <span className="text-text-muted">{t('Not correctable yet', 'لا يمكن تصحيحه بعد')}</span>
        ),
    },
    { header: t('Flagged', 'تاريخ التنبيه'), accessor: (row) => new Date(row.createdAt).toLocaleString() },
  ];

  const problem = bulkCorrectionProblem(selected.size, value, reason, isArabic);

  return (
    <div className="space-y-4">
      <ListPageHeader
        title={t('Needs attention', 'بحاجة لمراجعة')}
        icon="fa-triangle-exclamation"
        subtitle={t(
          'Missing financial values (a safe default was used; correct them here) and received products to measure (enter weight and dimensions on the product).',
          'قيم مالية ناقصة (استُخدمت قيمة افتراضية آمنة؛ صححها هنا) ومنتجات مستلمة بحاجة للقياس (أدخل الوزن والأبعاد على المنتج).',
        )}
      />

      <Card>
        <div className="flex flex-wrap items-end gap-3 p-3">
          <label className="flex flex-col gap-1 text-sm">
            {t('Status', 'الحالة')}
            <select
              className="ed-select ed-select-auto"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as typeof status);
                setPage(1);
                setSelected(new Set());
              }}
            >
              <option value="open">{t('Open', 'مفتوحة')} ({counts?.open ?? 0})</option>
              <option value="resolved">{t('Corrected', 'مصححة')} ({counts?.resolved ?? 0})</option>
              <option value="all">{t('All', 'الكل')} ({counts?.all ?? 0})</option>
            </select>
          </label>
          <div className="flex flex-col gap-1 text-sm">
            {t('Client', 'العميل')}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companiesQuery.data}
              value={companyId}
              onChange={(id) => {
                setCompanyId(id);
                setPage(1);
                setSelected(new Set());
              }}
              className="w-56"
            />
          </div>
          <label className="flex flex-col gap-1 text-sm">
            {t('Field', 'الحقل')}
            <select
              className="ed-select ed-select-auto"
              value={field}
              onChange={(e) => {
                setField(e.target.value);
                setPage(1);
                setSelected(new Set());
              }}
            >
              <option value="">{t('All fields', 'كل الحقول')}</option>
              {(fieldsQuery.data ?? []).map((f) => (
                <option key={f.key} value={f.key.split('.').slice(1).join('.')}>
                  {isArabic ? f.label.ar : f.label.en}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-end gap-3 p-3">
          <span className="text-sm text-text-muted">
            {t(`${selected.size} selected`, `${selected.size} محدد`)}
          </span>
          <label className="flex flex-col gap-1 text-sm">
            {t('Correct value', 'القيمة الصحيحة')}
            <input
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm">
            {t('Reason', 'السبب')}
            <input
              className="rounded-md border border-border-subtle bg-surface px-2 py-1"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button
            type="button"
            disabled={problem !== null || correct.isPending}
            title={problem ?? undefined}
            onClick={() => correct.mutate()}
          >
            {t('Correct selected', 'تصحيح المحدد')}
          </Button>
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={listQuery.isLoading}
        empty={t('Nothing needs attention.', 'لا يوجد ما يحتاج لمراجعة.')}
        serverPagination={{
          page,
          pageSize: PAGE_SIZE,
          total: listQuery.data?.total ?? 0,
          onPageChange: setPage,
          onPageSizeChange: () => undefined,
          pageSizeOptions: [PAGE_SIZE],
        }}
      />
    </div>
  );
}
