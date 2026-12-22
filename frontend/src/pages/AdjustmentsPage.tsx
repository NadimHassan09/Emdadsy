import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
  Button,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Field,
  FilterBar,
  Input,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusPill,
  relativeTime,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
} from '@ds5';

import { AdjustmentsApi, type StockAdjustment } from '../api/adjustments';
import { CompaniesApi } from '../api/companies';
import { ProductsApi } from '../api/products';
import { adjustmentStatusLabel } from '../components/adjustments/AdjustmentSummaryCard';
import { NewAdjustmentModal } from '../components/adjustments/NewAdjustmentModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';
import { useFilters } from '../hooks/useFilters';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

type AdjListDraft = {
  adjustmentId: string;
  productId: string;
  clientId: string;
  lotId: string;
  createdFrom: string;
  createdTo: string;
};

export function AdjustmentsPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkAdjustmentId = searchParams.get('adjustmentId')?.trim() || '';
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [draftDeleteTarget, setDraftDeleteTarget] = useState<StockAdjustment | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!deepLinkAdjustmentId) return;
    const next = new URLSearchParams(searchParams);
    next.delete('adjustmentId');
    setSearchParams(next, { replace: true });
    navigate(`/inventory/adjustments/${deepLinkAdjustmentId}`);
  }, [deepLinkAdjustmentId, navigate, searchParams, setSearchParams]);

  const { warehouseId: wid } = useDefaultWarehouseId();

  const initialAdj = useMemo<AdjListDraft>(
    () => ({
      adjustmentId: '',
      productId: '',
      clientId: '',
      lotId: '',
      createdFrom: '',
      createdTo: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(initialAdj);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const listParams = useMemo(
    () => ({
      warehouseId: wid || undefined,
      companyId: appliedFilters.clientId || undefined,
      adjustmentId: appliedFilters.adjustmentId.trim() || undefined,
      productId: appliedFilters.productId || undefined,
      lotId: appliedFilters.lotId.trim() || undefined,
      createdFrom: appliedFilters.createdFrom.trim() || undefined,
      createdTo: appliedFilters.createdTo.trim() || undefined,
      limit: 100,
    }),
    [appliedFilters, wid],
  );

  const list = useQuery({ placeholderData: keepPreviousData,
    queryKey: [...QK.adjustments, listParams],
    queryFn: () => AdjustmentsApi.list(listParams),
    enabled: !!wid,
  });

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const companyList = companies.data ?? [];

  const productDraftOptions = useQuery({
    queryKey: [...QK.products, 'adjustments-draft-products', draftFilters.clientId || '__all__'],
    queryFn: () =>
      ProductsApi.list({
        companyId: draftFilters.clientId || undefined,
        limit: 300,
      }),
    enabled: !!wid,
    staleTime: 5 * 60_000,
  });

  const discardDraftMut = useMutation({
    mutationFn: AdjustmentsApi.cancel,
    onSuccess: () => {
      toast.success(t('Draft deleted.', 'تم حذف المسودة.'));
      qc.invalidateQueries({ queryKey: QK.adjustments });
      setDraftDeleteTarget(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const adjustmentCols: DataColumn<StockAdjustment>[] = [
    { key: 'client', label: t('Client name', 'اسم العميل'), render: (a) => <b>{a.company?.name ?? '—'}</b> },
    {
      key: 'status',
      label: t('Status', 'الحالة'),
      render: (a) => (
        <StatusPill status={a.status}>{adjustmentStatusLabel(a.status, isArabic)}</StatusPill>
      ),
    },
    { key: 'id', label: t('Adjustment id', 'معرف التعديل'), render: (a) => <span className="ed-mono">{a.id}</span> },
    { key: 'lines', label: t('Lines', 'البنود'), align: 'right', render: (a) => a.lines?.length ?? 0 },
    {
      key: 'date',
      label: t('Date', 'التاريخ'),
      render: (a) => <span title={new Date(a.createdAt).toLocaleString()}>{relativeTime(a.createdAt, isArabic)}</span>,
    },
  ];

  const rowMenu = (a: StockAdjustment): RowMenuItem[] => {
    const items: RowMenuItem[] = [
      {
        key: 'open',
        icon: a.status === 'draft' ? 'pencil' : 'eye',
        label: a.status === 'draft' ? t('Edit', 'تعديل') : t('Open', 'فتح'),
        onClick: () => navigate(`/inventory/adjustments/${a.id}`),
      },
    ];
    if (a.status === 'draft') {
      items.push({ key: 'delete', icon: 'trash', danger: true, label: t('Delete', 'حذف'), onClick: () => setDraftDeleteTarget(a) });
    }
    return items;
  };

  const chips: FilterChip[] = [];
  if (appliedFilters.adjustmentId.trim())
    chips.push({ key: 'id', label: t('Adjustment id', 'معرف التعديل'), value: appliedFilters.adjustmentId.trim(), onRemove: () => applyPatch({ adjustmentId: '' }) });
  if (appliedFilters.clientId)
    chips.push({
      key: 'client',
      label: t('Client', 'العميل'),
      value: companyList.find((c) => c.id === appliedFilters.clientId)?.name ?? appliedFilters.clientId,
      onRemove: () => applyPatch({ clientId: '' }),
    });
  if (appliedFilters.productId)
    chips.push({
      key: 'product',
      label: t('Product', 'المنتج'),
      value: (productDraftOptions.data?.items ?? []).find((p) => p.id === appliedFilters.productId)?.sku ?? appliedFilters.productId,
      onRemove: () => applyPatch({ productId: '' }),
    });
  if (appliedFilters.lotId.trim())
    chips.push({ key: 'lot', label: t('Lot id', 'معرف الدفعة'), value: appliedFilters.lotId.trim(), onRemove: () => applyPatch({ lotId: '' }) });
  if (appliedFilters.createdFrom)
    chips.push({ key: 'from', label: t('Created from', 'تاريخ الإنشاء من'), value: appliedFilters.createdFrom, onRemove: () => applyPatch({ createdFrom: '' }) });
  if (appliedFilters.createdTo)
    chips.push({ key: 'to', label: t('Created to', 'تاريخ الإنشاء إلى'), value: appliedFilters.createdTo, onRemove: () => applyPatch({ createdTo: '' }) });
  const moreCount = [appliedFilters.productId, appliedFilters.lotId, appliedFilters.createdFrom, appliedFilters.createdTo].filter((v) => String(v).trim()).length;

  const productFilter = (
    <Field label={t('Product', 'المنتج')} htmlFor="adj-filter-product">
      <Select id="adj-filter-product" value={draftFilters.productId} onChange={(e) => setDraft({ productId: e.target.value })}>
        <option value="">{t('All products', 'كل المنتجات')}</option>
        {(productDraftOptions.data?.items ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {draftFilters.clientId
              ? `${p.sku} — ${p.name}`
              : `${p.sku} — ${p.name}${p.company?.name ? ` (${p.company.name})` : ''}`}
          </option>
        ))}
      </Select>
    </Field>
  );
  const lotFilter = (
    <Field label={t('Lot id', 'معرف الدفعة')} htmlFor="adj-filter-lot">
      <Input id="adj-filter-lot" className="ed-mono" value={draftFilters.lotId} onChange={(e) => setDraft({ lotId: e.target.value })} />
    </Field>
  );
  const datesFilter = (
    <>
      <Field label={t('Created from', 'تاريخ الإنشاء من')} htmlFor="adj-filter-from">
        <Input id="adj-filter-from" type="date" value={draftFilters.createdFrom} onChange={(e) => setDraft({ createdFrom: e.target.value })} />
      </Field>
      <Field label={t('Created to', 'تاريخ الإنشاء إلى')} htmlFor="adj-filter-to">
        <Input id="adj-filter-to" type="date" value={draftFilters.createdTo} onChange={(e) => setDraft({ createdTo: e.target.value })} />
      </Field>
    </>
  );

  return (
    <Page>
      <PageHead
        title={t('Stock adjustments', 'تعديلات المخزون')}
        actions={
          <Button variant="primary" icon="plus" disabled={!wid} onClick={() => wid && setNewModalOpen(true)}>
            {t('New adjustment', 'تعديل جديد')}
          </Button>
        }
      />

      {!wid ? <p className="ed-card-sub">Resolve warehouse configuration…</p> : null}

      <FilterBar
        search={{
          value: draftFilters.adjustmentId,
          onChange: (v) => setDraft({ adjustmentId: v }),
          placeholder: t('Adjustment id', 'معرف التعديل'),
          label: t('Adjustment id', 'معرف التعديل'),
        }}
        quick={
          <ClientFilterSelect
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companyList}
            value={draftFilters.clientId}
            onChange={(clientId) => setDraft({ clientId, productId: '' })}
          />
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companyList}
            value={draftFilters.clientId}
            onChange={(id) => {
              setDraft({ clientId: id, productId: '' });
              close();
            }}
          />
        ),
          product: () => productFilter,
          lot: () => lotFilter,
          from: () => datesFilter,
          to: () => datesFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={resetFilters}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={list.isLoading ? null : t(`${(list.data?.items ?? []).length.toLocaleString('en-US')} adjustments`, `${(list.data?.items ?? []).length.toLocaleString('en-US')} تعديل`)}
      />

      <DataTable
        columns={adjustmentCols}
        rows={list.data?.items ?? []}
        rowKey={(a) => a.id}
        rowLabel={(a) => a.id}
        rowMenu={rowMenu}
        rowMenuLabel={t('Open actions', 'فتح الإجراءات')}
        loading={list.isLoading || !wid}
        empty={<EmptyState icon="clipboard-pen" title={wid ? 'No adjustments match the filters.' : 'Warehouse not resolved yet.'} />}
        onRowClick={(a) => navigate(`/inventory/adjustments/${a.id}`)}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
      />

      <Sheet
        open={moreOpen}
        title={t('More filters', 'فلاتر أخرى')}
        onClose={() => setMoreOpen(false)}
        closeLabel={t('Close', 'إغلاق')}
        footer={
          <Button variant="primary" onClick={() => setMoreOpen(false)}>
            {t('Done', 'تم')}
          </Button>
        }
      >
        {productFilter}
        {lotFilter}
        {datesFilter}
      </Sheet>

      <NewAdjustmentModal
        open={newModalOpen}
        warehouseId={wid ?? ''}
        onClose={() => setNewModalOpen(false)}
      />

      <ConfirmModal
        open={!!draftDeleteTarget}
        title={t('Delete this draft?', 'حذف هذه المسودة؟')}
        confirmLabel={t('Delete', 'حذف')}
        danger
        loading={discardDraftMut.isPending}
        onClose={() => !discardDraftMut.isPending && setDraftDeleteTarget(null)}
        onConfirm={() => {
          if (draftDeleteTarget) discardDraftMut.mutate(draftDeleteTarget.id);
        }}
      >
        <p className="text-sm">
          {t(
            'This removes the draft and its lines. This cannot be undone.',
            'سيؤدي هذا إلى حذف المسودة وبنودها. لا يمكن التراجع عن ذلك.',
          )}
        </p>
      </ConfirmModal>
    </Page>
  );
}
