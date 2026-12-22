import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  DataTable,
  EmptyState,
  FilterBar,
  Page,
  PageHead,
  Select as DsSelect,
  Sheet,
  StatusPill,
  Button as DsButton,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
} from '@ds5';

import {
  CreateWarehouseInput,
  UpdateWarehouseInput,
  Warehouse,
  WarehouseStatus,
  WarehousesApi,
} from '../api/warehouses';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/Button';
import { ConfirmModal } from '../components/ConfirmModal';
import { Modal } from '../components/Modal';
import { SelectField } from '../components/SelectField';
import { TextField } from '../components/TextField';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import { COUNTRIES, DEFAULT_WAREHOUSE_COUNTRY, OTHER_COUNTRY } from '../lib/geography';
import { tr } from '../lib/ui-text';

type StatusFilter = '' | WarehouseStatus;

type ListFilters = {
  search: string;
  status: StatusFilter;
  includeInactive: boolean;
};

const INITIAL_FILTERS: ListFilters = {
  search: '',
  status: '',
  includeInactive: false,
};

function filterWarehouses(rows: Warehouse[], filters: ListFilters): Warehouse[] {
  const q = filters.search.trim().toLowerCase();
  return rows.filter((w) => {
    if (filters.status && w.status !== filters.status) return false;
    if (!q) return true;
    return (
      w.code.toLowerCase().includes(q) ||
      w.name.toLowerCase().includes(q) ||
      (w.city?.toLowerCase().includes(q) ?? false) ||
      w.country.toLowerCase().includes(q)
    );
  });
}

export function WarehousesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const canMutate = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters<ListFilters>(INITIAL_FILTERS);
  const [moreOpen, setMoreOpen] = useState(false);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const [openCreate, setOpenCreate] = useState(false);
  const [editWh, setEditWh] = useState<Warehouse | null>(null);
  const [deactivateWh, setDeactivateWh] = useState<Warehouse | null>(null);

  const listKey = useMemo(
    () => [...QK.warehouses, appliedFilters.includeInactive] as const,
    [appliedFilters.includeInactive],
  );

  const list = useQuery({
    queryKey: listKey,
    queryFn: () => WarehousesApi.list(appliedFilters.includeInactive),
  });

  const filteredRows = useMemo(
    () => filterWarehouses(list.data ?? [], appliedFilters),
    [list.data, appliedFilters],
  );

  const navigate = useNavigate();

  const createMut = useMutation({
    mutationFn: WarehousesApi.create,
    onSuccess: (wh) => {
      toast.success(tr('Warehouse created. Opening locations so you can add zones/bins.', 'تم إنشاء المستودع. جارٍ فتح المواقع لإضافة المناطق والخانات.'));
      qc.invalidateQueries({ queryKey: QK.warehouses });
      setOpenCreate(false);
      // B5: after creating a warehouse, take the operator straight to location setup.
      navigate(`/locations/${wh.id}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: WarehouseStatus }) =>
      WarehousesApi.setStatus(id, status),
    onSuccess: (wh) => {
      toast.success(tr(`Warehouse ${wh.code} marked ${wh.status}.`, `تم تغيير حالة المستودع ${wh.code} إلى ${wh.status === 'active' ? 'نشط' : 'غير نشط'}.`));
      qc.invalidateQueries({ queryKey: QK.warehouses });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateWarehouseInput }) =>
      WarehousesApi.update(id, input),
    onSuccess: () => {
      toast.success(tr('Warehouse updated.', 'تم تحديث المستودع.'));
      qc.invalidateQueries({ queryKey: QK.warehouses });
      setEditWh(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deactivateMut = useMutation({
    mutationFn: (id: string) => WarehousesApi.deactivate(id),
    onSuccess: (wh) => {
      toast.success(tr(`Warehouse ${wh.code} deactivated.`, `تم إلغاء تفعيل المستودع ${wh.code}.`));
      qc.invalidateQueries({ queryKey: QK.warehouses });
      setDeactivateWh(null);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const columns: DataColumn<Warehouse>[] = [
    { key: 'code', label: tr('Code', 'الرمز'), render: (w) => <span className="ed-mono ed-strong">{w.code}</span> },
    { key: 'name', label: tr('Name', 'الاسم'), render: (w) => <b>{w.name}</b> },
    { key: 'city', label: tr('City', 'المدينة'), render: (w) => w.city ?? '—' },
    { key: 'country', label: tr('Country', 'الدولة'), render: (w) => w.country },
    {
      key: 'status',
      label: tr('Status', 'الحالة'),
      render: (w) => <StatusPill tone={w.status === 'active' ? 'success' : 'neutral'}>{w.status === 'active' ? tr(w.status, 'نشط') : tr(w.status, 'غير نشط')}</StatusPill>,
    },
  ];

  const rowMenu = (w: Warehouse): RowMenuItem[] => {
    const items: RowMenuItem[] = [
      { key: 'locations', icon: 'map-pin', label: tr('Locations', 'المواقع'), onClick: () => navigate(`/locations/${w.id}`) },
    ];
    if (canMutate) {
      items.push({ key: 'edit', icon: 'pencil', label: tr('Edit', 'تعديل'), onClick: () => setEditWh(w) });
      if (w.status === 'active') {
        items.push({ key: 'deactivate', icon: 'ban', danger: true, label: tr('Deactivate', 'إلغاء التفعيل'), onClick: () => setDeactivateWh(w) });
      } else {
        items.push({
          key: 'activate',
          icon: 'circle-check',
          label: tr('Activate', 'تفعيل'),
          disabled: statusMut.isPending && statusMut.variables?.id === w.id,
          onClick: () => statusMut.mutate({ id: w.id, status: 'active' }),
        });
      }
    }
    return items;
  };

  const chips: FilterChip[] = [];
  if (appliedFilters.status)
    chips.push({ key: 'status', label: tr('Status', 'الحالة'), value: appliedFilters.status === 'active' ? tr('Active', 'نشط') : tr('Inactive', 'غير نشط'), onRemove: () => applyPatch({ status: '' }) });
  if (appliedFilters.search.trim())
    chips.push({ key: 'search', label: tr('Search', 'بحث'), value: appliedFilters.search.trim(), onRemove: () => applyPatch({ search: '' }) });
  if (appliedFilters.includeInactive)
    chips.push({ key: 'inactive', label: tr('Include inactive', 'تضمين غير النشطة'), value: tr('On', 'مفعّل'), onRemove: () => applyPatch({ includeInactive: false }) });

  const statusFilter = (
    <DsSelect aria-label={tr('Status', 'الحالة')} value={draftFilters.status} onChange={(e) => setDraft({ status: e.target.value as StatusFilter })}>
      <option value="">{tr('All statuses', 'كل الحالات')}</option>
      <option value="active">{tr('Active', 'نشط')}</option>
      <option value="inactive">{tr('Inactive', 'غير نشط')}</option>
    </DsSelect>
  );

  return (
    <Page>
      <PageHead
        title={tr('Warehouses', 'المستودعات')}
        subtitle={tr('Physical warehouse sites used for inventory, locations, and order workflows.', 'مواقع المستودعات الفعلية المستخدمة للمخزون والمواقع وسير عمل الطلبات.')}
        actions={
          canMutate ? (
            <DsButton variant="primary" onClick={() => setOpenCreate(true)}>
              {tr('+ New warehouse', '+ مستودع جديد')}
            </DsButton>
          ) : undefined
        }
      />

      <h2 className="sr-only-ed">{tr('Warehouse filters', 'مرشحات المستودعات')}</h2>
      <FilterBar
        search={{
          value: draftFilters.search,
          onChange: (v) => setDraft({ search: v }),
          placeholder: tr('Code, name, city, or country', 'الرمز أو الاسم أو المدينة أو الدولة'),
          label: tr('Search', 'بحث'),
        }}
        quick={
          statusFilter
        }
        moreCount={draftFilters.includeInactive ? 1 : 0}
        onMore={() => setMoreOpen(true)}
        chips={chips}
        chipEditors={{ status: () => statusFilter }}
        resetLabel={tr('Reset filters', 'إعادة ضبط المرشحات')}
        onResetAll={resetFilters}
        resultCount={list.isLoading ? null : filteredRows.length.toLocaleString('en-US')}
      />

      <p className="ed-cell-sub">
        {tr('Operators can activate or deactivate warehouses. Deactivation requires all locations to be archived.', 'يمكن للمشغّلين تفعيل المستودعات أو إلغاء تفعيلها. يتطلب إلغاء التفعيل أرشفة جميع المواقع.')}
      </p>

      <DataTable
        columns={columns}
        rows={filteredRows}
        rowKey={(w) => w.id}
        rowLabel={(w) => w.code}
        rowMenu={rowMenu}
        loading={list.isLoading}
        onRowClick={(w) => navigate(`/locations/${w.id}`)}
        empty={<EmptyState icon="warehouse" title={tr('No warehouses match your filters.', 'لا توجد مستودعات تطابق المرشحات.')} />}
      />

      <Sheet
        open={moreOpen}
        title={tr('More filters', 'مرشحات إضافية')}
        onClose={() => setMoreOpen(false)}
        footer={
          <DsButton variant="primary" onClick={() => setMoreOpen(false)}>
            {tr('Done', 'تم')}
          </DsButton>
        }
      >
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input
            type="checkbox"
            className="ed-check"
            checked={draftFilters.includeInactive}
            onChange={(e) => setDraft({ includeInactive: e.target.checked })}
          />
          <span>
            <span className="ed-cell-main">{tr('Include inactive', 'تضمين غير النشطة')}</span>
            <span className="ed-cell-sub">{tr('Include inactive in API fetch', 'جلب المستودعات غير النشطة أيضاً')}</span>
          </span>
        </label>
      </Sheet>

      <CreateWarehouseModal
        open={openCreate}
        onClose={() => setOpenCreate(false)}
        loading={createMut.isPending}
        onSubmit={(input) => createMut.mutate(input)}
      />

      <EditWarehouseModal
        open={!!editWh}
        warehouse={editWh}
        loading={updateMut.isPending}
        onClose={() => setEditWh(null)}
        onSubmit={(input) => editWh && updateMut.mutate({ id: editWh.id, input })}
      />

      <ConfirmModal
        open={!!deactivateWh}
        title={tr('Deactivate warehouse', 'إلغاء تفعيل المستودع')}
        confirmLabel={tr('Deactivate', 'إلغاء التفعيل')}
        danger
        loading={deactivateMut.isPending}
        onClose={() => !deactivateMut.isPending && setDeactivateWh(null)}
        onConfirm={() => deactivateWh && deactivateMut.mutate(deactivateWh.id)}
      >
        {deactivateWh ? (
          <p className="text-sm text-text-body">
            {tr('Deactivate', 'إلغاء التفعيل')} <span className="font-mono font-semibold">{deactivateWh.code}</span> —{' '}
            {deactivateWh.name}{tr('? This warehouse will no longer appear in default operational lists.', '؟ لن يظهر هذا المستودع في القوائم التشغيلية الافتراضية.')}
          </p>
        ) : null}
      </ConfirmModal>
    </Page>
  );
}

interface CreateWarehouseModalProps {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  onSubmit: (input: CreateWarehouseInput) => void;
}

function CreateWarehouseModal({ open, onClose, loading, onSubmit }: CreateWarehouseModalProps) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [country, setCountry] = useState(DEFAULT_WAREHOUSE_COUNTRY);
  const [city, setCity] = useState('');
  const [otherCity, setOtherCity] = useState('');
  const [address, setAddress] = useState('');
  const [generating, setGenerating] = useState(false);

  const cityOptions = useMemo(() => {
    const c = COUNTRIES.find((x) => x.code === country);
    return c ? c.cities : [];
  }, [country]);

  useEffect(() => {
    setCity('');
    setOtherCity('');
  }, [country]);

  const reset = () => {
    setName('');
    setCode('');
    setCountry(DEFAULT_WAREHOUSE_COUNTRY);
    setCity('');
    setOtherCity('');
    setAddress('');
  };

  const handleClose = () => {
    if (!loading) {
      reset();
      onClose();
    }
  };

  const generateCode = async () => {
    setGenerating(true);
    try {
      const { code: next } = await WarehousesApi.nextCode();
      setCode(next);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const finalCity = country === OTHER_COUNTRY ? otherCity.trim() : city || undefined;
    const finalCountry = country === OTHER_COUNTRY ? undefined : country;
    onSubmit({
      name,
      code: code.trim() || undefined,
      country: finalCountry,
      city: finalCity || undefined,
      address: address || undefined,
    });
  };

  const COUNTRY_OPTIONS = [
    ...COUNTRIES.map((c) => ({ value: c.code, label: `${tr(c.name, c.nameAr)} (${c.code})` })),
    { value: OTHER_COUNTRY, label: tr('Other / not listed', 'أخرى / غير مدرجة') },
  ];

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={tr('New warehouse', 'مستودع جديد')}
      footer={
        <>
          <Button type="button" variant="danger" onClick={handleClose} disabled={loading}>
            {tr('Cancel', 'إلغاء')}
          </Button>
          <Button form="create-wh" type="submit" loading={loading}>
            {tr('Create', 'إنشاء')}
          </Button>
        </>
      }
    >
      <form id="create-wh" onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <TextField
            label={tr('Code (optional)', 'الرمز (اختياري)')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={tr('Leave blank to auto-generate', 'اتركه فارغاً للتوليد التلقائي')}
          />
          <Button type="button" size="sm" variant="secondary" loading={generating} onClick={generateCode}>
            {tr('Generate Code', 'توليد الرمز')}
          </Button>
        </div>
        <TextField label={tr('Name', 'الاسم')} required value={name} onChange={(e) => setName(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            label={tr('Country', 'الدولة')}
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            options={COUNTRY_OPTIONS}
          />
          {country === OTHER_COUNTRY ? (
            <TextField label={tr('City', 'المدينة')} value={otherCity} onChange={(e) => setOtherCity(e.target.value)} />
          ) : (
            <SelectField
              label={tr('City', 'المدينة')}
              value={city}
              onChange={(e) => setCity(e.target.value)}
              options={cityOptions.map((c) => ({ value: c, label: c }))}
              placeholder={tr('Select a city…', 'اختر مدينة…')}
            />
          )}
        </div>
        <TextField label={tr('Address', 'العنوان')} value={address} onChange={(e) => setAddress(e.target.value)} />
      </form>
    </Modal>
  );
}

function EditWarehouseModal({
  open,
  warehouse,
  loading,
  onClose,
  onSubmit,
}: {
  open: boolean;
  warehouse: Warehouse | null;
  loading: boolean;
  onClose: () => void;
  onSubmit: (input: UpdateWarehouseInput) => void;
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('');

  useEffect(() => {
    if (warehouse) {
      setName(warehouse.name);
      setAddress(warehouse.address ?? '');
      setCity(warehouse.city ?? '');
      setCountry(warehouse.country);
    }
  }, [warehouse]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit({
      name,
      address: address || undefined,
      city: city || undefined,
      country,
    });
  };

  if (!warehouse) return null;

  return (
    <Modal
      open={open}
      onClose={() => !loading && onClose()}
      title={tr(`Edit ${warehouse.code}`, `تعديل ${warehouse.code}`)}
      footer={
        <>
          <Button type="button" variant="danger" onClick={onClose} disabled={loading}>
            {tr('Cancel', 'إلغاء')}
          </Button>
          <Button type="submit" form="edit-wh" loading={loading}>
            {tr('Save', 'حفظ')}
          </Button>
        </>
      }
    >
      <form id="edit-wh" className="space-y-3" onSubmit={submit}>
        <TextField label={tr('Name', 'الاسم')} required value={name} onChange={(e) => setName(e.target.value)} />
        <TextField label={tr('Address', 'العنوان')} value={address} onChange={(e) => setAddress(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={tr('City', 'المدينة')} value={city} onChange={(e) => setCity(e.target.value)} />
          <TextField label={tr('Country', 'الدولة')} value={country} onChange={(e) => setCountry(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}
