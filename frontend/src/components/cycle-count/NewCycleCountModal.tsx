import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { CompaniesApi } from '../../api/companies';
import { ProductsApi } from '../../api/products';
import { WarehousesApi } from '../../api/warehouses';
import { WorkersApi } from '../../api/workers';
import { QK } from '../../constants/query-keys';
import { companyFilterComboboxOptions } from '../../lib/company-filter-options';
import { validateNewCycleCountForm } from '../../lib/m1-04-cycle-count-helpers';
import { Button } from '../Button';
import { Combobox } from '../Combobox';
import { Modal } from '../Modal';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';

type Props = {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  defaultWarehouseId: string;
  defaultCompanyId: string;
  isArabic: boolean;
  onSubmit: (body: {
    companyId: string;
    warehouseId: string;
    productIds?: string[];
    assignedWorkerId?: string;
    notes?: string;
  }) => void;
};

export function NewCycleCountModal({
  open,
  onClose,
  loading,
  defaultWarehouseId,
  defaultCompanyId,
  isArabic,
  onSubmit,
}: Props) {
  const toast = useToast();
  const t = (en: string, ar: string) => (isArabic ? ar : en);

  const [companyId, setCompanyId] = useState(defaultCompanyId);
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [assignedWorkerId, setAssignedWorkerId] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    setCompanyId(defaultCompanyId);
    setWarehouseId(defaultWarehouseId);
    setSelectedProductId('');
    setProductIds([]);
    setAssignedWorkerId('');
    setNotes('');
  }, [open, defaultCompanyId, defaultWarehouseId]);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const warehouses = useQuery({
    queryKey: QK.warehouses,
    queryFn: () => WarehousesApi.list(),
    staleTime: 10 * 60_000,
    enabled: open,
  });

  const products = useQuery({
    queryKey: [...QK.products, 'cycle-count-create', companyId],
    queryFn: () => ProductsApi.list({ companyId, limit: 500 }),
    enabled: open && !!companyId,
  });

  const workers = useQuery({
    queryKey: [...QK.workers.all, 'cycle-count-create', warehouseId, companyId],
    queryFn: () =>
      WorkersApi.list({
        warehouseId: warehouseId || undefined,
        companyId: companyId || undefined,
      }),
    enabled: open && !!warehouseId,
  });

  const clientOptions = useMemo(
    () => companyFilterComboboxOptions(companies.data, t('Select client', 'اختر العميل')),
    [companies.data, isArabic],
  );

  const warehouseOptions = useMemo(
    () => [
      { value: '', label: t('Select warehouse', 'اختر المستودع') },
      ...(warehouses.data ?? [])
        .filter((w) => w.status === 'active')
        .map((w) => ({ value: w.id, label: `${w.code} — ${w.name}` })),
    ],
    [warehouses.data, isArabic],
  );

  const productOptions = useMemo(
    () => [
      { value: '', label: t('All stocked products in warehouse', 'كل المنتجات المتوفرة في المستودع') },
      ...(products.data?.items ?? [])
        .filter((p) => !productIds.includes(p.id))
        .map((p) => ({ value: p.id, label: `${p.sku} · ${p.name}` })),
    ],
    [products.data, productIds, isArabic],
  );

  const productById = useMemo(
    () => new Map((products.data?.items ?? []).map((p) => [p.id, p])),
    [products.data],
  );

  const workerOptions = useMemo(
    () => [
      { value: '', label: t('Unassigned (pool)', 'غير مكلف (متاح للجميع)') },
      ...(workers.data ?? []).map((w) => ({ value: w.id, label: w.displayName })),
    ],
    [workers.data, isArabic],
  );

  const addProduct = (pid: string) => {
    if (!pid) return;
    setProductIds((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
    setSelectedProductId('');
  };

  const handleSubmit = () => {
    const err = validateNewCycleCountForm({ companyId, warehouseId });
    if (err === 'missing_company') {
      toast.error(t('Please select a client.', 'يرجى اختيار العميل.'));
      return;
    }
    if (err === 'missing_warehouse') {
      toast.error(t('Please select a warehouse.', 'يرجى اختيار المستودع.'));
      return;
    }

    onSubmit({
      companyId,
      warehouseId,
      ...(productIds.length > 0 ? { productIds } : {}),
      ...(assignedWorkerId ? { assignedWorkerId } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('New cycle count', 'جلسة جرد جديدة')}
      widthClass="max-w-xl"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button variant="primary" onClick={handleSubmit} loading={loading} disabled={loading}>
            {t('Create cycle count', 'إنشاء الجرد')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Combobox
            label={t('Client', 'العميل')}
            value={companyId}
            onChange={(v) => {
              setCompanyId(v);
              setProductIds([]);
              setSelectedProductId('');
            }}
            options={clientOptions}
          />
          <Combobox
            label={t('Warehouse', 'المستودع')}
            value={warehouseId}
            onChange={setWarehouseId}
            options={warehouseOptions}
          />
        </div>

        <Combobox
          label={t('Assigned worker (optional)', 'العامل المكلف (اختياري)')}
          value={assignedWorkerId}
          onChange={setAssignedWorkerId}
          options={workerOptions}
        />

        {companyId ? (
          <div className="space-y-2">
            <Combobox
              label={t('Limit to specific products (optional)', 'حصر بمنتجات محددة (اختياري)')}
              value={selectedProductId}
              onChange={addProduct}
              options={productOptions}
            />
            {productIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {productIds.map((pid) => {
                  const p = productById.get(pid);
                  return (
                    <span
                      key={pid}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-card-muted px-2.5 py-1 text-xs"
                    >
                      <span className="font-mono">{p?.sku ?? pid.slice(0, 8)}</span>
                      {p?.name ? <span className="text-text-muted">{p.name}</span> : null}
                      <button
                        type="button"
                        className="text-text-muted hover:text-status-error-fg"
                        onClick={() => setProductIds((prev) => prev.filter((id) => id !== pid))}
                        aria-label={t('Remove', 'إزالة')}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-text-muted">
                {t(
                  'Leave empty to include every stocked product for this client in the warehouse.',
                  'اتركه فارغاً ليشمل كل المنتجات المتوفرة لهذا العميل في المستودع.',
                )}
              </p>
            )}
          </div>
        ) : null}

        <TextField
          label={t('Notes (optional)', 'ملاحظات (اختياري)')}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('e.g. Monthly shelf audit…', 'مثال: جرد شهري للرفوف…')}
        />
      </div>
    </Modal>
  );
}
