import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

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
  type Tone,
} from '@ds5';

import { CompaniesApi } from '../api/companies';
import { InventoryApi, LedgerRow } from '../api/inventory';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { ListExportButtonsDs5 } from '../components/ListExportButtonsDs5';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import { useWarehouseFilter } from '../hooks/useWarehouseFilter';
import { downloadListExport } from '../lib/download-export';
import {
  fmtSignedDelta,
  ledgerEntryDetailPath,
  ledgerMovementCategory,
  ledgerMovementLabel,
  ledgerSignedChange,
} from '../lib/ledger-display';
import { ClientFilterSelect } from '../components/ClientFilterSelect';
import { WarehouseFilterSelect } from '../components/WarehouseFilterSelect';

type LedgerSearchCategory = 'name' | 'sku' | 'barcode';

type LedgerDraft = {
  searchQuery: string;
  searchCategory: LedgerSearchCategory;
  movementType: '' | 'inbound' | 'outbound' | 'oms' | 'return' | 'adjustment';
  includeInternal: boolean;
  companyId: string;
  createdFrom: string;
  createdTo: string;
  /** '' = every warehouse. */
  warehouseId: string;
};

function ledgerSearchParams(filters: LedgerDraft, warehouseId: string | undefined) {
  const q = filters.searchQuery.trim();
  const base = {
    warehouseId: warehouseId || undefined,
    companyId: filters.companyId.trim() || undefined,
    movementType: filters.movementType || undefined,
    includeInternal: filters.includeInternal || undefined,
    createdFrom: filters.createdFrom.trim() || undefined,
    createdTo: filters.createdTo.trim() || undefined,
  };
  if (!q) return base;
  switch (filters.searchCategory) {
    case 'name':
      return { ...base, productName: q };
    case 'sku':
      return { ...base, sku: q };
    case 'barcode':
      return { ...base, productBarcode: q };
    default:
      return base;
  }
}

function ledgerRowKey(r: LedgerRow): string {
  return `${r.id}:${r.createdAt}`;
}

export function InventoryLedgerPage() {
  const isArabic =
    typeof window !== 'undefined' && (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const navigate = useNavigate();
  const toast = useToast();
  const [scanOpen, setScanOpen] = useState(false);
  const warehouses = useWarehouseFilter(t('All warehouses', 'كل المستودعات'));
  const initial = useMemo<LedgerDraft>(
    () => ({
      searchQuery: '',
      searchCategory: 'name',
      movementType: '',
      includeInternal: false,
      companyId: '',
      createdFrom: '',
      createdTo: '',
      warehouseId: '',
    }),
    [],
  );

  const searchCategoryOptions = useMemo(
    () => [
      { value: 'name', label: t('Product name', 'اسم المنتج') },
      { value: 'sku', label: t('SKU', 'رمز الصنف') },
      { value: 'barcode', label: t('Barcode', 'الباركود') },
    ],
    [isArabic],
  );

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(initial);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const companyList = companies.data ?? [];
  const [moreOpen, setMoreOpen] = useState(false);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const movementOptions = [
    { value: '', label: t('All (filtered)', 'الكل (مفلتر)') },
    { value: 'inbound', label: t('Inbound', 'وارد') },
    { value: 'outbound', label: t('Outbound', 'صادر') },
    { value: 'oms', label: t('OMS', 'طلب OMS') },
    { value: 'return', label: t('Return', 'مرتجع') },
    { value: 'adjustment', label: t('Adjustment', 'تعديل') },
  ];

  const warehouseId = warehouses.idOf(appliedFilters.warehouseId);
  const ledgerParams = useMemo(
    () => ledgerSearchParams(appliedFilters, warehouseId),
    [appliedFilters, warehouseId],
  );

  const pagination = useChunkedServerPagination<LedgerRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: ledgerParams,
    fetchChunk: (offset, limit) => InventoryApi.ledger({ ...ledgerParams, offset, limit }),
    rtQueryKeyPrefix: QK.ledger,
    chunkQueryKeyPrefix: 'ledger-chunk',
    enabled: warehouses.ready,
  });

  const columns: DataColumn<LedgerRow>[] = [
    { key: 'product', label: t('Product', 'المنتج'), render: (r) => <b>{r.product.name}</b> },
    { key: 'sku', label: t('SKU', 'رمز الصنف'), render: (r) => <span className="ed-mono">{r.product.sku}</span> },
    { key: 'client', label: t('Client', 'العميل'), render: (r) => r.company.name },
    {
      key: 'type',
      label: t('Movement type', 'نوع الحركة'),
      render: (r) => {
        const cat = ledgerMovementCategory(r.movementType, r.isOms);
        const tone: Tone =
          cat === 'outbound' ? 'danger' : cat === 'oms' ? 'info' : cat === 'adjustment' ? 'warning' : cat === 'inbound' || cat === 'return' ? 'success' : 'neutral';
        return <StatusPill tone={tone}>{ledgerMovementLabel(cat, isArabic)}</StatusPill>;
      },
    },
    {
      key: 'when',
      label: t('When', 'الوقت'),
      render: (r) => <span title={new Date(r.createdAt).toLocaleString()}>{relativeTime(r.createdAt, isArabic)}</span>,
    },
    {
      key: 'qty',
      label: t('Quantity', 'الكمية'),
      align: 'right',
      render: (r) => {
        const delta = ledgerSignedChange(r);
        return (
          <span
            className="ed-num"
            data-tone={delta > 0 ? 'success' : delta < 0 ? 'danger' : undefined}
            style={{ fontWeight: 600, color: delta ? 'var(--ed-tone-fg)' : 'var(--ed-text)' }}
          >
            {fmtSignedDelta(delta)}
          </span>
        );
      },
    },
  ];

  const chips: FilterChip[] = [];
  if (appliedFilters.movementType)
    chips.push({
      key: 'type',
      label: t('Movement type', 'نوع الحركة'),
      value: movementOptions.find((o) => o.value === appliedFilters.movementType)?.label ?? appliedFilters.movementType,
      onRemove: () => applyPatch({ movementType: '' }),
    });
  if (warehouseId)
    chips.push({
      key: 'warehouse',
      label: t('Warehouse', 'المستودع'),
      value: warehouses.labelOf(warehouseId),
      onRemove: () => applyPatch({ warehouseId: '' }),
    });
  if (appliedFilters.companyId)
    chips.push({
      key: 'client',
      label: t('Client', 'العميل'),
      value: companyList.find((c) => c.id === appliedFilters.companyId)?.name ?? appliedFilters.companyId,
      onRemove: () => applyPatch({ companyId: '' }),
    });
  if (appliedFilters.searchQuery.trim())
    chips.push({
      key: 'search',
      label: searchCategoryOptions.find((o) => o.value === appliedFilters.searchCategory)?.label ?? t('Search', 'بحث'),
      value: appliedFilters.searchQuery.trim(),
      onRemove: () => applyPatch({ searchQuery: '' }),
    });
  if (appliedFilters.includeInternal)
    chips.push({
      key: 'internal',
      label: t('Show internal operations', 'إظهار العمليات الداخلية'),
      value: t('On', 'مفعل'),
      onRemove: () => applyPatch({ includeInternal: false }),
    });
  if (appliedFilters.createdFrom)
    chips.push({ key: 'from', label: t('Created from', 'تاريخ الإنشاء من'), value: appliedFilters.createdFrom, onRemove: () => applyPatch({ createdFrom: '' }) });
  if (appliedFilters.createdTo)
    chips.push({ key: 'to', label: t('Created to', 'تاريخ الإنشاء إلى'), value: appliedFilters.createdTo, onRemove: () => applyPatch({ createdTo: '' }) });
  const moreCount =
    (appliedFilters.searchCategory !== 'name' ? 1 : 0) +
    (appliedFilters.includeInternal ? 1 : 0) +
    (appliedFilters.createdFrom ? 1 : 0) +
    (appliedFilters.createdTo ? 1 : 0);

  const datesFilter = (
    <>
      <Field label={t('Created from', 'تاريخ الإنشاء من')} htmlFor="ledger-from">
        <Input id="ledger-from" type="date" value={draftFilters.createdFrom} onChange={(e) => setDraft({ createdFrom: e.target.value })} />
      </Field>
      <Field label={t('Created to', 'تاريخ الإنشاء إلى')} htmlFor="ledger-to">
        <Input id="ledger-to" type="date" value={draftFilters.createdTo} onChange={(e) => setDraft({ createdTo: e.target.value })} />
      </Field>
    </>
  );

  const warehouseFilter = (
    <WarehouseFilterSelect
      label={t('Warehouse', 'المستودع')}
      options={warehouses.options}
      value={warehouses.idOf(draftFilters.warehouseId)}
      onChange={(id) => setDraft({ warehouseId: id })}
    />
  );

  const typeFilter = (
    <Select
      aria-label={t('Movement type', 'نوع الحركة')}
      name="movementType"
      value={draftFilters.movementType}
      onChange={(e) => setDraft({ movementType: e.target.value as LedgerDraft['movementType'] })}
    >
      {movementOptions.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t('Inventory ledger', 'سجل المخزون')}
        actions={
          <ListExportButtonsDs5
            isArabic={isArabic}
            disabled={!warehouses.ready}
            onExport={(format) => downloadListExport('/inventory/ledger/export', ledgerParams, format, 'inventory-ledger')}
          />
        }
      />

      <FilterBar
        search={{
          value: draftFilters.searchQuery,
          onChange: (v) => setDraft({ searchQuery: v }),
          placeholder: t('Contains…', 'يحتوي على…'),
          label: t('Search', 'بحث'),
        }}
        quick={
          <>
            {typeFilter}
            {warehouseFilter}
            <ClientFilterSelect
              label={t('Client', 'العميل')}
              allLabel={t('All clients', 'كل العملاء')}
              clients={companyList}
              value={draftFilters.companyId}
              onChange={(companyId) => setDraft({ companyId })}
            />
          </>
        }
        moreLabel={t('More filters', 'فلاتر أخرى')}
        moreCount={moreCount}
        onMore={() => setMoreOpen(true)}
        right={
          <Button
            icon="qr"
            tone="info"
            onClick={() => setScanOpen(true)}
            title={t('Scan a barcode with the device camera', 'امسح باركود باستخدام كاميرا الجهاز')}
            aria-label={t('Scan barcode', 'مسح الباركود')}
          >
            {t('Barcode', 'الباركود')}
          </Button>
        }
        chips={chips}
        chipEditors={{
          type: () => typeFilter,
          warehouse: () => warehouseFilter,
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client', 'العميل')}
            allLabel={t('All clients', 'كل العملاء')}
            clients={companyList}
            value={draftFilters.companyId}
            onChange={(id) => {
              setDraft({ companyId: id });
              close();
            }}
          />
        ),
          from: () => datesFilter,
          to: () => datesFilter,
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={resetFilters}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={pagination.isInitialLoading ? null : t(`${pagination.total.toLocaleString('en-US')} movements`, `${pagination.total.toLocaleString('en-US')} حركة`)}
      />

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={ledgerRowKey}
        rowLabel={(r) => r.product.name}
        loading={pagination.isInitialLoading || !warehouses.ready}
        empty={<EmptyState icon="scroll-text" title={t('No movements match the filters.', 'لا توجد حركات مطابقة للفلاتر.')} />}
        onRowClick={(r) => navigate(ledgerEntryDetailPath(r.id, r.createdAt, r.companyId))}
        pager={pagination.serverPagination}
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
        <Field label={t('Search by', 'البحث حسب')} htmlFor="ledger-search-by">
          <Select
            id="ledger-search-by"
            name="ledgerSearchCategory"
            value={draftFilters.searchCategory}
            onChange={(e) => setDraft({ searchCategory: e.target.value as LedgerSearchCategory })}
          >
            {searchCategoryOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input
            type="checkbox"
            className="ed-check"
            checked={draftFilters.includeInternal}
            onChange={(e) => setDraft({ includeInternal: e.target.checked })}
          />
          <span>
            <span className="ed-cell-main">{t('Show internal operations', 'إظهار العمليات الداخلية')}</span>
            <span className="ed-cell-sub">
              {t('Adjustments, transfers, scrap, and QC', 'التعديلات والتحويلات والإتلاف وفحص الجودة')}
            </span>
          </span>
        </label>
        {datesFilter}
      </Sheet>

      <BarcodeScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onScan={(text) => {
          applyPatch({ searchCategory: 'barcode', searchQuery: text.trim() });
          toast.success(
            t('Barcode scanned — search updated.', 'تم مسح الباركود — تم تحديث البحث.'),
          );
        }}
        onCameraError={(msg) => toast.error(msg)}
      />
    </Page>
  );
}
