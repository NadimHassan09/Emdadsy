import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { OutboundApi, OutboundOrder } from '../api/outbound';
import { CompaniesApi } from '../api/companies';
import { useAuth } from '../auth/AuthContext';
import {
  Alert,
  Button,
  DataTable,
  DATA_TABLE_LABELS_AR,
  DATA_TABLE_LABELS_EN,
  EmptyState,
  Field,
  FilterBar,
  Input,
  Page,
  PageHead,
  Select,
  Sheet,
  StatusCards,
  StatusPill,
  formatDate,
  type DataColumn,
  type FilterChip,
  type RowMenuItem,
  type StatusCardItem,
} from '@ds5';
import { ConfirmModal } from '../components/ConfirmModal';
import { OutboundOrdersImportModal } from '../components/outbound/OutboundOrdersImportModal';
import { OmsOrdersExportModal } from '../components/oms/OmsOrdersExportModal';
import { OrderClientCell } from '../components/orders/OrderClientCell';
import { OrderStatusPill } from '../components/orders/OrderStatusPill';
import { BulkShippingProcessingModal } from '../components/shipping/BulkShippingProcessingModal';
import { SectionSubNavCard } from '../components/SectionSubNavCard';
import { useClaimSectionNav } from '../components/section-nav-ownership';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useFilters } from '../hooks/useFilters';
import { useUrlFilters } from '../hooks/useUrlFilters';
import { useWarehouseFilter } from '../hooks/useWarehouseFilter';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { buildOutboundListParams } from '../lib/outbound-list-params';
import { invalidateWorkflowTasksInventory } from '../lib/invalidate-wms-queries';
import { canAccessInternalTransfer, canSeeMoney, isReadOnlyRole, isViewerRole } from '../lib/rbac';
import { OutboundOrderEditWindow } from '../components/orders/WarehouseOrderEditWindow';
import { ClientFilterSelect } from '../components/ClientFilterSelect';
import { WarehouseFilterSelect } from '../components/WarehouseFilterSelect';

type OutListDraft = {
  orderSearch: string;
  status: string;
  createdFrom: string;
  createdTo: string;
  companyId: string;
  /** '' = every warehouse. */
  warehouseId: string;
};

function outboundLabel(label: string, isArabic: boolean): string {
  if (!isArabic) return label;
  const ar: Record<string, string> = {
    'Outbound orders': 'طلبات الصادر',
    'New outbound': 'صادر جديد',
    'All clients': 'كل العملاء',
    Warehouse: 'المستودع',
    'All warehouses': 'كل المستودعات',
    'More filters': 'فلاتر أخرى',
    'Reset all': 'إعادة تعيين الكل',
    Done: 'تم',
    Close: 'إغلاق',
    Search: 'بحث',
    'Outbound order status': 'حالة طلبات الصادر',
    'Remove a filter or reset them all.': 'أزل فلتراً أو أعد تعيين الكل.',
    'No outbound orders match the filters.': 'لا توجد طلبات صادر مطابقة للفلاتر.',
    'No outbound orders yet': 'لا توجد طلبات صادر بعد',
    Allocated: 'محجوز',
    Retry: 'إعادة المحاولة',
    Import: 'استيراد',
    'Export CSV': 'تصدير',
    Export: 'تصدير',
    'Search order # or client…': 'ابحث برقم الطلب أو العميل…',
    Client: 'العميل',
    'Created from': 'تاريخ الإنشاء من',
    'Created to': 'تاريخ الإنشاء إلى',
    Created: 'تاريخ الإنشاء',
    'Order #': 'رقم الطلب #',
    Status: 'الحالة',
    'Required ship': 'الشحن المطلوب',
    Lines: 'البنود',
    Destination: 'الوجهة',
    rows: 'صف',
    results: 'نتيجة',
    of: 'من',
    Previous: 'السابق',
    Next: 'التالي',
    'Rows per page': 'عدد الصفوف لكل صفحة',
    'All statuses': 'كل الحالات',
    Draft: 'مسودة',
    'Pending approval': 'بانتظار الموافقة',
    'Pending stock': 'بانتظار المخزون',
    Confirmed: 'مؤكد',
    Picking: 'التقاط',
    Packing: 'تغليف',
    'Waiting for Shipping Details': 'بانتظار تفاصيل الشحن',
    'Waiting for Dispatch': 'بانتظار الإرسال',
    Shipped: 'تم الشحن',
    Cancelled: 'ملغي',
    Actions: 'الإجراءات',
    Edit: 'تعديل',
    Delete: 'حذف',
    'Cancel order': 'إلغاء الطلب',
    'Open actions': 'فتح الإجراءات',
    'Cancel this order?': 'إلغاء هذا الطلب؟',
    'Cancelling stops all remaining work and deletes the order’s tasks. Product quantities are not changed. This cannot be undone.':
      'سيؤدي الإلغاء إلى إيقاف جميع الأعمال المتبقية وحذف مهام الطلب. لن يتم تغيير كميات المنتجات. لا يمكن التراجع عن هذا الإجراء.',
    'Delete this order?': 'حذف هذا الطلب؟',
    'This permanently removes the order and its lines. This action cannot be undone.':
      'سيؤدي هذا إلى حذف الطلب وبنوده نهائياً. لا يمكن التراجع عن هذا الإجراء.',
    'Keep order': 'الاحتفاظ بالطلب',
    'Order cancelled.': 'تم إلغاء الطلب.',
    'Order deleted.': 'تم حذف الطلب.',
    'Bulk Shipping Processing': 'معالجة الشحن الجماعي',
    'Select Waiting for Dispatch orders without an existing carrier shipment.':
      'اختر طلبات بانتظار الإرسال دون شحنة ناقلة قائمة.',
  };
  return ar[label] ?? label;
}


function isBulkShippingCandidate(o: OutboundOrder): boolean {
  if (o.status !== 'ready_to_ship') return false;
  if (o.trackingNumber?.trim()) return false;
  const created = (o.carrierShipments ?? []).some((s) => s.status === 'created');
  return !created;
}

export function OutboundListPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = canAccessInternalTransfer(user?.role);
  const isViewer = isViewerRole(user?.role);
  const [toCancel, setToCancel] = useState<OutboundOrder | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<OutboundOrder | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportColumns, setExportColumns] = useState<
    Array<{ id: string; labelEn: string; labelAr: string }>
  >([]);
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' ||
      document.documentElement.dir === 'rtl');
  const t = (label: string) => outboundLabel(label, isArabic);
  const openCreate = () => {
    navigate('/orders/outbound/new');
  };
  const warehouses = useWarehouseFilter(t('All warehouses'));

  const initialList = useMemo<OutListDraft>(
    () => ({
      orderSearch: '',
      status: '',
      createdFrom: '',
      createdTo: '',
      companyId: '',
      warehouseId: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch, applyFilters, resetFilters } =
    useFilters(initialList);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  useClaimSectionNav();

  const companiesQuery = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  useUrlFilters(initialList, applyPatch);

  const warehouseId = warehouses.idOf(appliedFilters.warehouseId);
  const listParams = useMemo(
    () => buildOutboundListParams(appliedFilters, warehouseId),
    [appliedFilters, warehouseId],
  );

  const pagination = useChunkedServerPagination<OutboundOrder>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => OutboundApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: QK.outboundOrders,
    chunkQueryKeyPrefix: 'outbound-orders-chunk',
    enabled: warehouses.ready,
  });

  const summaryParams = useMemo(
    () => buildOutboundListParams({ ...appliedFilters, status: '' }, warehouseId),
    [appliedFilters, warehouseId],
  );
  const summaryQuery = useQuery({ placeholderData: keepPreviousData,
    queryKey: [...QK.outboundOrders, 'status-summary', summaryParams],
    queryFn: () => OutboundApi.list({ ...summaryParams, limit: 1 }),
    enabled: warehouses.ready,
  });
  const statusCounts = summaryQuery.data?.statusCounts ?? {};

  const statusItems: StatusCardItem[] = useMemo(
    () => [
      { value: '', label: t('All statuses'), count: statusCounts.all ?? pagination.total, tone: 'neutral', icon: 'grid' },
      { value: 'draft', label: t('Draft'), count: statusCounts.draft ?? 0, tone: 'neutral', icon: 'file-pen' },
      { value: 'pending_approval', label: t('Pending approval'), count: statusCounts.pending_approval ?? 0, tone: 'warning', icon: 'hourglass' },
      { value: 'confirmed', label: t('Confirmed'), count: statusCounts.confirmed ?? 0, tone: 'info', icon: 'circle-check' },
      { value: 'allocated', label: t('Allocated'), count: statusCounts.allocated ?? 0, tone: 'teal', icon: 'boxes' },
      { value: 'picking', label: t('Picking'), count: statusCounts.picking ?? 0, tone: 'violet', icon: 'list-checks' },
      { value: 'packing', label: t('Packing'), count: statusCounts.packing ?? 0, tone: 'blue', icon: 'package-open' },
      { value: 'shipped', label: t('Shipped'), count: statusCounts.shipped ?? 0, tone: 'success', icon: 'truck' },
      { value: 'cancelled', label: t('Cancelled'), count: statusCounts.cancelled ?? 0, tone: 'danger', icon: 'circle-x' },
    ],
    [statusCounts, pagination.total, isArabic],
  );

  const handleSelectStatus = (newStatus: string) => {
    applyPatch({ status: newStatus });
    setDraft((prev) => ({ ...prev, status: newStatus }));
  };

  useEffect(() => {
    setSelectedIds(new Set());
  }, [listParams]);

  const pageEligibleIds = useMemo(
    () => pagination.rows.filter(isBulkShippingCandidate).map((o) => o.id),
    [pagination.rows],
  );

  const selectedEligibleIds = useMemo(() => [...selectedIds], [selectedIds]);

  const allPageEligibleSelected =
    pageEligibleIds.length > 0 && pageEligibleIds.every((id) => selectedIds.has(id));

  const toggleOne = (id: string, eligible: boolean) => {
    if (!eligible) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllPageEligible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageEligibleSelected) {
        for (const id of pageEligibleIds) next.delete(id);
      } else {
        for (const id of pageEligibleIds) next.add(id);
      }
      return next;
    });
  };

  const cancelMut = useMutation({
    mutationFn: (orderId: string) => OutboundApi.cancel(orderId),
    onSuccess: (_data, orderId) => {
      toast.success(t('Order cancelled.'));
      setToCancel(null);
      qc.invalidateQueries({ queryKey: QK.outboundOrders });
      invalidateWorkflowTasksInventory(qc, {
        referenceId: orderId,
        referenceType: 'outbound_order',
      });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (orderId: string) => OutboundApi.remove(orderId),
    onSuccess: () => {
      toast.success(t('Order deleted.'));
      setToDelete(null);
      qc.invalidateQueries({ queryKey: QK.outboundOrders });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const rowActions = (o: OutboundOrder): RowMenuItem[] => {
    const actions: RowMenuItem[] = [];
    // D-151: staff edit an order in any status, always in the same window.
    if (!isReadOnlyRole(user?.role)) {
      actions.push({ key: 'edit', label: t('Edit'), icon: 'pencil', onClick: () => setEditId(o.id) });
    }
    if (o.status !== 'shipped' && o.status !== 'cancelled') {
      actions.push({
        key: 'cancel',
        label: t('Cancel order'),
        icon: 'ban',
        danger: true,
        onClick: () => setToCancel(o),
      });
    }
    if (isAdmin && o.status === 'cancelled') {
      actions.push({
        key: 'delete',
        label: t('Delete'),
        icon: 'trash',
        danger: true,
        onClick: () => setToDelete(o),
      });
    }
    return actions;
  };

  const tableLabels = isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN;

  const columns: DataColumn<OutboundOrder>[] = [
    // Only "Waiting for Dispatch" orders without a carrier shipment can be picked for bulk shipping.
    ...(isAdmin
      ? [
          {
            key: 'select',
            shrink: true,
            label: (
              <input
                type="checkbox"
                className="ed-check"
                aria-label="Select all eligible on page"
                checked={allPageEligibleSelected}
                disabled={pageEligibleIds.length === 0}
                onChange={toggleAllPageEligible}
              />
            ),
            render: (o: OutboundOrder) => {
              const eligible = isBulkShippingCandidate(o);
              return (
                <span onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    className="ed-check"
                    aria-label={`Select ${o.orderNumber}`}
                    checked={selectedIds.has(o.id)}
                    disabled={!eligible}
                    title={
                      eligible
                        ? undefined
                        : t('Select Waiting for Dispatch orders without an existing carrier shipment.')
                    }
                    onChange={() => toggleOne(o.id, eligible)}
                  />
                </span>
              );
            },
          } as DataColumn<OutboundOrder>,
        ]
      : []),
    {
      key: 'order',
      label: t('Order #'),
      render: (o) => <span className="ed-cell-main ed-mono">{o.orderNumber || '—'}</span>,
    },
    {
      key: 'client',
      label: t('Client'),
      render: (o) => <OrderClientCell name={o.company?.name} logoUrl={o.company?.logoUrl} />,
    },
    {
      key: 'status',
      label: t('Status'),
      render: (o) =>
        o.needsMeasuring?.length ? (
          // D-139 (owner 2026-12-13): waits at approval until the warehouse measures these products.
          <span className="ed-pills">
            <StatusPill tone="info" icon="ruler" title={o.needsMeasuring.join(', ')}>
              <span data-testid="needs-measuring">
                {isArabic ? `بانتظار القياس · ${o.needsMeasuring.length}` : `Needs measuring · ${o.needsMeasuring.length}`}
              </span>
            </StatusPill>
            <OrderStatusPill status={o.status} isArabic={isArabic} />
          </span>
        ) : (
          <OrderStatusPill status={o.status} isArabic={isArabic} />
        ),
    },
    {
      key: 'required',
      label: t('Required ship'),
      render: (o) => <span className="ed-num">{formatDate(o.requiredShipDate, isArabic)}</span>,
    },
    { key: 'lines', label: t('Lines'), align: 'right', render: (o) => o._count?.lines ?? 0 },
    {
      key: 'destination',
      label: t('Destination'),
      render: (o) => <span className="ed-cell-clamp">{o.destinationAddress || '—'}</span>,
    },
  ];

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const statusFilterOptions = [
      { value: '', label: t('All statuses') },
      { value: 'draft', label: t('Draft') },
      { value: 'pending_approval', label: t('Pending approval') },
      { value: 'pending_stock', label: t('Pending stock') },
      { value: 'confirmed', label: t('Confirmed') },
      { value: 'picking', label: t('Picking') },
      { value: 'packing', label: t('Packing') },
      { value: 'waiting_for_shipping_method', label: t('Waiting for Shipping Method') },
      { value: 'waiting_for_shipping_details', label: t('Waiting for Shipping Details') },
      { value: 'ready_to_ship', label: t('Waiting for Dispatch') },
      { value: 'shipped', label: t('Shipped') },
      { value: 'externally_fulfilled', label: t('Fulfilled outside warehouse') },
      { value: 'cancelled', label: t('Cancelled') },
  ];

  const clear = (patch: Partial<OutListDraft>) => () => applyPatch(patch);
  const clientName = companiesQuery.data?.find((c) => c.id === appliedFilters.companyId)?.name;
  const filterChips: FilterChip[] = [];
  if (appliedFilters.orderSearch.trim())
    filterChips.push({ key: 'search', label: t('Search'), value: appliedFilters.orderSearch.trim(), onRemove: clear({ orderSearch: '' }) });
  if (appliedFilters.status)
    filterChips.push({
      key: 'status',
      label: t('Status'),
      value: statusFilterOptions.find((o) => o.value === appliedFilters.status)?.label ?? appliedFilters.status,
      onRemove: () => handleSelectStatus(''),
    });
  if (appliedFilters.companyId)
    filterChips.push({ key: 'client', label: t('Client'), value: clientName ?? appliedFilters.companyId, onRemove: clear({ companyId: '' }) });
  if (warehouseId)
    filterChips.push({ key: 'warehouse', label: t('Warehouse'), value: warehouses.labelOf(warehouseId), onRemove: clear({ warehouseId: '' }) });
  if (appliedFilters.createdFrom.trim() || appliedFilters.createdTo.trim())
    filterChips.push({
      key: 'dates',
      label: t('Created'),
      value: `${appliedFilters.createdFrom || '…'} – ${appliedFilters.createdTo || '…'}`,
      onRemove: clear({ createdFrom: '', createdTo: '' }),
    });
  const moreCount = appliedFilters.createdFrom.trim() || appliedFilters.createdTo.trim() ? 1 : 0;
  const resetAllFilters = () => {
    resetFilters();
    setAdvancedOpen(false);
  };
  const hasActiveFilters = filterChips.length > 0 || Boolean(appliedFilters.status.trim());

  const onExportSubmit = async (payload: { columnIds: string[]; arabicHeaders: boolean; format?: 'xlsx' | 'csv' }) => {
    if (exporting) return;
    setExporting(true);
    try {
      const ids = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
      await OutboundApi.exportDownloadPost({ ...listParams, ...payload, ids });
      setExportOpen(false);
      toast.success(
        payload.format === 'xlsx'
          ? (isArabic ? 'تم تنزيل ملف Excel بنجاح.' : 'Exported to Excel.')
          : (isArabic ? 'تم تنزيل ملف CSV بنجاح.' : 'Exported to CSV.'),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    void OutboundApi.exportColumns()
      .then(setExportColumns)
      .catch(() => setExportColumns([]));
  }, []);

  const pageActions = (
    <>
      {isAdmin && (
        <Button
          tone="info"
          icon="truck"
          disabled={selectedEligibleIds.length === 0}
          onClick={() => setBulkOpen(true)}
          title={
            selectedEligibleIds.length === 0
              ? t('Select Waiting for Dispatch orders without an existing carrier shipment.')
              : undefined
          }
        >
          {t('Bulk Shipping Processing')}
          {selectedEligibleIds.length > 0 ? ` (${selectedEligibleIds.length})` : ''}
        </Button>
      )}
      {!isViewer && (
        <Button icon="upload" onClick={() => setImportOpen(true)}>
          {t('Import')}
        </Button>
      )}
      {/* M1-06 (D-136 d): the outbound export can carry money; the API refuses it to these roles. */}
      {canSeeMoney(user?.role) && (
        <Button icon="download" disabled={exporting} onClick={() => setExportOpen(true)}>
          {t('Export')}
        </Button>
      )}
      {!isViewer && (
        <Button variant="primary" icon="plus" onClick={openCreate}>
          {t('New outbound')}
        </Button>
      )}
    </>
  );

  const warehouseFilter = (
    <WarehouseFilterSelect
      label={t('Warehouse')}
      options={warehouses.options}
      value={warehouses.idOf(draftFilters.warehouseId)}
      onChange={(id) => setDraft({ warehouseId: id })}
    />
  );
  const statusFilter = (
    <Field label={t('Status')} htmlFor="outbound-filter-status">
      <Select
        id="outbound-filter-status"
        value={draftFilters.status}
        onChange={(e) => setDraft({ status: e.target.value })}
      >
        {statusFilterOptions.map((opt) => (
          <option key={opt.value || 'all'} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const datesFilter = (
    <div className="ed-grid-2">
      <Field label={t('Created from')} htmlFor="outbound-filter-from">
        <Input
          id="outbound-filter-from"
          type="date"
          value={draftFilters.createdFrom}
          onChange={(e) => setDraft({ createdFrom: e.target.value })}
        />
      </Field>
      <Field label={t('Created to')} htmlFor="outbound-filter-to">
        <Input
          id="outbound-filter-to"
          type="date"
          value={draftFilters.createdTo}
          onChange={(e) => setDraft({ createdTo: e.target.value })}
        />
      </Field>
    </div>
  );

  return (
    <Page>
      <PageHead title={t('Outbound orders')} actions={pageActions} />
      <SectionSubNavCard isArabic={isArabic} />

      {pagination.isError && (
        <Alert tone="danger" title="Failed to load outbound orders">
          There was a problem retrieving your orders. Check your connection and try again.{' '}
          <button type="button" className="ed-textbtn" onClick={() => pagination.refetch()}>
            {t('Retry')}
          </button>
        </Alert>
      )}

      <StatusCards
        label={t('Outbound order status')}
        items={statusItems}
        value={appliedFilters.status}
        onChange={handleSelectStatus}
      />

      <FilterBar
        search={{
          value: draftFilters.orderSearch,
          onChange: (v) => setDraft({ orderSearch: v }),
          placeholder: t('Search order # or client…'),
          label: t('Search'),
        }}
        quick={
          <>
            {warehouseFilter}
            <ClientFilterSelect
              label={t('Client')}
              allLabel={t('All clients')}
              clients={companiesQuery.data}
              value={draftFilters.companyId}
              onChange={(companyId) => setDraft({ companyId })}
            />
          </>
        }
        moreLabel={t('More filters')}
        moreCount={moreCount || undefined}
        onMore={() => setAdvancedOpen(true)}
        chips={filterChips}
        chipEditors={{
          status: () => statusFilter,
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t('Client')}
            allLabel={t('All clients')}
            clients={companiesQuery.data}
            value={draftFilters.companyId}
            onChange={(id) => {
              setDraft({ companyId: id });
              close();
            }}
          />
        ),
          warehouse: () => warehouseFilter,
          dates: () => datesFilter,
        }}
        resetLabel={t('Reset all')}
        onResetAll={resetAllFilters}
        resultCount={
          pagination.isInitialLoading
            ? undefined
            : `${pagination.serverPagination.total.toLocaleString('en-US')} ${isArabic ? 'طلب' : 'orders'}`
        }
        removeLabel={(label) => (isArabic ? `إزالة فلتر ${label}` : `Remove ${label} filter`)}
      />

      {isAdmin && selectedEligibleIds.length > 0 && (
        <p className="ed-help">
          {selectedEligibleIds.length} eligible order(s) selected for {t('Bulk Shipping Processing')}. Tip: filter
          status to Waiting for Dispatch.
        </p>
      )}

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(o) => o.id}
        rowMenu={rowActions}
        rowMenuLabel={t('Open actions')}
        pager={pagination.serverPagination}
        loading={pagination.isInitialLoading || !warehouses.ready}
        onRowClick={(o) => navigate(`/orders/outbound/${o.id}`)}
        labels={tableLabels}
        empty={
          hasActiveFilters ? (
            <EmptyState
              icon="outbound"
              title={t('No outbound orders match the filters.')}
              text={t('Remove a filter or reset them all.')}
              action={
                <Button size="sm" icon="rotate-ccw" onClick={resetAllFilters}>
                  {t('Reset all')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="outbound"
              title={t('No outbound orders yet')}
              action={
                isViewer ? undefined : (
                  <Button icon="plus" onClick={openCreate}>
                    {t('New outbound')}
                  </Button>
                )
              }
            />
          )
        }
      />

      <Sheet
        open={advancedOpen}
        title={t('More filters')}
        onClose={() => setAdvancedOpen(false)}
        closeLabel={t('Close')}
        footer={
          <>
            <Button variant="ghost" onClick={resetAllFilters}>
              {t('Reset all')}
            </Button>
            <Button onClick={() => setAdvancedOpen(false)}>{t('Done')}</Button>
          </>
        }
      >
        {statusFilter}
        {datesFilter}
      </Sheet>

      <OutboundOrderEditWindow
        orderId={editId}
        onClose={() => setEditId(null)}
        onSaved={() => void qc.invalidateQueries({ queryKey: QK.outboundOrders })}
      />

      <ConfirmModal
        open={!!toCancel}
        title={t('Cancel this order?')}
        confirmLabel={t('Cancel order')}
        cancelLabel={t('Keep order')}
        danger
        loading={cancelMut.isPending}
        onClose={() => !cancelMut.isPending && setToCancel(null)}
        onConfirm={() => toCancel && cancelMut.mutate(toCancel.id)}
      >
        <p className="text-sm">
          {t(
            'Cancelling stops all remaining work and deletes the order’s tasks. Product quantities are not changed. This cannot be undone.',
          )}
        </p>
      </ConfirmModal>

      <ConfirmModal
        open={!!toDelete}
        title={t('Delete this order?')}
        confirmLabel={t('Delete')}
        cancelLabel={t('Cancel')}
        danger
        loading={deleteMut.isPending}
        onClose={() => !deleteMut.isPending && setToDelete(null)}
        onConfirm={() => toDelete && deleteMut.mutate(toDelete.id)}
      >
        <p className="text-sm">
          {t('This permanently removes the order and its lines. This action cannot be undone.')}
        </p>
      </ConfirmModal>
      {isAdmin && (
        <BulkShippingProcessingModal
          open={bulkOpen}
          outboundOrderIds={selectedEligibleIds}
          onClose={() => {
            setBulkOpen(false);
            setSelectedIds(new Set());
            qc.invalidateQueries({ queryKey: QK.outboundOrders });
          }}
        />
      )}

      <OutboundOrdersImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void qc.invalidateQueries({ queryKey: QK.outboundOrders });
        }}
      />
      <OmsOrdersExportModal
        open={exportOpen}
        onClose={() => {
          if (!exporting) setExportOpen(false);
        }}
        columns={exportColumns}
        exporting={exporting}
        onExport={(payload) => void onExportSubmit(payload)}
        isArabic={isArabic}
        title={isArabic ? 'تصدير طلبات الصادر' : 'Export outbound orders'}
      />
    </Page>
  );
}
