import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { Alert, Button as DsButton, Card, StatusCardNav, STATUS_CARD_TONES, type StatusCardItem } from '@ds';

import { CompaniesApi } from '../api/companies';
import {
  CreateProductInput,
  Product,
  ProductUom,
  ProductsApi,
  UpdateProductInput,
} from '../api/products';
import { canSeeMoney, isViewerRole } from '../lib/rbac';
import { useAuth } from '../auth/AuthContext';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { Combobox } from '../components/Combobox';
import { Column, DataTable } from '../components/DataTable';
import { AnchoredDropdown } from '../components/AnchoredDropdown';
import { BarcodeImageModal } from '../components/BarcodeImageModal';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { CompanyNameCell } from '../components/CompanyNameCell';
import { FILTER_PRIMARY_BUTTON_CLASS } from '../components/FilterPanel';
import { FilterScanButton } from '../components/FilterScanButton';
import { Modal } from '../components/Modal';
import { ProductLabelModal } from '../components/ProductLabelModal';
import { ProductNameCell } from '../components/ProductNameCell';
import { SelectField } from '../components/SelectField';
import { StatusBadge } from '../components/StatusBadge';
import { TextField } from '../components/TextField';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { generateSku } from '../lib/identifiers';
import { MODAL_CANCEL_BUTTON_CLASS } from '../lib/modal-button-styles';
import { productUomLabel, PRODUCT_UOM_MESSAGES } from '../lib/ui-labels/products';
import { useWmsTranslation } from '../lib/ui-i18n';
import { useDebounced } from '../lib/useDebounced';

const UOM_VALUES = Object.keys(PRODUCT_UOM_MESSAGES) as ProductUom[];

const menuItemClass =
  'block w-full px-3 py-2 text-start text-sm text-text-body transition hover:bg-surface-hover rtl:text-right';
const menuItemDangerClass =
  'block w-full px-3 py-2 text-start text-sm text-status-danger-fg transition hover:bg-status-danger-bg rtl:text-right';

function parseOptionalCreateDim(s: string): number | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}


type ProductDraftFilters = {
  search: string;
  status: string;
  companyId: string;
};

function isProductsPageOneChunkKey(key: readonly unknown[]): boolean {
  const last = key[key.length - 1] as { offset?: number } | undefined;
  return key[1] === 'list' && (last?.offset ?? 0) === 0;
}

function prependProductAcrossCaches(qc: ReturnType<typeof useQueryClient>, created: Product) {
  const queries = qc.getQueryCache().findAll({ queryKey: QK.products, exact: false });
  for (const q of queries) {
    if (!isProductsPageOneChunkKey(q.queryKey)) continue;
    qc.setQueryData<{ items?: Product[]; total: number }>(q.queryKey, (prev) => {
      if (!prev?.items) return prev;
      return { ...prev, items: [created, ...prev.items], total: prev.total + 1 };
    });
  }
}

function upsertProductAcrossCaches(qc: ReturnType<typeof useQueryClient>, updated: Product) {
  const queries = qc.getQueryCache().findAll({ queryKey: QK.products, exact: false });
  for (const q of queries) {
    if (!isProductsPageOneChunkKey(q.queryKey)) continue;
    qc.setQueryData<{ items?: Product[] }>(q.queryKey, (prev) => {
      if (!prev?.items) return prev;
      return {
        ...prev,
        items: prev.items.map((p) => (p.id === updated.id ? { ...updated, company: updated.company ?? p.company } : p)),
      };
    });
  }
}
export function ProductsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isViewer = isViewerRole(user?.role);
  const qc = useQueryClient();
  const toast = useToast();
  const { t, isArabic } = useWmsTranslation();
  const initialProductFilters = useMemo<ProductDraftFilters>(
    () => ({
      search: '',
      status: 'all',
      companyId: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch } = useFilters(initialProductFilters);

  const [openCreate, setOpenCreate] = useState(false);
  const [labelProduct, setLabelProduct] = useState<Product | null>(null);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  // FIN-0011: Needs attention links here with ?edit=<productId> to enter weight and dimensions.
  const [searchParams, setSearchParams] = useSearchParams();
  const editParam = searchParams.get('edit');
  useEffect(() => {
    if (!editParam) return;
    let cancelled = false;
    ProductsApi.get(editParam)
      .then((p) => {
        if (!cancelled) setEditProduct(p);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editParam]);
  const closeEdit = () => {
    setEditProduct(null);
    if (editParam) {
      const next = new URLSearchParams(searchParams);
      next.delete('edit');
      setSearchParams(next, { replace: true });
    }
  };
  const [openActionId, setOpenActionId] = useState<string | null>(null);
  const [barcodePreview, setBarcodePreview] = useState<{ value: string; name: string } | null>(null);
  const [exportingKind, setExportingKind] = useState<'xlsx' | 'csv' | null>(null);

  useEffect(() => {
    if (!openActionId) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Element | null;
      if (!target) return;
      if (
        target.closest('[data-product-action-trigger="true"]') ||
        target.closest('[data-product-action-menu="true"]') ||
        target.closest('[data-product-action-menu-button="true"]')
      ) {
        return;
      }
      setOpenActionId(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openActionId]);

  const [scanOpen, setScanOpen] = useState(false);

  const debouncedSearch = useDebounced(draftFilters.search, 300);
  useEffect(() => {
    if (debouncedSearch === appliedFilters.search) return;
    applyPatch({ search: debouncedSearch });
  }, [debouncedSearch, appliedFilters.search, applyPatch]);

  const filters = useMemo(
    () => ({
      search: appliedFilters.search.trim() || undefined,
      status: appliedFilters.status !== 'all' ? appliedFilters.status : undefined,
      companyId: appliedFilters.companyId.trim() || undefined,
    }),
    [appliedFilters],
  );

  const { data: companies = [] } = useQuery({
    queryKey: ['admin-products-companies'],
    queryFn: () => CompaniesApi.list(),
    staleTime: 60_000,
  });

  const { data: statusSummary } = useQuery({
    queryKey: [QK.products, 'status-counts', filters.companyId, filters.search],
    queryFn: () => ProductsApi.list({ companyId: filters.companyId, search: filters.search, limit: 1 }),
    staleTime: 30_000,
  });

  const pagination = useChunkedServerPagination<Product>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: filters,
    fetchChunk: (offset, limit) => ProductsApi.list({ ...filters, offset, limit }),
    rtQueryKeyPrefix: QK.products,
    chunkQueryKeyPrefix: 'products-chunk',
  });
  const createMut = useMutation({
    mutationFn: ProductsApi.create,
    onSuccess: (created) => {
      toast.success(t(['Product created.', 'تم إنشاء المنتج.']));
      prependProductAcrossCaches(qc, created);
      setOpenCreate(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateProductInput }) =>
      ProductsApi.update(id, input),
    onSuccess: (updated) => {
      toast.success(t(['Product saved.', 'تم حفظ المنتج.']));
      upsertProductAcrossCaches(qc, updated);
      setEditProduct(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const invalidateProducts = () => {
    qc.invalidateQueries({ queryKey: QK.products });
  };

  const suspendMut = useMutation({
    mutationFn: (id: string) => ProductsApi.suspend(id),
    onSuccess: (updated) => {
      toast.success(
        t([
          'Product suspended — it cannot be added to new inbound/outbound lines.',
          'تم إيقاف المنتج — لا يمكن إضافته إلى بنود وارد/صادر جديدة.',
        ]),
      );
      upsertProductAcrossCaches(qc, updated);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const unsuspendMut = useMutation({
    mutationFn: (id: string) => ProductsApi.unsuspend(id),
    onSuccess: (updated) => {
      toast.success(t(['Product reactivated.', 'تم إعادة تفعيل المنتج.']));
      upsertProductAcrossCaches(qc, updated);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const hardDeleteMut = useMutation({
    mutationFn: (id: string) => ProductsApi.hardDelete(id),
    onSuccess: (_, id) => {
      toast.success(t(['Product deleted.', 'تم حذف المنتج.']));
      invalidateProducts();
      setEditProduct((prev) => (prev?.id === id ? null : prev));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const archiveMut = useMutation({
    mutationFn: (id: string) => ProductsApi.archive(id),
    onSuccess: (updated) => {
      toast.success(
        t([
          'Product archived — it is hidden from the catalog but history is kept.',
          'تم أرشفة المنتج — يُخفى من قائمة المنتجات مع الاحتفاظ بالسجل.',
        ]),
      );
      invalidateProducts();
      setEditProduct((prev) => (prev?.id === updated.id ? null : prev));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const columns: Column<Product>[] = useMemo(
    () => [
    {
      header: t(['Product Name', 'اسم المنتج']),
      accessor: (p) => <ProductNameCell name={p.name} imageUrl={p.imageUrl} />,
    },
    {
      header: t(['Client Name', 'اسم العميل']),
      accessor: (p) => (
        <CompanyNameCell name={p.company?.name} logoUrl={p.company?.logoUrl} />
      ),
      width: '200px',
    },
    {
      header: 'SKU',
      accessor: (p) => <span className="font-mono">{p.sku}</span>,
      width: '200px',
    },
    {
      header: 'UOM',
      accessor: (p) => <span className="text-text-body">{productUomLabel(p.uom, t)}</span>,
      width: '110px',
    },
    {
      header: t(['Status', 'الحالة']),
      accessor: (p) => <StatusBadge status={p.status} />,
      width: '110px',
    },
    {
      header: t(['Actions', 'إجراءات']),
      accessor: (p) => {
        if (p.status === 'archived') {
          return <span className="text-xs text-text-faint">—</span>;
        }
        const canEdit = p.status === 'active' || p.status === 'suspended';
        const busy =
          suspendMut.isPending ||
          unsuspendMut.isPending ||
          hardDeleteMut.isPending ||
          archiveMut.isPending ||
          updateMut.isPending;
        return (
          <div className="inline-flex" onClick={(e) => e.stopPropagation()}>
            <AnchoredDropdown
              open={openActionId === p.id}
              align="end"
              menuRootProps={{ 'data-product-action-menu': 'true' }}
              trigger={
                <button
                  type="button"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border text-text-muted transition hover:bg-surface-hover hover:text-text-strong"
                  disabled={busy}
                  data-product-action-trigger="true"
                  onClick={() => setOpenActionId((cur) => (cur === p.id ? null : p.id))}
                  aria-label={t(['Open actions', 'فتح الإجراءات'])}
                  aria-expanded={openActionId === p.id}
                  aria-haspopup="menu"
                >
                  <i className="fa-solid fa-ellipsis" aria-hidden="true" />
                </button>
              }
            >
              {canEdit ? (
                <button
                  type="button"
                  className={menuItemClass}
                  data-product-action-menu-button="true"
                  onClick={() => {
                    setOpenActionId(null);
                    setEditProduct(p);
                  }}
                >
                  {t(['Edit', 'تعديل'])}
                </button>
              ) : null}
              <button
                type="button"
                className={menuItemClass}
                data-product-action-menu-button="true"
                onClick={() => {
                  setOpenActionId(null);
                  if (!p.barcode?.trim()) {
                    toast.error(t(['This product has no barcode.', 'هذا المنتج بلا باركود.']));
                    return;
                  }
                  setBarcodePreview({ value: p.barcode, name: p.name });
                }}
              >
                {t(['Barcode', 'الباركود'])}
              </button>
              <button
                type="button"
                className={menuItemClass}
                data-product-action-menu-button="true"
                onClick={() => {
                  setOpenActionId(null);
                  setLabelProduct(p);
                }}
              >
                {t(['Print label', 'طباعة ملصق'])}
              </button>
              {p.status === 'active' ? (
                <button
                  type="button"
                  className={menuItemClass}
                  data-product-action-menu-button="true"
                  onClick={() => {
                    if (
                      window.confirm(
                        t([
                          `Suspend ${p.sku}? It will be blocked from new inbound/outbound lines.`,
                          `إيقاف ${p.sku}؟ لن يُسمح بإضافته إلى بنود وارد/صادر جديدة.`,
                        ]),
                      )
                    ) {
                      suspendMut.mutate(p.id);
                    }
                  }}
                >
                  {t(['Suspend', 'إيقاف'])}
                </button>
              ) : null}
              {p.status === 'suspended' ? (
                <button
                  type="button"
                  className={menuItemClass}
                  data-product-action-menu-button="true"
                  onClick={() => unsuspendMut.mutate(p.id)}
                >
                  {t(['Unsuspend', 'إلغاء الإيقاف'])}
                </button>
              ) : null}
              {p.deletable ? (
                <button
                  type="button"
                  className={menuItemDangerClass}
                  data-product-action-menu-button="true"
                  onClick={() => {
                    if (
                      window.confirm(
                        t([
                          `Permanently delete ${p.sku}? This cannot be undone. Only available for products with zero stock and no order or inventory history.`,
                          `حذف ${p.sku} نهائياً؟ لا يمكن التراجع. متاح فقط للمنتجات بلا مخزون ولا سجل طلبات أو مخزون.`,
                        ]),
                      )
                    ) {
                      hardDeleteMut.mutate(p.id);
                    }
                  }}
                >
                  {t(['Delete', 'حذف'])}
                </button>
              ) : null}
              {p.archivable && !p.deletable ? (
                <button
                  type="button"
                  className={menuItemDangerClass}
                  data-product-action-menu-button="true"
                  onClick={() => {
                    if (
                      window.confirm(
                        t([
                          `Archive ${p.sku}? It will be hidden from the catalog. Order and inventory history are kept.`,
                          `أرشفة ${p.sku}؟ سيُخفى من قائمة المنتجات مع الاحتفاظ بسجل الطلبات والمخزون.`,
                        ]),
                      )
                    ) {
                      archiveMut.mutate(p.id);
                    }
                  }}
                >
                  {t(['Archive', 'أرشفة'])}
                </button>
              ) : null}
            </AnchoredDropdown>
          </div>
        );
      },
      width: '140px',
    },
  ],
    [t, isArabic, openActionId, suspendMut.isPending, unsuspendMut.isPending, hardDeleteMut.isPending, archiveMut.isPending, updateMut.isPending, toast],
  );

  const handleExport = async (format: 'xlsx' | 'csv' = 'xlsx') => {
    if (exportingKind) return;
    try {
      setExportingKind(format);
      const blob = await ProductsApi.export(
        {
          search: filters.search,
          companyId: filters.companyId,
          status: filters.status,
        },
        format,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `products-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(t(['Export downloaded successfully.', 'تم تحميل التصدير بنجاح.']));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t(['Failed to export products.', 'فشل تصدير المنتجات.']);
      toast.error(msg);
    } finally {
      setExportingKind(null);
    }
  };

  const statusCards: StatusCardItem[] = useMemo(
    () => [
      {
        value: 'all',
        label: t(['All products', 'كل المنتجات']),
        count: statusSummary?.statusCounts?.all ?? pagination.total,
        ...STATUS_CARD_TONES.slate,
      },
      {
        value: 'active',
        label: t(['Active', 'نشط']),
        count: statusSummary?.statusCounts?.active ?? 0,
        ...STATUS_CARD_TONES.emerald,
      },
      {
        value: 'suspended',
        label: t(['Suspended', 'موقوف']),
        count: statusSummary?.statusCounts?.suspended ?? 0,
        ...STATUS_CARD_TONES.amber,
      },
      {
        value: 'archived',
        label: t(['Archived', 'مؤرشف']),
        count: statusSummary?.statusCounts?.archived ?? 0,
        ...STATUS_CARD_TONES.purple,
      },
    ],
    [t, statusSummary?.statusCounts, pagination.total],
  );

  return (
    <AdminListPageShell
      icon="fa-boxes-stacked"
      title={t(['Products', 'المنتجات'])}
      subtitle={t(['Warehouse product catalog', 'كتالوج منتجات المستودع'])}
      isArabic={isArabic}
      actions={
        <div className="flex items-center gap-2">
          {/* M1-06 (D-136 d): the product export carries prices; the API refuses it to these roles. */}
          {canSeeMoney(user?.role) && (
          <>
          <DsButton
            variant="secondary"
            size="md"
            disabled={!!exportingKind}
            onClick={() => void handleExport('xlsx')}
            startIcon={
              exportingKind === 'xlsx' ? (
                <i className="fa-solid fa-spinner fa-spin text-xs" aria-hidden="true" />
              ) : (
                <i className="fa-solid fa-file-excel text-xs text-status-success-fg" aria-hidden="true" />
              )
            }
          >
            {exportingKind === 'xlsx'
              ? t(['Exporting…', 'جاري التصدير…'])
              : t(['Export Excel', 'تصدير إكسل'])}
          </DsButton>
          <DsButton
            variant="secondary"
            size="md"
            disabled={!!exportingKind}
            onClick={() => void handleExport('csv')}
            startIcon={
              exportingKind === 'csv' ? (
                <i className="fa-solid fa-spinner fa-spin text-xs" aria-hidden="true" />
              ) : (
                <i className="fa-solid fa-file-csv text-xs" aria-hidden="true" />
              )
            }
          >
            {exportingKind === 'csv'
              ? t(['Exporting…', 'جاري التصدير…'])
              : t(['Export CSV', 'تصدير CSV'])}
          </DsButton>
          </>
          )}
          {!isViewer && (
            <DsButton
              variant="primary"
              size="md"
              onClick={() => setOpenCreate(true)}
              className={FILTER_PRIMARY_BUTTON_CLASS}
              startIcon={<i className="fa-solid fa-plus text-xs" aria-hidden="true" />}
            >
              {t(['New product', 'منتج جديد'])}
            </DsButton>
          )}
        </div>
      }
    >
      {pagination.isError ? (
        <Alert
          variant="error"
          title={t(['Could not load products.', 'تعذّر تحميل المنتجات.'])}
          action={
            <Alert.Action variant="error" onClick={() => pagination.refetch()}>
              {t(['Retry', 'إعادة المحاولة'])}
            </Alert.Action>
          }
        />
      ) : null}

      <StatusCardNav
        items={statusCards}
        value={appliedFilters.status || 'all'}
        onChange={(val) => {
          setDraft({ status: val });
          applyPatch({ status: val });
        }}
      />

      <Card padding="md">
        <div className="flex max-w-4xl flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full sm:min-w-[16rem] sm:flex-1 sm:max-w-md">
            <i
              className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-faint"
              aria-hidden
            />
            <input
              value={draftFilters.search}
              onChange={(e) => setDraft({ search: e.target.value })}
              placeholder={t([
                'Search product, client, SKU, barcode…',
                'بحث منتج، عميل، SKU، باركود…',
              ])}
              className="input-premium w-full rounded-lg border border-border-strong bg-surface-sunken py-2 pl-9 pr-4 text-sm text-text-strong placeholder:text-text-faint"
              aria-label={t(['Search', 'بحث'])}
            />
          </div>
          <div className="w-full sm:w-56">
            <Combobox
              value={draftFilters.companyId}
              onChange={(val) => {
                setDraft({ companyId: val });
                applyPatch({ companyId: val });
              }}
              options={[
                { value: '', label: t(['All clients', 'كل العملاء']) },
                ...companies.map((c) => ({ value: c.id, label: c.name })),
              ]}
              placeholder={t(['Filter by client…', 'تصفية حسب العميل…'])}
              aria-label={t(['Client', 'العميل'])}
            />
          </div>
          <FilterScanButton
            compact
            label={t(['Scan barcode', 'مسح باركود'])}
            onClick={() => setScanOpen(true)}
            title={t(['Scan a barcode with the device camera', 'مسح باركود بالكاميرا'])}
            ariaLabel={t(['Scan barcode', 'مسح باركود'])}
          />
        </div>
      </Card>

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(p) => p.id}
        loading={pagination.isInitialLoading}
        empty={t(['No products match the filters.', 'لا توجد منتجات مطابقة للفلاتر.'])}
        onRowClick={(p) => navigate(`/products/${encodeURIComponent(p.id)}`)}
        serverPagination={pagination.serverPagination}
      />

      <CreateProductModal
        open={openCreate}
        onClose={() => setOpenCreate(false)}
        loading={createMut.isPending}
        onSubmit={(input) => createMut.mutate(input)}
      />

      <EditProductModal
        open={!!editProduct}
        product={editProduct}
        loading={updateMut.isPending}
        onClose={closeEdit}
        onSubmit={(input) =>
          editProduct && updateMut.mutate({ id: editProduct.id, input })
        }
      />

      <ProductLabelModal
        open={!!labelProduct}
        product={labelProduct}
        onClose={() => setLabelProduct(null)}
      />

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
          const scanned = text.trim();
          setDraft({ search: scanned });
          applyPatch({ search: scanned });
          toast.success(
            t(['Barcode scanned — search updated.', 'تم مسح الباركود — تم تحديث البحث.']),
          );
        }}
        onCameraError={(msg) => toast.error(msg)}
      />
    </AdminListPageShell>
  );
}

interface CreateProductModalProps {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  onSubmit: (input: CreateProductInput) => void;
}

function CreateProductModal({
  open,
  onClose,
  loading,
  onSubmit,
}: CreateProductModalProps) {
  const { t } = useWmsTranslation();
  const uomOptions = useMemo(
    () => UOM_VALUES.map((value) => ({ value, label: productUomLabel(value, t) })),
    [t],
  );
  const [companyId, setCompanyId] = useState('');
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('');
  const [uom, setUom] = useState('piece');
  const [minStock, setMinStock] = useState('');
  const [lengthCm, setLengthCm] = useState('');
  const [widthCm, setWidthCm] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [expiryTracking, setExpiryTracking] = useState(false);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    enabled: open,
  });

  // Pre-select only when there is no ambiguity; otherwise the user must pick the client
  // explicitly (never fall back to the first tenant after the field is cleared).
  useEffect(() => {
    if (!open) return;
    if (!companyId && companies.data?.length === 1) {
      setCompanyId(companies.data[0].id);
    }
  }, [open, companyId, companies.data]);

  const reset = () => {
    setCompanyId('');
    setName('');
    setSku('');
    setBarcode('');
    setDescription('');
    setUom('piece');
    setMinStock('');
    setLengthCm('');
    setWidthCm('');
    setHeightCm('');
    setWeightKg('');
    setExpiryTracking(false);
  };

  const handleClose = () => {
    if (!loading) {
      reset();
      onClose();
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input: CreateProductInput = {
      companyId,
      name,
      sku: sku.trim() || undefined,
      barcode: barcode.trim() || undefined,
      description: description.trim() || undefined,
      uom: uom as CreateProductInput['uom'],
      expiryTracking,
      minStockThreshold:
        minStock.trim() === '' ? undefined : Math.max(0, parseInt(minStock, 10) || 0),
    };
    const l = parseOptionalCreateDim(lengthCm);
    const w = parseOptionalCreateDim(widthCm);
    const h = parseOptionalCreateDim(heightCm);
    const wt = parseOptionalCreateDim(weightKg);
    if (l !== undefined) input.lengthCm = l;
    if (w !== undefined) input.widthCm = w;
    if (h !== undefined) input.heightCm = h;
    if (wt !== undefined) input.weightKg = wt;
    onSubmit(input);
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={t(['New product', 'منتج جديد'])}
      widthClass="max-w-2xl"
      footer={
        <>
          <Button
            variant="danger"
            className={MODAL_CANCEL_BUTTON_CLASS}
            onClick={handleClose}
            type="button"
            disabled={loading}
          >
            {t(['Cancel', 'إلغاء'])}
          </Button>
          <Button
            form="create-product"
            type="submit"
            variant="brand"
            loading={loading}
          >
            {t(['Create', 'إنشاء'])}
          </Button>
        </>
      }
    >
      <form id="create-product" onSubmit={submit} className="max-h-[calc(100vh-220px)] space-y-3 overflow-y-auto pr-1">
        <Combobox
          label={t(['Client', 'العميل'])}
          required
          value={companyId}
          onChange={setCompanyId}
          options={(companies.data ?? []).map((c) => ({
            value: c.id,
            label: c.name,
            hint: c.contactEmail,
          }))}
          placeholder={t(['Pick a client…', 'اختر عميلاً…'])}
        />
        <TextField
          label={t(['Name', 'الاسم'])}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <TextField
            label={t(['SKU (optional)', 'SKU (اختياري)'])}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setSku(generateSku())}
          >
            {t(['Generate SKU', 'إنشاء SKU'])}
          </Button>
        </div>
        <TextField
          label={t(['Barcode (optional)', 'Barcode (اختياري)'])}
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
          hint={t(['Leave blank to auto-generate.', 'اتركه فارغاً للإنشاء التلقائي.'])}
          className="font-mono"
        />
        <TextField
          label={t(['Description (optional)', 'الوصف (اختياري)'])}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <SelectField
          label="UOM"
          value={uom}
          onChange={(e) => setUom(e.target.value)}
          options={uomOptions}
        />
        <label className="flex cursor-pointer items-center gap-2 text-sm text-text-body">
          <input
            type="checkbox"
            checked={expiryTracking}
            onChange={(e) => setExpiryTracking(e.target.checked)}
          />
          {t(['Product has an expiry date', 'المنتج له تاريخ انتهاء'])}
        </label>
        <TextField
          label={t(['Min stock threshold', 'حد المخزون الأدنى'])}
          type="number"
          min={0}
          value={minStock}
          onChange={(e) => setMinStock(e.target.value)}
          hint={t([
            'Optional. Leave blank or 0 to skip low-stock monitoring.',
            'اختياري. اتركه فارغًا أو 0 لتعطيل مراقبة المخزون المنخفض.',
          ])}
        />
        <div>
          <span className="text-sm font-medium text-text-body">
            {t(['Dimensions (cm, optional)', 'الأبعاد (سم، اختياري)'])}
          </span>
          <div className="mt-1 grid grid-cols-3 gap-2">
            <TextField
              label={t(['Length', 'الطول'])}
              type="number"
              min={0.01}
              step="0.01"
              value={lengthCm}
              onChange={(e) => setLengthCm(e.target.value)}
            />
            <TextField
              label={t(['Width', 'العرض'])}
              type="number"
              min={0.01}
              step="0.01"
              value={widthCm}
              onChange={(e) => setWidthCm(e.target.value)}
            />
            <TextField
              label={t(['Height', 'الارتفاع'])}
              type="number"
              min={0.01}
              step="0.01"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
            />
          </div>
        </div>
        <TextField
          label={t(['Weight (kg, optional)', 'الوزن (كغ، اختياري)'])}
          type="number"
          min={0.0001}
          step="0.0001"
          value={weightKg}
          onChange={(e) => setWeightKg(e.target.value)}
          hint={t([
            'Optional. The warehouse measures new products after their first inbound; until weight and dimensions are entered the product can only be used on inbound orders.',
            'اختياري. يقيس المستودع المنتجات الجديدة بعد أول طلب وارد؛ وحتى إدخال الوزن والأبعاد لا يمكن استخدام المنتج إلا في الطلبات الواردة.',
          ])}
        />
      </form>
    </Modal>
  );
}

interface EditProductModalProps {
  open: boolean;
  product: Product | null;
  loading: boolean;
  onClose: () => void;
  onSubmit: (input: UpdateProductInput) => void;
}

function EditProductModal({ open, product, loading, onClose, onSubmit }: EditProductModalProps) {
  const { t } = useWmsTranslation();
  const uomOptions = useMemo(
    () => UOM_VALUES.map((value) => ({ value, label: productUomLabel(value, t) })),
    [t],
  );
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('');
  const [uom, setUom] = useState('piece');
  const [minStock, setMinStock] = useState('');
  const [lengthCm, setLengthCm] = useState('');
  const [widthCm, setWidthCm] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [expiryTracking, setExpiryTracking] = useState(false);

  useEffect(() => {
    if (product) {
      setName(product.name);
      setSku(product.sku);
      setBarcode(product.barcode ?? '');
      setDescription(product.description ?? '');
      setUom(product.uom);
      setMinStock(String(product.minStockThreshold ?? 0));
      setLengthCm(product.lengthCm != null && product.lengthCm !== '' ? String(product.lengthCm) : '');
      setWidthCm(product.widthCm != null && product.widthCm !== '' ? String(product.widthCm) : '');
      setHeightCm(product.heightCm != null && product.heightCm !== '' ? String(product.heightCm) : '');
      setWeightKg(product.weightKg != null && product.weightKg !== '' ? String(product.weightKg) : '');
      setExpiryTracking(product.expiryTracking);
    }
  }, [product]);

  const handleClose = () => {
    if (!loading) onClose();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const minParsed = minStock.trim() === '' ? 0 : Math.max(0, parseInt(minStock, 10) || 0);
    onSubmit({
      expiryTracking,
      name,
      sku: sku.trim(),
      barcode: barcode.trim(),
      description: description.trim(),
      uom: uom as UpdateProductInput['uom'],
      minStockThreshold: minParsed,
      // FIN-0011: an empty field keeps the stored value (weight and dimensions cannot be removed).
      lengthCm: parseOptionalCreateDim(lengthCm),
      widthCm: parseOptionalCreateDim(widthCm),
      heightCm: parseOptionalCreateDim(heightCm),
      weightKg: parseOptionalCreateDim(weightKg),
    });
  };

  if (!product) return null;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={`${t(['Edit', 'تعديل'])} ${product.sku}`}
      widthClass="max-w-2xl"
      footer={
        <>
          <Button
            variant="danger"
            className={MODAL_CANCEL_BUTTON_CLASS}
            type="button"
            onClick={handleClose}
            disabled={loading}
          >
            {t(['Cancel', 'إلغاء'])}
          </Button>
          <Button
            form="edit-product"
            type="submit"
            variant="brand"
            loading={loading}
          >
            {t(['Save', 'حفظ'])}
          </Button>
        </>
      }
    >
      <form id="edit-product" onSubmit={submit} className="space-y-3">
        <TextField
          label={t(['Client', 'العميل'])}
          value={product.company?.name ?? product.companyId}
          readOnly
          disabled
          className="bg-surface-sunken text-text-muted"
        />
        <TextField
          label={t(['Name', 'الاسم'])}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <TextField
            label="SKU"
            required
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            className="font-mono"
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => setSku(generateSku())}>
            {t(['Generate SKU', 'إنشاء SKU'])}
          </Button>
        </div>
        <TextField
          label="Barcode"
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
          hint={t(['Clear to remove barcode.', 'امسح الحقل لإزالة Barcode.'])}
          className="font-mono"
        />
        <TextField
          label={t(['Description', 'الوصف'])}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <SelectField label="UOM" value={uom} onChange={(e) => setUom(e.target.value)} options={uomOptions} />
        <label className="flex cursor-pointer items-center gap-2 text-sm text-text-body">
          <input
            type="checkbox"
            checked={expiryTracking}
            onChange={(e) => setExpiryTracking(e.target.checked)}
          />
          {t(['Product has an expiry date', 'المنتج له تاريخ انتهاء'])}
        </label>
        <TextField
          label={t(['Min stock threshold', 'حد المخزون الأدنى'])}
          type="number"
          min={0}
          value={minStock}
          onChange={(e) => setMinStock(e.target.value)}
          hint={t([
            'Set to 0 to disable low-stock monitoring for this product.',
            'اضبطه على 0 لتعطيل مراقبة المخزون المنخفض لهذا المنتج.',
          ])}
        />
        <div>
          <span className="text-sm font-medium text-text-body">
            {t(['Dimensions (cm)', 'الأبعاد (سم)'])}
          </span>
          <div className="mt-1 grid grid-cols-3 gap-2">
            <TextField
              label={t(['Length', 'الطول'])}
              type="number"
              required={product.lengthCm != null && product.lengthCm !== ''}
              min={0.01}
              step="0.01"
              value={lengthCm}
              onChange={(e) => setLengthCm(e.target.value)}
            />
            <TextField
              label={t(['Width', 'العرض'])}
              type="number"
              required={product.widthCm != null && product.widthCm !== ''}
              min={0.01}
              step="0.01"
              value={widthCm}
              onChange={(e) => setWidthCm(e.target.value)}
            />
            <TextField
              label={t(['Height', 'الارتفاع'])}
              type="number"
              required={product.heightCm != null && product.heightCm !== ''}
              min={0.01}
              step="0.01"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
            />
          </div>
          <p className="mt-1 text-xs text-text-muted">
            {t([
              'Measured by the warehouse. Can be changed but not removed.',
              'يقيسها المستودع. يمكن تغييرها لكن لا يمكن حذفها.',
            ])}
          </p>
        </div>
        <TextField
          label={t(['Weight (kg)', 'الوزن (كغ)'])}
          type="number"
          required={product.weightKg != null && product.weightKg !== ''}
          min={0.0001}
          step="0.0001"
          value={weightKg}
          onChange={(e) => setWeightKg(e.target.value)}
          hint={t([
            'Measured by the warehouse. Can be changed but not removed. Fees use it.',
            'يقيسه المستودع. يمكن تغييره لكن لا يمكن حذفه. تُحسب الرسوم منه.',
          ])}
        />
        <div className="rounded-md bg-surface-sunken p-3 text-xs text-text-muted">
          {t([
            'Lot tracking is fixed for this product. Client cannot be changed here.',
            'تتبع Lot ثابت لهذا المنتج. لا يمكن تغيير العميل من هنا.',
          ])}
        </div>
      </form>
    </Modal>
  );
}
