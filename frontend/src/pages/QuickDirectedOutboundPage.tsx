import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { CompaniesApi } from '../api/companies';
import {
  OutboundApi,
  OutboundOrder,
  OutboundOrderStatus,
  type QuickDirectedOutboundResult,
} from '../api/outbound';
import { CreateQuickDirectedOutboundModal } from '../components/outbound/CreateQuickDirectedOutboundModal';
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
  relativeTime,
  type DataColumn,
  type FilterChip,
} from '@ds5';
import { Link } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { OrderClientCell } from '../components/orders/OrderClientCell';
import { OrderStatusPill } from '../components/orders/OrderStatusPill';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { useDefaultWarehouseId } from '../hooks/useDefaultWarehouse';
import { useFilters } from '../hooks/useFilters';
import {
  CHUNK_SIZE_STANDARD,
  useChunkedServerPagination,
} from '../hooks/useChunkedServerPagination';
import { invalidateWorkflowTasksInventory } from '../lib/invalidate-wms-queries';
import {
  quickDirectedReasonFromReference,
  quickDirectedReasonLabel,
} from '../lib/quick-directed-outbound';
import { useWmsTranslation } from '../lib/ui-i18n';
import { ClientFilterSelect } from '../components/ClientFilterSelect';

type QuickOutListDraft = {
  orderSearch: string;
  companyId: string;
  status: string;
  createdFrom: string;
  createdTo: string;
};

function fmtQty(value: string | undefined): string {
  if (!value) return '—';
  const n = Number(value);
  if (Number.isNaN(n)) return value;
  return Number.isInteger(n) ? String(n) : n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

export function QuickDirectedOutboundPage() {
  const { t, isArabic } = useWmsTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { warehouseId } = useDefaultWarehouseId();

  const [createOpen, setCreateOpen] = useState(false);
  const [successResult, setSuccessResult] = useState<QuickDirectedOutboundResult | null>(null);

  const initialList = useMemo<QuickOutListDraft>(
    () => ({
      orderSearch: '',
      companyId: '',
      status: '',
      createdFrom: '',
      createdTo: '',
    }),
    [],
  );

  const { draftFilters, appliedFilters, setDraft, applyPatch, applyFilters, resetFilters } =
    useFilters(initialList);

  const listParams = useMemo(
    () => ({
      warehouseId: warehouseId || undefined,
      companyId: appliedFilters.companyId || undefined,
      status: (appliedFilters.status.trim() || undefined) as OutboundOrderStatus | undefined,
      orderSearch: appliedFilters.orderSearch.trim() || undefined,
      createdFrom: appliedFilters.createdFrom.trim() || undefined,
      createdTo: appliedFilters.createdTo.trim() || undefined,
      quickDirectedOnly: true as const,
    }),
    [appliedFilters, warehouseId],
  );

  const pagination = useChunkedServerPagination<OutboundOrder>({
    chunkSize: CHUNK_SIZE_STANDARD,
    filterKey: listParams,
    fetchChunk: (offset, limit) => OutboundApi.list({ ...listParams, offset, limit }),
    rtQueryKeyPrefix: QK.outboundOrders,
    chunkQueryKeyPrefix: 'quick-directed-outbound-chunk',
    enabled: !!warehouseId,
  });

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
  });

  const statusFilterOptions = useMemo(
    () => [
      { value: '', label: t(['All statuses', 'كل الحالات']) },
      { value: 'shipped', label: t(['Shipped', 'تم الشحن']) },
      { value: 'cancelled', label: t(['Cancelled', 'ملغي']) },
    ],
    [isArabic],
  );

  const createMut = useMutation({
    mutationFn: (input: {
      productCode: string;
      quantity: number;
      reasonCode: QuickDirectedOutboundResult['reasonCode'];
    }) => {
      if (!warehouseId) throw new Error('Warehouse is required.');
      return OutboundApi.quickDirected({ warehouseId, ...input });
    },
    onSuccess: (result) => {
      invalidateWorkflowTasksInventory(qc, {
        referenceId: result.orderId,
        referenceType: 'outbound_order',
      });
      qc.invalidateQueries({ queryKey: QK.outboundOrders });
      pagination.refetch();
      setCreateOpen(false);
      setSuccessResult(result);
    },
    onError: (error: Error) => {
      toast.error(error.message || t(['Outbound failed.', 'فشل الإخراج.']));
    },
  });

  const columns: DataColumn<OutboundOrder>[] = [
    {
      key: 'order',
      label: t(['Order #', 'رقم الطلب']),
      render: (order) => <span className="ed-cell-main ed-mono">{order.orderNumber || '—'}</span>,
    },
    {
      key: 'client',
      label: t(['Client', 'العميل']),
      render: (order) => <OrderClientCell name={order.company?.name} logoUrl={order.company?.logoUrl} />,
    },
    {
      key: 'product',
      label: t(['Product', 'المنتج']),
      render: (order) => {
        const line = order.lines?.[0];
        if (!line?.product) return '—';
        return (
          <span className="ed-cell-stack">
            <span className="ed-cell-main">{line.product.name}</span>
            <span className="ed-cell-sub ed-mono">{line.product.sku}</span>
          </span>
        );
      },
    },
    {
      key: 'qty',
      label: t(['Qty', 'الكمية']),
      align: 'right',
      render: (order) => fmtQty(order.lines?.[0]?.requestedQuantity),
    },
    {
      key: 'reason',
      label: t(['Reason', 'السبب']),
      render: (order) =>
        quickDirectedReasonLabel(quickDirectedReasonFromReference(order.clientReference), isArabic),
    },
    {
      key: 'status',
      label: t(['Status', 'الحالة']),
      render: (order) => <OrderStatusPill status={order.status} isArabic={isArabic} />,
    },
    {
      key: 'created',
      label: t(['Created', 'تاريخ الإنشاء']),
      render: (order) => (
        <time className="ed-num" dateTime={order.createdAt} title={new Date(order.createdAt).toLocaleString()}>
          {relativeTime(order.createdAt, isArabic)}
        </time>
      ),
    },
  ];

  // Design system v5: filters apply on change; typed values settle for a moment first.
  useEffect(() => {
    if (JSON.stringify(draftFilters) === JSON.stringify(appliedFilters)) return;
    const id = window.setTimeout(() => applyFilters(), 350);
    return () => window.clearTimeout(id);
  }, [draftFilters, appliedFilters, applyFilters]);

  const [moreOpen, setMoreOpen] = useState(false);
  const clear = (patch: Partial<QuickOutListDraft>) => () => applyPatch(patch);
  const clientName = companies.data?.find((c) => c.id === appliedFilters.companyId)?.name;
  const filterChips: FilterChip[] = [];
  if (appliedFilters.orderSearch.trim())
    filterChips.push({ key: 'search', label: t(['Order #', 'رقم الطلب']), value: appliedFilters.orderSearch.trim(), onRemove: clear({ orderSearch: '' }) });
  if (appliedFilters.companyId)
    filterChips.push({ key: 'client', label: t(['Client', 'العميل']), value: clientName ?? appliedFilters.companyId, onRemove: clear({ companyId: '' }) });
  if (appliedFilters.status)
    filterChips.push({
      key: 'status',
      label: t(['Status', 'الحالة']),
      value: statusFilterOptions.find((o) => o.value === appliedFilters.status)?.label ?? appliedFilters.status,
      onRemove: clear({ status: '' }),
    });
  if (appliedFilters.createdFrom.trim() || appliedFilters.createdTo.trim())
    filterChips.push({
      key: 'dates',
      label: t(['Created', 'تاريخ الإنشاء']),
      value: `${appliedFilters.createdFrom || '…'} – ${appliedFilters.createdTo || '…'}`,
      onRemove: clear({ createdFrom: '', createdTo: '' }),
    });
  const moreCount = appliedFilters.createdFrom.trim() || appliedFilters.createdTo.trim() ? 1 : 0;
  const resetAllFilters = () => {
    resetFilters();
    setMoreOpen(false);
  };

  const datesFilter = (
    <div className="ed-grid-2">
      <Field label={t(['Created from', 'تاريخ الإنشاء من'])} htmlFor="quick-out-from">
        <Input
          id="quick-out-from"
          type="date"
          value={draftFilters.createdFrom}
          onChange={(event) => setDraft({ createdFrom: event.target.value })}
        />
      </Field>
      <Field label={t(['Created to', 'تاريخ الإنشاء إلى'])} htmlFor="quick-out-to">
        <Input
          id="quick-out-to"
          type="date"
          value={draftFilters.createdTo}
          onChange={(event) => setDraft({ createdTo: event.target.value })}
        />
      </Field>
    </div>
  );

  return (
    <Page>
      <PageHead
        title={t(['Quick directed outbound', 'إخراج مخزني سريع موجّه'])}
        actions={
          <Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)} disabled={!warehouseId}>
            {t(['New quick outbound', 'إخراج سريع جديد'])}
          </Button>
        }
      />

      {!warehouseId && (
        <Alert tone="warning" title={t(['Warehouse not configured', 'المستودع غير مُعد'])}>
          {t([
            'No default warehouse is set. Contact your administrator before creating quick outbound orders.',
            'لم يتم تعيين مستودع افتراضي. تواصل مع المسؤول قبل إنشاء إخراج سريع.',
          ])}
        </Alert>
      )}

      {pagination.isError && (
        <Alert tone="danger" title={t(['Failed to load orders', 'فشل تحميل الطلبات'])}>
          {t([
            'There was a problem retrieving quick outbound orders.',
            'حدثت مشكلة أثناء جلب طلبات الإخراج السريع.',
          ])}{' '}
          <button type="button" className="ed-textbtn" onClick={() => pagination.refetch()}>
            {t(['Retry', 'إعادة المحاولة'])}
          </button>
        </Alert>
      )}

      <FilterBar
        search={{
          value: draftFilters.orderSearch,
          onChange: (v) => setDraft({ orderSearch: v }),
          placeholder: t(['Search order...', 'ابحث عن الطلب...']),
          label: t(['Order #', 'رقم الطلب']),
        }}
        quick={
          <>
            <ClientFilterSelect
              label={t(['Client', 'العميل'])}
              allLabel={t(['All clients', 'كل العملاء'])}
              clients={companies.data}
              value={draftFilters.companyId}
              onChange={(companyId) => setDraft({ companyId })}
            />
            <Select
              aria-label={t(['Status', 'الحالة'])}
              name="quickOutboundStatusFilter"
              value={draftFilters.status}
              onChange={(e) => setDraft({ status: e.target.value })}
            >
              {statusFilterOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </>
        }
        moreLabel={t(['More filters', 'فلاتر أخرى'])}
        moreCount={moreCount || undefined}
        onMore={() => setMoreOpen(true)}
        chips={filterChips}
        chipEditors={{
          client: (close) => (
          <ClientFilterSelect
            inTag
            label={t(['Client', 'العميل'])}
            allLabel={t(['All clients', 'كل العملاء'])}
            clients={companies.data}
            value={draftFilters.companyId}
            onChange={(id) => {
              setDraft({ companyId: id });
              close();
            }}
          />
        ),
          dates: () => datesFilter,
        }}
        resetLabel={t(['Reset all', 'إعادة تعيين الكل'])}
        onResetAll={resetAllFilters}
        resultCount={
          pagination.isInitialLoading
            ? undefined
            : `${pagination.serverPagination.total.toLocaleString('en-US')} ${isArabic ? 'طلب' : 'orders'}`
        }
        removeLabel={(label) => (isArabic ? `إزالة فلتر ${label}` : `Remove ${label} filter`)}
      />

      <DataTable
        columns={columns}
        rows={pagination.rows}
        rowKey={(order) => order.id}
        pager={pagination.serverPagination}
        loading={pagination.isInitialLoading || !warehouseId}
        onRowClick={(order) => navigate(`/orders/outbound/${order.id}`)}
        labels={isArabic ? DATA_TABLE_LABELS_AR : DATA_TABLE_LABELS_EN}
        empty={
          warehouseId ? (
            <EmptyState
              icon="outbound"
              title={t([
                'No quick outbound orders match the filters.',
                'لا توجد طلبات إخراج سريع مطابقة للفلاتر.',
              ])}
              action={
                filterChips.length ? (
                  <Button size="sm" icon="rotate-ccw" onClick={resetAllFilters}>
                    {t(['Reset all', 'إعادة تعيين الكل'])}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            t(['Warehouse not resolved yet.', 'لم يتم تحديد المستودع بعد.'])
          )
        }
      />

      <Sheet
        open={moreOpen}
        title={t(['More filters', 'فلاتر أخرى'])}
        onClose={() => setMoreOpen(false)}
        closeLabel={t(['Close', 'إغلاق'])}
        footer={
          <>
            <Button variant="ghost" onClick={resetAllFilters}>
              {t(['Reset all', 'إعادة تعيين الكل'])}
            </Button>
            <Button onClick={() => setMoreOpen(false)}>{t(['Done', 'تم'])}</Button>
          </>
        }
      >
        {datesFilter}
      </Sheet>

      <CreateQuickDirectedOutboundModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        loading={createMut.isPending}
        onSubmit={(input) => createMut.mutate(input)}
      />

      <Modal
        open={successResult != null}
        onClose={() => setSuccessResult(null)}
        title={t(['Outbound successful', 'تم الإخراج بنجاح'])}
        widthClass="max-w-xl"
        footer={
          <div className="ed-row" style={{ justifyContent: 'flex-end' }}>
            {successResult ? (
              <Link
                to={`/orders/outbound/${successResult.orderId}`}
                className="ed-btn"
                onClick={() => setSuccessResult(null)}
              >
                {t(['View order', 'عرض الطلب'])}
              </Link>
            ) : null}
            <Button type="button" variant="primary" icon="check" onClick={() => setSuccessResult(null)}>
              {t(['Done', 'تم'])}
            </Button>
          </div>
        }
      >
        {successResult ? (
          <div className="ed-stack">
            <p className="ed-card-title">{isArabic ? successResult.messageAr : successResult.messageEn}</p>
            <div className="ed-card ed-card-body">
              <p className="ed-cell-main">{successResult.product.name}</p>
              <p className="ed-cell-sub ed-mono">{successResult.product.sku}</p>
              <p className="ed-help" style={{ marginTop: 'var(--ed-space-2)' }}>
                {t(['Order', 'الطلب'])}: <span className="ed-mono">{successResult.orderNumber}</span>
              </p>
            </div>
            <ul className="ed-rows">
              {successResult.directedPick.map((slice) => (
                <li key={`${slice.locationId}-${slice.quantity}`}>
                  <span className="ed-cell-main">{slice.locationLabel}</span>
                  <span className="ed-num ed-cell-main">{slice.quantity}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Modal>
    </Page>
  );
}
