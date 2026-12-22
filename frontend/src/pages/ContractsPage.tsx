import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { CompaniesApi } from '../api/companies';
import {
  DocumentsApi,
  type ContractCatalogRow,
  type ContractGenerationFilter,
  type ContractGenerationStatus,
  type DocumentLang,
  type DocumentReferenceType,
  type DocumentType,
} from '../api/documents';
import { Alert } from '@ds';
import { Button as DsButton, Field, FilterBar, Input, RowMenu, Select, Sheet, StatusPill, type FilterChip } from '@ds5';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { Column, DataTable } from '../components/DataTable';
import { EditDocumentSlotModal } from '../components/documents/EditDocumentSlotModal';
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

type ContractFilters = {
  search: string;
  companyId: string;
  language: string;
  generationStatus: string;
  createdFrom: string;
  createdTo: string;
};

type ContractsRouteKind = 'grn' | 'dn';

function resolveRouteKind(pathname: string): ContractsRouteKind {
  return pathname.startsWith('/contracts/dn') ? 'dn' : 'grn';
}

function documentTypeForRoute(kind: ContractsRouteKind): DocumentType {
  return kind === 'grn' ? 'grn' : 'delivery_note';
}

function referenceTypeForRoute(kind: ContractsRouteKind): DocumentReferenceType {
  return kind === 'grn' ? 'inbound_order' : 'outbound_order';
}

function orderPath(row: ContractCatalogRow): string {
  return row.referenceType === 'inbound_order'
    ? `/orders/inbound/${row.referenceId}`
    : `/orders/outbound/${row.referenceId}`;
}

function primaryDocumentNumber(row: ContractCatalogRow): string {
  return row.en?.documentNumber ?? row.ar?.documentNumber ?? '';
}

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

export function ContractsPage() {
  const { pathname } = useLocation();
  const routeKind = resolveRouteKind(pathname);
  const documentType = documentTypeForRoute(routeKind);
  const referenceType = referenceTypeForRoute(routeKind);
  const { t, isArabic } = useWmsTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editRow, setEditRow] = useState<ContractCatalogRow | null>(null);

  const initialFilters = useMemo<ContractFilters>(
    () => ({
      search: '',
      companyId: '',
      language: '',
      generationStatus: '',
      createdFrom: '',
      createdTo: '',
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
      type: documentType,
      referenceType,
      language: (appliedFilters.language.trim() || undefined) as DocumentLang | undefined,
      generationStatus: (appliedFilters.generationStatus.trim() || undefined) as
        | ContractGenerationFilter
        | undefined,
      createdFrom: appliedFilters.createdFrom.trim() || undefined,
      createdTo: appliedFilters.createdTo.trim() || undefined,
    }),
    [appliedFilters, documentType, referenceType],
  );

  const queryKeyPrefix = useMemo(
    () => (routeKind === 'grn' ? QK.contractsGrn : QK.contractsDn),
    [routeKind],
  );

  const pagination = useChunkedServerPagination<ContractCatalogRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => DocumentsApi.listCatalog({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: queryKeyPrefix,
    chunkQueryKeyPrefix: routeKind === 'grn' ? 'contracts-grn-chunk' : 'contracts-dn-chunk',
  });

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const pageTitle =
    routeKind === 'grn'
      ? t(['Goods receipt notes (GRN)', 'سندات استلام البضاعة (GRN)'])
      : t(['Delivery notes (DN)', 'سندات التسليم (DN)']);

  const emptyMessage =
    routeKind === 'grn'
      ? t(['No GRN slots match the filters.', 'لا توجد GRN مطابقة للفلاتر.'])
      : t(['No delivery note slots match the filters.', 'لا توجد سندات تسليم مطابقة للفلاتر.']);

  async function handleLangAction(row: ContractCatalogRow, lang: DocumentLang) {
    const key = `${row.slotKey}:${lang}`;
    setBusyKey(key);
    try {
      const slot = lang === 'en' ? row.en : row.ar;
      if (slot) {
        await DocumentsApi.openInNewTab(slot.documentId);
        return;
      }

      const created =
        row.type === 'grn'
          ? await DocumentsApi.generateGrn(row.taskId, lang)
          : await DocumentsApi.generateDn(row.taskId, lang);

      await queryClient.invalidateQueries({ queryKey: queryKeyPrefix });
      if (created?.id) await DocumentsApi.openInNewTab(created.id);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t(['Could not open PDF.', 'تعذر فتح PDF.']),
      );
    } finally {
      setBusyKey(null);
    }
  }

  const columns: Column<ContractCatalogRow>[] = useMemo(
    () => [
      {
        header: t(['Contract #', 'رقم العقد']),
        accessor: (row) => {
          const number = primaryDocumentNumber(row);
          return number ? (
            <span className="font-mono font-medium text-text-strong">{number}</span>
          ) : (
            <span className="font-mono text-xs text-text-faint">{t(['Pending', 'معلق'])}</span>
          );
        },
        width: '160px',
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
        width: '160px',
      },
      {
        header: t(['Order', 'الطلب']),
        accessor: (row) =>
          row.orderNumber ? (
            <Link
              to={orderPath(row)}
              className="font-mono text-sm text-status-success-fg hover:underline"
              onClick={(event) => event.stopPropagation()}
            >
              {row.orderNumber}
            </Link>
          ) : (
            <span className="font-mono text-xs text-text-faint">—</span>
          ),
        width: '150px',
      },
      {
        header: t(['Completed', 'تاريخ الإكمال']),
        accessor: (row) =>
          row.completedAt ? new Date(row.completedAt).toLocaleString() : '—',
        width: '170px',
      },
      {
        header: t(['English PDF', 'PDF إنجليزي']),
        accessor: (row) => {
          const key = `${row.slotKey}:en`;
          const existing = row.en;
          return (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={busyKey === key}
              onClick={(event) => {
                event.stopPropagation();
                void handleLangAction(row, 'en');
              }}
            >
              {existing ? t(['Open PDF', 'فتح PDF']) : t(['Create PDF', 'إنشاء PDF'])}
            </Button>
          );
        },
        width: '120px',
        className: 'text-right',
      },
      {
        header: t(['Arabic PDF', 'PDF عربي']),
        accessor: (row) => {
          const key = `${row.slotKey}:ar`;
          const existing = row.ar;
          return (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={busyKey === key}
              onClick={(event) => {
                event.stopPropagation();
                void handleLangAction(row, 'ar');
              }}
            >
              {existing ? t(['Open PDF', 'فتح PDF']) : t(['Create PDF', 'إنشاء PDF'])}
            </Button>
          );
        },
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
                label: t(['Edit fields', 'تعديل الحقول']),
                onClick: () => setEditRow(row),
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
  const languageOptions = [
    { value: 'en', label: 'English' },
    { value: 'ar', label: t(['Arabic', 'العربية']) },
  ];
  const filterFields: { key: keyof ContractFilters; label: string; display?: (v: string) => string }[] = [
    { key: 'search', label: t(['Contract / order #', 'رقم العقد / الطلب']) },
    { key: 'companyId', label: t(['Client', 'العميل']), display: (v) => clientRows.find((c) => c.id === v)?.name ?? v },
    { key: 'generationStatus', label: t(['Generation', 'حالة الإنشاء']), display: (v) => generationOptions.find((o) => o.value === v)?.label ?? v },
    { key: 'language', label: t(['Language', 'اللغة']), display: (v) => languageOptions.find((o) => o.value === v)?.label ?? v },
    { key: 'createdFrom', label: t(['Completed from', 'تاريخ الإكمال من']) },
    { key: 'createdTo', label: t(['Completed to', 'تاريخ الإكمال إلى']) },
  ];
  const chips: FilterChip[] = filterFields
    .filter((f) => String(appliedFilters[f.key]).trim())
    .map((f) => ({
      key: f.key,
      label: f.label,
      value: f.display ? f.display(appliedFilters[f.key]) : appliedFilters[f.key],
      onRemove: () => applyPatch({ [f.key]: '' }),
    }));
  const moreCount = [appliedFilters.language, appliedFilters.createdFrom, appliedFilters.createdTo].filter((v) => String(v).trim()).length;

  const languageFilter = (
    <Field label={t(['Language', 'اللغة'])} htmlFor="contract-filter-language">
      <Select id="contract-filter-language" value={draftFilters.language} onChange={(e) => applyPatch({ language: e.target.value })}>
        <option value="">{t(['All languages', 'كل اللغات'])}</option>
        {languageOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const datesFilter = (
    <>
      <Field label={t(['Completed from', 'تاريخ الإكمال من'])} htmlFor="contract-filter-from">
        <Input id="contract-filter-from" type="date" value={draftFilters.createdFrom} onChange={(e) => applyPatch({ createdFrom: e.target.value })} />
      </Field>
      <Field label={t(['Completed to', 'تاريخ الإكمال إلى'])} htmlFor="contract-filter-to">
        <Input id="contract-filter-to" type="date" value={draftFilters.createdTo} onChange={(e) => applyPatch({ createdTo: e.target.value })} />
      </Field>
    </>
  );

  return (
    <AdminListPageShell
      icon="fa-file-contract"
      title={pageTitle}
      subtitle={
        routeKind === 'grn'
          ? t(['Create or open English and Arabic GRN PDFs.', 'أنشئ أو افتح PDF سندات الاستلام بالإنجليزية والعربية.'])
          : t(['Create or open English and Arabic delivery note PDFs.', 'أنشئ أو افتح PDF سندات التسليم بالإنجليزية والعربية.'])
      }
      isArabic={isArabic}
    >
      {pagination.isError && (
        <Alert
          variant="error"
          title={t(['Failed to load contracts', 'فشل تحميل العقود'])}
          description={t([
            'There was a problem retrieving contract documents.',
            'حدثت مشكلة أثناء جلب مستندات العقود.',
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
          placeholder: t(['Search contract or order…', 'ابحث عن عقد أو طلب…']),
          label: t(['Contract / order #', 'رقم العقد / الطلب']),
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
          language: () => languageFilter,
          createdFrom: () => datesFilter,
          createdTo: () => datesFilter,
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
        {languageFilter}
        {datesFilter}
      </Sheet>

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(row) => row.slotKey}
        serverPagination={pagination.serverPagination}
        loading={pagination.isInitialLoading}
        empty={emptyMessage}
        labels={{
          rowsSuffix: t(['rows', 'صف']),
          resultsSuffix: t(['results', 'نتيجة']),
          ofWord: t(['of', 'من']),
          previous: t(['Previous', 'السابق']),
          next: t(['Next', 'التالي']),
          rowsPerPageAria: t(['Rows per page', 'عدد الصفوف لكل صفحة']),
        }}
      />

      <EditDocumentSlotModal
        open={!!editRow}
        row={editRow}
        onClose={() => setEditRow(null)}
        onSaved={() => void queryClient.invalidateQueries({ queryKey: queryKeyPrefix })}
      />
    </AdminListPageShell>
  );
}
