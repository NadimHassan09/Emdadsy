import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button as DsButton, Page, PageHead, relativeTime } from '@ds5';

import { CompaniesApi } from '../api/companies';
import { InventoryApi, LedgerRow } from '../api/inventory';
import type { Location } from '../api/locations';
import { ProductsApi, type ProductListQuery } from '../api/products';
import { AdjustmentStockLocationPicker } from '../components/locations/AdjustmentStockLocationPicker';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { Button } from '../components/Button';
import { Combobox } from '../components/Combobox';
import { Column, DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { SelectField } from '../components/SelectField';
import { TextField } from '../components/TextField';
import { WedgeScanField } from '../components/WedgeScanField';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';
import { useResolvedLocations } from '../hooks/useResolvedLocations';
import { fmtLedgerQty } from '../lib/ledger-display';
import {
  buildStockSourceLocationOptions,
  transferableQtyAtRow,
  uniqueStockLocationIds,
} from '../lib/inventory-location-options';
import { resolveLocationByScan } from '../lib/location-resolve';
import { localizedLocationTypeLabel } from '../lib/ui-labels/locations';
import { useWmsTranslation } from '../lib/ui-i18n';
import { tr } from '../lib/ui-text';

/** Subset of `LocationType` allowed for internal transfers (matches backend adjustment-stock types). */
type TransferLocationTypeFilter = '' | 'internal' | 'fridge' | 'quarantine' | 'scrap';

const transferLocationTypeOptions = (): { value: TransferLocationTypeFilter; label: string }[] => [
  { value: '', label: tr('All types', 'كل الأنواع') },
  { value: 'internal', label: tr('Storage', 'تخزين') },
  { value: 'fridge', label: tr('Fridge', 'ثلاجة') },
  { value: 'quarantine', label: tr('Quarantine', 'حجر') },
  { value: 'scrap', label: tr('Scrap', 'تالف') },
];

type ProductSearchCategory = 'name' | 'sku' | 'barcode';

function productListQuery(
  companyId: string | undefined,
  category: ProductSearchCategory,
  query: string,
): ProductListQuery {
  const q = query.trim();
  const base: ProductListQuery = { limit: 200, ...(companyId ? { companyId } : {}) };
  if (!q) return base;
  switch (category) {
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

function formatTransferLocationLabel(loc: Location | undefined, id: string | null | undefined): string {
  if (!id) return '—';
  if (!loc) return `${id.slice(0, 8)}…`;
  const primary = loc.fullPath?.trim() || loc.name?.trim() || loc.barcode?.trim();
  if (primary) return primary;
  return `${id.slice(0, 8)}…`;
}

export function InternalTransferPage() {
  const isArabic =
    typeof window !== 'undefined' && (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const [createOpen, setCreateOpen] = useState(false);
  const { warehouseId } = useDefaultWarehouseId();

  const transfers = useQuery({
    queryKey: [...QK.ledger, 'internal-transfers', warehouseId],
    queryFn: () =>
      InventoryApi.ledger({
        warehouseId: warehouseId || undefined,
        movementType: 'internal_transfer',
        referenceType: 'transfer',
        limit: 300,
      }),
    enabled: !!warehouseId,
  });

  const historyLocationIds = useMemo(() => {
    const ids: string[] = [];
    for (const r of transfers.data?.items ?? []) {
      if (r.fromLocationId) ids.push(r.fromLocationId);
      if (r.toLocationId) ids.push(r.toLocationId);
    }
    return ids;
  }, [transfers.data?.items]);

  const { locationById } = useResolvedLocations(historyLocationIds);

  const columns: Column<LedgerRow>[] = useMemo(
    () => [
      {
        header: tr('When', 'الوقت'),
        accessor: (r) => (
          <span title={new Date(r.createdAt).toLocaleString()}>{relativeTime(r.createdAt, isArabic)}</span>
        ),
        width: '170px',
      },
      {
        header: tr('Client', 'العميل'),
        accessor: (r) => r.company.name,
        width: '140px',
      },
      {
        header: tr('Product', 'المنتج'),
        accessor: (r) => (
          <div>
            <div className="font-medium text-text-strong">{r.product.name}</div>
            <div className="font-mono text-xs text-text-muted">{r.product.sku}</div>
          </div>
        ),
      },
      {
        header: tr('Lot', 'الدفعة'),
        accessor: (r) => (
          <span className="font-mono text-xs text-text-body">{r.lot?.lotNumber ?? '—'}</span>
        ),
        width: '120px',
      },
      {
        header: tr('Qty', 'الكمية'),
        accessor: (r) => <span className="ed-num">{fmtLedgerQty(r.quantity)}</span>,
        width: '100px',
        className: 'text-end',
      },
      {
        header: tr('From → To', 'من ← إلى'),
        accessor: (r) => {
          const fromLoc = r.fromLocationId ? locationById.get(r.fromLocationId) : undefined;
          const toLoc = r.toLocationId ? locationById.get(r.toLocationId) : undefined;
          const fromLabel = formatTransferLocationLabel(fromLoc, r.fromLocationId);
          const toLabel = formatTransferLocationLabel(toLoc, r.toLocationId);
          return (
            <div className="text-xs text-text-body">
              <div className="font-medium text-text-strong" title={fromLoc?.fullPath ?? r.fromLocationId ?? undefined}>
                {fromLabel}
              </div>
              <div className="mt-0.5 text-text-muted">→</div>
              <div className="font-medium text-text-strong" title={toLoc?.fullPath ?? r.toLocationId ?? undefined}>
                {toLabel}
              </div>
            </div>
          );
        },
        width: '260px',
      },
      {
        header: tr('Ref', 'المرجع'),
        accessor: (r) => (
          <Link to={`/inventory/ledger/transfer/${r.referenceId}`} className="ed-link">
            {r.referenceId.slice(0, 8)}...
          </Link>
        ),
        width: '120px',
      },
    ],
    [locationById, isArabic],
  );

  return (
    <Page>
      <PageHead
        title={t('Internal transfer', 'نقل داخلي')}
        actions={
          warehouseId ? (
            <DsButton variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
              {t('Create Internal Transfer', 'إنشاء نقل داخلي')}
            </DsButton>
          ) : null
        }
      />
      {!warehouseId ? (
        <p className="text-sm text-text-body">{t('Resolve warehouse configuration first.', 'قم بحل إعدادات المستودع أولاً.')}</p>
      ) : (
        <DataTable
          columns={columns}
          rows={transfers.data?.items ?? []}
          rowKey={(r) => `${r.id}:${r.createdAt}`}
          loading={transfers.isLoading}
          empty={tr('No internal transfers yet.', 'لا توجد عمليات نقل داخلي بعد.')}
        />
      )}

      <CreateInternalTransferModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        warehouseId={warehouseId}
      />
    </Page>
  );
}

function CreateInternalTransferModal({
  open,
  onClose,
  warehouseId,
}: {
  open: boolean;
  onClose: () => void;
  warehouseId: string;
}) {
  const { t } = useWmsTranslation();
  const toast = useToast();
  const qc = useQueryClient();

  const [companyId, setCompanyId] = useState('');
  const [productSearchCategory, setProductSearchCategory] = useState<ProductSearchCategory>('name');
  const [productSearch, setProductSearch] = useState('');
  const [debouncedProductSearch, setDebouncedProductSearch] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [sourceScan, setSourceScan] = useState('');
  const [destScan, setDestScan] = useState('');
  const [locCameraTarget, setLocCameraTarget] = useState<'from' | 'to' | null>(null);
  const [productId, setProductId] = useState('');
  const [lotId, setLotId] = useState('');
  const [fromLocationId, setFromLocationId] = useState('');
  const [toLocationId, setToLocationId] = useState('');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<TransferLocationTypeFilter>('');
  const [destTypeFilter, setDestTypeFilter] = useState<TransferLocationTypeFilter>('');
  const [quantity, setQuantity] = useState('');

  useEffect(() => {
    if (!open) return;
    setCompanyId('');
    setProductSearchCategory('name');
    setProductSearch('');
    setDebouncedProductSearch('');
    setProductId('');
    setLotId('');
    setFromLocationId('');
    setToLocationId('');
    setSourceTypeFilter('');
    setDestTypeFilter('');
    setQuantity('');
    setSourceScan('');
    setDestScan('');
    setLocCameraTarget(null);
  }, [open]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedProductSearch(productSearch.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [productSearch]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const products = useQuery({
    queryKey: [
      ...QK.products,
      'internal-transfer-create',
      companyId,
      productSearchCategory,
      debouncedProductSearch,
    ],
    queryFn: () =>
      ProductsApi.list(
        productListQuery(companyId.trim() || undefined, productSearchCategory, debouncedProductSearch),
      ),
    enabled: open,
    staleTime: 60_000,
  });

  const productMeta = useMemo(
    () => (products.data?.items ?? []).find((p) => p.id === productId),
    [products.data?.items, productId],
  );

  const stockCompanyId = productMeta?.companyId || companyId.trim();
  const lotTracked = productMeta?.trackingType === 'lot';

  useEffect(() => {
    if (productMeta?.companyId && productMeta.companyId !== companyId) {
      setCompanyId(productMeta.companyId);
    }
  }, [productMeta?.companyId]);

  useEffect(() => {
    setLotId('');
    setFromLocationId('');
    setToLocationId('');
  }, [productId]);

  useEffect(() => {
    setFromLocationId('');
    setToLocationId('');
  }, [lotId]);

  useEffect(() => {
    setFromLocationId('');
  }, [sourceTypeFilter]);

  useEffect(() => {
    setToLocationId('');
  }, [destTypeFilter]);

  const lots = useQuery({
    queryKey: [...QK.products, productId, 'lots', 'internal-transfer-create'],
    queryFn: () => ProductsApi.listLots(productId),
    enabled: !!productId && productMeta?.trackingType === 'lot' && open,
    staleTime: 60_000,
  });

  const stockByProduct = useQuery({
    queryKey: [...QK.inventoryStock, 'internal-transfer-create', warehouseId, stockCompanyId, productId],
    queryFn: () =>
      InventoryApi.stock({
        warehouseId,
        companyId: stockCompanyId,
        productId,
        limit: 500,
      }),
    enabled: !!warehouseId && !!stockCompanyId && !!productId && open,
    staleTime: 30_000,
  });

  const stockLocationIds = useMemo(
    () => uniqueStockLocationIds(stockByProduct.data?.items ?? []),
    [stockByProduct.data?.items],
  );

  const { locationById } = useResolvedLocations(
    open && productId && stockByProduct.isFetched ? stockLocationIds : [],
  );

  const eligibleLocationIds = useMemo(
    () => new Set([...locationById.keys()]),
    [locationById],
  );

  const lotOptionsWithStock = useMemo(() => {
    if (!lotTracked || !productId) return [];

    const byLot = new Map<
      string,
      { id: string; lotNumber: string; expiryDate: string | null }
    >();

    for (const row of stockByProduct.data?.items ?? []) {
      if (!eligibleLocationIds.has(row.locationId)) continue;
      const id = row.lotId ?? row.lot?.id;
      if (!id) continue;
      const onHand = Number(row.quantityOnHand);
      if (!Number.isFinite(onHand) || onHand <= 0) continue;

      if (!byLot.has(id)) {
        const catalog = (lots.data ?? []).find((l) => l.id === id);
        byLot.set(id, {
          id,
          lotNumber: row.lot?.lotNumber ?? catalog?.lotNumber ?? id.slice(0, 8),
          expiryDate: row.lot?.expiryDate ?? catalog?.expiryDate ?? null,
        });
      }
    }

    return [...byLot.values()].sort((a, b) => a.lotNumber.localeCompare(b.lotNumber));
  }, [
    lotTracked,
    productId,
    eligibleLocationIds,
    stockByProduct.data?.items,
    lots.data,
  ]);

  const sourceLocationOptions = useMemo(
    () =>
      buildStockSourceLocationOptions({
        stockItems: stockByProduct.data?.items ?? [],
        locationById,
        productId,
        lotId,
        lotTracked,
        sourceTypeFilter: sourceTypeFilter || undefined,
        typeLabel: (type) => localizedLocationTypeLabel(type, t),
        availWord: t(['avail', 'متاح']),
      }),
    [
      stockByProduct.data?.items,
      locationById,
      productId,
      lotId,
      lotTracked,
      sourceTypeFilter,
      t,
    ],
  );

  const availableQty = useMemo(() => {
    if (!productId || !fromLocationId) return null;
    if (lotTracked && !lotId) return null;

    const items = stockByProduct.data?.items ?? [];
    let total = 0;
    for (const row of items) {
      if (row.productId !== productId || row.locationId !== fromLocationId) continue;
      const rowLot = row.lotId ?? row.lot?.id ?? null;
      if (lotTracked) {
        if (rowLot !== lotId) continue;
      } else if (rowLot) {
        continue;
      }
      total += transferableQtyAtRow(row);
    }
    return total > 0 ? total : null;
  }, [stockByProduct.data?.items, productId, fromLocationId, lotId, lotTracked]);

  const transferMut = useMutation({
    mutationFn: InventoryApi.internalTransfer,
    onSuccess: () => {
      toast.success(tr('Internal transfer recorded.', 'تم تسجيل النقل الداخلي.'));
      qc.invalidateQueries({ queryKey: QK.inventoryStock });
      qc.invalidateQueries({ queryKey: QK.inventoryStockByProduct });
      qc.invalidateQueries({ queryKey: QK.ledger });
      // Keep modal open for consecutive creates — clear product/lot/qty only.
      setQuantity('');
      setProductId('');
      setLotId('');
      setProductSearch('');
      setDebouncedProductSearch('');
      setProductSearchCategory('name');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  async function applyLocationScan(target: 'from' | 'to', code: string) {
    const trimmed = code.trim();
    if (!trimmed || !warehouseId) return;
    try {
      const hit = await resolveLocationByScan(warehouseId, trimmed);
      if (!hit) {
        toast.error(tr('No location matches this barcode.', 'لا يوجد موقع يطابق هذا الباركود.'));
        return;
      }
      if (target === 'from') {
        setFromLocationId(hit.id);
        setSourceScan('');
        toast.success(tr(`Source: ${hit.fullPath || hit.name}`, `المصدر: ${hit.fullPath || hit.name}`));
      } else {
        setToLocationId(hit.id);
        setDestScan('');
        toast.success(tr(`Destination: ${hit.fullPath || hit.name}`, `الوجهة: ${hit.fullPath || hit.name}`));
      }
      setLocCameraTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tr('Location scan failed.', 'فشل مسح الموقع.'));
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!productMeta || !warehouseId) return;
    const transferCompanyId = productMeta.companyId;

    const qtyNum = Number(quantity);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      toast.error(tr('Enter a positive quantity.', 'أدخل كمية موجبة.'));
      return;
    }
    if (fromLocationId === toLocationId) {
      toast.error(tr('Destination must differ from source.', 'يجب أن تختلف الوجهة عن المصدر.'));
      return;
    }
    if (productMeta.trackingType === 'lot' && !lotId) {
      toast.error(tr('Select a lot for this product.', 'اختر دفعة لهذا المنتج.'));
      return;
    }
    if (availableQty != null && qtyNum > availableQty) {
      toast.error(tr('Quantity exceeds available stock at the source location.', 'الكمية تتجاوز المخزون المتاح في موقع المصدر.'));
      return;
    }

    transferMut.mutate({
      companyId: transferCompanyId,
      productId,
      fromLocationId,
      toLocationId,
      quantity: qtyNum,
      ...(productMeta.trackingType === 'lot' && lotId ? { lotId } : {}),
    });
  };

  const formReady =
    !!productMeta &&
    !!productId &&
    !!fromLocationId &&
    !!toLocationId &&
    !!quantity.trim() &&
    (!lotTracked || !!lotId);

  return (
    <>
      <Modal
        open={open}
        onClose={() => !transferMut.isPending && onClose()}
        title={tr('Create internal transfer', 'إنشاء نقل داخلي')}
        widthClass="max-w-3xl"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={transferMut.isPending}
            >
              {tr('Cancel', 'إلغاء')}
            </Button>
            <Button
              type="submit"
              form="internal-transfer-form"
              variant="brand"
              loading={transferMut.isPending}
              disabled={!formReady}
            >
              {tr('Create transfer', 'إنشاء النقل')}
            </Button>
          </>
        }
      >
        <form
          id="internal-transfer-form"
          onSubmit={submit}
          className="max-h-[calc(100vh-220px)] space-y-4 overflow-y-auto pe-1"
        >
          <Combobox
            label={tr('Client (optional)', 'العميل (اختياري)')}
            value={companyId}
            onChange={(v) => {
              setCompanyId(v);
              setProductId('');
            }}
            options={[
              { value: '', label: tr('All clients', 'كل العملاء') },
              ...(companies.data ?? []).map((c) => ({ value: c.id, label: c.name })),
            ]}
            placeholder={companies.isLoading ? tr('Loading...', 'جارٍ التحميل...') : tr('All clients', 'كل العملاء')}
            clearable
          />

          <div className="space-y-2 border-t border-border-subtle pt-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {tr('Find product', 'البحث عن منتج')}
            </div>
            <div className="grid w-full grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(8.75rem,11rem)_auto]">
              <TextField
                label={tr('Search', 'بحث')}
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder={tr('Contains…', 'يحتوي على…')}
                className={`min-w-0 ${productSearchCategory !== 'name' ? 'font-mono' : ''}`}
              />
              <SelectField
                label={tr('Search by', 'البحث حسب')}
                name="internalTransferProductSearchCategory"
                value={productSearchCategory}
                onChange={(e) =>
                  setProductSearchCategory(e.target.value as ProductSearchCategory)
                }
                options={[
                  { value: 'name', label: tr('Product name', 'اسم المنتج') },
                  { value: 'sku', label: 'SKU' },
                  { value: 'barcode', label: tr('Barcode', 'الباركود') },
                ]}
                className="min-w-0 w-full"
              />
              <DsButton
                icon="scan"
                tone="info"
                className="w-full shrink-0 sm:w-auto"
                title={tr('Scan a barcode with the device camera', 'امسح الباركود بكاميرا الجهاز')}
                aria-label={tr('Scan barcode', 'مسح الباركود')}
                onClick={() => setScanOpen(true)}
              />
            </div>
          </div>

          <Combobox
            label={tr('Product', 'المنتج')}
            required
            value={productId}
            onChange={setProductId}
            options={(products.data?.items ?? []).map((p) => ({
              value: p.id,
              label: `${p.sku} - ${p.name}`,
              hint: p.company?.name ?? undefined,
            }))}
            placeholder={products.isLoading ? tr('Loading...', 'جارٍ التحميل...') : tr('Select product...', 'اختر منتجاً...')}
            emptyMessage={tr('No products match the filters.', 'لا توجد منتجات تطابق المرشحات.')}
          />

          {productMeta?.trackingType === 'lot' ? (
            <Combobox
              label={tr('Lot', 'الدفعة')}
              required
              value={lotId}
              onChange={setLotId}
              options={lotOptionsWithStock.map((lot) => ({
                value: lot.id,
                label: lot.lotNumber,
                hint: lot.expiryDate ? tr(`Exp ${lot.expiryDate.slice(0, 10)}`, `تنتهي ${lot.expiryDate.slice(0, 10)}`) : undefined,
              }))}
              placeholder={stockByProduct.isPending ? tr('Loading stock...', 'جارٍ تحميل المخزون...') : tr('Select lot...', 'اختر دفعة...')}
              disabled={!productId || stockByProduct.isPending}
              emptyMessage={
                stockByProduct.isPending
                  ? tr('Loading stock...', 'جارٍ تحميل المخزون...')
                  : tr('No lots with on-hand stock in eligible locations.', 'لا توجد دفعات بمخزون فعلي في المواقع المؤهلة.')
              }
            />
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <SelectField
              label={tr('Source location type', 'نوع موقع المصدر')}
              name="internalTransferSourceType"
              value={sourceTypeFilter}
              onChange={(e) => setSourceTypeFilter(e.target.value as TransferLocationTypeFilter)}
              options={transferLocationTypeOptions()}
            />
            <SelectField
              label={tr('Destination location type', 'نوع موقع الوجهة')}
              name="internalTransferDestType"
              value={destTypeFilter}
              onChange={(e) => setDestTypeFilter(e.target.value as TransferLocationTypeFilter)}
              options={transferLocationTypeOptions()}
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <Combobox
                label={tr('Source location', 'موقع المصدر')}
                required
                value={fromLocationId}
                onChange={setFromLocationId}
                disabled={!productId || stockByProduct.isPending || (lotTracked && !lotId)}
                options={sourceLocationOptions.map((o) => ({
                  value: o.id,
                  label: o.label,
                  hint: o.hint,
                }))}
                placeholder={
                  !productId
                    ? tr('Select product...', 'اختر منتجاً...')
                    : lotTracked && !lotId
                      ? tr('Select lot first...', 'اختر الدفعة أولاً...')
                      : stockByProduct.isPending
                        ? tr('Loading stock...', 'جارٍ تحميل المخزون...')
                        : tr('Where stock is now...', 'مكان المخزون الحالي...')
                }
                emptyMessage={
                  lotTracked && !lotId
                    ? tr('Select a lot first.', 'اختر دفعة أولاً.')
                    : sourceTypeFilter
                      ? tr('No on-hand stock in an eligible bin for this type filter.', 'لا يوجد مخزون في خانة مؤهلة لهذا النوع.')
                      : tr('No on-hand stock in an eligible bin for this product.', 'لا يوجد مخزون في خانة مؤهلة لهذا المنتج.')
                }
              />
              <WedgeScanField
                label={tr('Scan source location', 'مسح موقع المصدر')}
                value={sourceScan}
                onChange={setSourceScan}
                onScan={(code) => void applyLocationScan('from', code)}
                onCameraClick={() => setLocCameraTarget('from')}
                placeholder={tr('Location barcode + Enter', 'باركود الموقع + Enter')}
                autoFocus={false}
                disabled={!warehouseId}
                hint={tr('Gun / keyboard wedge sets the source bin.', 'قارئ الباركود يحدد خانة المصدر.')}
              />
            </div>
            <div className="space-y-2">
              <AdjustmentStockLocationPicker
                label={tr('Destination location', 'موقع الوجهة')}
                required
                warehouseId={warehouseId}
                value={toLocationId}
                onChange={setToLocationId}
                typeFilter={destTypeFilter || ''}
                excludeId={fromLocationId}
                disabled={!warehouseId || !fromLocationId}
                placeholder={
                  !fromLocationId ? tr('Pick source first...', 'اختر المصدر أولاً...') : tr('Search destination bin...', 'ابحث عن خانة الوجهة...')
                }
                emptyMessage={tr('No matching destination bins. Try another search or type filter.', 'لا توجد خانات وجهة مطابقة. جرّب بحثاً أو نوعاً آخر.')}
              />
              <WedgeScanField
                label={tr('Scan destination location', 'مسح موقع الوجهة')}
                value={destScan}
                onChange={setDestScan}
                onScan={(code) => void applyLocationScan('to', code)}
                onCameraClick={() => setLocCameraTarget('to')}
                placeholder={tr('Location barcode + Enter', 'باركود الموقع + Enter')}
                autoFocus={false}
                disabled={!warehouseId}
                hint={tr('Gun / keyboard wedge sets the destination bin.', 'قارئ الباركود يحدد خانة الوجهة.')}
              />
            </div>
          </div>

          {fromLocationId && productId && (!lotTracked || !!lotId) ? (
            <div className="ed-summary-line">
              <span className="font-medium text-text-body">{tr('Available at source:', 'المتاح في المصدر:')}</span>{' '}
              {stockByProduct.isPending ? (
                <span className="text-text-muted">...</span>
              ) : availableQty != null ? (
                <span className="font-mono font-semibold">{availableQty.toLocaleString()}</span>
              ) : (
                <span className="text-text-muted">-</span>
              )}
            </div>
          ) : null}

          <TextField
            label={tr('Quantity to transfer', 'الكمية المراد نقلها')}
            type="number"
            min={0.0001}
            step={0.0001}
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </form>
      </Modal>

      <BarcodeScanModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onScan={(text) => {
          setProductSearchCategory('barcode');
          setProductSearch(text.trim());
          setScanOpen(false);
        }}
        onCameraError={(msg) => toast.error(msg)}
      />
      <BarcodeScanModal
        open={locCameraTarget != null}
        onClose={() => setLocCameraTarget(null)}
        onScan={(text) => {
          if (locCameraTarget) void applyLocationScan(locCameraTarget, text);
        }}
        onCameraError={(msg) => toast.error(msg)}
      />
    </>
  );
}
