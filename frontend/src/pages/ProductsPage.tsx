import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
  Alert,
  Button as DsButton,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  FilterBar,
  Page,
  PageHead,
  ButtonGroup,
  Select as DsSelect,
  StatusCards,
  StatusPill,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
  type StatusCardItem,
} from '@ds5';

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
import { Button } from '../components/Button';
import { Combobox } from '../components/Combobox';
import { BarcodeImageModal } from '../components/BarcodeImageModal';
import { BarcodeScanModal } from '../components/BarcodeScanModal';
import { CompanyNameCell } from '../components/CompanyNameCell';
import { Modal } from '../components/Modal';
import { ProductLabelModal } from '../components/ProductLabelModal';
import { ProductNameCell } from '../components/ProductNameCell';
import { SelectField } from '../components/SelectField';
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
import { ClientFilterSelect } from '../components/ClientFilterSelect';

const UOM_VALUES = Object.keys(PRODUCT_UOM_MESSAGES) as ProductUom[];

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
  const [barcodePreview, setBarcodePreview] = useState<{ value: string; name: string } | null>(null);
  const [exportingKind, setExportingKind] = useState<'xlsx' | 'csv' | null>(null);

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

  const { data: statusSummary } = useQuery({ placeholderData: keepPreviousData,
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
      // Also drops ?edit=<id> (opened from an order's "Waiting for measurements" card or Needs attention),
      // so a reload after saving does not open the form again.
      closeEdit();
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

  const busy =
    suspendMut.isPending ||
    unsuspendMut.isPending ||
    hardDeleteMut.isPending ||
    archiveMut.isPending ||
    updateMut.isPending;

  const rowMenu = (p: Product): RowMenuItem[] => {
    if (p.status === 'archived') return [];
    const canEdit = p.status === 'active' || p.status === 'suspended';
    const items: RowMenuItem[] = [];
    if (canEdit) {
      items.push({ key: 'edit', icon: 'pencil', label: t(['Edit', 'تعديل']), disabled: busy, onClick: () => setEditProduct(p) });
    }
    items.push({
      key: 'barcode',
      icon: 'qr',
      label: t(['Barcode', 'الباركود']),
      disabled: busy,
      onClick: () => {
        if (!p.barcode?.trim()) {
          toast.error(t(['This product has no barcode.', 'هذا المنتج بلا باركود.']));
          return;
        }
        setBarcodePreview({ value: p.barcode, name: p.name });
      },
    });
    items.push({ key: 'label', icon: 'printer', label: t(['Print label', 'طباعة ملصق']), disabled: busy, onClick: () => setLabelProduct(p) });
    if (p.status === 'active') {
      items.push({
        key: 'suspend',
        icon: 'hourglass',
        label: t(['Suspend', 'إيقاف']),
        disabled: busy,
        onClick: () => {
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
        },
      });
    }
    if (p.status === 'suspended') {
      items.push({ key: 'unsuspend', icon: 'rotate-ccw', label: t(['Unsuspend', 'إلغاء الإيقاف']), disabled: busy, onClick: () => unsuspendMut.mutate(p.id) });
    }
    if (p.deletable) {
      items.push({
        key: 'delete',
        icon: 'trash',
        danger: true,
        label: t(['Delete', 'حذف']),
        disabled: busy,
        onClick: () => {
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
        },
      });
    }
    if (p.archivable && !p.deletable) {
      items.push({
        key: 'archive',
        icon: 'archive-restore',
        danger: true,
        label: t(['Archive', 'أرشفة']),
        disabled: busy,
        onClick: () => {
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
        },
      });
    }
    return items;
  };

  const productStatusLabel = (status: string) =>
    status === 'active'
      ? t(['Active', 'نشط'])
      : status === 'suspended'
        ? t(['Suspended', 'موقوف'])
        : status === 'archived'
          ? t(['Archived', 'مؤرشف'])
          : status;

  const columns: DataColumn<Product>[] = [
    {
      key: 'name',
      label: t(['Product Name', 'اسم المنتج']),
      render: (p) => <ProductNameCell name={p.name} imageUrl={p.imageUrl} />,
    },
    {
      key: 'client',
      label: t(['Client Name', 'اسم العميل']),
      render: (p) => <CompanyNameCell name={p.company?.name} logoUrl={p.company?.logoUrl} />,
    },
    { key: 'sku', label: 'SKU', render: (p) => <span className="ed-mono">{p.sku}</span> },
    { key: 'uom', label: 'UOM', render: (p) => <span>{productUomLabel(p.uom, t)}</span> },
    {
      key: 'status',
      label: t(['Status', 'الحالة']),
      render: (p) => (
        <StatusPill tone={p.status === 'suspended' ? 'warning' : undefined} status={p.status}>
          {productStatusLabel(p.status)}
        </StatusPill>
      ),
    },
  ];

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
      { value: 'all', label: t(['All products', 'كل المنتجات']), count: statusSummary?.statusCounts?.all ?? pagination.total, tone: 'neutral', icon: 'grid' },
      { value: 'active', label: t(['Active', 'نشط']), count: statusSummary?.statusCounts?.active ?? 0, tone: 'success', icon: 'circle-check' },
      { value: 'suspended', label: t(['Suspended', 'موقوف']), count: statusSummary?.statusCounts?.suspended ?? 0, tone: 'warning', icon: 'hourglass' },
      { value: 'archived', label: t(['Archived', 'مؤرشف']), count: statusSummary?.statusCounts?.archived ?? 0, tone: 'violet', icon: 'archive-restore' },
    ],
    [t, statusSummary?.statusCounts, pagination.total],
  );

  const setStatus = (val: string) => {
    setDraft({ status: val });
    applyPatch({ status: val });
  };
  const setClient = (val: string) => {
    setDraft({ companyId: val });
    applyPatch({ companyId: val });
  };
  const clientName = (id: string) => companies.find((c) => c.id === id)?.name ?? id;
  const chips: FilterChip[] = [];
  if (appliedFilters.status && appliedFilters.status !== 'all')
    chips.push({ key: 'status', label: t(['Status', 'الحالة']), value: productStatusLabel(appliedFilters.status), onRemove: () => setStatus('all') });
  if (appliedFilters.companyId)
    chips.push({ key: 'client', label: t(['Client', 'العميل']), value: clientName(appliedFilters.companyId), onRemove: () => setClient('') });
  if (appliedFilters.search.trim())
    chips.push({ key: 'search', label: t(['Search', 'بحث']), value: appliedFilters.search.trim(), onRemove: () => applyPatch({ search: '' }) });

  return (
    <Page>
      <PageHead
        title={t(['Products', 'المنتجات'])}
        subtitle={t(['Warehouse product catalog', 'كتالوج منتجات المستودع'])}
        actions={
          <>
            {/* M1-06 (D-136 d): the product export carries prices; the API refuses it to these roles. */}
            {canSeeMoney(user?.role) && (
              <ButtonGroup label={t(['Export', 'تصدير'])}>
                <DsButton icon="download" tone="success" disabled={!!exportingKind} onClick={() => void handleExport('xlsx')}>
                  {exportingKind === 'xlsx' ? t(['Exporting…', 'جاري التصدير…']) : t(['Export Excel', 'تصدير إكسل'])}
                </DsButton>
                <DsButton icon="file-text" tone="neutral" disabled={!!exportingKind} onClick={() => void handleExport('csv')}>
                  {exportingKind === 'csv' ? t(['Exporting…', 'جاري التصدير…']) : t(['Export CSV', 'تصدير CSV'])}
                </DsButton>
              </ButtonGroup>
            )}
            {!isViewer && (
              <DsButton variant="primary" icon="plus" onClick={() => setOpenCreate(true)}>
                {t(['New product', 'منتج جديد'])}
              </DsButton>
            )}
          </>
        }
      />

      {pagination.isError ? (
        <Alert tone="danger" title={t(['Could not load products.', 'تعذّر تحميل المنتجات.'])}>
          <DsButton size="sm" onClick={() => pagination.refetch()}>
            {t(['Retry', 'إعادة المحاولة'])}
          </DsButton>
        </Alert>
      ) : null}

      <StatusCards
        label={t(['Product status', 'حالة المنتج'])}
        items={statusCards}
        value={appliedFilters.status || 'all'}
        onChange={setStatus}
      />

      <FilterBar
        search={{
          value: draftFilters.search,
          onChange: (v) => setDraft({ search: v }),
          placeholder: t(['Search product, client, SKU, barcode…', 'بحث منتج، عميل، SKU، باركود…']),
          label: t(['Search', 'بحث']),
        }}
        quick={
          <ClientFilterSelect
            label={t(['Client', 'العميل'])}
            allLabel={t(['All clients', 'كل العملاء'])}
            clients={companies}
            value={draftFilters.companyId}
            onChange={setClient}
          />
        }
        right={
          <DsButton
            icon="qr"
            tone="info"
            onClick={() => setScanOpen(true)}
            title={t(['Scan a barcode with the device camera', 'مسح باركود بالكاميرا'])}
            aria-label={t(['Scan barcode', 'مسح باركود'])}
          >
            {t(['Scan barcode', 'مسح باركود'])}
          </DsButton>
        }
        chips={chips}
        chipEditors={{
          status: () => (
            <DsSelect aria-label={t(['Status', 'الحالة'])} value={appliedFilters.status || 'all'} onChange={(e) => setStatus(e.target.value as Parameters<typeof setStatus>[0])}>
              {statusCards.map((o) => (
                <option key={o.value || 'all'} value={o.value}>
                  {o.label}
                </option>
              ))}
            </DsSelect>
          ),
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t(['Client', 'العميل'])}
            allLabel={t(['All clients', 'كل العملاء'])}
            clients={companies}
            value={draftFilters.companyId}
            onChange={(id) => {
              setClient(id);
              close();
            }}
          />
        ),
        }}
        resetLabel={t(['Reset filters', 'إعادة تعيين الفلاتر'])}
        onResetAll={() => {
          setDraft({ ...initialProductFilters });
          applyPatch({ ...initialProductFilters });
        }}
        removeLabel={(l) => t([`Remove ${l} filter`, `إزالة فلتر ${l}`])}
        resultCount={pagination.isInitialLoading ? null : `${pagination.total.toLocaleString('en-US')}`}
      />

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(p) => p.id}
        rowLabel={(p) => p.sku}
        rowMenu={rowMenu}
        rowMenuLabel={t(['Open actions', 'فتح الإجراءات'])}
        loading={pagination.isInitialLoading}
        empty={<EmptyState icon="package" title={t(['No products match the filters.', 'لا توجد منتجات مطابقة للفلاتر.'])} />}
        onRowClick={(p) => navigate(`/products/${encodeURIComponent(p.id)}`)}
        pager={pagination.serverPagination}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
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
    </Page>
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
            'Optional. The warehouse measures new products after their first inbound; until weight and dimensions are entered, OMS and outbound orders with the product wait at approval.',
            'اختياري. يقيس المستودع المنتجات الجديدة بعد أول طلب وارد؛ وحتى إدخال الوزن والأبعاد تنتظر طلبات OMS والصادر التي تحتويه الاعتماد.',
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
