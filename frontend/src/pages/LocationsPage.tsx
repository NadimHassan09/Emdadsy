import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import {
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  DataTable,
  EmptyState,
  FilterBar,
  Icon,
  Page,
  PageHead,
  Select,
  StatusPill,
  SummaryStrip,
  type DataColumn,
  type FilterChip,
} from '@ds5';

import { Warehouse, WarehouseStatus, WarehousesApi } from '../api/warehouses';
import { useAuth } from '../auth/AuthContext';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import { useWmsTranslation } from '../lib/ui-i18n';
import { canAccessPath } from '../lib/rbac';

type StatusFilter = '' | WarehouseStatus;

type WarehouseListFilters = {
  search: string;
  status: StatusFilter;
  includeInactive: boolean;
};

const INITIAL_FILTERS: WarehouseListFilters = {
  search: '',
  status: '',
  includeInactive: true,
};

function filterWarehouses(rows: Warehouse[], filters?: Partial<WarehouseListFilters>): Warehouse[] {
  const q = (filters?.search ?? '').trim().toLowerCase();
  const status = filters?.status ?? '';
  const includeInactive = filters?.includeInactive ?? true;
  return rows.filter((w) => {
    if (status && w.status !== status) return false;
    if (!includeInactive && w.status !== 'active') return false;
    if (!q) return true;
    return (
      (w.code ?? '').toLowerCase().includes(q) ||
      (w.name ?? '').toLowerCase().includes(q) ||
      (w.city?.toLowerCase().includes(q) ?? false) ||
      (w.country ?? '').toLowerCase().includes(q)
    );
  });
}

export function LocationsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, isArabic } = useWmsTranslation();
  const canManageWarehouses = canAccessPath(user?.role, '/warehouses');

  const { draftFilters, appliedFilters, setDraft, applyFilters, applyPatch, resetFilters } =
    useFilters<WarehouseListFilters>(INITIAL_FILTERS);

  // Fetch warehouses with efficient location counts from backend
  const warehousesQuery = useQuery({
    queryKey: [...QK.warehouses, true],
    queryFn: () => WarehousesApi.list(true),
  });

  const allWarehouses = warehousesQuery.data ?? [];
  const filteredRows = useMemo(
    () => filterWarehouses(allWarehouses, appliedFilters),
    [allWarehouses, appliedFilters],
  );

  // Compute stats across warehouses
  const stats = useMemo(() => {
    const total = allWarehouses.length;
    const active = allWarehouses.filter((w) => w.status === 'active').length;
    const totalLocations = allWarehouses.reduce((sum, w) => sum + (w.locationCount ?? 0), 0);
    return { total, active, totalLocations };
  }, [allWarehouses]);

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const columns: DataColumn<Warehouse>[] = [
    { key: 'code', label: t(['Warehouse Code', 'رمز المستودع']), render: (w) => <span className="ed-mono ed-strong">{w.code}</span> },
    {
      key: 'name',
      label: t(['Warehouse Name', 'اسم المستودع']),
      render: (w) => (
        <span className="ed-cell-stack">
          <b>{w.name}</b>
          {w.address ? <span className="ed-cell-sub">{w.address}</span> : null}
        </span>
      ),
    },
    {
      key: 'location',
      label: t(['Location', 'الموقع الجغرافي']),
      render: (w) => (w.city ? `${w.city}, ${w.country}` : w.country),
    },
    {
      key: 'status',
      label: t(['Status', 'الحالة']),
      render: (w) => (
        <StatusPill tone={w.status === 'active' ? 'success' : 'neutral'}>
          {w.status === 'active' ? t(['Active', 'نشط']) : t(['Inactive', 'غير نشط'])}
        </StatusPill>
      ),
    },
    {
      key: 'locations',
      label: t(['Locations', 'المواقع']),
      render: (w) => (
        <StatusPill tone="info">
          {t(['{{n}} location(s)', '{{n}} موقع/مواقع']).replace('{{n}}', String(w.locationCount ?? 0))}
        </StatusPill>
      ),
    },
    {
      key: 'action',
      label: t(['Action', 'الإجراء']),
      shrink: true,
      render: (w) => (
        <Link to={`/locations/${w.id}`} onClick={(e) => e.stopPropagation()} className="ed-btn ed-btn-sm">
          {t(['Manage locations', 'إدارة المواقع'])}
          <Icon name="chevron-right" />
        </Link>
      ),
    },
  ];

  const chips: FilterChip[] = [];
  if (appliedFilters.status)
    chips.push({
      key: 'status',
      label: t(['Status', 'الحالة']),
      value: appliedFilters.status === 'active' ? t(['Active only', 'النشطة فقط']) : t(['Inactive only', 'غير النشطة فقط']),
      onRemove: () => applyPatch({ status: '' }),
    });
  if (appliedFilters.search.trim())
    chips.push({ key: 'search', label: t(['Search', 'بحث']), value: appliedFilters.search.trim(), onRemove: () => applyPatch({ search: '' }) });

  const statusFilter = (
    <Select
      aria-label={t(['Status', 'الحالة'])}
      name="warehouseStatusFilter"
      value={draftFilters?.status ?? ''}
      onChange={(e) => setDraft({ status: e.target.value as StatusFilter })}
    >
      <option value="">{t(['All statuses', 'كل الحالات'])}</option>
      <option value="active">{t(['Active only', 'النشطة فقط'])}</option>
      <option value="inactive">{t(['Inactive only', 'غير النشطة فقط'])}</option>
    </Select>
  );

  return (
    <Page>
      <PageHead
        title={t(['Warehouse Locations', 'مواقع المستودعات'])}
        subtitle={t([
          'Select a warehouse to navigate and manage its storage locations and hierarchy.',
          'اختر مستودعاً للتنقل في مواقعه التخزينية وتسلسله الهرمي وإدارتها.',
        ])}
        actions={
          canManageWarehouses ? (
            <Link to="/warehouses" className="ed-btn">
              <Icon name="warehouse" />
              {t(['Manage Warehouses', 'إدارة المستودعات'])}
            </Link>
          ) : null
        }
      />

      <SummaryStrip
        label={t(['Warehouse totals', 'إجماليات المستودعات'])}
        items={[
          { key: 'total', label: t(['Total Warehouses', 'إجمالي المستودعات']), value: stats.total },
          { key: 'active', label: t(['Active Warehouses', 'المستودعات النشطة']), value: stats.active, tone: 'green' },
          { key: 'locations', label: t(['Total Storage Locations', 'إجمالي المواقع التخزينية']), value: stats.totalLocations },
        ]}
      />

      <FilterBar
        search={{
          value: draftFilters?.search ?? '',
          onChange: (v) => setDraft({ search: v }),
          placeholder: t(['Search code, name, city…', 'ابحث بالرمز أو الاسم أو المدينة…']),
          label: t(['Search', 'بحث']),
        }}
        quick={
          statusFilter
        }
        chips={chips}
        chipEditors={{ status: () => statusFilter }}
        resetLabel={t(['Reset', 'إعادة تعيين'])}
        onResetAll={resetFilters}
        removeLabel={(l) => t([`Remove ${l} filter`, `إزالة فلتر ${l}`])}
        resultCount={warehousesQuery.isLoading ? null : filteredRows.length.toLocaleString('en-US')}
      />

      <DataTable<Warehouse>
        columns={columns}
        rows={filteredRows}
        rowKey={(w) => w.id}
        rowLabel={(w) => w.code}
        loading={warehousesQuery.isLoading}
        onRowClick={(w) => navigate(`/locations/${w.id}`)}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
        empty={
          <EmptyState
            icon="warehouse"
            title={
              warehousesQuery.isError
                ? t(['Failed to load warehouses.', 'تعذّر تحميل بيانات المستودعات.'])
                : t(['No warehouses found matching your filters.', 'لا توجد مستودعات مطابقة لخيارات البحث.'])
            }
          />
        }
      />
    </Page>
  );
}

export default LocationsPage;
