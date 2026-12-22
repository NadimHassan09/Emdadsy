import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  Alert,
  Button,
  ButtonGroup,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  Field,
  FilterBar,
  IconButton,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusCards,
  type DataColumn,
  type FilterChip,
  type StatusCardItem,
} from '@ds5';

import { CompaniesApi } from '../api/companies';
import { InventoryApi, ProductStockSummaryRow } from '../api/inventory';
import { WarehousesApi } from '../api/warehouses';
import { BarcodeImageModal } from '../components/BarcodeImageModal';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { useFilters } from '../hooks/useFilters';
import {
  INVENTORY_FILTER_DEFAULTS,
  buildInventoryStockParams,
  effectiveInventoryWarehouseId,
  inventoryWarehouseListState,
  inventoryWarehouseOptions,
  type InventorySearchCategory,
} from '../lib/inventory-warehouse-filter';
import { fmtSignedDelta, ledgerMovementCategory } from '../lib/ledger-display';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

const fmtQty = (s: string): string => {
  const n = Number(s);
  if (Number.isNaN(n)) return s;
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
};

const UOM_OPTIONS: { value: string; label: string }[] = [
  { value: 'piece', label: 'Piece' },
  { value: 'kg', label: 'Kilogram' },
  { value: 'litre', label: 'Litre' },
  { value: 'carton', label: 'Carton' },
  { value: 'pallet', label: 'Pallet' },
  { value: 'box', label: 'Box' },
  { value: 'roll', label: 'Roll' },
];

function uomLabel(uom: string) {
  return UOM_OPTIONS.find((o) => o.value === uom)?.label ?? uom;
}

function LastMovementCell({ row }: { row: ProductStockSummaryRow }) {
  const mv = row.lastMovement;
  if (!mv) return <span className="ed-cell-sub">—</span>;
  const n = Number(mv.quantityChange);
  const cat = ledgerMovementCategory(mv.movementType);
  const up = n > 0 || cat === 'inbound' || cat === 'return';
  const down = n < 0 || cat === 'outbound';
  const tone = up && !down ? 'success' : down ? 'danger' : undefined;
  return (
    <span
      className="ed-num"
      data-tone={tone}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600, color: tone ? 'var(--ed-tone-fg)' : 'var(--ed-text-muted)' }}
    >
      <span aria-hidden>{n < 0 || down ? '▼' : '▲'}</span>
      {fmtSignedDelta(Number.isFinite(n) ? n : 0)}
    </span>
  );
}

export function InventoryPage() {
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const navigate = useNavigate();
  const toast = useToast();
  // Same cache entry as the default-warehouse hook (active warehouses with their location counts).
  const warehousesQuery = useQuery({
    queryKey: [...QK.warehouses, false] as const,
    queryFn: () => WarehousesApi.list(false),
    staleTime: 30 * 60_000,
  });
  const warehouseList = inventoryWarehouseListState({
    isLoading: warehousesQuery.isPending,
    isError: warehousesQuery.isError,
    data: warehousesQuery.data,
  });
  const [scanOpen, setScanOpen] = useState(false);
  const [exportingKind, setExportingKind] = useState<'xlsx' | 'csv' | null>(null);
  const [barcodePreview, setBarcodePreview] = useState<{ value: string; name: string } | null>(
    null,
  );

  const downloadStockExport = async (format: 'xlsx' | 'csv') => {
    if (exportingKind || !warehouseList.ready) return;
    setExportingKind(format);
    try {
      const blob = await InventoryApi.exportStockByProduct({
        ...summaryParams,
        format,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inventory-stock-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(
        format === 'xlsx'
          ? t('Excel export downloaded.', 'تم تنزيل ملف Excel.')
          : t('CSV export downloaded.', 'تم تنزيل ملف CSV.'),
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Export failed.', 'فشل التصدير.'));
    } finally {
      setExportingKind(null);
    }
  };

  const searchCategoryOptions = useMemo(
    () => [
      { value: 'name', label: t('Product name', 'اسم المنتج') },
      { value: 'sku', label: t('SKU', 'رمز الصنف') },
      { value: 'barcode', label: t('Barcode', 'الباركود') },
      { value: 'lotNumber', label: t('Lot number', 'رقم الدفعة') },
      { value: 'inboundOrderNumber', label: t('Inbound order number', 'رقم طلب الوارد') },
    ],
    [isArabic],
  );

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters(INVENTORY_FILTER_DEFAULTS);

  const warehouseOptions = useMemo(
    () => inventoryWarehouseOptions(warehousesQuery.data, t('All', 'الكل')),
    [warehousesQuery.data, isArabic],
  );
  // A remembered warehouse that is no longer offered (or not yet known) counts as "All".
  const appliedWarehouseId = effectiveInventoryWarehouseId(
    appliedFilters.warehouseId,
    warehousesQuery.data,
  );
  const draftWarehouseId = effectiveInventoryWarehouseId(
    draftFilters.warehouseId,
    warehousesQuery.data,
  );

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const [stockStatusFilter, setStockStatusFilter] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  // Owner report (2026-12-07): the cards filter on the server, so they cover the whole list. The list and
  // both exports use the same parameters, including the selected card.
  const summaryParams = useMemo(
    () => buildInventoryStockParams(appliedFilters, appliedWarehouseId, stockStatusFilter),
    [appliedFilters, appliedWarehouseId, stockStatusFilter],
  );
  // Counts for every card: the same filters without the card itself.
  const baseParams = useMemo(
    () => buildInventoryStockParams(appliedFilters, appliedWarehouseId),
    [appliedFilters, appliedWarehouseId],
  );
  // The card counts come from the server for the whole filtered list (the card itself not applied).
  const levelCountsQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: [...QK.inventoryStockByProduct, 'level-counts', baseParams],
    queryFn: () => InventoryApi.stockByProductSummary({ ...baseParams, limit: 1, offset: 0 }),
    enabled: warehouseList.ready,
  });

  const pagination = useChunkedServerPagination<ProductStockSummaryRow>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: summaryParams,
    fetchChunk: (offset, limit) =>
      InventoryApi.stockByProductSummary({ ...summaryParams, offset, limit }),
    rtQueryKeyPrefix: QK.inventoryStockByProduct,
    chunkQueryKeyPrefix: 'inventory-stock-by-product-chunk',
    enabled: warehouseList.ready,
  });

  const stockStatusTotals = useMemo(() => {
    const c = levelCountsQuery.data?.levelCounts;
    return {
      all: c?.all ?? (stockStatusFilter ? 0 : pagination.total),
      inStock: c?.inStock ?? 0,
      lowStock: c?.lowStock ?? 0,
      outOfStock: c?.outOfStock ?? 0,
    };
  }, [levelCountsQuery.data, pagination.total, stockStatusFilter]);

  const stockStatusItems: StatusCardItem[] = useMemo(
    () => [
      { value: '', label: t('All inventory', 'كل المخزون'), count: stockStatusTotals.all, tone: 'neutral', icon: 'boxes' },
      { value: 'in_stock', label: t('In stock', 'متوفر'), count: stockStatusTotals.inStock, tone: 'success', icon: 'circle-check' },
      { value: 'low_stock', label: t('Low stock', 'مخزون منخفض'), count: stockStatusTotals.lowStock, tone: 'warning', icon: 'alert' },
      { value: 'out_of_stock', label: t('Out of stock', 'نفد المخزون'), count: stockStatusTotals.outOfStock, tone: 'danger', icon: 'ban' },
    ],
    [stockStatusTotals, isArabic],
  );

  // The server already filtered by the selected card.
  const displayedRows = pagination.rows;

  const summaryColumns: DataColumn<ProductStockSummaryRow>[] = [
    { key: 'product', label: t('Product', 'المنتج'), render: (r) => <b>{r.product.name}</b> },
    { key: 'client', label: t('Client', 'العميل'), render: (r) => r.client.name },
    { key: 'sku', label: t('SKU', 'رمز الصنف'), render: (r) => <span className="ed-mono">{r.product.sku}</span> },
    {
      key: 'barcode',
      label: t('Barcode', 'الباركود'),
      shrink: true,
      render: (r) =>
        r.product.barcode ? (
          <span onClick={(e) => e.stopPropagation()}>
            <IconButton
              icon="qr"
              size="sm"
              outline
              label={t('Show barcode', 'عرض الباركود')}
              onClick={() => setBarcodePreview({ value: r.product.barcode!, name: r.product.name })}
            />
          </span>
        ) : (
          <span className="ed-cell-sub">—</span>
        ),
    },
    {
      key: 'available',
      label: t('Available stock', 'المخزون المتاح'),
      align: 'right',
      render: (r) => <b className="ed-num">{fmtQty(r.available ?? '0')}</b>,
    },
    { key: 'last', label: t('Last movement', 'آخر حركة'), render: (r) => <LastMovementCell row={r} /> },
    { key: 'unit', label: t('Unit', 'الوحدة'), render: (r) => uomLabel(r.product.uom) },
  ];

  const companyList = companies.data ?? [];
  const chips: FilterChip[] = [];
  if (appliedWarehouseId)
    chips.push({
      key: 'warehouse',
      label: t('Warehouse', 'المستودع'),
      value: warehouseOptions.find((o) => o.value === appliedWarehouseId)?.label ?? appliedWarehouseId,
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
  if (stockStatusFilter)
    chips.push({
      key: 'level',
      label: t('Stock level', 'مستوى المخزون'),
      value: stockStatusItems.find((i) => i.value === stockStatusFilter)?.label as string,
      onRemove: () => setStockStatusFilter(''),
    });

  const warehouseFilter = (
    <Select
      aria-label={t('Warehouse', 'المستودع')}
      name="warehouseId"
      value={draftWarehouseId}
      onChange={(e) => setDraft({ warehouseId: e.target.value })}
    >
      {warehouseOptions.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t('Inventory', 'المخزون')}
        subtitle={t('Browse products and open details for stock history.', 'تصفح المنتجات وافتح التفاصيل لسجل المخزون.')}
        actions={
          <ButtonGroup label={t('Export', 'تصدير')}>
            <Button
              icon="download"
              tone="success"
              disabled={!!exportingKind || !warehouseList.ready}
              onClick={() => void downloadStockExport('xlsx')}
            >
              {exportingKind === 'xlsx' ? t('Exporting…', 'جاري التصدير…') : t('Export Excel', 'تصدير إكسل')}
            </Button>
            <Button
              icon="file-text"
              tone="neutral"
              disabled={!!exportingKind || !warehouseList.ready}
              onClick={() => void downloadStockExport('csv')}
            >
              {exportingKind === 'csv' ? t('Exporting…', 'جاري التصدير…') : t('Export CSV', 'تصدير CSV')}
            </Button>
          </ButtonGroup>
        }
      />

      {warehouseList.noWarehouses && (
        <Alert tone="warning" title={t('Warehouse not configured', 'المستودع غير محدد')}>
          {t(
            'No default warehouse is set. Contact your administrator to configure warehouse settings.',
            'لم يتم تحديد مستودع افتراضي. تواصل مع المسؤول لتهيئة إعدادات المستودع.',
          )}
        </Alert>
      )}

      {warehouseList.failed && (
        <Alert tone="warning" title={t('Warehouses could not be loaded', 'تعذّر تحميل المستودعات')}>
          <p style={{ margin: '0 0 8px' }}>
            {t(
              'Showing stock from all warehouses. The warehouse filter is unavailable until the list loads.',
              'يُعرض مخزون كل المستودعات. فلتر المستودع غير متاح حتى يتم تحميل القائمة.',
            )}
          </p>
          <Button size="sm" onClick={() => void warehousesQuery.refetch()}>
            {t('Retry', 'إعادة المحاولة')}
          </Button>
        </Alert>
      )}

      {pagination.isError && (
        <Alert tone="danger" title={t('Failed to load inventory', 'فشل تحميل المخزون')}>
          <p style={{ margin: '0 0 8px' }}>
            {t(
              'There was a problem retrieving inventory data. Check your connection and try again.',
              'حدثت مشكلة في جلب بيانات المخزون. تحقق من اتصالك وأعد المحاولة.',
            )}
          </p>
          <Button size="sm" onClick={() => pagination.refetch()}>
            {t('Retry', 'إعادة المحاولة')}
          </Button>
        </Alert>
      )}

      <StatusCards
        label={t('Stock level', 'مستوى المخزون')}
        items={stockStatusItems}
        value={stockStatusFilter}
        onChange={(val) => setStockStatusFilter(val)}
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
        moreCount={draftFilters.searchCategory !== 'name' ? 1 : 0}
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
          level: () => (
            <Select aria-label={t('Stock level', 'مستوى المخزون')} value={stockStatusFilter} onChange={(e) => setStockStatusFilter(e.target.value as Parameters<typeof setStockStatusFilter>[0])}>
              {stockStatusItems.map((o) => (
                <option key={o.value || 'all'} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          ),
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
        }}
        resetLabel={t('Reset filters', 'إعادة تعيين الفلاتر')}
        onResetAll={() => {
          resetFilters();
          setStockStatusFilter('');
        }}
        removeLabel={(l) => t(`Remove ${l} filter`, `إزالة فلتر ${l}`)}
        resultCount={pagination.isInitialLoading ? null : t(`${pagination.total.toLocaleString('en-US')} products`, `${pagination.total.toLocaleString('en-US')} منتج`)}
      />

      <DataTable
        columns={summaryColumns}
        rows={displayedRows}
        rowKey={(r) => r.productId}
        rowLabel={(r) => r.product.name}
        loading={pagination.isInitialLoading || !warehouseList.ready}
        empty={<EmptyState icon="boxes" title="No on-hand stock matches the current filters." />}
        onRowClick={(r) => navigate(`/inventory/product/${r.productId}`)}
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
        <Field label={t('Search by', 'البحث حسب')} htmlFor="inv-search-by">
          <Select
            id="inv-search-by"
            name="searchCategory"
            value={draftFilters.searchCategory}
            onChange={(e) => setDraft({ searchCategory: e.target.value as InventorySearchCategory })}
          >
            {searchCategoryOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
      </Sheet>

      <BarcodeImageModal
        open={!!barcodePreview}
        onClose={() => setBarcodePreview(null)}
        value={barcodePreview?.value ?? ''}
        productName={barcodePreview?.name ?? ''}
      />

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
