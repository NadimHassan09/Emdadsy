import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../api/companies';
import { DocumentsApi, type ContractGenerationFilter, type ContractGenerationStatus, type DocumentLang } from '../api/documents';
import { FinalContractsApi, type FinalContractRow } from '../api/final-contracts';
import { Alert } from '@ds';
import { Button as DsButton, Field, FilterBar, Input, RowMenu, Select, Sheet, StatusPill, type FilterChip } from '@ds5';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { CreateFinalContractModal } from '../components/final-contracts/CreateFinalContractModal';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useWmsTranslation } from '../lib/ui-i18n';
import { useDebounced } from '../lib/useDebounced';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

type FinalContractFilters = {
  search: string;
  companyId: string;
  generationStatus: string;
  issueFrom: string;
  issueTo: string;
};

function generationStatusLabel(
  status: ContractGenerationStatus,
  t: (message: [string, string]) => string,
): string {
  if (status === 'complete') return t(['Complete', 'مكتمل']);
  if (status === 'partial') return t(['Partial', 'جزئي']);
  return t(['Not generated', 'لم يُنشأ']);
}

function generationStatusTone(status: ContractGenerationStatus) {
  if (status === 'complete') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  return 'neutral' as const;
}

export function FinalContractPage() {
  const { t, isArabic } = useWmsTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editContract, setEditContract] = useState<FinalContractRow | null>(null);

  const initialFilters = useMemo<FinalContractFilters>(
    () => ({
      search: '',
      companyId: '',
      generationStatus: '',
      issueFrom: '',
      issueTo: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch, resetFilters } =
    useFilters(initialFilters);
  const [moreOpen, setMoreOpen] = useState(false);
  // v5: filters apply on change; the typed search is debounced.
  const debouncedSearch = useDebounced(draftFilters.search, 350);
  useEffect(() => {
    if (debouncedSearch !== draftFilters.search || debouncedSearch === appliedFilters.search) return;
    applyPatch({});
  }, [debouncedSearch, draftFilters.search, appliedFilters.search, applyPatch]);

  const listParams = useMemo(
    () => ({
      companyId: appliedFilters.companyId || undefined,
      search: appliedFilters.search.trim() || undefined,
      generationStatus: (appliedFilters.generationStatus.trim() || undefined) as
        | ContractGenerationFilter
        | undefined,
      issueFrom: appliedFilters.issueFrom.trim() || undefined,
      issueTo: appliedFilters.issueTo.trim() || undefined,
    }),
    [appliedFilters],
  );

  const pagination = useChunkedServerPagination<FinalContractRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => FinalContractsApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: QK.contractsFinalContract,
    chunkQueryKeyPrefix: 'final-contracts-chunk',
  });

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  async function handleLangAction(row: FinalContractRow, lang: DocumentLang) {
    const key = `${row.id}:${lang}`;
    setBusyKey(key);
    try {
      const slot = lang === 'en' ? row.en : row.ar;
      if (slot) {
        await DocumentsApi.openInNewTab(slot.documentId);
        return;
      }

      const created = await FinalContractsApi.generatePdf(row.id, lang);
      await queryClient.invalidateQueries({ queryKey: QK.contractsFinalContract });
      if (created?.id) await DocumentsApi.openInNewTab(created.id);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t(['Could not open PDF.', 'تعذر فتح PDF.']),
      );
    } finally {
      setBusyKey(null);
    }
  }

  const columns: Column<FinalContractRow>[] = useMemo(
    () => [
      {
        header: t(['Contract #', 'رقم العقد']),
        accessor: (row) => (
          <span className="font-mono font-medium text-text-strong">{row.contractNumber}</span>
        ),
        width: '150px',
      },
      {
        header: t(['Status', 'الحالة']),
        accessor: (row) => (
          <StatusPill tone={generationStatusTone(row.generationStatus)}>{generationStatusLabel(row.generationStatus, t)}</StatusPill>
        ),
        width: '120px',
      },
      {
        header: t(['Client', 'العميل']),
        accessor: (row) => row.company.name,
        width: '150px',
      },
      {
        header: t(['Client company', 'شركة العميل']),
        accessor: (row) => row.clientCompanyName,
        width: '180px',
      },
      {
        header: t(['Issue date', 'تاريخ الإصدار']),
        accessor: (row) => row.issueDate,
        width: '120px',
      },
      {
        header: t(['English PDF', 'PDF إنجليزي']),
        accessor: (row) => (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busyKey === `${row.id}:en`}
            onClick={(event) => {
              event.stopPropagation();
              void handleLangAction(row, 'en');
            }}
          >
            {row.en ? t(['Open PDF', 'فتح PDF']) : t(['Create PDF', 'إنشاء PDF'])}
          </Button>
        ),
        width: '120px',
        className: 'text-right',
      },
      {
        header: t(['Arabic PDF', 'PDF عربي']),
        accessor: (row) => (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busyKey === `${row.id}:ar`}
            onClick={(event) => {
              event.stopPropagation();
              void handleLangAction(row, 'ar');
            }}
          >
            {row.ar ? t(['Open PDF', 'فتح PDF']) : t(['Create PDF', 'إنشاء PDF'])}
          </Button>
        ),
        width: '120px',
        className: 'text-right',
      },
      {
        header: t(['Actions', 'إجراءات']),
        accessor: (row) => (
          <RowMenu
            label={t(['Open actions', 'فتح الإجراءات'])}
            items={[
              {
                key: 'edit',
                label: t(['Edit contract', 'تعديل العقد']),
                onClick: () => setEditContract(row),
              },
            ]}
          />
        ),
        width: '80px',
        className: 'text-right',
      },
    ],
    [busyKey, isArabic],
  );

  const clientRows = companies.data ?? [];
  const generationOptions = [
    { value: 'pending', label: t(['Needs generation', 'يحتاج إنشاء']) },
    { value: 'generated', label: t(['Has PDF', 'يوجد PDF']) },
    { value: 'complete', label: t(['Both languages', 'اللغتان']) },
  ];
  const filterFields: { key: keyof FinalContractFilters; label: string; display?: (v: string) => string }[] = [
    { key: 'search', label: t(['Contract # / client', 'رقم العقد / العميل']) },
    { key: 'companyId', label: t(['Client', 'العميل']), display: (v) => clientRows.find((c) => c.id === v)?.name ?? v },
    { key: 'generationStatus', label: t(['Generation', 'حالة الإنشاء']), display: (v) => generationOptions.find((o) => o.value === v)?.label ?? v },
    { key: 'issueFrom', label: t(['Issue from', 'تاريخ الإصدار من']) },
    { key: 'issueTo', label: t(['Issue to', 'تاريخ الإصدار إلى']) },
  ];
  const chips: FilterChip[] = filterFields
    .filter((f) => String(appliedFilters[f.key]).trim())
    .map((f) => ({
      key: f.key,
      label: f.label,
      value: f.display ? f.display(appliedFilters[f.key]) : appliedFilters[f.key],
      onRemove: () => applyPatch({ [f.key]: '' }),
    }));
  const moreCount = [appliedFilters.issueFrom, appliedFilters.issueTo].filter((v) => String(v).trim()).length;

  const datesFilter = (
    <>
      <Field label={t(['Issue from', 'تاريخ الإصدار من'])} htmlFor="final-filter-from">
        <Input id="final-filter-from" type="date" value={draftFilters.issueFrom} onChange={(e) => applyPatch({ issueFrom: e.target.value })} />
      </Field>
      <Field label={t(['Issue to', 'تاريخ الإصدار إلى'])} htmlFor="final-filter-to">
        <Input id="final-filter-to" type="date" value={draftFilters.issueTo} onChange={(e) => applyPatch({ issueTo: e.target.value })} />
      </Field>
    </>
  );

  return (
    <AdminListPageShell
      icon="fa-file-signature"
      title={t(['Final contracts', 'العقود النهائية'])}
      isArabic={isArabic}
      actions={
        <Button type="button" onClick={() => setCreateOpen(true)}>
          {t(['+ Create final contract', '+ إنشاء عقد نهائي'])}
        </Button>
      }
    >
      {pagination.isError && (
        <Alert
          variant="error"
          title={t(['Failed to load final contracts', 'فشل تحميل العقود النهائية'])}
          description={t([
            'There was a problem retrieving final warehouse contracts.',
            'حدثت مشكلة أثناء جلب عقود المستودع النهائية.',
          ])}
          className="mb-4"
          onDismiss={() => pagination.refetch()}
        >
          <Alert.Action onClick={() => pagination.refetch()}>
            {t(['Retry', 'إعادة المحاولة'])}
          </Alert.Action>
        </Alert>
      )}

      <FilterBar
        search={{
          value: draftFilters.search,
          onChange: (v) => setDraft({ search: v }),
          placeholder: t(['Search…', 'ابحث…']),
          label: t(['Contract # / client', 'رقم العقد / العميل']),
        }}
        quick={
          <>
            <ClientFilterSelect
              label={t(['Client', 'العميل'])}
              allLabel={t(['All clients', 'كل العملاء'])}
              clients={clientRows}
              value={draftFilters.companyId}
              onChange={(companyId) => applyPatch({ companyId })}
            />
            <Select aria-label={t(['Generation', 'حالة الإنشاء'])} value={draftFilters.generationStatus} onChange={(e) => applyPatch({ generationStatus: e.target.value })}>
              <option value="">{t(['All statuses', 'كل الحالات'])}</option>
              {generationOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </>
        }
        moreLabel={t(['More filters', 'فلاتر أخرى'])}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{
          companyId: (close) => (
          <ClientFilterSelect
            inTag
            label={t(['Client', 'العميل'])}
            allLabel={t(['All clients', 'كل العملاء'])}
            clients={clientRows}
            value={draftFilters.companyId}
            onChange={(id) => {
              applyPatch({ companyId: id });
              close();
            }}
          />
        ),
          issueFrom: () => datesFilter,
          issueTo: () => datesFilter,
        }}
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
        {datesFilter}
      </Sheet>

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(row) => row.id}
        serverPagination={pagination.serverPagination}
        loading={pagination.isInitialLoading}
        empty={t([
          'No final contracts match the filters.',
          'لا توجد عقود نهائية مطابقة للفلاتر.',
        ])}
        labels={{
          rowsSuffix: t(['rows', 'صف']),
          resultsSuffix: t(['results', 'نتيجة']),
          ofWord: t(['of', 'من']),
          previous: t(['Previous', 'السابق']),
          next: t(['Next', 'التالي']),
          rowsPerPageAria: t(['Rows per page', 'عدد الصفوف لكل صفحة']),
        }}
      />

      <CreateFinalContractModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: QK.contractsFinalContract })}
      />

      <CreateFinalContractModal
        open={!!editContract}
        contract={editContract}
        onClose={() => setEditContract(null)}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: QK.contractsFinalContract })}
      />
    </AdminListPageShell>
  );
}
