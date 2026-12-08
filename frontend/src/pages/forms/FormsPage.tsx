import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { Alert, Card, TableFooterPagination } from '@ds';
import { Button as DsButton, Field, FilterBar, Input, RowMenu, Sheet, StatusPill, type FilterChip } from '@ds5';
import { FormsApi, type LeadFormSubmission } from '../../api/forms';
import { AdminListPageShell } from '../../components/AdminListPageShell';
import { ConfirmModal } from '../../components/ConfirmModal';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { useAuth } from '../../auth/AuthContext';
import { useFilters } from '../../hooks/useFilters';
import { readListUiCache } from '../../../../shared/design-system-next/hooks/listUiCache';
import {
  TASK_LIST_DEFAULT_PAGE_SIZE,
  useServerPagination,
} from '../../hooks/useServerPagination';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { useDebounced } from '../../lib/useDebounced';

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

export function FormsPage() {
  const { t, isArabic } = useWmsTranslation();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canDelete = user?.role === 'super_admin';

  const [detail, setDetail] = useState<LeadFormSubmission | null>(null);
  const [toDelete, setToDelete] = useState<LeadFormSubmission | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const initialFilters = useMemo(
    () => ({
      search: readListUiCache<string>(`${pathname}::search`) ?? '',
      createdFrom: readListUiCache<string>(`${pathname}::createdFrom`) ?? '',
      createdTo: readListUiCache<string>(`${pathname}::createdTo`) ?? '',
    }),
    [pathname],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch, resetFilters } =
    useFilters(initialFilters);
  // v5: filters apply on change; the typed search is debounced.
  const debouncedSearch = useDebounced(draftFilters.search, 350);
  useEffect(() => {
    if (debouncedSearch !== draftFilters.search || debouncedSearch === appliedFilters.search) return;
    applyPatch({});
  }, [debouncedSearch, draftFilters.search, appliedFilters.search, applyPatch]);

  const listParams = useMemo(
    () => ({
      search: appliedFilters.search.trim() || undefined,
      createdFrom: appliedFilters.createdFrom || undefined,
      createdTo: appliedFilters.createdTo || undefined,
    }),
    [appliedFilters],
  );

  const pagination = useServerPagination<LeadFormSubmission>({
    filterKey: listParams,
    queryKey: QK.forms.list(listParams),
    fetchPage: (offset, limit) => FormsApi.list({ ...listParams, offset, limit }),
    defaultPageSize: TASK_LIST_DEFAULT_PAGE_SIZE,
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => FormsApi.remove(id),
    onSuccess: () => {
      toast.success(t(['Submission deleted.', 'تم حذف النموذج.']));
      qc.invalidateQueries({ queryKey: QK.forms.all, exact: false });
      setToDelete(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const colCount = canDelete ? 7 : 6;

  const chips: FilterChip[] = (
    [
      ['search', t(['Search', 'بحث'])],
      ['createdFrom', t(['From date', 'من تاريخ'])],
      ['createdTo', t(['To date', 'إلى تاريخ'])],
    ] as const
  )
    .filter(([key]) => appliedFilters[key].trim())
    .map(([key, label]) => ({ key, label, value: appliedFilters[key], onRemove: () => applyPatch({ [key]: '' }) }));
  const moreCount = [appliedFilters.createdFrom, appliedFilters.createdTo].filter(Boolean).length;

  return (
    <AdminListPageShell
      icon="fa-clipboard-list"
      title={t(['Forms', 'النماذج'])}
      subtitle={t([
        'Form submissions captured from landing pages.',
        'النماذج المُرسلة من صفحات الهبوط.',
      ])}
      isArabic={isArabic}
    >
      <FilterBar
        search={{
          value: draftFilters.search,
          onChange: (v) => setDraft({ search: v }),
          placeholder: t(['Name, phone, email, or activity type', 'الاسم أو الهاتف أو البريد أو نوع النشاط']),
          label: t(['Search', 'بحث']),
        }}
        moreLabel={t(['More filters', 'فلاتر أخرى'])}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        resetLabel={t(['Reset filters', 'إعادة تعيين الفلاتر'])}
        onResetAll={resetFilters}
        removeLabel={(l) => (isArabic ? `إزالة فلتر ${l}` : `Remove ${l} filter`)}
      />

      <Sheet
        open={moreOpen}
        title={t(['More filters', 'فلاتر أخرى'])}
        onClose={() => setMoreOpen(false)}
        closeLabel={t(['Close', 'إغلاق'])}
        footer={
          <DsButton variant="primary" onClick={() => setMoreOpen(false)}>
            {t(['Done', 'تم'])}
          </DsButton>
        }
      >
        <Field label={t(['From date', 'من تاريخ'])} htmlFor="forms-filter-from">
          <Input id="forms-filter-from" type="date" value={draftFilters.createdFrom} onChange={(e) => applyPatch({ createdFrom: e.target.value })} />
        </Field>
        <Field label={t(['To date', 'إلى تاريخ'])} htmlFor="forms-filter-to">
          <Input id="forms-filter-to" type="date" value={draftFilters.createdTo} onChange={(e) => applyPatch({ createdTo: e.target.value })} />
        </Field>
      </Sheet>

      {pagination.isError ? (
        <Alert
          variant="error"
          title={t(['Failed to load submissions', 'فشل تحميل النماذج'])}
          description={t([
            'There was a problem retrieving lead submissions. Check your connection and try again.',
            'حدثت مشكلة في جلب النماذج. تحقق من اتصالك وأعد المحاولة.',
          ])}
          className="mb-4"
        >
          <Alert.Action onClick={() => pagination.refetch()}>
            {t(['Retry', 'إعادة المحاولة'])}
          </Alert.Action>
        </Alert>
      ) : null}

      <Card className="overflow-hidden" padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-card-muted text-xs uppercase text-text-muted font-semibold">
              <tr>
                <th className="px-5 py-3 text-start">{t(['Full name', 'الاسم الكامل'])}</th>
                <th className="px-5 py-3 text-start">{t(['Phone', 'الهاتف'])}</th>
                <th className="px-5 py-3 text-start">{t(['Email', 'البريد الإلكتروني'])}</th>
                <th className="px-5 py-3 text-start">{t(['Activity type', 'نوع النشاط'])}</th>
                <th className="px-5 py-3 text-start">{t(['Message', 'الرسالة'])}</th>
                <th className="px-5 py-3 text-end">{t(['Submitted at', 'تاريخ الإرسال'])}</th>
                {canDelete ? (
                  <th className="px-5 py-3 text-end">{t(['Actions', 'إجراءات'])}</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {pagination.isInitialLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={`sk-${i}`} className="animate-pulse">
                    <td className="px-5 py-3.5" colSpan={colCount}>
                      <div className="h-4 w-full max-w-xl rounded bg-skeleton-base" />
                    </td>
                  </tr>
                ))
              ) : pagination.rows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-5 py-10 text-center text-text-faint text-sm">
                    {t(['No submissions match the filters.', 'لا توجد نماذج مطابقة للفلاتر.'])}
                  </td>
                </tr>
              ) : (
                pagination.rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => setDetail(row)}
                    className="hover:bg-surface-hover transition-colors group cursor-pointer"
                  >
                    <td className="px-5 py-3.5 font-semibold text-text-strong">
                      {row.fullName || '—'}
                    </td>
                    <td className="px-5 py-3.5 text-text-body font-mono text-xs" dir="ltr">
                      {row.phone || '—'}
                    </td>
                    <td className="px-5 py-3.5 text-text-body text-xs" dir="ltr">
                      {row.email || '—'}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusPill tone="neutral">{row.activityType}</StatusPill>
                    </td>
                    <td className="px-5 py-3.5 text-text-body">
                      <span
                        className="block max-w-[260px] truncate text-xs"
                        title={row.message ?? ''}
                      >
                        {row.message?.trim() || '—'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-end text-text-muted text-xs">
                      {formatDateTime(row.createdAt)}
                    </td>
                    {canDelete ? (
                      <td
                        className="px-5 py-3.5 text-end"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <RowMenu
                          label={t(['Open actions', 'فتح الإجراءات'])}
                          items={[{ key: 'delete', icon: 'trash', danger: true, label: t(['Delete', 'حذف']), onClick: () => setToDelete(row) }]}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TableFooterPagination pagination={pagination.serverPagination} isArabic={isArabic} />
      </Card>

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={t(['Submission details', 'تفاصيل النموذج'])}
        widthClass="max-w-6xl w-full min-h-[70vh]"
      >
        {detail ? (
          <dl className="space-y-5 text-base">
            <DetailRow label={t(['Full name', 'الاسم الكامل'])} value={detail.fullName} />
            <DetailRow label={t(['Phone', 'الهاتف'])} value={detail.phone} ltr />
            <DetailRow label={t(['Email', 'البريد الإلكتروني'])} value={detail.email} ltr />
            <DetailRow label={t(['Activity type', 'نوع النشاط'])} value={detail.activityType} />
            <DetailRow
              label={t(['Message', 'الرسالة'])}
              value={detail.message?.trim() || '—'}
            />
            <DetailRow
              label={t(['Submitted at', 'تاريخ الإرسال'])}
              value={formatDateTime(detail.createdAt)}
            />
          </dl>
        ) : null}
      </Modal>

      <ConfirmModal
        open={!!toDelete}
        title={t(['Delete submission', 'حذف النموذج'])}
        confirmLabel={t(['Delete', 'حذف'])}
        cancelLabel={t(['Cancel', 'إلغاء'])}
        danger
        loading={deleteMut.isPending}
        onClose={() => !deleteMut.isPending && setToDelete(null)}
        onConfirm={() => toDelete && deleteMut.mutate(toDelete.id)}
      >
        {toDelete ? (
          <p>
            {t(['Permanently delete the submission from ', 'حذف النموذج نهائياً من '])}
            <span className="font-semibold">{toDelete.fullName}</span>
            {t([' ? This cannot be undone.', ' ؟ لا يمكن التراجع عن ذلك.'])}
          </p>
        ) : null}
      </ConfirmModal>
    </AdminListPageShell>
  );
}

function DetailRow({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="flex flex-col gap-1 border-b border-border-subtle pb-3">
      <dt className="text-sm font-semibold uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="whitespace-pre-wrap text-lg text-text-strong" dir={ltr ? 'ltr' : undefined}>
        {value}
      </dd>
    </div>
  );
}
